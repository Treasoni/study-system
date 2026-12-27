import fs from 'node:fs'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {startApp} from '../apps/server/app.ts'
import {api} from '../packages/contracts/index.ts'
import {backupData,verifyBackup,restoreData} from '../apps/desktop/data-copy.mjs'
const root=fs.mkdtempDisposableSync(join(import.meta.dirname,'upgrade-'))
const path=(...parts)=>join(root.path,...parts)
let app
async function start(open,folder) {
  app=await open({dataDir:folder})
  const {origin,launch}=app
  let cookie=''
  async function query(url,data) {
    const r=await fetch(origin+api+url,{headers:{origin,cookie,'content-type':'application/json','x-study-client':'1','idempotency-key':crypto.randomUUID()},method:data?'POST':'GET',body:JSON.stringify(data)})
    assert.ok(r.ok,url+' '+r.status)
    if(url==='/sessions') cookie=r.headers.get('set-cookie').split(';')[0]
    return r.json()
  }
  await query('/sessions',{token:launch})
  return query
}
try {
  // The workflow exports a pinned prior commit alongside the reviewed copy.
  // A Windows drive letter in the archive name is parsed as a remote by GNU tar.
  execFileSync('tar',['-xf','-'],{cwd:root.path,input:fs.readFileSync(resolve('../prior.tar'))})
  fs.symlinkSync(resolve('apps/node_modules'),path('apps/node_modules'),process.platform==='win32'?'junction':'dir')
  const {startApp:old}=await import(pathToFileURL(path('apps/server/app.ts')))
  const base=path('中文工作区'), copy=path('升级前'), next=path('升级后'), back=path('回退')
  let call=await start(old,base)
  const {id:libraryId}=await call('/libraries',{kind:'managed',name:'测试库'})
  const notes='/libraries/'+libraryId+'/notes'
  const note=await call(notes,{name:'原件',text:'原文 ![[图.png]]'})
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=','base64')
  const picture=join('libraries',libraryId,'notes','图.png')
  fs.writeFileSync(join(base,picture),image)
  const goal='核对观测步骤'
  let research=await call('/research',{libraryId,goal,mode:'selected',materials:[{kind:'text',name:'观测讲义',text:'记录时间和地点。'}],readingOrder:true,maxCalls:1,timeoutMs:10000,allowWeb:false,shareWithModel:false})
  for(let i=0;research.status==='running'&&i<100;i++){await new Promise(r=>setTimeout(r,40));research=await call('/research/'+research.id)}
  assert.equal(research.status,'completed')
  const draft=await call('/writing',{libraryId,researchId:research.id,researchVersion:research.version})
  const route='/writing/'+draft.id
  const revised=await call(route+'/actions',{action:'edit',version:draft.version,title:'观测方法',reflection:'保持同一时区。',goal,selected:['S1']})
  await app.close();app=undefined
  backupData(base,copy); verifyBackup(copy)
  async function check(open,folder) {
    call=await start(open,folder)
    assert.equal((await call('/notes/'+note.id)).text,'原文 ![[图.png]]')
    assert.deepEqual(fs.readFileSync(join(folder,picture)),image)
    assert.equal((await call(route)).markdown,revised.markdown)
  }
  await check(old,base)
  await app.close();app=undefined
  console.log('退出升级，阶段 6 原工作区可读')
  await check(startApp,base)
  const saved=await call(route+'/actions',{action:'save',version:revised.version,name:'升级后新增',confirm:true})
  const readNew=async()=>assert.equal((await call('/notes/'+saved.noteId)).text,revised.markdown)
  await readNew()
  await app.close();app=undefined
  console.log('阶段 7 续写并回读新稿')
  backupData(base,next); verifyBackup(next)
  restoreData(copy,back)
  await check(old,back)
  assert.equal((await call(notes)).filter(r=>r.path==='升级后新增.md').length,0)
  await app.close();app=undefined
  console.log('原版本在独立恢复目录读回旧稿、正文及附件')
  const extra=path('保留升级后内容')
  restoreData(next,extra)
  call=await start(startApp,extra)
  await readNew()
  console.log('回退后从新版备份复核新增稿件通过')
} finally {
  try {await app?.close()}finally {root.remove()}
}
