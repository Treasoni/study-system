import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  rmSync, writeFileSync
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const root = realpathSync(resolve(import.meta.dirname, '../..'))
const packaging = 'packaging/server'
const read = file => readFileSync(join(root, packaging, file), 'utf8').replaceAll('\r\n', '\n').trim()

// Stage only explicit files, including on clients without Dockerfile-specific ignore support.
export function stage(dir) {
  const dockerfile = read('Dockerfile').replaceAll('\\\n', ' ')
  const sources = dockerfile.split('\n').filter(line => /^COPY (?!--from=)/.test(line))
    .flatMap(line => line.split(/\s+/).slice(1, -1))
  assert.deepEqual(read('Dockerfile.dockerignore').split('\n'), ['**', ...sources.map(file => '!' + file)])
  assert(sources.includes('apps/server/self-host.ts') && sources.includes('apps/package-lock.json'))
  assert.match(dockerfile, /\nUSER node\n/)
  const manifests = new Set([
    'LICENSE', 'apps/package.json', 'apps/package-lock.json', 'apps/tsconfig.json',
    'apps/web/package.json', 'apps/web/index.html', 'apps/server/package.json',
    'apps/desktop/package.json', 'apps/desktop/data-copy.mjs', 'packages/package.json'
  ])
  for (const file of sources) {
    assert(manifests.has(file) ||
      /^apps\/(?:server|shared|worker|web\/src)\/[\w-]+\.(?:tsx?|css)$/.test(file) ||
      /^packages\/(?:contracts|storage)\/[\w-]+\.ts$/.test(file) ||
      /^src\/(?:knowledge|publishing|migration|markdown)\/[\w-]+\.mjs$/.test(file), file)
  }
  const configs = ['Dockerfile', 'Dockerfile.dockerignore', 'compose.yaml', 'compose.notes.yaml', 'compose.restore.yaml', 'searxng.yml']
  for (const file of [...sources, ...configs.map(file => join(packaging, file))]) {
    const src = join(root, file), dest = join(dir, file)
    assert(lstatSync(src).isFile() && src === realpathSync(src), '拒绝打包异常路径 ' + file)
    mkdirSync(dirname(dest), {recursive:true})
    copyFileSync(src, dest)
  }
}

async function freePort() {
  const server = createServer()
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const {port} = server.address()
  await new Promise(ok => server.close(ok))
  return String(port)
}

export function docker(args, cwd, settings = {}) {
  const env = {...process.env}
  for (const key of Object.keys(env)) if (/^(STUDY_|COMPOSE_)/i.test(key)) delete env[key]
  Object.assign(env, {COMPOSE_DISABLE_ENV_FILE:'1'}, settings)
  return execFileSync('docker', args, {
    cwd, env, encoding:'utf8', stdio:['ignore','pipe','inherit'], timeout:600_000,
    windowsHide:true, maxBuffer:8 * 1024 * 1024
  }).trim()
}

export async function smoke(dir, search, candidate) {
  const project = 'study-smoke-' + randomBytes(10).toString('hex')
  const password = randomBytes(32).toString('hex')
  const notes = join(dir, 'notes'), file = join(dir, 'owner')
  mkdirSync(notes)
  writeFileSync(join(notes, 'test.md'), '# 临时挂载\n')
  writeFileSync(file, password + '\n', {flag:'wx'})
  // mkdtemp keeps the parent private. Both bind mounts must be readable by container uid 1000.
  chmodSync(file, 0o444)
  chmodSync(notes, 0o755)
  chmodSync(join(notes, 'test.md'), 0o644)
  const env = {
    STUDY_OWNER_FILE:file, STUDY_NOTES_DIR:notes,
    STUDY_SEARXNG_URL:search ? 'http://searxng:8080' : ''
  }
  const configDir = candidate?.directory ?? join(dir, 'context', packaging)
  function compose(mount, ...args) {
    const restored = mount === 'restored'
    const name = restored ? project + '-restore' : project
    const files = mount ? ['-f', restored ? 'compose.restore.yaml' : 'compose.notes.yaml'] : []
    const profile = search ? ['--profile', 'search'] : []
    return docker(['compose', '-p', name, '-f', 'compose.yaml', ...files, ...profile, ...args], configDir, env)
  }

  compose(false, 'version')
  let origin
  async function start(mount, previous) {
    compose(mount, 'up', '-d', '--wait', '--wait-timeout', '60', '--no-build', '--force-recreate',
      ...(!previous && search ? ['searxng'] : []), 'study')
    const id = compose(mount, 'ps', '-q', 'study')
    assert(id && id !== previous)
    if (candidate) {
      const current = docker(['container', 'inspect', '--format', '{{.Image}}', id], configDir)
      assert.equal(current, candidate.imageId, '容器使用的镜像与候选不一致。')
    }
    const address = compose(mount, 'port', 'study', '4382')
    assert.equal(address, '127.0.0.1:' + env.STUDY_HOST_PORT)
    origin = 'http://' + address
    assert.equal(compose(mount, 'exec', '-T', 'study', 'id', '-u'), '1000')
    for (let i=0; i<40; i++) {
      const response = await fetch(origin + '/', {redirect:'error', signal:AbortSignal.timeout(1000)}).catch(()=>null)
      if (response?.ok && (await response.text()).includes('Study System')) return id
      await wait(250)
    }
    throw Error('容器页面未就绪。')
  }

  async function login(device) {
    const api = origin + '/api/v1'
    const response = await fetch(api + '/handshake', {redirect:'error', signal:AbortSignal.timeout(5000)})
    assert(response.ok)
    const {protocol, mode, instance, authenticated} = await response.json()
    assert.equal(protocol, 1)
    assert.equal(mode, 'server')
    assert.equal(authenticated, false)
    const headers = {Origin:origin, 'X-Study-Client':'1', 'X-Study-Instance':instance}
    const signed = await fetch(api + '/sessions', {
      method:'POST', headers:{...headers, 'Content-Type':'application/json'},
      body:JSON.stringify({device, password}), redirect:'error', signal:AbortSignal.timeout(8000)
    })
    assert.equal(signed.status, 200, '所有者登录失败')
    const cookie = signed.headers.get('set-cookie')?.split(';')[0]
    assert(cookie)
    return async (path, body, status) => {
      const write = body !== undefined
      const res = await fetch(api + path, {
        redirect:'error', signal:AbortSignal.timeout(5000), method:write ? 'POST' : 'GET',
        headers:{...headers, Cookie:cookie, ...(write ? {'Content-Type':'application/json','Idempotency-Key':randomUUID()} : {})},
        body:JSON.stringify(body)
      })
      if (status) assert([status].flat().includes(res.status), path + ' HTTP ' + res.status)
      else assert(res.ok, path + ' HTTP ' + res.status)
      return res.json()
    }
  }

  try {
    if (!candidate) compose(false, 'build', 'study')
    env.STUDY_HOST_PORT = await freePort()
    const first = await start(true)
    if (search) {
      // The real JSON route rejects a missing query with 400. Disabled formats return 403.
      compose(true, 'exec', '-T', 'study', 'node', '-e', `
        for (let i=0; i<30; i++) {
          const res = await fetch('http://searxng:8080/search?format=json', {
            redirect:'error', signal:AbortSignal.timeout(2000)
          }).catch(()=>null)
          if (res?.status === 400 && (await res.json()).error === 'No query') process.exit(0)
          await new Promise(ok=>setTimeout(ok,1000))
        }
        throw Error('SearXNG JSON 未就绪')
      `)
    }
    const phone = await login('手机')
    const managed = (await phone('/providers')).find(provider => provider.managed && provider.kind === 'searxng')
    assert.equal(managed?.endpoint, search ? 'http://searxng:8080/search' : undefined)
    const [grant] = (await phone('/capabilities')).mounts
    const linked = await phone('/libraries', {kind:'connected', name:'挂载测试', mountId:grant.id})
    const path = '/libraries/' + linked.id + '/notes'
    const [external] = await phone(path)
    assert.equal(external.path, 'test.md')
    const denied = await phone('/libraries/' + linked.id + '/access', {access:'write'}, 403)
    assert.equal(denied.code, 'WRITE_UNAVAILABLE')

    const library = await phone('/libraries', {kind:'managed', name:'容器重建'})
    const note = await phone('/libraries/' + library.id + '/notes', {name:'测试', text:'# 容器重建\n'})
    const job = await phone('/jobs', {kind:'demo', libraryId:library.id})
    const jobPath = '/jobs/' + job.id
    let running = await phone(jobPath)
    for (let i=0; i<60 && !running.step; i++) {
      await wait(250)
      running = await phone(jobPath)
    }
    assert(running.step > 0 && running.step < running.total)
    const paused = await phone(jobPath + '/actions', {action:'pause', version:running.version})
    assert.equal(paused.status, 'paused')

    const second = await start(false, first)
    assert.equal((await phone(path, undefined, 403)).code, 'MOUNT_MISSING')
    const desktop = await login('电脑')
    assert.deepEqual(await desktop('/notes/' + note.id), note)
    assert.deepEqual(await desktop(jobPath), paused)
    assert.equal((await desktop('/sessions')).length, 2)
    const third = await start(true, second)
    assert.deepEqual(await desktop(path), [external])
    assert.equal((await phone('/notes/' + external.id)).text, '# 临时挂载\n')
    const passed = await candidate?.journey(phone, desktop)
    const results = await Promise.all([phone, desktop].map(client =>
      client(jobPath + '/actions', {action:'resume', version:paused.version}, [200,409])))
    assert.equal(results.filter(reply => reply.code === 'STALE_JOB').length, 1)
    assert.equal(results.filter(reply => reply.id === paused.id).length, 1)
    let resumed = await desktop(jobPath)
    for (let i=0; i<60 && resumed.step === paused.step; i++) {
      await wait(250)
      resumed = await desktop(jobPath)
    }
    assert(resumed.step > paused.step)
    console.log('两次重建后保留设备登录、原笔记和任务版本。两端同时继续只执行一次，挂载只读、卸载与重挂检查通过。')
    if (search) console.log('SearXNG 内网服务支持 JSON，未提交搜索词。')
    if (candidate?.restore) {
      compose(true, 'stop', 'study')
      const volume = project + '-backup'
      docker(['volume','create',volume],configDir)
      try {
        const copy = (mount, action, ...paths) => compose(mount, 'run', '--rm', '--no-deps', '-T',
          '-v', volume + ':/backup' + (action === 'backup' ? '' : ':ro'), 'study',
          'node', 'apps/desktop/data-copy.mjs', action, ...paths)
        copy(false, 'backup', '/data', '/backup/prior')
        copy(false, 'verify', '/backup/prior')
        copy('restored', 'restore', '/backup/prior', '/data/recovered')
        await start('restored', third)
        await phone('/sessions', undefined, 401)
        const restored = await login('恢复检查')
        assert.deepEqual(await restored('/notes/' + note.id), note)
        assert(!(await restored('/libraries')).some(item => item.id === linked.id))
        assert((await restored(jobPath)).step >= resumed.step)
        console.log('离线备份、校验和新卷恢复通过，笔记与进度可读，旧设备和外接授权已失效。')
      } finally {
        compose('restored', 'down', '--volumes')
        docker(['volume','rm',volume],configDir)
      }
    }
    return passed
  } finally {
    // Only the random project above owns these volumes and the local application image.
    compose(false, 'down', '--volumes', ...(candidate ? [] : ['--rmi', 'local']))
  }
}

if (import.meta.main) {
  const dir = mkdtempSync(join(tmpdir(), 'study-server-'))
  try {
    // Keep the temporary credential and the sample notes outside the build context.
    stage(join(dir, 'context'))
    const [option, extra] = process.argv.slice(2)
    if (extra !== undefined || ![undefined,'--check','--search'].includes(option))
      throw Error('仅支持 --check、--search 或无参数。')
    if (option === '--check') console.log('Docker 构建白名单和隔离副本检查通过，未启动容器。')
    else await smoke(dir, option === '--search')
  } finally {
    rmSync(dir, {recursive:true, force:true, maxRetries:3})
  }
}
