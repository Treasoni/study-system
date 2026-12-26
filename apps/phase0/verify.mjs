import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { startServer } from './server.mjs'
import { provider } from './model.mjs'
import { sha } from '../../src/migration/storage.mjs'

// Run the same server as the desktop package. The child gets its own port and
// isolated fixture, and is deliberately killed without running close handlers.
if (process.argv[2] === '--child' && process.send) {
  const service = await startServer({ dataDir: process.argv[3] })
  process.send(service.url)
  process.once('disconnect', () => service.close())
} else {
  const live = process.argv.includes('--live')
  const config = provider()
  if (live && !config.name) throw Error('真实验证需要 STUDY_MODEL_URL 和 STUDY_MODEL。')
  if (!live && config.name) throw Error('检测到模型配置。需要调用真实模型时，请明确追加 --live。')
  const dir = mkdtempSync(join(tmpdir(), 'study 练习-'))
  const folder = join(dir, 'study-phase0', '骑行练习')
  const asset = () => readFileSync(join(folder, '路线.svg'))
  const raw = () => readFileSync(join(folder, '平均速度.md'))
  const metrics = { mode: live ? 'live' : 'demo', startsMs: [] }
  let child, origin, headers

  async function boot() {
    const start = performance.now()
    child = fork(new URL(import.meta.url), ['--child', dir], { execArgv: [] })
    const address = await new Promise((ok, fail) => {
      const deadline = setTimeout(() => fail(Error('服务启动超时。')), 15000)
      child.once('error', fail)
      child.once('exit', () => { clearTimeout(deadline); fail(Error('服务意外退出。')) })
      child.once('message', url => { clearTimeout(deadline); ok(url) })
    })
    const url = new URL(address)
    origin = url.origin
    headers = { Authorization: 'Bearer ' + new URLSearchParams(url.hash.slice(1)).get('token'),
      'Content-Type': 'application/json', Origin: origin }
    metrics.startsMs.push(Math.round(performance.now() - start))
  }

  async function stop() {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGKILL')
      await exited
    }
  }

  async function api(name = 'state', version, expected = 200) {
    const options = { headers }
    if (name !== 'state') Object.assign(options, { method: 'POST', body: JSON.stringify({ version }) })
    const result = await fetch(origin + '/api/' + name, options)
    assert.equal(result.status, expected, name)
    return result.json()
  }

  async function review(version) {
    const start = performance.now()
    let state = await api('generate', version)
    while (state.status === 'generating' && performance.now() - start < 95000) {
      await delay(75)
      state = await api()
    }
    assert.equal(state.status, 'review', state.message)
    assert.equal(state.preview.model, config.name)
    assert.ok(state.source.text.includes(state.preview.quote))
    assert.match(state.preview.after, /14\.4/)
    return { state, elapsed: Math.round(performance.now() - start) }
  }

  try {
    await boot()
    const initial = await api()
    const before = raw(), image = asset()
    assert.equal(initial.status, 'ready')
    assert.equal((await fetch(origin + '/api/state')).status, 401)
    assert.equal((await fetch(origin + '/api/state', { headers: { ...headers, Origin: 'https://example.org' } })).status, 403)
    for (const path of ['/', '/app.js', '/style.css', '/route.svg', '/health']) {
      const result = await fetch(origin + path)
      assert.equal(result.status, 200, path)
      assert.ok((await result.arrayBuffer()).byteLength > 0)
    }
    const first = await review(initial.version)
    const cancelled = await api('cancel', first.state.version)
    assert.deepEqual(raw(), before)
    const second = await review(cancelled.version)
    metrics.reviewMs = [first.elapsed, second.elapsed]
    metrics.tokens = [first.state.preview.tokens, second.state.preview.tokens]
    metrics.model = config.name
    metrics.suggestion = second.state.preview.after
    await stop()
    await boot()
    assert.deepEqual(await api(), second.state)
    const applied = await api('approve', second.state.version)
    assert.equal(applied.status, 'applied')
    assert.equal(sha(raw()), applied.receipt.digest)
    assert.notDeepEqual(raw(), before)
    await api('approve', second.state.version, 409)
    await stop()
    await boot()
    assert.deepEqual(await api(), applied)
    const preview = await api('preview-restore', applied.version)
    assert.equal(preview.status, 'restore_review')
    const restored = await api('restore', preview.version)
    assert.equal(restored.status, 'restored')
    assert.deepEqual(raw(), before)
    assert.deepEqual(asset(), image)
    assert.equal(restored.receipt.digest, sha(before))
    console.log(JSON.stringify({ ...metrics, restarts: 2, restored: true }, null, 2))
  } finally {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  }
}
