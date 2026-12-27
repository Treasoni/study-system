import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startApp } from '../../apps/server/app.ts'
import { editPrompt, parseAdvice } from '../../apps/server/edit-advice.ts'
import { analyze, applyPlan } from '../../apps/server/edit-engine.ts'
import { defaults } from '../../packages/contracts/preferences.ts'
import type { Services } from '../../apps/server/providers.ts'
import { api, type Capabilities, type Library, type Note, type Revision } from '../../packages/contracts/index.ts'
import type { EditTask, EditAction, EditMode } from '../../packages/contracts/editing.ts'
import type { Provider, Research } from '../../packages/contracts/research.ts'
import { diffContext, lineDiff } from '../../apps/web/src/edit-diff.ts'

const old='初次安装使用 \x60demo init\x60。'
const latest='初次安装使用 \x60demo setup\x60。'
const personal='我第一次安装失败，后来检查了环境变量。'
const plain='准备一个空目录。'
const order=[old,plain,personal].join('\r\n\r\n')
const original=['---','tags: [私有]','---','#   课程记录','',order,'','![截图](图一.png)','![[图二.png]]','',
  '~~~shell','do-not-send','~~~','','提示：保留原文。',''].join('\r\n')
const from=original.indexOf(old)
const part={from,to:from+order.length}
const full={from:0,to:original.length}
const material='版本 2.1 的说明记录了 demo setup 命令。'

function updateTask(source:string) {
  const original='实验温室每隔三十分钟记录一次湿度。'
  const range={from:0,to:original.length}
  return {mode:'update',original,range,instruction:'依据 S3 核实间隔，版本号写 2.1。',
    ...analyze(original,range,'update'),preferences:{values:defaults},
    sources:[{id:'S3',text:source,title:'不发送的私有标题',version:'不发送的文件哈希',kind:'material'}]} as EditTask
}

test('model updates use the selected evidence and retain version spelling even in numeric JSON',()=>{
  const task=updateTask('观测规范 2.10 版规定：实验温室每隔十五分钟记录一次湿度。')
  const {system,prompt}=editPrompt(task)
  assert.doesNotMatch(system+prompt,/不发送的/)
  const raw='{"updates":[{"id":"1","status":"change","reason":"规范调整间隔","after":"实验温室每隔十五分钟记录一次湿度。","sourceIds":["[S3]"],"version":2.10}]}'
  const {plan}=parseAdvice(task,raw)
  const [update]=plan.updates!
  assert.equal(update.version,'2.10')
  assert.deepEqual(update.sourceIds,['S3'])
  assert.equal(update.before,task.original)
  assert.equal(applyPlan(task.original,task.range,'update',plan,task.sources),'实验温室每隔十五分钟记录一次湿度。')
})

test('only cited evidence can support model version claims and no model reply can authorize a write',()=>{
  const task=updateTask('使用规范 2.10 版。')
  task.sources.push({...task.sources[0],id:'S4',text:'修订说明 2.1 版。'})
  const row={id:1,status:'keep',reason:'已对照规范',sourceIds:['S3'],version:'2.10'}
  const parse=(patch:object)=>parseAdvice(task,JSON.stringify({updates:[{...row,...patch}]}))
  assert.equal(parse({}).plan.updates![0].status,'keep')
  for (const patch of [{version:'2.1'},{version:'2'},{version:'不发送的文件哈希'},{version:''},{version:'。'},{confirm:true},
    {sourceIds:['S9']},{sourceIds:['[S3]','S3']},{id:'01'},{enabled:true},{after:'改写原稿'}]) {
    assert.throws(()=>parse(patch),{code:'INVALID_ADVICE'})
  }
  task.sources[0].publishedAt='2026-05-03'
  assert.equal(parse({version:'2026-05-03'}).plan.updates![0].version,'2026-05-03')
  task.sources[0].text='使用 v2.10。'
  assert.equal(parse({}).plan.updates![0].version,'2.10')
  task.sources[0].text='使用规范第 2 版，每隔 15 分钟记录一次湿度。'
  assert.equal(parse({version:'2'}).plan.updates![0].version,'2')
  for (const version of ['15','湿度','使用规范']) assert.throws(()=>parse({version}),{code:'INVALID_ADVICE'})
  const noVersion=updateTask('实验温室每隔十五分钟记录一次湿度。')
  assert.doesNotMatch(editPrompt(noVersion).system,/"version":/)
  assert.throws(()=>parseAdvice(noVersion,JSON.stringify({updates:[{...row,version:'2.1'}]})),{code:'INVALID_ADVICE'})
  const result=parseAdvice(noVersion,'{"updates":[{"id":1,"status":"uncertain","reason":"材料未标明适用日期。"}]}')
  assert.equal(applyPlan(noVersion.original,noVersion.range,'update',result.plan,noVersion.sources),noVersion.original)
})

function fixture(t:TestContext,writable=true) {
  const temp=mkdtempDisposableSync(join(tmpdir(),'study-edit-'))
  const dataDir=join(temp.path,'数据')
  const mount=join(temp.path,'样例')
  const file=join(mount,'安装.md')
  mkdirSync(mount)
  writeFileSync(file,original)
  for(const name of ['图一.png','图二.png']) writeFileSync(join(mount,name),'image bytes')
  const prompts:string[]=[]
  const services:Services={
    async generate(_c,_k,_s,prompt) {
      prompts.push(prompt)
      const blocks=JSON.parse(prompt).blocks as {id:number,text:string}[]
      const updates=blocks.map(({id,text})=>text===old?
        {id,status:'change',after:latest,sourceIds:['S1'],reason:'官方改名',version:'2.1'}:
        {id,status:'uncertain',reason:'没有说明该项'})
      return {text:JSON.stringify({updates}),tokens:23}
    },
    async search(){assert.fail('no web')},
    async page(){assert.fail('no fetch')}
  }
  let server:Awaited<ReturnType<typeof startApp>>|undefined
  t.after(async()=>{try {await server?.close()} finally {temp.remove()}})
  async function open() {
    await server?.close()
    server=await startApp({dataDir,mounts:[mount],services})
    const {origin,launch}=server
    const headers={origin,'x-study-client':'1','content-type':'application/json'}
    const login=await fetch(origin+api+'/sessions',{method:'POST',headers,body:JSON.stringify({token:launch})})
    const cookie=login.headers.get('set-cookie')!.split(';')[0]
    await login.json()
    const send=(path:string,body?:unknown,key:string=randomUUID())=>fetch(origin+api+path,{method:body?'POST':'GET',
      headers:{...headers,cookie,'idempotency-key':key},body:JSON.stringify(body)})
    async function request<T>(path:string,body?:unknown,status=200,key?:string):Promise<T> {
      const response=await send(path,body,key)
      const data=await response.json()
      assert.equal(response.status,status,path+' '+response.status+' '+(data.code??''))
      return data as T
    }
    const caps=await request<Capabilities>('/capabilities')
    const lib=(await request<Library[]>('/libraries'))[0] ?? await request<Library>('/libraries',{
      name:'安装库',kind:'connected',mountId:caps.mounts[0].id,writable
    },201)
    const list=await request<Note[]>('/libraries/'+lib.id+'/notes')
    const note=await request<Note>('/notes/'+list.find(n=>n.path==='安装.md')!.id)
    const create=(mode:EditMode,range=full,key?:string)=>request<EditTask>('/edits',{
      mode,range,noteId:note.id,noteVersion:note.version
    },201,key)
    const act=(w:EditTask,d:Omit<EditAction,'version'>,status=200,key?:string)=>
      request<EditTask>('/edits/'+w.id+'/actions',{...d,version:w.version},status,key)
    const get=(id:string)=>request<EditTask>('/edits/'+id)
    const history=()=>request<Revision[]>('/notes/'+note.id+'/history')
    async function research(libraryId=lib.id) {
      let r=await request<Research>('/research',{libraryId,goal:'核对安装步骤',mode:'selected',allowWeb:false,shareWithModel:false,
        materials:[{kind:'text',name:'来源标题',text:material+'\n\n不能发送的另一段。'}],readingOrder:true,maxCalls:1,timeoutMs:5000},202)
      while(r.status==='running'){await delay(10);r=await request<Research>('/research/'+r.id)}
      assert.equal(r.sourceCount,2)
      return {action:'evidence' as const,researchId:r.id,researchVersion:r.version,sourceIds:['S1']}
    }
    async function wait(w:EditTask) {
      for(let i=0;i<200 && w.status==='running';i++){await delay(10);w=await get(w.id)}
      assert.notEqual(w.status,'running')
      return w
    }
    return {send,request,create,act,get,wait,note,history,research,lib}
  }
  return {open,file,mount,services,prompts,dataDir,read:()=>readFileSync(file,'utf8')}
}

test('line diff preserves both files in order and only collapses unchanged context',()=>{
  for(const [a,b] of [['甲\n乙\n甲\n丙','乙\n甲\n丙\n乙'],['','内容'],['a\nb','a\nb\n'],['a\nb\n',''],
    ['x\n'.repeat(1000)+'旧版','x\n'.repeat(1000)+'新版']]) {
    const rows=lineDiff(a,b)
    assert.equal(rows.filter(r=>r.kind!=='add').map(r=>r.text).join('\n'),a)
    assert.equal(rows.filter(r=>r.kind!=='remove').map(r=>r.text).join('\n'),b)
    assert.deepEqual(diffContext(rows).filter(r=>typeof r!=='number'&&r.kind!=='same'),rows.filter(r=>r.kind!=='same'))
  }
})

test('organize one selection, enforce preview version, restart, restore and keep both backups',async t=>{
  const {open,read}=fixture(t)
  const f=await open()
  const key=randomUUID()
  const w=await f.create('organize',part,key)
  assert.deepEqual(await f.create('organize',part,key),w)
  assert.equal(w.assets.length,2)
  assert.ok(w.assets.every(a=>a.status==='verified'))
  assert.ok(w.warnings.some(s=>s.includes('过时')))
  const plan={order:[1,3,2]}
  const adjusted=await f.act(w,{action:'revise',plan})
  assert.equal(adjusted.draft,original.replace(order,[old,personal,plain].join('\r\n\r\n')))
  assert.equal(read(),original)
  await f.act(w,{action:'save',confirm:true},409)
  await f.act(adjusted,{action:'save'},403)
  await f.request('/edits/'+w.id+'/actions',{action:'save',version:adjusted.version,confirm:true,plan},422)
  const save={action:'save',confirm:true} as const
  const req=randomUUID()
  const saved=await f.act(adjusted,save,200,req)
  assert.ok(saved.receipt?.revisionId)
  assert.equal(read(),adjusted.draft)
  assert.deepEqual(await f.act(adjusted,save,200,req),saved)
  await f.request('/libraries',{name:'重复使用请求键',kind:'managed'},409,req)
  assert.equal((await f.history()).length,1)
  const next=await open()
  assert.deepEqual(await next.get(w.id),saved)
  await next.act(saved,{action:'restore',confirm:false},403)
  const restored=await next.act(saved,{action:'restore',confirm:true})
  assert.equal(restored.receipt?.restoredVersion,w.noteVersion)
  assert.equal(read(),original)
  assert.equal((await next.history()).length,2)
  await next.act(restored,{action:'restore',confirm:true},409)
})

test('update checks all editable statements, scoped sources and current style, no other text reaches the model',async t=>{
  const {open,read,prompts}=fixture(t)
  const f=await open()
  const w=await f.create('update',part)
  const model=await f.request<Provider>('/providers',{kind:'local',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'sample'})
  const other=await f.request<Library>('/libraries',{name:'第二个库',kind:'managed'},201)
  await f.act(w,{...await f.research(other.id)},404)
  const source=await f.research()
  await f.act(w,{...source,researchVersion:0},409)
  await f.act(w,{...source,sourceIds:['S500']},422)
  const attached=await f.act(w,{...source})
  const revised=await f.act(attached,{action:'revise',overrides:{style:'formal'},instruction:'核对安装命令。'})
  const start={action:'generate',model:'local',modelConfigId:model.configId,
    expectedPreferences:revised.preferences.values,shareWithModel:true} as const
  await f.act(revised,{...start,shareWithModel:false},403)
  await f.act(revised,{...start,expectedPreferences:w.preferences.values},409)
  assert.equal(prompts.length,0)
  const done=await f.wait(await f.act(revised,start))
  assert.equal(done.status,'preview',done.message)
  assert.equal(done.calls,1)
  assert.equal(done.tokens,23)
  assert.equal(done.draft,original.replace(old,latest))
  assert.deepEqual(done.plan.updates!.map(u=>u.status),['change','uncertain'])
  assert.equal(JSON.parse(prompts[0]).preferences.style,'formal')
  assert.doesNotMatch(prompts[0],/私有|安装库|截图|do-not-send|我的|我第一次|另一段|来源标题|提示：/)
  assert.equal(read(),original)
  const updates=done.plan.updates!
  const skipped=await f.act(done,{action:'revise',plan:{updates:[{...updates[0],enabled:false},updates[1]]}})
  assert.equal(skipped.draft,original)
  await f.act(skipped,{action:'save',confirm:true},422)
  const checked=await f.act(skipped,{action:'revise',plan:done.plan})
  const saved=await f.act(checked,{action:'save',confirm:true})
  assert.equal(read(),done.draft)
  assert.equal(saved.sources.length,1)
})

test('bad model input cannot alter a prior plan or authorize its own write',async t=>{
  const {open,services,read}=fixture(t)
  const f=await open()
  const w=await f.create('organize',part)
  const {configId}=await f.request<Provider>('/providers',{kind:'local',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'sample'})
  const input={action:'generate',model:'local',modelConfigId:configId,expectedPreferences:w.preferences.values,shareWithModel:true} as const
  services.generate=async()=>({text:'{"order":[1,2,3],"advice":"ok","confirm":true}',tokens:null})
  const fail=await f.wait(await f.act(w,input))
  assert.equal(fail.errorCode,'INVALID_ADVICE')
  assert.equal(fail.draft,w.draft)
  assert.equal(read(),original)
  assert.deepEqual(await f.history(),[])
})

test('a failed model update preserves the prior preview and needs fresh consent to retry',async t=>{
  const {open,read,services,prompts}=fixture(t)
  const f=await open()
  const {configId}=await f.request<Provider>('/providers',{kind:'local',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'sample'})
  const task=await f.act(await f.create('update',part),await f.research())
  const input={action:'generate',model:'local',modelConfigId:configId,expectedPreferences:task.preferences.values,shareWithModel:true} as const
  const prior=await f.wait(await f.act(task,input))
  assert.equal(prior.draft,original.replace(old,latest))
  services.generate=async(_c,_k,_s,prompt,_signal,_limit,purpose)=>{
    prompts.push(prompt)
    assert.equal(purpose,'editing')
    return {text:JSON.stringify({updates:[
      {id:1,status:'change',reason:'改动',after:latest,sourceIds:['S1'],version:'9.9'},
      {id:2,status:'uncertain',reason:'无依据'}
    ]}),tokens:42}
  }
  const key=randomUUID()
  const failed=await f.wait(await f.act(prior,input,200,key))
  assert.equal(failed.status,'blocked')
  assert.equal(failed.errorCode,'INVALID_ADVICE')
  assert.match(failed.message,/版本或日期/)
  assert.deepEqual(failed.plan,prior.plan)
  assert.equal(failed.draft,prior.draft)
  assert.equal(failed.tokens,65)
  assert.equal(failed.calls,2)
  assert.deepEqual(await f.act(prior,input,200,key),failed)
  await f.act(failed,{...input,shareWithModel:false},403)
  assert.equal(prompts.length,2)
  assert.equal(read(),original)
  assert.deepEqual(await f.history(),[])
})

test('formatting permits read-only previews, versioned downloads and cancellation without touching disk',async t=>{
  const {open,read}=fixture(t,false)
  const f=await open()
  const item=await f.create('beautify')
  assert.match(item.draft,/# 课程记录/)
  assert.ok(item.draft.includes(old))
  await f.act(item,{action:'save',confirm:true},403)
  await f.act(item,{action:'copy',confirm:true,name:'副本'},403)
  const path='/edits/'+item.id+'/markdown?version='+item.version
  const download=await f.send(path)
  assert.match(download.headers.get('content-disposition')!,/^attachment;/)
  assert.equal(await download.text(),item.draft)
  await f.act(item,{action:'cancel'},403)
  const cancelled=await f.act(item,{action:'cancel',confirm:true})
  await f.request(path,undefined,409)
  await f.act(cancelled,{action:'save',confirm:true},409)
  assert.equal(read(),original)
})

test('changed attachment, stale original and later annotations block overwrite and restore, with separate copy recovery',async t=>{
  const {open,read,mount,file}=fixture(t)
  const f=await open()
  const w=await f.create('beautify')
  const save={action:'save',confirm:true} as const
  writeFileSync(join(mount,'图一.png'),'replacement')
  await f.act(w,save,409)
  assert.equal(read(),original)
  writeFileSync(join(mount,'图一.png'),'image bytes')
  writeFileSync(file,original+'外部批注')
  await f.act(w,save,412)
  const copy=await f.act(w,{action:'copy',name:'保留的副本',confirm:true})
  assert.equal(read(),original+'外部批注')
  assert.equal(readFileSync(join(mount,copy.receipt!.path),'utf8'),w.draft)
  await f.act(copy,{action:'restore',confirm:true},409)
  const next=await open()
  const saved=await next.act(await next.create('beautify'),save)
  const after=read()+'另一条批注'
  writeFileSync(file,after)
  await next.act(saved,{action:'restore',confirm:true},412)
  assert.equal(read(),after)
})

test('a corrupt pre-existing backup prevents writing and leaves the preview recoverable',async t=>{
  const {open,read,dataDir}=fixture(t)
  const f=await open()
  const w=await f.create('beautify')
  const folder=join(dataDir,'libraries',w.libraryId,'work','.study-backups')
  mkdirSync(folder,{recursive:true})
  writeFileSync(join(folder,w.noteVersion+'.md'),'damaged')
  await f.act(w,{action:'save',confirm:true},409)
  assert.equal(read(),original)
  assert.deepEqual(await f.get(w.id),w)
  assert.deepEqual(await f.history(),[])
})
