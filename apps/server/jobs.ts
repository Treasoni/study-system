import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { AppError, type Job, type JobAction, type JobEvent } from '../../packages/contracts/index.ts'
import { checks } from '../worker/worker.ts'

export const jobSchema = `
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY, libraryId TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind = 'demo'),
    status TEXT NOT NULL CHECK(status IN ('queued','running','paused','completed','cancelled','failed')),
    step INTEGER NOT NULL CHECK(step BETWEEN 0 AND total), total INTEGER NOT NULL,
    message TEXT NOT NULL, version INTEGER NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX jobs_by_library ON jobs(libraryId, createdAt);
  CREATE UNIQUE INDEX single_worker ON jobs(status) WHERE status = 'running';
  CREATE TABLE job_events (
    jobId TEXT NOT NULL REFERENCES jobs(id), seq INTEGER NOT NULL,
    snapshot TEXT NOT NULL, PRIMARY KEY(jobId, seq)
  ) STRICT;
  CREATE TABLE job_requests (
    key TEXT PRIMARY KEY, input TEXT NOT NULL, jobId TEXT NOT NULL REFERENCES jobs(id)
  ) STRICT;
`

type Request = { key: string, input: string }

function stale() {
  return new AppError(409, 'STALE_JOB', '任务进度已变化，请刷新后重试。')
}

// One scheduler owns the instance lock. Only this parent writes to SQLite.
// A committed version is both a durable checkpoint and a cursor for event replay.
export class Jobs {
  private readonly db: DatabaseSync
  private readonly stepMs: number
  private started = false
  private child?: ChildProcess

  constructor(db: DatabaseSync, stepMs = 2000) {
    this.db = db
    this.stepMs = stepMs
  }

  start() {
    if (this.started) return
    const interrupted = this.db.prepare("SELECT * FROM jobs WHERE status = 'running'").get()
    if (interrupted) this.change(interrupted as Job, 'queued', '正在从上次完成的步骤继续')
    this.started = true
    this.schedule()
  }

  close() {
    this.started = false
    const child = this.child
    this.child = undefined
    child?.kill()
  }

  list(libraryId: string): Job[] {
    return this.db.prepare('SELECT * FROM jobs WHERE libraryId = ? ORDER BY rowid DESC')
      .all(libraryId).map(row => ({ ...row }) as Job)
  }

  get(id: string): Job {
    const job = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)
    if (!job) throw new AppError(404, 'JOB_NOT_FOUND', '找不到这项任务。')
    return { ...job } as Job
  }

  events(id: string, after: number): JobEvent[] {
    this.get(id)
    if (!Number.isSafeInteger(after) || after < 0)
      throw new AppError(422, 'INVALID_CURSOR', '请提供有效的进度编号。')
    return this.db.prepare('SELECT seq, snapshot FROM job_events WHERE jobId = ? AND seq > ? ORDER BY seq')
      .all(id, after).map(row => ({ seq: Number(row.seq), job: JSON.parse(String(row.snapshot)) }))
  }

  private replay({ key, input }: Request): Job | undefined {
    if (typeof key !== 'string' || !key.trim() || key.length > 256)
      throw new AppError(422, 'INVALID_KEY', '缺少有效的请求编号。')
    const request = this.db.prepare('SELECT * FROM job_requests WHERE key = ?').get(key)
    if (!request) return
    if (request.input !== input)
      throw new AppError(409, 'KEY_CONFLICT', '请求编号已用于其他操作，请刷新后重试。')
    return this.get(String(request.jobId))
  }

  create(libraryId: string, key: string): Job {
    const request = { key, input: JSON.stringify(['demo', libraryId]) }
    const original = this.replay(request)
    if (original) return original
    const now = Date.now()
    const job = this.save({
      id: randomUUID(), libraryId, kind: 'demo', status: 'queued', step: 0, total: checks.length,
      message: '等待检查示例笔记', version: 1, createdAt: now, updatedAt: now
    }, request)
    this.schedule()
    return job
  }

  action(id: string, action: JobAction, version: number, key: string): Job {
    const request = { key, input: JSON.stringify([action, id, version]) }
    const original = this.replay(request)
    if (original) return original
    const job = this.get(id)
    if (job.version !== version) throw stale()
    const active = job.status === 'running' || job.status === 'queued'
    let result: Job
    if (action === 'pause' && active) {
      result = this.change(job, 'paused', '已暂停，进度已保存', request)
    } else if (action === 'resume' && job.status === 'paused') {
      result = this.change(job, 'queued', '等待继续检查示例笔记', request)
    } else if (action === 'cancel' && (active || job.status === 'paused')) {
      result = this.change(job, 'cancelled', '已取消示例检查', request)
    } else {
      throw new AppError(409, 'INVALID_JOB_ACTION', '当前任务状态不允许这项操作。')
    }
    // Commit the new version before stopping this worker, fencing any late IPC.
    if (job.status === 'running') this.child?.kill()
    this.schedule()
    return result
  }

  private change(job: Job, status: Job['status'], message: string, request?: Request): Job {
    return this.save({ ...job, status, message, version: job.version + 1, updatedAt: Date.now() }, request)
  }

  private save(job: Job, request?: Request): Job {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (job.version === 1) {
        this.db.prepare(`INSERT INTO jobs
          (id, libraryId, kind, status, step, total, message, version, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(job.id, job.libraryId, job.kind, job.status, job.step, job.total,
            job.message, job.version, job.createdAt, job.updatedAt)
      } else {
        const result = this.db.prepare(`UPDATE jobs SET status=?, step=?, message=?, version=?, updatedAt=?
          WHERE id=? AND version=?`)
          .run(job.status, job.step, job.message, job.version, job.updatedAt, job.id, job.version - 1)
        if (!result.changes) throw stale()
      }
      this.db.prepare('INSERT INTO job_events (jobId, seq, snapshot) VALUES (?, ?, ?)')
        .run(job.id, job.version, JSON.stringify(job))
      if (request) this.db.prepare('INSERT INTO job_requests (key, input, jobId) VALUES (?, ?, ?)')
        .run(request.key, request.input, job.id)
      this.db.exec('COMMIT')
      return job
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private schedule() {
    if (this.started && !this.child) queueMicrotask(() => this.dispatch())
  }

  private dispatch() {
    if (!this.started || this.child) return
    const next = this.db.prepare("SELECT * FROM jobs WHERE status = 'queued' ORDER BY rowid LIMIT 1").get()
    if (!next) return
    let job = this.change(next as Job, 'running', '正在检查内置示例，不读取你的笔记')
    const fail = () => this.change(job, 'failed', '示例进程意外停止，可重新发起检查。')
    let child: ChildProcess
    try {
      // Forward only runtime switches needed by Electron and Windows, never user credentials.
      const { ELECTRON_RUN_AS_NODE, SystemRoot } = process.env
      child = fork(new URL('../worker/worker.ts', import.meta.url), [String(job.step), String(this.stepMs)], {
        execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: { ELECTRON_RUN_AS_NODE, SystemRoot }
      })
    } catch {
      fail()
      this.schedule()
      return
    }
    this.child = child
    const timeout = setTimeout(() => child.kill('SIGKILL'), this.stepMs * job.total + 15000).unref()
    const current = () => this.child === child && job.status === 'running' && this.get(job.id).version === job.version
    child.on('message', step => {
      if (!current()) return
      if (step !== job.step + 1 || step > job.total) {
        child.kill()
        return
      }
      const status = step === job.total ? 'completed' : 'running'
      job = this.change({ ...job, step }, status, checks[step - 1].message)
      // Acknowledge only after both the checkpoint and the event are durable.
      if (status === 'completed' && child.connected) child.disconnect()
    })
    const release = () => {
      clearTimeout(timeout)
      if (this.child !== child) return
      if (current()) fail()
      this.child = undefined
      this.schedule()
    }
    child.once('error', release)
    child.once('exit', release)
  }
}
