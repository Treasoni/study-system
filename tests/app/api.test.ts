import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import type { Writing, LibraryRecords } from '../../packages/contracts/writing.ts'
import type { PreferenceInfo } from '../../packages/contracts/preferences.ts'
import type { Research } from '../../packages/contracts/research.ts'
import { startApp } from '../../apps/server/app.ts'
import { api, type Capabilities, type Entry, type Library, type Note, type Revision } from '../../packages/contracts/index.ts'

function fixture(t: TestContext) {
  const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'study api ')))
  const dataDir = join(base, '应用')
  const mount = join(base, '外部库')
  fs.mkdirSync(mount)
  fs.mkdirSync(dataDir)
  const options = { dataDir, port: 0, mounts: [mount] }
  const servers = new Set<Awaited<ReturnType<typeof startApp>>>()
  t.after(async () => {
    for (const server of servers) await server.close()
    fs.rmSync(base, { recursive: true, force: true })
  })

  async function start() {
    const server = await startApp(options)
    servers.add(server)
    const { origin, launch } = server
    let cookie = ''
    async function send(path: string, method = 'GET', body?: unknown, headers: Record<string,string> = {}) {
      const req = {
        cookie, origin, 'x-study-client': '1', 'Idempotency-Key': randomUUID(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers
      }
      return fetch(origin + api + path, { method, headers: req, body: JSON.stringify(body) })
    }
    async function login() {
      const response = await send('/sessions', 'POST', { token: launch })
      assert.equal(response.status, 200)
      const value = response.headers.get('set-cookie')!
      assert.match(value, /HttpOnly/i)
      assert.match(value, /SameSite=Strict/i)
      cookie = value.split(';')[0]
      return cookie
    }
    async function request<T>(status: number, ...args: Parameters<typeof send>): Promise<T> {
      const response = await send(...args)
      const result = await response.json()
      assert.equal(response.status, status, JSON.stringify(result))
      return result as T
    }
    async function close() {
      await server.close()
      servers.delete(server)
    }
    return { login, request, send, launch, close, origin }
  }
  return { start, mount, dataDir }
}

test('HTTP scopes sessions to one instance, requires origin and client version, consumes launch once and revokes on logout', async t => {
  const { start } = fixture(t)
  const { request, send, launch, login, origin } = await start()
  await request(401, '/libraries')
  await request(401, '/sessions', 'POST', { token: 'wrong' })
  await request(403, '/sessions', 'POST', { token: launch }, { origin: 'https://invalid.example' })
  await request(403, '/sessions', 'POST', { token: launch }, { 'x-study-client': '2' })
  assert.equal((await fetch(origin + api + '/sessions', { method: 'POST' })).status, 403)
  const cookie = await login()
  await request(401, '/sessions', 'POST', { token: launch })
  const capabilities = await request<Capabilities>(200, '/capabilities')
  assert.equal(capabilities.protocol, 1)
  assert.equal(capabilities.desktop, false)
  const other = await fixture(t).start()
  await other.request(401, '/libraries', 'GET', undefined, { cookie })
  assert.equal((await send('/libraries')).headers.get('cache-control'), 'no-store')
  await request(200, '/sessions/current', 'DELETE')
  await request(401, '/libraries')
})

test('HTTP idempotency, isolated same-name notes, ETag, history and durable storage', async t => {
  const { start } = fixture(t)
  const { request, send, login, close } = await start()
  const cookie = await login()
  const key = { 'Idempotency-Key': randomUUID() }
  const firstBody = { name: '个人', kind: 'managed' }
  const first = await request<Library>(201, '/libraries', 'POST', firstBody, key)
  assert.deepEqual(await request(201, '/libraries', 'POST', firstBody, key), first)
  const secondBody = { name: '学习', kind: 'managed' }
  await request(409, '/libraries', 'POST', secondBody, key)
  const second = await request<Library>(201, '/libraries', 'POST', secondBody)
  assert.deepEqual(await request(200, '/libraries'), [first, second])
  const path = '/libraries/' + first.id + '/notes'
  const body = { name: '练习' }
  const noteKey = { 'Idempotency-Key': randomUUID() }
  const note = await request<Note>(201, path, 'POST', body, noteKey)
  const other = await request<Note>(201, '/libraries/' + second.id + '/notes', 'POST', body)
  assert.deepEqual(await request(201, path, 'POST', body, noteKey), note)
  await request(409, path, 'POST', body)
  const url = '/notes/' + note.id
  const tag = '"' + note.version + '"'
  assert.equal((await send(url)).headers.get('etag'), tag)
  const updated = { text: '写入新内容' }
  await request(428, url, 'PUT', updated)
  const headers = { 'If-Match': tag, 'Idempotency-Key': randomUUID() }
  const saved = await request<Note>(200, url, 'PUT', updated, headers)
  assert.deepEqual(await request(200, url, 'PUT', updated, headers), saved)
  assert.notEqual(saved.version, note.version)
  assert.equal(saved.text, updated.text)
  await request(409, url, 'PUT', { text: '新的内容' }, headers)
  await request(412, url, 'PUT', { text: '过期编辑' }, { 'If-Match': tag })
  assert.deepEqual(await request(200, '/notes/' + other.id), other)
  const history = await request<Revision[]>(200, url + '/history')
  assert.equal(history.length, 1)
  assert.deepEqual(await request(200, url + '/history/' + history[0].id), { text: note.text })
  await request(404, '/notes/' + other.id + '/history/' + history[0].id)
  await close()
  const again = await start()
  await again.request(401, '/libraries', 'GET', undefined, { cookie })
  await again.login()
  assert.deepEqual(await again.request(200, url), saved)
  assert.deepEqual(await again.request(200, url + '/history'), history)
})

test('HTTP mounts expose only server-issued identifiers, enforce write permissions and detect external edits', async t => {
  const { start, mount } = fixture(t)
  const image = Buffer.from([1, 2, 3, 4])
  fs.writeFileSync(join(mount, '图.png'), image)
  fs.writeFileSync(join(mount, '讲义.pdf'), 'example')
  fs.writeFileSync(join(mount, '实验.md'), '![[图.png]]')
  const { request, login, send } = await start()
  await login()
  const capabilities = await request<Capabilities>(200, '/capabilities')
  assert.equal(capabilities.mounts.length, 1)
  assert.deepEqual(Object.keys(capabilities.mounts[0]).sort(), ['id','name'])
  const body = { name: '笔记', kind: 'connected', writable: true }
  await request(422, '/libraries', 'POST', { ...body, root: mount })
  await request(403, '/libraries', 'POST', { ...body, mountId: mount })
  const lib = await request<Library>(201, '/libraries', 'POST', { ...body, mountId: capabilities.mounts[0].id })
  assert.ok(!JSON.stringify(lib).includes(mount))
  const path = '/libraries/' + lib.id + '/notes'
  await request(422, path, 'POST', { name: '../越界' })
  const entries = await request<Entry[]>(200, path)
  const imageUrl = '/assets/' + entries.find(e => e.path === '图.png')!.id
  const response = await send(imageUrl)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), image)
  const attachment = await send('/assets/' + entries.find(e => e.path === '讲义.pdf')!.id)
  assert.match(attachment.headers.get('content-disposition')!, /attachment/)
  assert.ok(attachment.headers.get('content-disposition')!.endsWith(encodeURIComponent('讲义.pdf')))
  const url = '/notes/' + entries.find(e => e.kind === 'note')!.id
  const note = await request<Note>(200, url)
  const file = join(mount, '实验.md')
  fs.appendFileSync(file, '\n外部批注')
  await request(412, url, 'PUT', { text: '替换' }, { 'If-Match': '"' + note.version + '"' })
  assert.equal(fs.readFileSync(file, 'utf8'), note.text + '\n外部批注')
  await request(200, '/sessions/current', 'DELETE')
  await request(401, imageUrl)
})

test('HTTP mounted folders are read-only by default', async t => {
  const { start, mount } = fixture(t)
  const { request, login } = await start()
  await login()
  const { mounts } = await request<Capabilities>(200, '/capabilities')
  const lib = await request<Library>(201, '/libraries', 'POST', { kind: 'connected', name: '笔记', mountId: mounts[0].id })
  assert.equal(lib.writable, false)
  await request(403, '/libraries/' + lib.id + '/notes', 'POST', { name: '测试' })
  assert.deepEqual(fs.readdirSync(mount), [])
  const access = '/libraries/' + lib.id + '/access'
  await request(200, access, 'POST', {access:'write'})
  const note = await request<Note>(201, '/libraries/' + lib.id + '/notes', 'POST', {name:'测试'})
  await request(200, '/recent', 'POST', {libraryId:lib.id, noteId:note.id})
  assert.deepEqual(await request(200, '/recent'), [{libraryId:lib.id,noteId:note.id}])
  await request(200, access, 'POST', {access:'read'})
  await request(403, '/notes/'+note.id, 'PUT', {text:'不写入'}, {'If-Match':'"'+note.version+'"'})
  await request(200, access, 'POST', {access:'disconnect'})
  assert.deepEqual(await request(200, '/recent'), [])
  await request(404, '/notes/'+note.id)
  assert.equal(fs.readFileSync(join(mount,'测试.md'),'utf8'), note.text)
})

test('database permits only one service and refuses unknown future schema versions without modifying the database', async t => {
  const { start, dataDir } = fixture(t)
  const first = await start()
  await assert.rejects(start(), /已经打开|locked/)
  await first.close()
  const file = join(dataDir, 'app.sqlite')
  const db = new DatabaseSync(file)
  db.exec('PRAGMA user_version = 10000')
  db.close()
  const before = fs.readFileSync(file)
  await assert.rejects(start(), /版本不兼容/)
  assert.deepEqual(fs.readFileSync(file), before)
})

test('a library with only suggestions enabled stays visible for confirmed cleanup after disconnect',async t=>{
  const {start}=fixture(t)
  const {login,request}=await start()
  await login()
  const {mounts}=await request<Capabilities>(200,'/capabilities')
  const lib=await request<Library>(201,'/libraries','POST',{kind:'connected',name:'练习',mountId:mounts[0].id})
  const path='/libraries/'+lib.id
  const {revision}=await request<PreferenceInfo>(200,path+'/preferences')
  await request(200,path+'/preferences','POST',{revision,operation:{action:'learn',enabled:true}})
  const impact=await request<LibraryRecords>(200,path+'/impact')
  assert.equal(impact.learning,true)
  assert.equal(impact.muted+impact.candidates+impact.rules+impact.research+impact.drafts,0)
  await request(409,path+'/access','POST',{access:'disconnect'})
  await request(200,path+'/access','POST',{access:'disconnect',revision:impact.revision})
  const [retained]=await request<LibraryRecords[]>(200,'/retained')
  assert.equal(retained.id,lib.id)
  assert.equal(retained.learning,true)
  await request(200,path+'/clear-records','POST',{groups:['preferences'],revision:retained.revision,confirm:true})
  assert.deepEqual(await request(200,'/retained'),[])
})

test('disconnect checks the current impact and allows separate cleanup without reauthorizing an old library',async t=>{
  const {start,mount}=fixture(t)
  const {login,request,send}=await start()
  await login()
  const {mounts}=await request<Capabilities>(200,'/capabilities')
  const link={kind:'connected',name:'摄影',mountId:mounts[0].id}
  const lib=await request<Library>(201,'/libraries','POST',link)
  const path='/libraries/'+lib.id
  const before=await request<LibraryRecords>(200,path+'/impact')
  const config=await request<PreferenceInfo>(200,path+'/preferences')
  await request(200,path+'/preferences','POST',{revision:config.revision,operation:{
    action:'save',scope:'library',choices:{opening:'theory'}
  }})
  const input={libraryId:lib.id,goal:'摄影实验',mode:'selected',maxCalls:1,timeoutMs:5000,
    allowWeb:false,shareWithModel:false,readingOrder:true,
    materials:[{kind:'text',name:'讲义',text:'未公开的临时样例'}]}
  await request(422,'/research','POST',{...input,allowWeb:true})
  let record=await request<Research>(202,'/research','POST',input)
  for (let i=0;i<100 && record.status==='running';i++) {
    await new Promise(resolve=>setTimeout(resolve,10))
    record=await request<Research>(200,'/research/'+record.id)
  }
  assert.equal(record.status,'completed')
  const w=await request<Writing>(201,'/writing','POST',{
    libraryId:lib.id,researchId:record.id,researchVersion:record.version
  })
  const endpoint='/writing/'+w.id
  await request(403,endpoint+'/actions','POST',{action:'save',version:w.version,name:'试写',confirm:true})
  assert.deepEqual(fs.readdirSync(mount),[])
  const download=endpoint+'/markdown?version='+w.version
  const file=await send(download)
  assert.match(file.headers.get('content-disposition')!,/^attachment;/)
  assert.equal(await file.text(),w.markdown)
  await request(409,endpoint+'/markdown?version=0')
  await request(409,path+'/access','POST',{access:'disconnect',revision:before.revision})
  await request(409,path+'/access','POST',{access:'disconnect'})
  const impact=await request<LibraryRecords>(200,path+'/impact')
  assert.equal(impact.drafts,1)
  assert.equal(impact.rules,1)
  assert.equal(impact.research,1)
  await request(200,path+'/access','POST',{access:'disconnect',revision:impact.revision})
  await request(404,download)
  await request(404,endpoint)
  await request(404,path+'/impact')
  const [retained]=await request<LibraryRecords[]>(200,'/retained')
  assert.ok(retained.revokedAt)
  assert.doesNotMatch(JSON.stringify(retained),/未公开|讲义|摄影实验|theory/)
  const next=await request<Library>(201,'/libraries','POST',link)
  assert.notEqual(next.id,lib.id)
  assert.deepEqual(await request(200,'/writing?libraryId='+next.id),[])
  assert.deepEqual((await request<PreferenceInfo>(200,'/libraries/'+next.id+'/preferences')).rules,[])
  const clear={groups:['writing'],confirm:true,revision:retained.revision}
  await request(422,path+'/clear-records','POST',{...clear,confirm:false})
  const rest=await request<LibraryRecords>(200,path+'/clear-records','POST',clear)
  assert.equal(rest.drafts,0)
  assert.equal(rest.research,1)
  assert.equal(rest.rules,1)
  await request(409,path+'/clear-records','POST',clear)
  await request(200,path+'/clear-records','POST',{...clear,groups:['research','preferences'],revision:rest.revision})
  assert.deepEqual(await request(200,'/retained'),[])
  assert.deepEqual(fs.readdirSync(mount),[])
})
