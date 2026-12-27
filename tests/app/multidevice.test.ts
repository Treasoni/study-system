import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startApp } from '../../apps/server/app.ts'
import type { Services } from '../../apps/server/providers.ts'
import { api, type Capabilities, type Entry, type Library, type Note } from '../../packages/contracts/index.ts'
import type { Activity } from '../../packages/contracts/activity.ts'
import type { EditTask } from '../../packages/contracts/editing.ts'
import type { ManageTask } from '../../packages/contracts/management.ts'
import type { Provider, Research } from '../../packages/contracts/research.ts'
import type { LibraryRecords, Writing } from '../../packages/contracts/writing.ts'

type Failure = {code:string, message:string}
const original = '# 课程\n\n只保存在原文中的段落。'
const selected = '固定相机后拍摄同一静物，比较轮廓。'

async function fixture(t:TestContext, generate:Services['generate']=async()=>assert.fail('unexpected model call')) {
  const temp = fs.mkdtempDisposableSync(join(tmpdir(),'study-devices-'))
  const root = fs.realpathSync(temp.path)
  const ownerFile = join(root,'owner')
  const mount = join(root,'讲义')
  const dataDir = join(root,'app')
  const password = randomUUID()
  const services:Services = {
    generate, async search(){ assert.fail('unexpected search') }, async page(){ assert.fail('unexpected page') }
  }
  let app:Awaited<ReturnType<typeof startApp>>
  t.after(async()=>{
    try { await app?.close() }
    finally { temp.remove() }
  })
  fs.writeFileSync(ownerFile,password)
  fs.mkdirSync(mount)
  fs.writeFileSync(join(mount,'课程.md'),original)
  async function restart(mounts = [mount]) {
    await app?.close()
    app = await startApp({dataDir, mounts, services, server:{origin:'http://127.0.0.1:0',ownerFile}})
  }
  await restart()
  async function login(device:string) {
    const {origin} = app
    const headers = {origin,'x-study-client':'1','content-type':'application/json'}
    const response = await fetch(origin+api+'/sessions',{method:'POST',headers,body:JSON.stringify({password,device})})
    assert.equal(response.status,200)
    const cookie = response.headers.get('set-cookie')!.split(';')[0]
    await response.json()
    return async function request<T>(path:string,body?:object,expected:number|number[]=200,key:string=randomUUID()) {
      const {origin} = app
      const result = await fetch(origin+api+path,{
        method:body?'POST':'GET',body:JSON.stringify(body),headers:{...headers,origin,cookie,'idempotency-key':key}
      })
      const data = await result.json()
      assert.ok([expected].flat().includes(result.status),path+' '+result.status+' '+(data.code ?? ''))
      return data as T
    }
  }
  const phone = await login('手机')
  const pc = await login('电脑')
  async function connect() {
    const {mounts} = await phone<Capabilities>('/capabilities')
    return phone<Library>('/libraries',{kind:'connected',mountId:mounts[0].id,name:'外接',writable:true},201)
  }
  return {phone,pc,restart,mount,connect}
}

async function waitFor<T>(get:()=>Promise<T>, done:(value:T)=>boolean) {
  for (let i=0; i<250; i++) {
    const value = await get()
    if (done(value)) return value
    await delay(20)
  }
  assert.fail('task did not reach expected state')
}

test('two authenticated devices resume the same writing version once, and stale approval cannot advance a revised outline', async t=>{
  const calls:string[] = []
  const outline = {titles:['如何拍摄','怎样比较'],sample:'比较两张照片中的静物轮廓。'.repeat(28)+'[S1]'}
  const {phone,pc,restart} = await fixture(t,async(_config,_key,_system,prompt,signal)=>{
    const {step,currentTitle} = JSON.parse(prompt)
    calls.push(step)
    if (calls.length===1)
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
    const reply = step==='outline' ? outline : {title:currentTitle,text:'固定相机后比较静物的轮廓。[S1]'}
    return {text:JSON.stringify(reply),tokens:6}
  })
  const libraryId = (await phone<Library>('/libraries',{kind:'managed',name:'摄影'},201)).id
  const profile = await phone<Provider>('/providers',{
    kind:'local',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'fixture'
  })
  const study = await phone<Research>('/research',{
    libraryId,goal:'摄影练习',mode:'selected',allowWeb:false,shareWithModel:false,timeoutMs:5000,maxCalls:1,
    materials:[{kind:'text',name:'课堂笔记',text:selected}]
  },202)
  const results = await waitFor(()=>pc<Research>('/research/'+study.id),r=>r.status==='completed')
  const draft = await phone<Writing>('/writing',{libraryId,researchId:results.id,researchVersion:results.version},201)
  const path = '/writing/'+draft.id
  const actions = path+'/actions'
  const activity = '/libraries/'+libraryId+'/activity'
  await phone(actions,{version:draft.version,action:'start',model:'local',modelConfigId:profile.configId,shareWithModel:true,
    overrides:{reviewMode:'manual'},expectedPreferences:{...draft.preferences.values,reviewMode:'manual'}})
  const running = await waitFor(()=>pc<Writing>(path),w=>w.calls===1 && calls.length===1)
  const paused = await pc<Writing>(actions,{version:running.version,action:'pause'})
  await restart()
  const summaries = await phone<Activity[]>(activity)
  assert.deepEqual(summaries.map(a=>a.kind).sort(),['research','writing'])
  assert.equal(summaries.find(a=>a.kind==='writing')!.item.version,paused.version)
  assert.ok(!JSON.stringify(summaries).includes(selected))

  const resume = {action:'resume',version:paused.version}
  const keys = [randomUUID(),randomUUID()]
  const answers = await Promise.all([phone,pc].map((client,i)=>
    client<Writing|Failure>(actions,resume,[200,409],keys[i])))
  assert.deepEqual(answers.map(a=>'code' in a?a.code:'ok').sort(),['STALE_WRITING','ok'])
  const review = await waitFor(()=>phone<Writing>(path),w=>w.status==='review')
  const winningKey = keys[answers.findIndex(a=>!('code' in a))]
  assert.equal((await pc<Writing>(actions,resume,200,winningKey)).version,review.version)
  assert.equal(review.calls,2)
  assert.deepEqual(calls,['outline','outline'])

  const revised = await pc<Writing>(actions,{action:'correct',version:review.version,
    outline:{...outline,titles:['怎样固定相机','怎样比较']}})
  const stale = await phone<Failure>(actions,{action:'approve',version:review.version,confirm:true},409)
  assert.equal(stale.code,'STALE_WRITING')
  assert.deepEqual(await phone(path),revised)
  assert.equal(calls.length,2)
  await phone(actions,{action:'approve',version:revised.version,confirm:true})
  const chapter = await waitFor(()=>pc<Writing>(path),w=>w.status==='review')
  assert.equal(chapter.chapters[0].title,'怎样固定相机')
  assert.deepEqual(calls,['outline','outline','chapter'])
})

test('mount disappearance, replacement and permission loss block both devices until the original volume is restored', async t=>{
  const {phone,pc,mount,connect,restart} = await fixture(t)
  const {id} = await connect()
  const base = '/libraries/'+id
  const [entry] = await pc<Entry[]>(base+'/notes')
  const note = '/notes/'+entry.id
  const draft = {name:'新稿',text:'正文'}
  await restart([])
  assert.equal((await phone<Failure>(note,undefined,403)).code,'MOUNT_MISSING')
  await restart()
  fs.renameSync(mount,mount+'-offline')
  assert.equal((await pc<Failure>(base+'/activity',undefined,403)).code,'MOUNT_CHANGED')
  fs.mkdirSync(mount)
  fs.writeFileSync(join(mount,'课程.md'),'另一个目录')
  assert.equal((await phone<Failure>(note,undefined,403)).code,'MOUNT_CHANGED')
  assert.equal((await pc<Failure>(base+'/notes',draft,403)).code,'MOUNT_CHANGED')
  assert.deepEqual(fs.readdirSync(mount),['课程.md'])
  fs.renameSync(mount,mount+'-replacement')
  fs.renameSync(mount+'-offline',mount)
  assert.equal((await pc<Note>(note)).text,original)

  // Windows and root-run CI cannot reliably remove permissions with chmod.
  let denied = fs.constants.W_OK
  const access = fs.accessSync
  const mock = process.getuid?.() ? undefined : t.mock.method(fs,'accessSync',(path:fs.PathLike,mode=0)=>{
    if(path===mount && (mode & denied)) throw Error('permission denied')
    access(path,mode)
  })
  try {
    if (!mock) fs.chmodSync(mount,0o500)
    assert.equal((await phone<Failure>(base+'/notes',draft,403)).code,'WRITE_UNAVAILABLE')
    assert.equal((await pc<Note>(note)).text,original)
    denied = fs.constants.R_OK
    if (!mock) fs.chmodSync(mount,0o000)
    assert.equal((await pc<Failure>(base+'/notes',undefined,403)).code,'MOUNT_DENIED')
  } finally {
    if (mock) mock.mock.restore()
    else fs.chmodSync(mount,0o700)
  }
  assert.deepEqual(fs.readdirSync(mount),['课程.md'])
  const created = await phone<Note>(base+'/notes',draft,201)
  assert.equal((await pc<Note>('/notes/'+created.id)).text,draft.text)
  assert.equal((await phone<Note>(note)).text,original)
})

test('activity summaries exclude note contents and hide cross-library imports when the source is disconnected',async t=>{
  const {phone,pc,connect} = await fixture(t)
  const source = await connect()
  const target = await pc<Library>('/libraries',{kind:'managed',name:'目标'},201)
  const from = '/libraries/'+source.id
  const to = '/libraries/'+target.id
  const [entry] = await pc<Entry[]>(from+'/notes')
  const note = await phone<Note>('/notes/'+entry.id)
  const edit = await pc<EditTask>('/edits',{mode:'beautify',noteId:note.id,noteVersion:note.version,
    range:{from:0,to:note.text.length}},201)
  const batch = await pc<ManageTask>('/management',{mode:'import',libraryId:target.id,
    sourceLibraryId:source.id,items:[{noteId:entry.id}]},201)
  const sourceFeed = await phone<Activity[]>(from+'/activity')
  const targetFeed = await phone<Activity[]>(to+'/activity')
  assert.deepEqual(sourceFeed.map(a=>[a.kind,a.item.id]),[['editing',edit.id]])
  assert.deepEqual(targetFeed.map(a=>[a.kind,a.item.id]),[['management',batch.id]])
  assert.doesNotMatch(JSON.stringify([sourceFeed,targetFeed]),/只保存在原文中的段落/)
  const impact = await pc<LibraryRecords>(from+'/impact')
  await pc(from+'/access',{access:'disconnect',revision:impact.revision})
  assert.deepEqual(await phone(to+'/activity'),[])
  await phone(from+'/activity',undefined,404)
  await phone('/management/'+batch.id,undefined,404)
  await phone('/edits/'+edit.id,undefined,404)
})
