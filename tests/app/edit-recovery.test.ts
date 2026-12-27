import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startApp } from '../../apps/server/app.ts'
import type { CredentialStore } from '../../apps/server/connections.ts'
import type { Services } from '../../apps/server/providers.ts'
import { api, type Capabilities, type Entry, type Library, type Note } from '../../packages/contracts/index.ts'
import type { EditAction, EditTask } from '../../packages/contracts/editing.ts'
import type { PreferenceAction, PreferenceInfo } from '../../packages/contracts/preferences.ts'
import type { Provider } from '../../packages/contracts/research.ts'
import type { LibraryRecords } from '../../packages/contracts/writing.ts'

const excerpt = '结论要做对照。\n\n准备好相机。'
const original = '# 保留标题\n\n' + excerpt + '\n\n选区外的排错经历。'
type Input = { mode:string, blocks:{id:number, text:string}[], preferences:{style:string} }
type Call = { signal:AbortSignal, endpoint:string, input:Input, finish:(advice:string)=>void }
type Action = Omit<EditAction,'version'>

function fixture(t: TestContext, credential?: CredentialStore) {
  const tmp = fs.mkdtempDisposableSync(join(tmpdir(), 'study-edit-api-'))
  const dataDir = join(tmp.path, '应用')
  const mount = join(tmp.path, '本库')
  const file = join(mount, '课程.md')
  fs.mkdirSync(mount)
  fs.writeFileSync(file, original)
  const calls:Call[] = []
  const services:Services = {
    async search() { assert.fail('unexpected search') },
    async page() { assert.fail('unexpected fetch') },
    // Deliberately ignore abort and deliver late. The application must fence
    // off old results even if a provider cannot stop or cancel a billed call.
    async generate({endpoint}, _key, _system, prompt, signal) {
      const input:Input = JSON.parse(prompt)
      const order = input.blocks.map(b => b.id)
      return new Promise(resolve => calls.push({
        endpoint, input, signal,
        finish: advice => resolve({ text: JSON.stringify({order, advice}), tokens: 7 })
      }))
    }
  }
  let server:Awaited<ReturnType<typeof startApp>>|undefined
  t.after(async () => {
    try { await server?.close() }
    finally { tmp.remove() }
  })

  async function open(child?:{origin:string,launch:string}) {
    await server?.close()
    const {origin, launch} = child ?? (server = await startApp({dataDir, mounts:[mount], services, credential, port:0}))
    const headers = { origin, 'x-study-client':'1', 'Content-Type':'application/json' }
    const login = await fetch(origin+api+'/sessions',{ method:'POST', headers, body:JSON.stringify({token:launch}) })
    assert.equal(login.status,200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    await login.json()
    async function request<T>(path:string, body?:unknown, status=200, key:string=randomUUID()):Promise<T> {
      const result = await fetch(origin+api+path, {
        method: body ? 'POST' : 'GET',
        headers:{...headers,cookie,'Idempotency-Key':key}, body:JSON.stringify(body)
      })
      const data = await result.json()
      assert.equal(result.status,status,path+' '+result.status+' '+(data.code??''))
      return data as T
    }
    async function connect() {
      const {mounts} = await request<Capabilities>('/capabilities')
      const lib = await request<Library>('/libraries',{name:'本库',kind:'connected',mountId:mounts[0].id},201)
      const [entry] = await request<Entry[]>('/libraries/'+lib.id+'/notes')
      return request<Note>('/notes/'+entry.id)
    }
    async function model(port=11434) {
      const endpoint = 'http://127.0.0.1:'+port+'/v1/chat/completions'
      return request<Provider>('/providers',{kind:'local',model:'edit-test',endpoint,key:credential?randomUUID():undefined})
    }
    async function preference(note:Note, operation:PreferenceAction) {
      const path = '/libraries/'+note.libraryId+'/preferences'
      const {revision} = await request<PreferenceInfo>(path)
      return request<PreferenceInfo>(path,{revision,operation})
    }
    const start = (note:Note) => request<EditTask>('/edits',{
      noteId:note.id,noteVersion:note.version,mode:'organize',
      range:{from:original.indexOf(excerpt), to:original.indexOf(excerpt)+excerpt.length}
    },201)
    const get = (task:EditTask) => request<EditTask>('/edits/'+task.id)
    const act = (task:EditTask, action:Action, key?:string) =>
      request<EditTask>('/edits/'+task.id+'/actions',{version:task.version,...action},200,key)
    const denied = async(task:EditTask, action:Action, code:string, status=409) => {
      const error = await request<{code:string}>('/edits/'+task.id+'/actions',{version:task.version,...action},status)
      assert.equal(error.code,code)
    }
    async function wait(task:EditTask, ready=(state:EditTask)=>state.status!=='running') {
      for (let i=0; i<150; i++) {
        const state = await get(task)
        if (ready(state)) return state
        await delay(10)
      }
      assert.fail('timed out waiting for edit task')
    }
    return {request,connect,model,preference,start,get,act,denied,wait}
  }
  return {open,file,calls,dataDir}
}

const consent = (task:EditTask, provider:Provider):Action => ({
  action:'generate', model:'local', modelConfigId:provider.configId,
  shareWithModel:true, expectedPreferences:task.preferences.values
})

test('stopping an edit keeps the existing draft and ignores results arriving after another call or cancellation',async t=>{
  const {open,file,calls} = fixture(t)
  const {connect,model,start,act,get,denied,wait} = await open()
  const task = await start(await connect())
  assert.notEqual(task.draft, original)
  const generate = consent(task,await model())
  const first = await wait(await act(task,generate),s=>s.calls===1)
  const stopped = await act(first,{action:'stop'})
  assert.equal(calls[0].signal.aborted,true)
  assert.equal(stopped.draft,task.draft)
  assert.equal(stopped.status,'preview')
  await denied(first,{action:'stop'},'STALE_EDIT')
  const second = await wait(await act(stopped,generate),s=>s.calls===2)
  calls[0].finish('已停止的回复')
  assert.deepEqual(await get(task),second)
  calls[1].finish('新回复')
  const preview = await wait(second)
  assert.equal(preview.status,'preview')
  assert.equal(preview.advice,'新回复')
  assert.equal(preview.tokens,7)
  const third = await wait(await act(preview,generate),s=>s.calls===3)
  const cancelled = await act(third,{action:'cancel',confirm:true})
  assert.equal(cancelled.status,'cancelled')
  assert.equal(calls[2].signal.aborted,true)
  calls[2].finish('已取消的回复')
  assert.deepEqual(await get(task),cancelled)
  await denied(cancelled,generate,'STALE_EDIT')
  assert.equal(fs.readFileSync(file,'utf8'),original)
})

test('service restart preserves the review snapshot and usage without replaying a previously authorized call',async t=>{
  const {open,file,calls} = fixture(t)
  const first = await open()
  const task = await first.start(await first.connect())
  const generate = consent(task,await first.model())
  const key = randomUUID()
  await first.wait(await first.act(task,generate,key),s=>s.calls===1)
  assert.deepEqual(calls[0].input.blocks.map(b=>b.text),excerpt.split('\n\n'))
  const next = await open()
  assert.ok(calls[0].signal.aborted)
  const interrupted = await next.get(task)
  assert.equal(interrupted.status,'blocked')
  assert.equal(interrupted.errorCode,'INTERRUPTED')
  assert.equal(interrupted.calls,1)
  assert.equal(interrupted.draft,task.draft)
  assert.deepEqual(await next.act(task,generate,key),interrupted)
  await next.denied(interrupted,{...generate,shareWithModel:false},'CONFIRM_REQUIRED',403)
  calls[0].finish('来自重启前的旧回复')
  assert.deepEqual(await next.get(task),interrupted)
  assert.equal(calls.length,1)
  await next.wait(await next.act(interrupted,generate),s=>s.calls===2)
  calls[1].finish('已再次授权')
  const complete = await next.wait(task)
  assert.equal(complete.advice,'已再次授权')
  const reopened = await open()
  assert.deepEqual(await reopened.get(task),complete)
  assert.equal(calls.length,2)
  assert.equal(fs.readFileSync(file,'utf8'),original)
})

test('changing a model endpoint before or during an edit cannot redirect consent or apply the outdated reply',async t=>{
  const {open,calls} = fixture(t)
  const {connect,model,start,act,denied,wait} = await open()
  const task = await start(await connect())
  const old = consent(task,await model())
  const current = await model(11435)
  await denied(task,old,'PROVIDER_CHANGED')
  assert.equal(calls.length,0)
  const run = await wait(await act(task,consent(task,current)),s=>s.calls===1)
  assert.equal(calls[0].endpoint,current.endpoint)
  await model(11436)
  calls[0].finish('不应显示')
  const stopped = await wait(run)
  assert.equal(stopped.errorCode,'PROVIDER_CHANGED')
  assert.equal(stopped.advice,undefined)
  assert.equal(stopped.draft,task.draft)
  assert.equal(calls.length,1)
})

test('retiring a rule while credentials are pending requires new consent before sending any excerpts',async t=>{
  let release!:()=>void
  const pending = new Promise<void>(resolve=>{release=resolve})
  let payload = ''
  let opening = false
  const {open,calls} = fixture(t, async (op,value)=>{
    if (op==='seal') { payload=value; return 'mock' }
    opening=true
    await pending
    return payload
  })
  const {connect,model,preference,start,act,get,denied,wait} = await open()
  const note = await connect()
  const {rules} = await preference(note,{action:'save',scope:'library',choices:{style:'formal'}})
  const task = await start(note)
  const provider = await model()
  const previous = consent(task,provider)
  assert.equal(task.preferences.values.style,'formal')
  const run = await act(task,previous)
  assert.equal(opening,true)
  await preference(note,{action:'delete',id:rules[0].id})
  release()
  const blocked = await wait(run)
  assert.equal(blocked.errorCode,'STALE_PREFERENCES')
  assert.equal(blocked.calls,0)
  assert.equal(blocked.preferences.values.style,'plain')
  await denied(blocked,previous,'STALE_PREFERENCES')
  assert.equal(calls.length,0)
  const refreshed = await get(task)
  await wait(await act(refreshed,consent(refreshed,provider)),s=>s.calls===1)
  assert.equal(calls[0].input.preferences.style,'plain')
  calls[0].finish('采用当前写法')
  assert.equal((await wait(task)).advice,'采用当前写法')
})

test('disconnect and cleanup use the current edit count, revoke access and never remove source files or unselected groups',async t=>{
  const {open,calls,file} = fixture(t)
  const {connect,model,start,act,wait,request,preference} = await open()
  const note = await connect()
  const path = '/libraries/'+note.libraryId
  const impact = () => request<LibraryRecords>(path+'/impact')
  await preference(note,{action:'save',scope:'library',choices:{opening:'theory'}})
  const before = await impact()
  const task = await start(note)
  assert.equal((await impact()).edits,1)
  await request(path+'/access',{access:'disconnect',revision:before.revision},409)
  const run = await wait(await act(task,consent(task,await model())),s=>s.calls===1)
  const active = await impact()
  assert.ok(active.running)
  const clear = {confirm:true,groups:['edits'],revision:active.revision}
  await request(path+'/access',{access:'disconnect',revision:active.revision},409)
  await request(path+'/clear-records',clear,409)
  await act(run,{action:'stop'})
  calls[0].finish('已停止')
  const stopped = await impact()
  assert.equal(stopped.running,false)
  await request(path+'/access',{access:'disconnect',revision:stopped.revision})
  await request('/edits/'+task.id,undefined,404)
  await request('/edits?noteId='+note.id,undefined,404)
  const retained = () => request<LibraryRecords[]>('/retained')
  const [old] = await retained()
  assert.equal(old.edits,1)
  assert.doesNotMatch(JSON.stringify(old),/个人批注|课程\.md|排错经历|结论要做对照/)
  await request(path+'/clear-records',{...clear,revision:stopped.revision},409)
  await request(path+'/clear-records',{...clear,confirm:false,revision:old.revision},422)
  const newNote = await connect()
  assert.notEqual(newNote.libraryId,note.libraryId)
  assert.deepEqual(await request('/edits?noteId='+newNote.id),[])
  const fresh = await start(newNote)
  const after = await request<LibraryRecords>(path+'/clear-records',{...clear,revision:old.revision})
  assert.equal(after.edits,0)
  assert.equal(after.rules,1)
  assert.deepEqual((await retained()).map(row=>row.id),[old.id])
  await request(path+'/clear-records',{...clear,revision:after.revision,groups:['preferences']})
  assert.deepEqual(await retained(),[])
  assert.deepEqual(await request('/edits/'+fresh.id),fresh)
  assert.equal(fs.readFileSync(file,'utf8'),original)
})

// Bypass normal shutdown so that the database really contains a running
// edit at startup. The child uses the production HTTP transport on loopback.
test('an abrupt service exit after sending the model request keeps the old draft and does not charge again',async t=>{
  const {dataDir,open,calls} = fixture(t)
  const child = fork(new URL('./jobs-app.ts',import.meta.url),[dataDir],{execArgv:[]})
  const exited = once(child,'exit')
  const model = createServer()
  try {
    model.listen(0,'127.0.0.1')
    const [access] = await Promise.race([
      once(child,'message',{signal:AbortSignal.timeout(10000)}),
      exited.then(()=>assert.fail('edit service failed to start'))
    ])
    const address = model.address()
    assert.ok(address && typeof address !== 'string')
    const running = await open(access)
    const lib = await running.request<Library>('/libraries',{kind:'managed',name:'中断测试'},201)
    const path = '/libraries/'+lib.id+'/notes'
    const note = await running.request<Note>(path,{name:'示例稿件',text:original},201)
    const task = await running.start(note)
    const token = randomUUID()
    const action = consent(task,await running.model(address.port))
    const incoming = once(model,'request',{signal:AbortSignal.timeout(10000)})
    await running.act(task,action,token)
    const [request] = await incoming
    let body = ''
    for await (const chunk of request) body += chunk
    assert.match(body,/准备好相机/)
    assert.doesNotMatch(body,/选区外|示例稿件/)
    child.kill('SIGKILL')
    await exited
    const next = await open()
    const recovered = await next.get(task)
    assert.equal(recovered.errorCode,'INTERRUPTED')
    assert.equal(recovered.calls,1)
    assert.equal(recovered.status,'blocked')
    assert.equal(recovered.draft,task.draft)
    assert.deepEqual(await next.act(task,action,token),recovered)
    assert.equal(calls.length,0)
    assert.deepEqual(await next.request('/notes/'+note.id),note)
  } finally {
    if (child.exitCode===null && child.signalCode===null) child.kill('SIGKILL')
    await exited
    model.close()
    model.closeAllConnections()
  }
})
