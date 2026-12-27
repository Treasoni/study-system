import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { startApp } from '../../apps/server/app.ts'
import { api, type Capabilities } from '../../packages/contracts/index.ts'
import type { DeviceSession, Handshake } from '../../packages/contracts/session.ts'

function fixture(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'study devices ')))
  const dataDir = join(root, 'data')
  const mount = join(root, 'notes')
  const ownerFile = join(root, 'owner')
  const password = randomUUID()
  fs.writeFileSync(ownerFile, password + '\r\n')
  let app: Awaited<ReturnType<typeof startApp>> | undefined
  const close = async () => { await app?.close(); app = undefined }
  t.after(async () => {
    await close()
    fs.rmSync(root, {recursive:true, force:true})
  })
  async function start(origin = 'http://127.0.0.1:0') {
    await close()
    app = await startApp({dataDir, mounts:[mount], server:{origin, ownerFile}})
    assert.equal(app.launch, '')
    const url = app.origin
    async function send(path:string, status:number, cookie = '', body?:object | 'DELETE', extra = {}) {
      const method = body === 'DELETE' ? 'DELETE' : body ? 'POST' : 'GET'
      const res = await fetch(url + api + path, {
        method, headers: {cookie, 'x-study-client':'1', origin:url, 'Idempotency-Key':randomUUID(),
          ...(method === 'POST' ? {'Content-Type':'application/json'} : {}), ...extra},
        body: method === 'POST' ? JSON.stringify(body) : undefined
      })
      assert.equal(res.status, status, path)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      return res
    }
    async function read<T>(path:string, cookie='') {
      return await (await send(path, 200, cookie)).json() as T
    }
    async function login(device:string, existing = '') {
      const response = await send('/sessions', 200, existing, {password, device})
      const header = response.headers.get('set-cookie')!
      assert.match(header, /HttpOnly; SameSite=Strict; Max-Age=2592000/)
      assert.deepEqual(await response.json(), {protocol:1})
      return header.split(';')[0]
    }
    return {url, send, read, login}
  }
  return {start, close, ownerFile, password, mount, dataDir}
}

test('owner service validates the public origin and file before accepting logins', async t => {
  const {start, ownerFile} = fixture(t)
  for (const address of ['http://study.example','https://user@study.example','https://study.example/docs']) {
    await assert.rejects(start(address), /对外访问地址/)
  }
  for (const value of ['short',' '.repeat(24),randomUUID()+'\nother']) {
    fs.writeFileSync(ownerFile, value)
    await assert.rejects(start(), /所有者密码/)
  }
  fs.unlinkSync(ownerFile)
  await assert.rejects(start(), /所有者密码/)
})

test('public handshake and health reveal no libraries, login needs trusted origin, protocol and password', async t => {
  const {start, password} = fixture(t)
  const {url, read, send} = await start()
  const info = await read<Handshake>('/handshake')
  assert.deepEqual(info, {instance:info.instance, mode:'server', protocol:1, authenticated:false})
  assert.deepEqual(await (await fetch(url+'/health')).json(), {ok:true})
  await send('/sessions', 401)
  await send('/capabilities', 401)
  await send('/sessions', 422, '', {token:''})
  const payload = {password, device:'我的电脑'}
  await send('/sessions', 403, '', payload, {origin:'https://foreign.example'})
  await send('/sessions', 403, '', payload, {origin:''})
  await send('/sessions', 426, '', payload, {'x-study-client':'9'})
  await send('/sessions', 409, '', payload, {'x-study-instance':randomUUID()})
  await send('/sessions', 422, '', {...payload, device:'   '})
  for (let i=0; i<5; i++) {
    const wrong = await send('/sessions', 401, '', {...payload,password:randomUUID()})
    assert.equal(wrong.headers.get('set-cookie'), null)
  }
  await send('/sessions', 429, '', payload)
})

test('HTTPS reverse proxy requires the configured Host even when forwarding headers are present', async t => {
  const {start,password} = fixture(t)
  const origin = 'https://study.example'
  const {url} = await start(origin)
  function viaProxy(host:string) {
    return new Promise<{status:number, cookie?:string}>((resolve,reject) => {
      const req = request(url + api + '/sessions', {
        method:'POST', headers: {host, origin, 'x-forwarded-host':'study.example', 'x-forwarded-proto':'https',
          'content-type':'application/json', 'x-study-client':'1'}
      }, res => {
        res.resume()
        resolve({status:res.statusCode!,cookie:res.headers['set-cookie']?.[0]})
      })
      req.on('error',reject)
      req.end(JSON.stringify({password,device:'电脑'}))
    })
  }
  assert.equal((await viaProxy('foreign.example')).status,403)
  const {status,cookie} = await viaProxy('study.example')
  assert.equal(status,200)
  assert.match(cookie!, /^__Host-study_.*; Secure; Path=\/; HttpOnly; SameSite=Strict/)
})

test('two devices survive restart, revocation ends an open event stream and logout clears this device', async t => {
  const {start,close,dataDir,password} = fixture(t)
  const first = await start()
  const phone = await first.login('手机')
  const original = await first.login('电脑')
  const desktop = await first.login('新电脑',original)
  await first.send('/sessions',401,original)
  await close()
  const stored = fs.readFileSync(join(dataDir,'app.sqlite'))
  for (const secret of [password, phone.split('=')[1], desktop.split('=')[1]])
    assert.ok(!stored.includes(secret))

  const {send,read,url} = await start()
  assert.equal((await read<Handshake>('/handshake',phone)).authenticated,true)
  const devices = await read<DeviceSession[]>('/sessions',desktop)
  assert.deepEqual(devices.map(d => [d.device,d.current]), [['新电脑',true],['手机',false]])
  assert.deepEqual(Object.keys(devices[0]).sort(), ['createdAt','current','device','expiresAt','id'])
  const lib = await (await send('/libraries',201,phone,{name:'测试',kind:'managed'})).json() as {id:string}
  const job = await (await send('/jobs',202,phone,{libraryId:lib.id,kind:'demo'})).json() as {id:string}
  const stream = await fetch(url+api+'/jobs/'+job.id+'/events',{headers:{cookie:phone},signal:AbortSignal.timeout(5000)})
  assert.equal(stream.status,200)
  await send('/sessions/'+devices[1].id,200,desktop,'DELETE')
  await send('/libraries',401,phone)
  await stream.text()
  await send('/libraries',200,desktop)
  const logout = await send('/sessions/current',200,desktop,'DELETE')
  assert.match(logout.headers.get('set-cookie')!, /Max-Age=0/)
  await send('/sessions',401,desktop)
})

test('expired and password-rotated sessions do not regain access after restart', async t => {
  const {start, close, ownerFile, dataDir, password} = fixture(t)
  const app = await start()
  const old = await app.login('已过期')
  const live = await app.login('当前')
  await close()
  const db = new DatabaseSync(join(dataDir,'app.sqlite'))
  db.prepare('UPDATE device_sessions SET expiresAt=0 WHERE device=?').run('已过期')
  db.close()
  const second = await start()
  await second.send('/sessions',401,old)
  await second.send('/sessions',200,live)
  fs.writeFileSync(ownerFile,randomUUID())
  const changed = await start()
  await changed.send('/sessions',401,live)
  fs.writeFileSync(ownerFile,password)
  await (await start()).send('/sessions',401,live)
})

test('reconnecting a missing mount refreshes capabilities without reviving a stale grant', async t => {
  const {start,mount} = fixture(t)
  const {read,login,send} = await start()
  const cookie = await login('手机')
  const caps = () => read<Capabilities>('/capabilities',cookie)
  assert.equal((await caps()).unavailableMounts,1)
  fs.mkdirSync(mount)
  const grant = (await caps()).mounts[0]
  assert.deepEqual((await caps()).mounts,[grant])
  fs.renameSync(mount,mount+'-offline')
  fs.mkdirSync(mount)
  await send('/libraries',403,cookie,{name:'测试',kind:'connected',mountId:grant.id})
  assert.notEqual((await caps()).mounts[0].id,grant.id)
})
