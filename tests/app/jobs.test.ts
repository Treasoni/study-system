import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Jobs, jobSchema } from '../../apps/server/jobs.ts'
import { checks } from '../../apps/worker/worker.ts'
import type { Job } from '../../packages/contracts/index.ts'

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  db.exec(jobSchema)
  const jobs = new Jobs(db, 75)
  t.after(() => {
    jobs.close()
    db.close()
  })
  return { db, jobs }
}

async function waitFor(jobs: Jobs, id: string, check: (job: Job) => boolean) {
  const until = Date.now() + 10000
  for (;;) {
    const job = jobs.get(id)
    if (check(job)) return job
    if (Date.now() >= until || job.status === 'failed')
      assert.fail(`Unexpected job state: ${job.status}, step ${job.step}`)
    await delay(10)
  }
}

test('a resumed worker keeps IPC open until its last checkpoint is acknowledged', async () => {
  const child = fork(new URL('../../apps/worker/worker.ts', import.meta.url),
    [String(checks.length - 1), '0'], { execArgv: [] })
  const deadline = setTimeout(() => child.kill(), 10000).unref()
  const exit = once(child, 'exit')
  try {
    const [step] = await Promise.race([once(child, 'message'), exit])
    assert.equal(step, checks.length)
    // A delayed database commit must not race the worker's normal exit.
    await delay(150)
    assert.equal(child.connected, true)
    child.disconnect()
    assert.deepEqual(await exit, [0, null])
  } finally {
    clearTimeout(deadline)
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exit
  }
})

test('job versions, event snapshots and request keys commit together', t => {
  const { db, jobs } = setup(t)
  assert.throws(() => jobs.create('west', ''), { statusCode: 422 })
  db.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON job_events BEGIN SELECT RAISE(ABORT,'no space'); END")
  assert.throws(() => jobs.create('west', 'a'), /no space/)
  assert.deepEqual(jobs.list('west'), [])
  db.exec('DROP TRIGGER fail_insert')
  const job = jobs.create('west', 'a')
  assert.deepEqual(jobs.create('west', 'a'), job)
  assert.throws(() => jobs.create('east', 'a'), { statusCode: 409 })
  assert.throws(() => jobs.action(job.id, 'pause', job.version, 'a'), { statusCode: 409 })
  assert.throws(() => jobs.action(job.id, 'resume', job.version, 'b'), { statusCode: 409 })
  const paused = jobs.action(job.id, 'pause', job.version, 'b')
  assert.deepEqual(jobs.action(job.id, 'pause', job.version, 'b'), paused)
  assert.throws(() => jobs.action(job.id, 'cancel', job.version, 'c'), { code: 'STALE_JOB' })
  assert.throws(() => jobs.action(job.id, 'cancel', paused.version, 'b'), { code: 'KEY_CONFLICT' })
  assert.deepEqual(jobs.events(job.id, 0), [{ seq: 1, job }, { seq: 2, job: paused }])
  assert.deepEqual(jobs.events(job.id, 2), [])
  assert.throws(() => jobs.events(job.id, -1), { statusCode: 422 })
  assert.throws(() => jobs.events('absent', 0), { statusCode: 404 })
  const cancelled = jobs.action(job.id, 'cancel', paused.version, 'c')
  assert.equal(cancelled.status, 'cancelled')
  assert.throws(() => jobs.action(job.id, 'resume', cancelled.version, 'd'), { statusCode: 409 })
})

test('one independent worker runs at a time and old messages cannot undo pause or cancellation', async t => {
  const { jobs } = setup(t)
  jobs.start()
  const a = jobs.create('west', 'a')
  const b = jobs.create('east', 'b')
  const c = jobs.create('west', 'c')
  assert.deepEqual(jobs.list('west').map(job => job.id), [c.id, a.id])
  assert.deepEqual(jobs.list('east'), [b])
  const progress = await waitFor(jobs, a.id, job => job.step > 0)
  assert.equal(jobs.get(b.id).status, 'queued')
  const cancelled = jobs.action(c.id, 'cancel', c.version, 'skip')
  const pause = jobs.action(a.id, 'pause', progress.version, 'pause')
  const other = await waitFor(jobs, b.id, job => job.step > 0)
  assert.deepEqual(jobs.get(a.id), pause)
  jobs.action(a.id, 'resume', pause.version, 'resume')
  assert.equal(jobs.get(a.id).status, 'queued')
  const stopped = jobs.action(b.id, 'cancel', other.version, 'stop')
  const done = await waitFor(jobs, a.id, job => job.status === 'completed')
  assert.equal(done.step, done.total)
  assert.deepEqual(jobs.get(b.id), stopped)
  assert.deepEqual(jobs.get(c.id), cancelled)
  assert.equal(jobs.events(b.id, stopped.version).length, 0)
  const events = jobs.events(a.id, pause.version)
  assert.equal(events[0].job.status, 'queued')
  assert.equal(events[1].job.step, pause.step)
  assert.equal(events[2].job.step, pause.step + 1)
  assert.deepEqual(events.at(-1), { seq: done.version, job: done })
})

test('paused jobs survive scheduler restarts and keep the last confirmed checkpoint', async t => {
  const { db, jobs } = setup(t)
  jobs.start()
  const first = jobs.create('lib', 'demo')
  const progress = await waitFor(jobs, first.id, job => job.step > 0)
  const pause = jobs.action(first.id, 'pause', progress.version, 'pause')
  jobs.close()
  const next = new Jobs(db, 10)
  try {
    next.start()
    next.start()
    assert.deepEqual(next.action(first.id, 'pause', progress.version, 'pause'), pause)
    assert.deepEqual(next.events(first.id, pause.version), [])
    next.action(first.id, 'resume', pause.version, 'resume')
    const done = await waitFor(next, first.id, job => job.status === 'completed')
    assert.deepEqual(next.create('lib', 'demo'), done)
    assert.equal(next.events(first.id, pause.version).length, 2 + done.total - pause.step)
  } finally {
    next.close()
  }
})
