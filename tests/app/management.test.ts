import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import test, {type TestContext} from 'node:test'
import {setTimeout as wait} from 'node:timers/promises'
import {startApp} from '../../apps/server/app.ts'
import {api,type Capabilities,type Library,type Entry,type Note} from '../../packages/contracts/index.ts'
import type {ManageTask,ManageStart,ManageAction} from '../../packages/contracts/management.ts'
import type {Research} from '../../packages/contracts/research.ts'
import type {EditTask} from '../../packages/contracts/editing.ts'
import type {LibraryRecords} from '../../packages/contracts/writing.ts'

async function fixture(t:TestContext,files:Record<string,string>,writable=true) {
  const temp=fs.mkdtempDisposableSync(join(tmpdir(),'study-management-'))
  const dataDir=join(temp.path,'db'), root=join(temp.path,'课程')
  const put=(path:string,content:string)=>{
    const file=join(root,path)
    fs.mkdirSync(dirname(file),{recursive:true})
    fs.writeFileSync(file,content)
  }
  const read=(path:string)=>fs.readFileSync(join(root,path),'utf8')
  const snapshot=()=>fs.readdirSync(root,{recursive:true,encoding:'utf8'}).sort()
    .map(p=>[p,fs.statSync(join(root,p)).isFile()?read(p):null])
  for(const [file,text] of Object.entries(files)) put(file,text)
  let service:Awaited<ReturnType<typeof startApp>>
  t.after(async()=>{try{await service?.close()}finally{temp.remove()}})
  let cookie=''
  async function request<T>(path:string,body?:unknown,expected=200,key:string=randomUUID()) {
    const {origin}=service
    const response=await fetch(origin+api+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{origin,cookie,'x-study-client':'1','content-type':'application/json','idempotency-key':key}})
    if(path==='/sessions') cookie=response.headers.get('set-cookie')!.split(';')[0]
    const result=await response.json()
    assert.equal(response.status,expected,path+' '+String(result.message??result.code))
    if(path.startsWith('/management')) {
      assert.ok(!JSON.stringify(result).includes(temp.path))
      assert.ok(!JSON.stringify(result).includes('"internal":'))
    }
    return result as T
  }
  async function restart() {
    await service?.close()
    service=await startApp({dataDir,mounts:[root]})
    await request('/sessions',{token:service.launch})
  }
  await restart()
  const {mounts}=await request<Capabilities>('/capabilities')
  const libraryId=(await request<Library>('/libraries',{kind:'connected',mountId:mounts[0].id,name:'课堂',writable},201)).id
  const list=await request<Entry[]>('/libraries/'+libraryId+'/notes')
  const id=(path:string)=>list.find(e=>e.path===path)!.id
  const items=(...paths:string[])=>paths.map(path=>({noteId:id(path)}))
  const preview=(data:Omit<ManageStart,'libraryId'>,key?:string)=>request<ManageTask>('/management',{libraryId,...data},201,key)
  const get=(task:ManageTask)=>request<ManageTask>('/management/'+task.id)
  const act=(task:ManageTask,action:Omit<ManageAction,'version'>,status=200,key?:string)=>
    request<ManageTask>('/management/'+task.id+'/actions',{version:task.version,...action},status,key)
  const start=(task:ManageTask,key?:string)=>act(task,{action:'start',confirm:true,
    ids:task.start.reduce?undefined:task.rows.filter(r=>r.status==='ready').map(r=>r.id)},200,key)
  async function until(task:ManageTask,done=(x:ManageTask)=>x.status!=='running') {
    for(let i=0;i<250 && !done(task);i++){await wait(25);task=await get(task)}
    assert.ok(done(task),'任务未到达预期阶段')
    return task
  }
  return {root,put,read,snapshot,restart,request,libraryId,id,items,preview,get,act,start,until}
}

test('catalog distinguishes same names, resolved links, comments and examples, then repeats without another write',async t=>{
  const page='目录/课程.md'
  const original='# 目录\r\n\r\n[[甲/讲义|原文]]\r\n[[已失效]]\r\n~~~\r\n[[乙/讲义]]\r\n~~~\r\n<!-- [[实验]] -->\r\n'
  const f=await fixture(t,{[page]:original,'甲/讲义.md':'甲','乙/讲义.md':'乙','实验.md':'实验','含 空格(1).md':'测试'})
  const data={mode:'index',indexId:f.id(page),items:f.items('乙/讲义.md','甲/讲义.md','实验.md','含 空格(1).md')} as const
  const first=await f.preview(data)
  const row=first.rows[0]
  assert.deepEqual(row.added,['乙/讲义.md','实验.md','含 空格(1).md'])
  assert.deepEqual(row.broken,['已失效'])
  assert.deepEqual(row.existing,['甲/讲义.md'])
  assert.equal(f.read(page),original)
  await f.act(first,{action:'start',ids:[row.id]},403)
  await f.act(first,{action:'start',confirm:true,ids:[f.id(page)]},422)
  const key=randomUUID()
  const result=await f.until(await f.start(first,key))
  assert.equal(result.status,'completed',result.rows[0].message)
  assert.ok(result.rows[0].receipt?.revisionId)
  assert.equal(f.read(page),row.draft)
  assert.ok(f.read(page).startsWith(original))
  assert.ok(!f.read(page).replaceAll('\r\n','').includes('\n'))
  assert.deepEqual(await f.start(first,key),result)
  const again=await f.preview(data)
  assert.equal(again.rows[0].status,'skipped')
  assert.equal(again.rows[0].existing!.length,4)
  assert.deepEqual(again.rows[0].added,[])
  await f.act(first,{action:'start',ids:[row.id],confirm:true},409)
  const history=await f.request<unknown[]>('/notes/'+data.indexId+'/history')
  assert.equal(history.length,1)
})

test('a changed index target or an unclosed example blocks new links without altering the page',async t=>{
  const f=await fixture(t,{'目录.md':'# 目录','笔记.md':'原文'})
  const data={mode:'index',indexId:f.id('目录.md'),items:f.items('笔记.md')} as const
  const task=await f.preview(data)
  f.put('笔记.md','新内容')
  const failed=await f.until(await f.start(task))
  assert.equal(failed.rows[0].status,'failed')
  assert.equal(f.read('目录.md'),'# 目录')
  f.put('目录.md','~~~md\n未结束的示例')
  assert.equal((await f.preview(data)).rows[0].status,'blocked')
})

test('previews flag collisions, missing images and explicit skips; pause and restart only continue outstanding copies',async t=>{
  const f=await fixture(t,{'甲/课堂.md':'A','乙/课堂.md':'B','课堂.md':'C','失效.md':'![图](找不到.png)','跳过.md':'暂不迁移'})
  const scope=f.items('甲/课堂.md','乙/课堂.md','失效.md','跳过.md')
  const preview=await f.preview({mode:'import',items:[...scope.slice(0,3),{...scope[3],reason:'暂不迁移'}]})
  assert.deepEqual(preview.rows.map(r=>r.status),['blocked','blocked','blocked','skipped'])
  const key=randomUUID()
  const data={mode:'import',items:[{...scope[0],name:'甲讲义'},{...scope[1],name:'乙讲义'},{...scope[3],reason:'暂不迁移'}]} satisfies Omit<ManageStart,'libraryId'>
  const task=await f.preview(data,key)
  assert.deepEqual(await f.preview(data,key),task)
  await f.request('/libraries',{kind:'managed',name:'另一库'},409,key)
  const running=await f.start(task)
  const progress=await f.until(running,s=>s.done===1)
  assert.equal(progress.status,'running')
  const paused=await f.act(running,{action:'pause'})
  assert.equal(paused.status,'paused')
  assert.equal(paused.rows[0].attempts,1)
  await f.restart()
  const resumed=await f.get(paused)
  assert.deepEqual(resumed,paused)
  const done=await f.until(await f.act(resumed,{action:'resume',confirm:true}))
  assert.deepEqual(done.rows.map(r=>r.status),['done','done','skipped'])
  assert.deepEqual(done.rows.map(r=>r.attempts),[1,1,0])
  assert.notEqual(done.rows[0].receipt!.noteId,done.rows[1].receipt!.noteId)
  assert.equal(f.read('甲/课堂.md'),'A')
  assert.equal(f.read('课堂.md'),'C')
  assert.equal(f.read('乙讲义.md'),done.rows[1].draft)
  assert.equal(f.read('甲讲义.md'),done.rows[0].draft)
})

test('a failed copy alone can be retried; confirmed omissions stay skipped and another task cannot borrow an ID', async t=>{
  const f=await fixture(t,{'A.md':'课文 A','B.md':'课文 B','C.md':'课文 C'})
  const data={mode:'import',items:f.items('A.md','B.md','C.md')} as const
  const a=await f.preview(data),b=await f.preview(data)
  await f.act(b,{action:'start',confirm:true,ids:[a.rows[0].id]},422)
  f.put(a.rows[1].target,'保留这篇')
  const result=await f.until(await f.act(a,{action:'start',ids:a.rows.slice(0,2).map(r=>r.id),confirm:true}))
  assert.deepEqual(result.rows.map(r=>r.status),['done','failed','skipped'])
  assert.equal(f.read(a.rows[1].target),'保留这篇')
  fs.renameSync(join(f.root,a.rows[1].target),join(f.root,'外部调整.md'))
  const complete=await f.until(await f.act(result,{action:'retry',confirm:true}))
  assert.equal(complete.status,'completed',complete.rows[1].message)
  assert.deepEqual(complete.rows.map(r=>r.attempts),[1,2,0])
  assert.deepEqual(complete.rows[0].receipt,result.rows[0].receipt)
  assert.equal(complete.rows[1].history!.length,2)
  assert.equal(fs.existsSync(join(f.root,a.rows[2].target)),false)
})

test('review and recovery require separate confirmations bound to the current plan and to the live library',async t=>{
  const f=await fixture(t,{'分组/安装.md':'# 安装\n\n先检查。','分组/补记.md':'注意权限。\r\n','首页.md':'[[补记]]'})
  const original=f.snapshot()
  const task=await f.preview({mode:'merge',goal:'安装需要哪些条件？',reduce:true,
    items:[{noteId:f.id('分组/安装.md'),role:'main'},{noteId:f.id('分组/补记.md'),role:'merge'}]})
  assert.equal(task.rows[0].status,'ready',task.rows[0].message)
  await f.act(task,{action:'start',confirm:true},409)
  await f.act(task,{action:'review'},403)
  const reviewed=await f.act(task,{action:'review',confirm:true})
  assert.deepEqual(reviewed.rows[0].archives,['分组/补记.md'])
  assert.equal(reviewed.rows[0].links!.length,1)
  await f.act(reviewed,{action:'start'},403)
  assert.deepEqual(f.snapshot(),original)
  await f.restart()
  const saved=await f.start(reviewed)
  assert.equal(saved.status,'completed',saved.message)
  assert.ok(!fs.existsSync(join(f.root,'分组/补记.md')))
  assert.ok(saved.rows[0].receipt)
  const after=f.read('首页.md')
  await f.act(saved,{action:'delete',confirm:true},409)
  await f.act(saved,{action:'restore',confirm:true},409)
  const plan=await f.act(saved,{action:'restorePreview'})
  assert.equal(plan.restorePreview!.length,3)
  await f.act(plan,{action:'restore'},403)
  f.put('首页.md',after+'新批注')
  const refused=await f.act(plan,{action:'restore',confirm:true})
  assert.equal(refused.status,'partial')
  assert.equal(f.read('首页.md'),after+'新批注')
  assert.ok(!fs.existsSync(join(f.root,'分组/补记.md')))
  f.put('首页.md',after)
  const next=await f.act(refused,{action:'restorePreview'})
  await f.restart()
  const restored=await f.act(next,{action:'restore',confirm:true})
  assert.equal(restored.status,'restored',restored.message)
  assert.deepEqual(f.snapshot(),original)
})

test('read-only previews reject writes and keep source permissions separate, including after disconnection',async t=>{
  const f=await fixture(t,{'讲义.md':'原文'},false)
  const source=f.libraryId
  const other=await f.request<Library>('/libraries',{kind:'managed',name:'目标'},201)
  const items=f.items('讲义.md')
  const readonly=await f.preview({mode:'import',items})
  await f.act(readonly,{action:'start',confirm:true,ids:[readonly.rows[0].id]},403)
  await f.request('/management',{mode:'import',libraryId:other.id,items},409)
  await f.request('/management',{mode:'import',libraryId:source,items:[...items,...items]},422)
  await f.request('/management',{mode:'import',libraryId:source,items:[{...items[0],name:'../越界'}]},422)
  await f.request('/management',{mode:'import',libraryId:source,items,reduce:true},422)
  const task=await f.request<ManageTask>('/management',{mode:'import',libraryId:other.id,sourceLibraryId:source,items},201)
  const path='/libraries/'+source
  await f.request(path+'/access',{access:'disconnect'},409)
  const impact=await f.request<LibraryRecords>(path+'/impact')
  assert.equal(impact.batches,2)
  await f.request(path+'/access',{access:'disconnect',revision:impact.revision})
  await f.request('/management/'+task.id,undefined,404)
  assert.deepEqual(await f.request('/management?libraryId='+other.id),[])
  const [old]=await f.request<LibraryRecords[]>('/retained')
  const cleared=await f.request<LibraryRecords>(path+'/clear-records',{revision:old.revision,groups:['batches'],confirm:true})
  assert.equal(cleared.batches,0)
  assert.equal(f.read('讲义.md'),'原文')
})

test('batch update binds evidence, original and receipt to each edit and retries only failed items',async t=>{
  const f=await fixture(t,{'A.md':'原来需要 3 步。','B.md':'原来需要 4 步。','C.md':'不更新。'})
  const goal='核对安装步骤'
  let r=await f.request<Research>('/research',{libraryId:f.libraryId,goal,mode:'selected',allowWeb:false,
    shareWithModel:false,materials:[{kind:'text',name:'说明',text:'版本 2 的安装只需 1 步。'}],
    readingOrder:true,maxCalls:1,timeoutMs:5000},202)
  for(let i=0;r.status==='running'&&i<100;i++){await wait(20);r=await f.request<Research>('/research/'+r.id)}
  async function prepare(path:string) {
    const note=await f.request<Note>('/notes/'+f.id(path))
    let edit=await f.request<EditTask>('/edits',{mode:'update',noteId:note.id,noteVersion:note.version,
      range:{from:0,to:note.text.length},instruction:goal},201)
    const actions='/edits/'+edit.id+'/actions'
    edit=await f.request<EditTask>(actions,{version:edit.version,action:'evidence',researchId:r.id,researchVersion:r.version,sourceIds:['S1']})
    return f.request<EditTask>(actions,{version:edit.version,action:'revise',plan:{updates:[{
      ...edit.plan.updates![0],enabled:true,status:'change',sourceIds:['S1'],after:'现在只要 1 步。',version:'2',reason:'说明已修订。'
    }]}})
  }
  const a=await prepare('A.md'),b=await prepare('B.md')
  const swapped=await f.preview({mode:'update',goal,items:[{noteId:b.noteId,editId:a.id,editVersion:a.version}]})
  assert.equal(swapped.rows[0].status,'blocked')
  const preview=await f.preview({mode:'update',goal,items:[{noteId:a.noteId,editId:a.id,editVersion:a.version},
    {noteId:b.noteId},{noteId:f.id('C.md'),reason:'不在更新范围'}]})
  assert.deepEqual(preview.rows.map(r=>r.status),['ready','ready','skipped'])
  assert.match(preview.rows[0].notes!.join(''),/版本 2 的安装/)
  f.put('B.md',b.original+'新批注')
  const partial=await f.until(await f.start(preview))
  assert.equal(f.read('B.md'),b.original+'新批注')
  assert.deepEqual(partial.rows.map(r=>r.status),['done','failed','skipped'])
  f.put('B.md',b.original)
  const done=await f.until(await f.act(partial,{action:'retry',confirm:true}))
  assert.deepEqual(done.rows.map(r=>r.attempts),[1,2,0])
  for(const [i,edit] of [a,b].entries()){
    const saved=await f.request<EditTask>('/edits/'+edit.id)
    assert.equal(saved.status,'saved')
    assert.deepEqual(done.rows[i].receipt,saved.receipt)
    assert.equal(f.read(saved.path),edit.draft)
  }
  assert.notEqual(done.rows[0].receipt?.revisionId,done.rows[1].receipt?.revisionId)
  assert.equal(f.read('C.md'),'不更新。')
})

test('two windows cannot start one preview twice; shutdown pauses the queue until an explicit resume',async t=>{
  const f=await fixture(t,{'A.md':'甲','B.md':'乙','C.md':'丙'})
  const task=await f.preview({mode:'import',items:f.items('A.md','B.md','C.md')})
  const action={action:'start' as const,ids:task.rows.map(row=>row.id),confirm:true}
  const attempts=await Promise.allSettled([f.act(task,action),f.act(task,action)])
  assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1)
  const stale=attempts.find(a=>a.status==='rejected')!
  assert.equal(stale.reason.actual,409)
  await f.restart()
  const stopped=await f.get(task)
  assert.equal(stopped.status,'paused')
  assert.equal(stopped.done,0)
  await wait(380)
  assert.deepEqual(await f.get(task),stopped)
  const row=stopped.rows[0]
  assert.ok(!fs.existsSync(join(f.root,row.target)))
  await f.act(stopped,{action:'resume'},403)
  const complete=await f.until(await f.act(stopped,{action:'resume',confirm:true}))
  assert.equal(complete.done,3)
  assert.deepEqual(complete.rows.map(row=>row.attempts),[1,1,1])
})

test('normal synthesis retains originals; drafts cannot be reused after a source changes',async t=>{
  const f=await fixture(t,{'教程.md':'安装需要 3 分钟。','记录.md':'安装需要 8 分钟。'})
  const inputs={mode:'merge',items:f.items('教程.md','记录.md'),goal:'安装需要多长时间？'} as const
  const task=await f.preview(inputs)
  assert.equal(task.rows[0].status,'ready')
  assert.ok(task.rows[0].conflicts!.length)
  f.put('记录.md','安装需要 9 分钟。')
  const blocked=await f.until(await f.start(task))
  assert.equal(blocked.rows[0].status,'failed')
  assert.ok(!fs.existsSync(join(f.root,task.rows[0].target)))
  const result=await f.until(await f.start(await f.preview(inputs)))
  assert.equal(result.status,'completed',result.rows[0].message)
  assert.match(f.read(result.rows[0].target),/3 分钟。[\s\S]*9 分钟。/)
  assert.equal(f.read('记录.md'),'安装需要 9 分钟。')
  assert.equal(f.read('教程.md'),'安装需要 3 分钟。')
})
