import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startApp } from '../../apps/server/app.ts'
import { api, type Job, type JobEvent, type Library } from '../../packages/contracts/index.ts'

async function login({ origin, launch }: { origin: string, launch: string }) {
  const headers = { Origin: origin, 'x-study-client': '1', 'Content-Type': 'application/json' }
  const session = await fetch(origin + api + '/sessions', {
    method: 'POST', headers: { ...headers, 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({ token: launch }), signal: AbortSignal.timeout(5000)
  })
  assert.equal(session.status, 200)
  const cookie = session.headers.get('set-cookie')!.split(';')[0]
  return {
    cookie,
    async post<T>(path: string, data: object, status: number, key: string = randomUUID()): Promise<T> {
      const response = await fetch(origin + api + path, {
        method: 'POST', headers: { ...headers, Cookie: cookie, 'Idempotency-Key': key },
        body: JSON.stringify(data), signal: AbortSignal.timeout(5000)
      })
      assert.equal(response.status, status)
      return response.json() as Promise<T>
    },
    get(path: string, extra: Record<string, string> = {}) {
      return fetch(origin + api + path, {
        headers: { Cookie: cookie, ...extra }, signal: AbortSignal.timeout(10000)
      })
    }
  }
}

// A network chunk may contain partial frames, several events and/or heartbeat comments.
async function collect(response: Response, stopAtFirstStep = false) {
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type')!, /^text\/event-stream/)
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  const events: JobEvent[] = []
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      const frames = pending.split('\n\n')
      pending = frames.pop()!
      for (const frame of frames) {
        if (frame.startsWith(':')) continue
        const [id, data] = frame.split('\n')
        assert.ok(data.startsWith('data: '))
        const event = JSON.parse(data.slice(6)) as JobEvent
        assert.equal(id, 'id: ' + event.seq)
        assert.equal(event.seq, event.job.version)
        events.push(event)
        if (stopAtFirstStep && event.job.step > 0) return events
      }
    }
    assert.equal(pending, '')
    return events
  } finally {
    await reader.cancel()
  }
}

test('HTTP jobs resume after SIGKILL with Last-Event-ID, a new session and the original request key', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), '示例 断点-'))
  const child = fork(new URL('./jobs-app.ts', import.meta.url), [dataDir], { execArgv: [] })
  const exited = once(child, 'exit')
  let app: Awaited<ReturnType<typeof startApp>> | undefined
  try {
    const [access] = await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(10000) }),
      exited.then(() => { throw Error('测试服务启动失败。') })
    ])
    const client = await login(access)
    const library = await client.post<Library>('/libraries', { kind: 'managed', name: '课程与练习' }, 201)
    const input = { libraryId: library.id, kind: 'demo' }
    const key = randomUUID()
    const job = await client.post<Job>('/jobs', input, 202, key)
    assert.equal((await client.post<Job>('/jobs', input, 202, key)).id, job.id)
    const path = '/jobs/' + job.id + '/events'
    const first = await collect(await client.get(path), true)
    const last = first.at(-1)!
    assert.equal(last.job.status, 'running')
    assert.ok(last.job.step > 0 && last.job.step < last.job.total)
    child.kill('SIGKILL')
    await exited

    app = await startApp({ dataDir, stepMs: 60, port: 0 })
    const next = await login(app)
    assert.equal((await next.get(path, { Cookie: client.cookie })).status, 401)
    const resumed = await collect(await next.get(path + '?after=0', { 'Last-Event-ID': String(last.seq) }))
    const done = resumed.at(-1)!.job
    assert.equal(done.status, 'completed', JSON.stringify(resumed.map(({ job }) => [job.step, job.status])))
    assert.equal(done.id, job.id)
    const recovery = resumed.findIndex(event => event.job.status === 'queued')
    assert.ok(recovery >= 0)
    assert.ok(resumed[recovery].job.step >= last.job.step)
    assert.equal(resumed[recovery + 1].job.status, 'running')
    const all = [...first, ...resumed]
    assert.deepEqual(all.map(event => event.seq), Array.from({ length: done.version }, (_, i) => i + 1))
    const steps = all.map(event => event.job.step).filter((step, index, list) => step !== list[index - 1])
    assert.deepEqual(steps, Array.from({ length: done.total + 1 }, (_, i) => i))
    assert.deepEqual(await next.post<Job>('/jobs', input, 202, key), done)
    assert.deepEqual(await (await next.get('/jobs?libraryId=' + library.id)).json(), [done])
    assert.deepEqual(await collect(await next.get(path, { 'Last-Event-ID': String(done.version) })), [])
    assert.equal((await next.get(path, { 'Last-Event-ID': String(done.version + 1) })).status, 422)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await exited
    await app?.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})
