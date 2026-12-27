import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { startApp } from '../../apps/server/app.ts'
import { api, type Capabilities, type Entry, type Library, type Note, type Revision } from '../../packages/contracts/index.ts'
import type { EditTask } from '../../packages/contracts/editing.ts'
import type { ManageTask } from '../../packages/contracts/management.ts'

const original = '#   记录\r\n\r\n保留原文。\r\n'

async function fixture(t:TestContext) {
  const temp = fs.mkdtempDisposableSync(join(tmpdir(),'study-crash-'))
  const root = temp.path, dir = join(root,'notes')
  fs.mkdirSync(dir)
  const read = (file:string) => fs.readFileSync(join(dir,file),'utf8')
  for (const file of ['target.md','second.md','third.md'])
    fs.writeFileSync(join(dir,file),file === 'target.md' ? original : file + '\n')
  let app:Awaited<ReturnType<typeof startApp>>
  t.after(async()=>{try { await app?.close() } finally { temp.remove() }})
  let cookie = ''
  async function request<T>(path:string,body?:unknown,status=200,key:string=randomUUID()):Promise<T> {
    const {origin} = app
    const r = await fetch(origin + api + path, {
      method:body?'POST':'GET',body:JSON.stringify(body),signal:AbortSignal.timeout(5000),
      headers:{origin,cookie,'x-study-client':'1','content-type':'application/json','idempotency-key':key}
    })
    assert.equal(r.status,status,path)
    if (path==='/sessions') cookie=r.headers.get('set-cookie')!.split(';')[0]
    return await r.json() as T
  }
  async function open() {
    app = await startApp({dataDir:join(root,'data'),mounts:[dir]})
    await request('/sessions',{token:app.launch})
  }
  async function interrupt(point:'before'|'after'|'batch',route:string,action:object) {
    await app.close()
    const key=randomUUID()
    const result=spawnSync(process.execPath,[join(import.meta.dirname,'crash-fixture.ts')],{
      input:JSON.stringify({root,point,route,key,action}),encoding:'utf8',timeout:15000,windowsHide:true
    })
    if (result.error) throw result.error
    assert.equal(result.stdout,point,result.stderr)
    if (process.platform==='win32') assert.equal(result.status,87)
    else assert.equal(result.signal,'SIGKILL')
    await open()
    return key
  }
  await open()
  const {mounts} = await request<Capabilities>('/capabilities')
  const {id} = await request<Library>('/libraries',{kind:'connected',mountId:mounts[0].id,name:'测试',writable:true},201)
  const entries = await request<Entry[]>('/libraries/'+id+'/notes')
  const noteId = (path:string) => entries.find(e=>e.path===path)!.id
  return {request,read,interrupt,noteId,libraryId:id}
}

for (const point of ['before','after'] as const) {
  test('hard stop ' + point + ' replacement preserves the preview and backup without replaying approval',async t=>{
    const {request,read,interrupt,noteId} = await fixture(t)
    const id = noteId('target.md'), note = '/notes/'+id
    const source = await request<Note>(note)
    const edit = await request<EditTask>('/edits',{mode:'beautify',noteId:id,noteVersion:source.version,
      range:{from:0,to:original.length}},201)
    assert.notEqual(edit.draft,original)
    const path = '/edits/'+edit.id, action = {action:'save',version:edit.version,confirm:true}
    const key = await interrupt(point,path+'/actions',action)
    const expected = point==='before' ? original : edit.draft
    assert.equal(read('target.md'),expected)
    assert.equal((await request<Note>(note)).text,expected)
    assert.deepEqual(await request(path),edit)
    const history = await request<Revision[]>(note+'/history')
    assert.equal(history.length,1)
    assert.equal(history[0].version,source.version)
    assert.deepEqual(await request(note+'/history/'+history[0].id),{text:original})
    const refusal = await request<{code:string}>(path+'/actions',action,409,key)
    assert.equal(refusal.code,'WRITE_INTERRUPTED')
    assert.equal(read('target.md'),expected)
    assert.deepEqual(await request(note+'/history'),history)
    assert.deepEqual(await request(path),edit)
  })
}

test('hard stop before batch receipt keeps prior work and only resumes untouched items',async t=>{
  const {request,read,interrupt,noteId,libraryId} = await fixture(t)
  const sources = ['target.md','second.md','third.md']
  const items = sources.map((path,i)=>({noteId:noteId(path),name:'copy'+i}))
  const plan = await request<ManageTask>('/management',{libraryId,mode:'import',items},201)
  assert.deepEqual(plan.rows.map(r=>r.status),['ready','ready','ready'])
  const path = '/management/'+plan.id, route=path+'/actions'
  const action={action:'start',confirm:true,version:plan.version,ids:plan.rows.map(r=>r.id)}
  const key=await interrupt('batch',route,action)
  const paused=await request<ManageTask>(path)
  assert.equal(paused.status,'paused')
  assert.deepEqual(paused.rows.map(r=>r.status),['done','uncertain','ready'])
  assert.ok(paused.rows[0].receipt)
  assert.equal(paused.rows[1].receipt,undefined)
  assert.deepEqual(paused.rows.map(r=>r.draft),plan.rows.map(r=>r.draft))
  assert.equal(read(paused.rows[1].target),paused.rows[1].draft)
  assert.throws(()=>read(paused.rows[2].target),{code:'ENOENT'})
  assert.deepEqual(await request(route,action,200,key),paused)
  await request(route,{action:'retry',version:paused.version,confirm:true},409)
  let result=await request<ManageTask>(route,{action:'resume',version:paused.version,confirm:true})
  for(let i=0;i<100 && result.status==='running';i++) {
    await wait(50)
    result=await request(path)
  }
  assert.equal(result.status,'partial')
  assert.deepEqual(result.rows.map(r=>r.status),['done','uncertain','done'])
  assert.deepEqual(result.rows.map(r=>r.attempts),[1,1,1])
  assert.deepEqual(result.rows.slice(0,2),paused.rows.slice(0,2))
  await request(route,{action:'retry',version:result.version,confirm:true},409)
  assert.deepEqual(await request(path),result)
  for (const row of result.rows) assert.equal(read(row.target),row.draft)
  assert.deepEqual(sources.map(read),[original,'second.md\n','third.md\n'])
})
