import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const root = realpathSync(resolve(import.meta.dirname, '../..'))
const files = [
  'apps/phase0/server.mjs', 'apps/phase0/library.mjs', 'apps/phase0/model.mjs', 'apps/phase0/sample.mjs',
  'apps/phase0/web/app.js', 'apps/phase0/web/index.html', 'apps/phase0/web/style.css', 'apps/phase0/web/route.svg',
  'src/migration/storage.mjs', 'src/publishing/atomic.mjs'
]

// Stage just the allowlist even when a builder lacks Dockerfile-specific ignore support.
function stage(dir) {
  const lines = name => readFileSync(join(import.meta.dirname, name), 'utf8').trim().split(/\r?\n/)
  assert.deepEqual(lines('Dockerfile.dockerignore'), ['**', ...files.map(f => '!' + f)])
  const inputs = lines('Dockerfile').filter(line => line.startsWith('COPY '))
    .flatMap(line => line.split(/\s+/).slice(1, -1))
  assert.deepEqual(inputs, files)
  for (const file of [...files, 'packaging/docker/compose.yaml', 'packaging/docker/Dockerfile',
    'packaging/docker/Dockerfile.dockerignore']) {
    const src = join(root, file), dest = join(dir, file)
    assert(lstatSync(src).isFile() && realpathSync(src) === src, '拒绝打包异常路径 ' + file)
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(src, dest)
  }
}

const token = randomBytes(32).toString('hex')
const digest = text => createHash('sha256').update(text).digest('hex')
const project = 'study-smoke-' + randomBytes(10).toString('hex')

async function exercise(request, recreate) {
  const review = async version => {
    let job = await request('generate', version)
    for (let i = 0; i < 50 && job.status === 'generating'; i++) {
      await wait(100)
      job = await request()
    }
    assert.equal(job.status, 'review')
    assert.equal(job.model, null)
    assert(job.source.text.includes(job.preview.quote))
    return job
  }
  const original = await request()
  assert.equal(original.status, 'ready')
  const cancelled = await request('cancel', (await review(original.version)).version)
  assert.equal(cancelled.note, original.note)
  const draft = await review(cancelled.version)
  const updated = await request('approve', draft.version)
  assert.equal(updated.status, 'applied')
  assert.notEqual(updated.note, original.note)
  assert.equal(updated.note, original.note.replace(draft.preview.before, draft.preview.after))
  assert.equal(updated.receipt.operation, 'apply')
  assert.equal(updated.receipt.digest, digest(updated.note))
  assert.equal(updated.receipt.original, digest(original.note))
  await recreate()
  const resumed = await request()
  assert.equal(resumed.status, 'applied')
  assert.equal(resumed.version, updated.version)
  assert.equal(resumed.note, updated.note)
  assert.deepEqual(resumed.receipt, updated.receipt)
  const preview = await request('preview-restore', resumed.version)
  assert.equal(preview.status, 'restore_review')
  const restored = await request('restore', preview.version)
  assert.equal(restored.status, 'restored')
  assert.equal(restored.note, original.note)
  assert.equal(restored.receipt.operation, 'restore')
  assert.equal(restored.receipt.digest, digest(original.note))
}

// This mode uses only the isolated files, without opening a port or contacting a model service.
async function check(dir) {
  const { openLibrary } = await import(pathToFileURL(join(dir, 'apps/phase0/library.mjs')))
  const open = () => openLibrary(join(dir, 'data'), { name: null })
  let store = open()
  try {
    await exercise((action, version) => action ? store.action(action, version) : store.state(), () => {
      store.close()
      store = open()
    })
    console.log('已核对构建白名单，隔离运行文件能改稿、重新打开任务并恢复。未构建 Docker 镜像。')
  } finally { store.close() }
}

async function smoke(dir) {
  // Never reuse a normal Compose project, its settings, or its persistent volume.
  const env = { ...process.env, STUDY_TOKEN: token, STUDY_MODEL_URL: '', STUDY_MODEL: '', STUDY_MODEL_KEY: '',
    STUDY_HOST_PORT: '4380', COMPOSE_DISABLE_ENV_FILE: '1' }
  delete env.COMPOSE_ENV_FILES
  const compose = (...args) => execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', ...args],
    { cwd: join(dir, 'packaging/docker'), env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 300000, windowsHide: true }).trim()
  const start = async () => {
    // Ask the OS for a free loopback port just before starting this test instance.
    const probe = createServer()
    await new Promise((ok, fail) => probe.once('error', fail).listen(0, '127.0.0.1', ok))
    env.STUDY_HOST_PORT = String(probe.address().port)
    await new Promise(ok => probe.close(ok))
    compose('up', '--no-build', '-d')
    const endpoint = '127.0.0.1:' + env.STUDY_HOST_PORT
    assert.equal(compose('port', 'study', '4380'), endpoint)
    const base = 'http://' + endpoint
    const status = async path => {
      const res = await fetch(base + path, { signal: AbortSignal.timeout(1000), redirect: 'error' })
      await res.body?.cancel()
      return res.status
    }
    for (let i = 0; i < 60; i++) {
      if (await status('/health').catch(() => 0) === 200) {
        assert.match(compose('exec', '-T', 'study', 'id', '-u'), /^[1-9]\d*$/)
        assert.equal(await status('/api/state'), 401)
        for (const path of ['/', '/app.js', '/style.css', '/route.svg']) assert.equal(await status(path), 200, path)
        return base
      }
      await wait(250)
    }
    throw Error('容器健康检查未通过')
  }
  compose('version')
  try {
    compose('build')
    let base = await start()
    const first = compose('ps', '-q', 'study')
    assert(first)
    const request = async (action = 'state', version) => {
      const response = await fetch(base + '/api/' + action, {
        method: action === 'state' ? 'GET' : 'POST', signal: AbortSignal.timeout(5000), redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: version === undefined ? undefined : JSON.stringify({ version })
      })
      assert(response.ok, action + ' HTTP ' + response.status)
      return response.json()
    }
    await exercise(request, async () => {
      compose('down') // The second container reuses only the named data volume.
      base = await start()
      const second = compose('ps', '-q', 'study')
      assert(second && second !== first)
    })
    console.log('Docker 演示通过。取消未改原文，重建后回执一致，恢复结果与原稿逐字节一致。')
  } finally {
    compose('down', '--volumes', '--rmi', 'local')
  }
}

const dir = mkdtempSync(join(tmpdir(), 'study-compose-'))
try {
  stage(dir)
  if (process.argv[2] === '--check') await check(dir)
  else if (!process.argv[2]) await smoke(dir)
  else throw Error('仅支持 --check 或无参数。')
} catch (error) {
  console.error(error.code === 'ENOENT' && error.syscall?.startsWith('spawnSync docker')
    ? '未找到 Docker CLI，未运行容器测试。' : error.message)
  process.exitCode = 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
