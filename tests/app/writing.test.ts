import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startApp } from '../../apps/server/app.ts'
import type { Services } from '../../apps/server/providers.ts'
import { api, type Entry, type Library, type Note } from '../../packages/contracts/index.ts'
import type { PreferenceAction, PreferenceInfo } from '../../packages/contracts/preferences.ts'
import type { Provider, Research } from '../../packages/contracts/research.ts'
import type { Writing, WritingAction, WritingSummary } from '../../packages/contracts/writing.ts'

type Input = {
  step:'outline'|'chapter'|'review'
  currentTitle?:string
  previous?:unknown
  evidence:{id:string,text:string}[]
  preferences:{opening:string,practice:string}
}
const titles = ['为什么模糊','如何验证']
const selected = '固定手机后重拍一次，比较静物轮廓。'
const materials = [
  {kind:'text',name:'未选讲义',text:'未选择的段落不要外发。'},
  {kind:'text',name:'原始讲义',text:selected}
]
const output = ({step,currentTitle,evidence,preferences}:Input)=>{
  const cite = '['+evidence[0].id+']'
  if (step==='outline') return {titles,sample:'比较两张照片中的静物轮廓。'.repeat(28)+cite}
  if (step==='chapter') return {title:currentTitle,text:currentTitle+'可以通过对比照片来判断。'+cite}
  return {summary:'仍需核实主体移动的影响。'+cite,quiz:preferences.practice==='no'?[]:[
    {question:'怎样检验手持抖动？',answer:'固定手机拍一张照片。'+cite}
  ]}
}

function fixture(t:TestContext,selectedMaterials=materials) {
  const base=mkdtempDisposableSync(join(tmpdir(),'study-writing-'))
  const prompts:Input[]=[]
  const services:Services={
    async search(){assert.fail('unexpected search')},
    async page(){assert.fail('unexpected fetch')},
    async generate(_config,_key,_system,prompt) {
      const data:Input=JSON.parse(prompt)
      prompts.push(data)
      return {text:JSON.stringify(output(data)),tokens:8}
    }
  }
  let server:Awaited<ReturnType<typeof startApp>>|undefined
  t.after(async()=>{
    try { await server?.close() }
    finally { base.remove() }
  })
  async function open() {
    await server?.close()
    server=await startApp({dataDir:join(base.path,'写作测试'),port:0,services})
    const {origin,launch}=server
    const headers={origin,'x-study-client':'1','Content-Type':'application/json'}
    const login=await fetch(origin+api+'/sessions',{method:'POST',headers,body:JSON.stringify({token:launch})})
    assert.equal(login.status,200)
    const cookie=login.headers.get('set-cookie')!.split(';')[0]
    await login.json()
    async function request<T>(path:string,body?:unknown,status=200,key:string=randomUUID(),version?:string):Promise<T>{
      const result=await fetch(origin+api+path,{
        method:version?'PUT':body?'POST':'GET',
        headers:{...headers,cookie,'Idempotency-Key':key,...(version?{'If-Match':'"'+version+'"'}:{})},
        body:JSON.stringify(body)
      })
      const data=await result.json()
      assert.equal(result.status,status,path+' '+result.status+' '+(data.code ?? ''))
      return data as T
    }
    async function library(name='摄影') {
      return (await request<Library>('/libraries',{kind:'managed',name},201)).id
    }
    async function research(libraryId:string,noteId?:string) {
      const source=noteId?{scope:{kind:'notes',ids:[noteId]}}:{materials:selectedMaterials}
      let result=await request<Research>('/research',{
        libraryId,goal:'夜景摄影',mode:'selected',allowWeb:false,shareWithModel:false,
        timeoutMs:5000,maxCalls:1,...source
      },202)
      for (let i=0;i<150 && result.status==='running';i++) {
        await delay(10)
        result=await request<Research>('/research/'+result.id)
      }
      assert.equal(result.status,'completed')
      assert.equal(result.usage.calls,0)
      return {libraryId,researchId:result.id,researchVersion:result.version}
    }
    async function draft(lib:string) {
      return request<Writing>('/writing',await research(lib),201)
    }
    const get=(id:string)=>request<Writing>('/writing/'+id)
    const act=(w:Writing,action:Omit<WritingAction,'version'>,status=200,key?:string)=>
      request<Writing>('/writing/'+w.id+'/actions',{version:w.version,
        ...(action.action==='start'?{expectedPreferences:{...w.preferences.values,...action.overrides}}:{}),...action},status,key)
    async function wait(w:Writing,until=(item:Writing)=>item.status!=='running') {
      for (let i=0;i<200;i++) {
        const item=await get(w.id)
        if (until(item)) return item
        await delay(10)
      }
      assert.fail('writing did not reach expected state')
    }
    async function connect(model='test') {
      const {configId}=await request<Provider>('/providers',{
        kind:'local',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model
      })
      return {action:'start',model:'local',modelConfigId:configId,shareWithModel:true} as const
    }
    async function preference(lib:string,operation:PreferenceAction) {
      const path='/libraries/'+lib+'/preferences'
      const {revision}=await request<PreferenceInfo>(path)
      return request<PreferenceInfo>(path,{revision,operation})
    }
    return {library,research,draft,request,connect,get,act,wait,preference}
  }
  return {open,services,prompts}
}

test('offline excerpts survive research deletion, save once after confirmation and reopen in the correct library',async t=>{
  const {open,prompts}=fixture(t)
  const {request,library,research,act,get}=await open()
  const lib=await library(),other=await library('另一座库')
  const source=await research(lib)
  await request('/writing',{...source,libraryId:other},404)
  await request('/writing',{...source,researchVersion:source.researchVersion+1},409)
  const key=randomUUID()
  const task=await request<Writing>('/writing',source,201,key)
  assert.equal((await request<Writing>('/writing',source,201,key)).id,task.id)
  await request('/writing',{...source,libraryId:other},409,key)
  assert.deepEqual(await request('/writing?libraryId='+other),[])
  assert.equal(task.status,'draft')
  const edited=await act(task,{action:'edit',title:'我的夜景笔记',reflection:'下次用支架。',selected:['S2']})
  assert.match(edited.markdown,/原始讲义 · 第 1 行/)
  assert.ok(edited.markdown.includes(selected))
  assert.doesNotMatch(edited.markdown,/未选/)
  await act(task,{action:'cancel'},409)
  await act(edited,{action:'edit',selected:['S99']},422)
  await act(edited,{action:'edit',selected:['S2','S2']},422)
  await request('/research/'+source.researchId+'/delete',{version:source.researchVersion})
  const retained=await get(task.id)
  assert.deepEqual(retained,{...edited,sources:[edited.sources[1]]})
  assert.doesNotMatch(JSON.stringify(retained),/未选择的段落不要外发/)
  const save={action:'save',name:'我的夜景笔记',confirm:true} as const
  await act(edited,{...save,confirm:false},403)
  assert.deepEqual(await request('/libraries/'+lib+'/notes'),[])
  const saveKey=randomUUID()
  const saved=await act(edited,save,200,saveKey)
  assert.deepEqual(await act(edited,save,200,saveKey),saved)
  await act(edited,{...save,name:'另一篇'},409,saveKey)
  await act(saved,save,409)
  const next=await open()
  const reopened=await next.get(task.id)
  const note=await next.request<Note>('/notes/'+reopened.noteId)
  assert.equal(note.text,edited.markdown)
  assert.deepEqual(reopened.delivery,{path:note.path,version:note.version})
  assert.deepEqual((await next.request<Entry[]>('/libraries/'+lib+'/notes')).map(n=>n.id),[note.id])
  assert.deepEqual(await next.request('/libraries/'+other+'/notes'),[])
  assert.deepEqual(prompts,[])
})

test('automatic writing requires consent, runs both duplicate checks and produces a private two-chapter draft with self-test',async t=>{
  const {open,prompts}=fixture(t)
  const {request,library,connect,draft,act,wait}=await open()
  const lib=await library()
  await request('/libraries/'+lib+'/notes',{name:'验证',text:'不允许发送的笔记正文'},201)
  const initial=await draft(lib)
  const w=await act(initial,{action:'edit',selected:['S2'],checkLibrary:true})
  assert.deepEqual(w.duplicates,[])
  assert.equal(w.checkedNotes,1)
  const start=await connect()
  await act(w,{...start,shareWithModel:false},403)
  await act(w,{...start,modelConfigId:'obsolete'},409)
  assert.equal(prompts.length,0)
  const key=randomUUID()
  const running=await act(w,start,200,key)
  const done=await wait(running)
  assert.equal(done.status,'ready',done.message)
  assert.equal(done.step,'done')
  assert.deepEqual(done.duplicates,['验证.md'])
  assert.equal(done.calls,4)
  assert.equal(done.tokens,32)
  assert.equal(done.approved,2)
  assert.deepEqual(done.chapters.map(c=>c.title),titles)
  assert.ok(done.markdown.includes(done.evaluation!.summary))
  assert.ok(done.markdown.includes(done.evaluation!.quiz[0].answer))
  assert.equal((await act(w,start,200,key)).version,done.version)
  assert.deepEqual(prompts.map(p=>p.step),['outline','chapter','chapter','review'])
  assert.doesNotMatch(JSON.stringify(prompts),/未选|原始讲义|不允许发送|验证\.md/)
  assert.deepEqual((await request<Entry[]>('/libraries/'+lib+'/notes')).map(n=>n.path),['验证.md'])
  const again=await act(done,{action:'mastery',index:0,mastery:'retry'})
  const remembered=await act(again,{action:'mastery',index:0,mastery:'done'})
  assert.equal(remembered.mastery[0],'done')
  assert.equal(remembered.markdown,done.markdown)
  const saved=await act(remembered,{action:'save',confirm:true,name:'学习成果'})
  const next=await open()
  assert.equal((await next.get(done.id)).mastery[0],'done')
  assert.equal((await next.request<Note>('/notes/'+saved.noteId)).text,done.markdown)
})

test('manual writing resumes chapter two after restart without redoing the outline or chapter one',async t=>{
  const {open,prompts,services}=fixture(t)
  const first=await open()
  const w=await first.draft(await first.library())
  const outline=await first.wait(await first.act(w,{...await first.connect(),overrides:{reviewMode:'manual'}}))
  assert.equal(outline.status,'review')
  assert.equal(outline.step,'outline')
  const corrected={titles,sample:'调整过的样稿，先举一个具体例子。'.repeat(20)+'[S1]'}
  const adjusted=await first.act(outline,{action:'correct',outline:corrected})
  assert.equal(prompts.length,1)
  assert.deepEqual(adjusted.outline,corrected)
  const chapter=await first.wait(await first.act(adjusted,{action:'approve',confirm:true}))
  assert.equal(chapter.step,'chapter')
  assert.equal(chapter.status,'review')
  assert.equal(chapter.chapters.length,1)
  const generate=services.generate
  let active:AbortSignal|undefined
  services.generate=async(_config,_key,_system,_prompt,signal)=>{
    active=signal
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  }
  await first.wait(await first.act(chapter,{action:'approve',confirm:true}),s=>s.calls===3)
  assert.ok(active)
  const second=await open()
  assert.equal(active.aborted,true)
  const interrupted=await second.get(w.id)
  assert.equal(interrupted.errorCode,'INTERRUPTED')
  assert.equal(interrupted.approved,1)
  assert.equal(interrupted.calls,3)
  assert.deepEqual(interrupted.outline,corrected)
  assert.deepEqual(interrupted.chapters,chapter.chapters)
  services.generate=generate
  const chapterTwo=await second.wait(await second.act(interrupted,{action:'resume'}))
  assert.equal(chapterTwo.approved,1)
  assert.equal(chapterTwo.chapters[1].title,titles[1])
  assert.deepEqual(chapterTwo.chapters[0],chapter.chapters[0])
  const review=await second.wait(await second.act(chapterTwo,{action:'approve',confirm:true}))
  assert.equal(review.step,'review')
  assert.equal(review.status,'review')
  const done=await second.act(review,{action:'approve',confirm:true})
  assert.equal(done.status,'ready')
  assert.deepEqual(prompts.map(p=>p.currentTitle ?? p.step),['outline',...titles,'review'])
  assert.equal(done.calls,5)
})

test('a missing source is retained for manual correction, and reaching a budget never silently issues another call',async t=>{
  const {open,prompts,services}=fixture(t)
  const {draft,library,act,connect,wait}=await open()
  const w=await draft(await library())
  const generate=services.generate
  services.generate=async(...args)=>{
    const result=await generate(...args)
    return {...result,text:JSON.stringify({...JSON.parse(result.text),sample:'没有引用。'.repeat(70)})}
  }
  const blocked=await wait(await act(w,{...await connect(),maxCalls:1}))
  assert.equal(blocked.status,'blocked')
  assert.equal(blocked.errorCode,'INVALID_DRAFT')
  assert.match(blocked.message,/建议补充/)
  assert.ok(blocked.rejected?.includes('没有引用'))
  assert.doesNotMatch(blocked.markdown,/没有引用/)
  const corrected={titles,sample:'逐句核对原文。'.repeat(48)+'[S1]'}
  await act(blocked,{action:'correct',outline:{...corrected,sample:corrected.sample+'[S99]'}},422)
  const checked=await act(blocked,{action:'correct',outline:corrected})
  assert.equal(checked.status,'review')
  assert.equal(checked.rejected,undefined)
  const limited=await wait(await act(checked,{action:'approve',confirm:true}))
  assert.equal(limited.errorCode,'LIMIT_EXCEEDED')
  await act(limited,{action:'resume'},409)
  assert.equal(prompts.length,1)
  services.generate=generate
  const done=await wait(await act(limited,{action:'resume',maxCalls:4}))
  assert.equal(done.status,'ready',done.message)
  assert.equal(done.calls,4)
  assert.deepEqual(done.outline,corrected)
})

test('source version changes prevent both generating and saving the selected material',async t=>{
  const {open,prompts}=fixture(t)
  const {library,research,request,act,connect,get}=await open()
  const lib=await library()
  const note=await request<Note>('/libraries/'+lib+'/notes',{name:'原笔记',text:selected},201)
  const w=await request<Writing>('/writing',await research(lib,note.id),201)
  await request('/notes/'+note.id,{text:'作者新增的说明'},200,randomUUID(),note.version)
  const error=await request<{code:string}>('/writing/'+w.id+'/actions',{version:w.version,...await connect(),expectedPreferences:w.preferences.values},409)
  assert.equal(error.code,'DOC_CHANGED')
  await act(w,{action:'save',name:'草稿',confirm:true},409)
  assert.equal((await get(w.id)).status,'draft')
  assert.deepEqual(prompts,[])
})

test('a pinned writing preference survives edits but deleting it prevents later reuse, including resumed work',async t=>{
  const {open,prompts}=fixture(t)
  const first=await open()
  const lib=await first.library(),other=await first.library('另一个摄影库')
  const before=await first.preference(lib,{action:'save',scope:'library',choices:{opening:'theory',reviewMode:'manual'}})
  const rule=before.rules.find(r=>r.key==='opening')!
  const w=await first.draft(lib)
  assert.equal(w.preferences.values.opening,'theory')
  const elsewhere=await first.draft(other)
  assert.equal(elsewhere.preferences.sources.opening.scope,'default')
  await first.preference(lib,{action:'save',scope:'library',choices:{opening:'summary'}})
  const current=await first.draft(lib)
  assert.equal(current.preferences.values.opening,'summary')
  const outline=await first.wait(await first.act(w,await first.connect()))
  assert.equal(prompts[0].preferences.opening,'theory')
  assert.equal(outline.status,'review')
  const second=await open()
  assert.equal((await second.get(w.id)).preferences.values.opening,'theory')
  await second.preference(lib,{action:'delete',id:rule.id})
  const continued=await second.wait(await second.act(outline,{action:'approve',confirm:true}))
  assert.equal(continued.preferences.sources.opening.scope,'default')
  assert.equal(prompts[1].preferences.opening,'example')
  assert.equal(continued.reviewMode,'manual')
  assert.equal(continued.status,'review')
  assert.deepEqual(continued.outline,outline.outline)
  assert.deepEqual((await second.request<WritingSummary[]>('/writing?libraryId='+lib)).map(s=>s.id).sort(),[w.id,current.id].sort())
})

test('pause and cancellation fence off late results and re-check the model destination before resuming',async t=>{
  const {open,services}=fixture(t)
  const {draft,library,act,connect,wait,get}=await open()
  const w=await draft(await library())
  const calls:{signal:AbortSignal,respond:()=>void}[]=[]
  services.generate=async(_config,_key,_system,prompt,signal)=>new Promise(resolve=>{
    calls.push({signal,respond:()=>resolve({text:JSON.stringify(output(JSON.parse(prompt))),tokens:8})})
  })
  const start=await connect()
  const running=await wait(await act(w,start),s=>s.calls===1)
  const waiting=await draft(w.libraryId)
  await act(waiting,start,409)
  assert.equal((await get(waiting.id)).calls,0)
  const paused=await act(running,{action:'pause'})
  assert.ok(calls[0].signal.aborted)
  await connect('other')
  await act(paused,{action:'resume'},409)
  assert.equal(calls.length,1)
  await connect()
  const resumed=await wait(await act(paused,{action:'resume'}),s=>s.calls===2)
  calls[0].respond()
  assert.deepEqual(await get(w.id),resumed)
  const cancelled=await act(resumed,{action:'cancel'})
  assert.equal(cancelled.status,'cancelled')
  assert.ok(calls[1].signal.aborted)
  calls[1].respond()
  assert.deepEqual(await get(w.id),cancelled)
  await act(cancelled,{action:'resume'},409)
  const copy=await act(cancelled,{action:'copy'})
  assert.notEqual(copy.id,cancelled.id)
  assert.equal(copy.status,'draft')
  assert.deepEqual(copy.sources,w.sources)
  assert.equal(copy.calls,0)
  assert.equal((await get(cancelled.id)).calls,2)
})

test('revising one chapter invalidates downstream review and mastery but retains the previous saved file',async t=>{
  const {open,prompts}=fixture(t)
  const {request,draft,library,act,connect,wait}=await open()
  const w=await draft(await library())
  const done=await wait(await act(w,await connect()))
  const answered=await act(done,{action:'mastery',index:0,mastery:'done'})
  const saved=await act(answered,{action:'save',name:'初稿',confirm:true})
  const chapter={title:titles[1],text:'核对轮廓，排除移动物体干扰。[S1]'}
  await act(saved,{action:'correct',index:1,chapter:{...chapter,title:'错误章节'},confirm:true},422)
  const revised=await act(saved,{action:'correct',index:1,chapter,confirm:true})
  assert.equal(revised.status,'review')
  assert.equal(revised.step,'chapter')
  assert.equal(revised.approved,1)
  assert.deepEqual(revised.mastery,{})
  assert.equal(revised.evaluation,undefined)
  assert.deepEqual(revised.chapters,[saved.chapters[0],chapter])
  assert.equal(prompts.length,4)
  await act(revised,{action:'save',name:'不完整',confirm:true},409)
  const ready=await wait(await act(revised,{action:'approve',confirm:true}))
  assert.equal(ready.status,'ready')
  assert.equal(prompts.length,5)
  assert.equal(prompts[4].step,'review')
  assert.ok(ready.markdown.includes(chapter.text))
  assert.equal((await request<Note>('/notes/'+saved.noteId)).text,saved.markdown)
})

test('the selected review mode cannot silently change to automatic generation in a second window',async t=>{
  const {open,prompts}=fixture(t)
  const {preference,library,connect,draft,get,act,wait}=await open()
  const lib=await library()
  await preference(lib,{action:'save',scope:'library',choices:{reviewMode:'manual'}})
  const w=await draft(lib)
  const start=await connect()
  await preference(lib,{action:'save',scope:'library',choices:{reviewMode:'auto'}})
  await act(w,{...start,refreshPreferences:true},409)
  await act(w,{...start,expectedPreferences:undefined},409)
  assert.equal((await get(w.id)).status,'draft')
  assert.equal(prompts.length,0)
  const result=await wait(await act(w,{...start,overrides:{reviewMode:'manual'}}))
  assert.equal(result.status,'review')
  assert.equal(result.calls,1)
})

test('failed rewrites keep the complete original through restart and send just the requested chapter for revision',async t=>{
  const {open,services,prompts}=fixture(t)
  const first=await open()
  const w=await first.draft(await first.library())
  const ready=await first.wait(await first.act(w,await first.connect()))
  const original=await first.act(ready,{action:'mastery',index:0,mastery:'done'})
  const generate=services.generate
  services.generate=async(...args)=>{
    await generate(...args)
    throw Error('offline')
  }
  const request={action:'revise',index:0,confirm:true,feedback:'保留第一句，只修改结尾'} as const
  const failed=await first.wait(await first.act(original,request))
  assert.equal(failed.status,'blocked')
  assert.deepEqual(prompts.at(-1)?.previous,original.chapters[0])
  assert.doesNotMatch(JSON.stringify(prompts.at(-1)),/如何验证可以通过/)
  const next=await open()
  const paused=await next.get(w.id)
  assert.equal(paused.markdown,original.markdown)
  const restored=await next.act(paused,{action:'restore'})
  assert.equal(restored.status,'ready')
  assert.deepEqual(restored.chapters,original.chapters)
  assert.deepEqual(restored.mastery,original.mastery)
  assert.equal(restored.calls,5)
  services.generate=async(...args)=>{
    const result=await generate(...args)
    const input=prompts.at(-1)
    if (input?.previous) result.text=JSON.stringify({title:titles[0],text:'这是重写后的第一章。[S1]'})
    return result
  }
  const replacement=await next.wait(await next.act(restored,request))
  assert.equal(replacement.status,'ready')
  assert.match(replacement.markdown,/这是重写后的第一章/)
  assert.deepEqual(replacement.mastery,{})
  assert.equal(replacement.calls,8)
  assert.equal(replacement.rewriting,undefined)
})

test('late retries of an earlier save reopen that note without creating a third file',async t=>{
  const {open}=fixture(t)
  const {request,draft,library,act,get}=await open()
  const w=await draft(await library())
  const key=randomUUID()
  const save={action:'save',name:'第一次',confirm:true} as const
  const first=await act(w,save,200,key)
  const second=await act(first,{...save,name:'第二次'})
  const retry=await act(w,save,200,key)
  assert.equal(retry.noteId,first.noteId)
  assert.deepEqual(retry.delivery,first.delivery)
  assert.equal((await get(w.id)).noteId,second.noteId)
  assert.equal((await request<Entry[]>('/libraries/'+w.libraryId+'/notes')).length,2)
})

test('the example library stays separate from a personal library with the example display name',async t=>{
  const {open}=fixture(t)
  const {request,library}=await open()
  const personal=await library('示例练习')
  const example=await request<Library>('/libraries',{name:'示例练习 2',kind:'managed',sample:true},201)
  const next=await open()
  const items=await next.request<Library[]>('/libraries')
  assert.equal(items.find(l=>l.id===personal)?.sample,undefined)
  assert.equal(items.find(l=>l.id===example.id)?.sample,true)
})

test('auto writing pauses on a copied sample with its budget intact and permits explicit correction',async t=>{
  const {open,services,prompts}=fixture(t)
  const {act,wait,library,draft,connect}=await open()
  const w=await draft(await library())
  const original=services.generate
  let sample=''
  services.generate=async(...args)=>{
    const reply=await original(...args)
    const value=JSON.parse(reply.text)
    if (value.sample) sample=value.sample
    else if(value.title===titles[0]) reply.text=JSON.stringify({...value,text:sample})
    return reply
  }
  const blocked=await wait(await act(w,{...await connect(),maxCalls:4}))
  assert.equal(blocked.status,'blocked')
  assert.equal(blocked.errorCode,'INVALID_DRAFT')
  assert.match(blocked.message,/样稿/)
  assert.equal(blocked.calls,2)
  assert.equal(blocked.tokens,16)
  assert.equal(blocked.outline?.sample,sample)
  assert.equal(blocked.chapters.length,0)
  assert.equal(JSON.parse(blocked.rejected!).text,sample)
  const corrected=await act(blocked,{action:'correct',chapter:{title:titles[0],text:'先固定，再比较照片里的静物轮廓。[S1]'}})
  assert.equal(corrected.calls,2)
  const ready=await wait(await act(corrected,{action:'approve',confirm:true}))
  assert.equal(ready.status,'ready')
  assert.deepEqual(prompts.map(item=>item.step),['outline','chapter','chapter','review'])
  assert.equal(ready.calls,4)
})

test('an automatic local draft removes a single identical answer and keeps the original evidence for review',async t=>{
  const setup='温室每隔十五分钟记录一次湿度。正常记录为 08:00、08:15、08:30。'
  const change='若导出表仅有 08:00 和 08:30，应将 08:15 标注为待核实，核对原始记录，确认前不得补写湿度。'
  const {open,services,prompts}=fixture(t,[{kind:'text',name:'温室讲义',text:setup+change}])
  const first=await open()
  const lib=await first.library()
  const draft=await first.draft(lib)
  const answers=[
    '怎样确认温室的记录间隔，并从导出的表格找出需要进一步核实的时刻？',
    '原文说明温室每隔十五分钟记录一次湿度，核对时可先找到这条规定。',
    '三个正常时刻依次为 08:00、08:15、08:30，相邻间隔均为 15 分钟。',
    '打开导出表，按时间逐项对照正常记录，留意两条读数之间是否有空缺。',
    '导出表只有 08:00 和 08:30 时，08:15 这一项需要标注为待核实。',
    '导出表只有 08:00 和 08:30 时，08:15 这一项需要标注为待核实。',
    '只有导出的两条记录还不足以确认缺项的原因，不能自行填入湿度。',
    '查阅对应时刻的原始记录，确认 08:15 有无读数，在得到确认前不要补写。'
  ]
  services.generate=async(_config,_key,_system,prompt)=>{
    const input=JSON.parse(prompt)
    prompts.push(input)
    const schema=JSON.parse(input.instruction.slice(input.instruction.indexOf('{')))
    if (input.step==='outline') {
      schema.titles=['记录间隔确认','缺项核实']
      Object.keys(schema.sample).forEach((q,i)=>{schema.sample[q]=answers[i]})
    } else if (input.step==='chapter') schema.text=prompts.length===2?setup:change
    else {
      schema.summary='每隔十五分钟记录一次，缺项需要核实。'
      schema.quiz=[{question:'缺少 08:15 应如何处理？',answer:'标注为待核实，核对原始记录。'}]
    }
    return {text:JSON.stringify(schema),tokens:10}
  }
  const result=await first.wait(await first.act(draft,{...await first.connect(),maxCalls:4}))
  assert.equal(result.status,'ready',result.message)
  assert.equal(result.outline!.sample.split('\n\n').length,7)
  assert.equal(result.outline!.sample.split(answers[4]).length,2)
  assert.deepEqual(prompts.map(p=>p.evidence[0].text),[setup+change,setup,setup.slice(setup.indexOf('。')+1)+change,setup+change])
  assert.deepEqual((prompts[3] as Input & {chapters:unknown}).chapters,result.chapters)
  assert.equal(result.calls,4)
  assert.equal(result.tokens,40)
  assert.equal(result.evaluation!.quiz.length,1)
  assert.deepEqual(await first.request('/libraries/'+lib+'/notes'),[])
  const next=await open()
  assert.deepEqual((await next.get(result.id)).markdown,result.markdown)
})

test('a false claim stops before the next call and a checked correction survives restart without extra billing',async t=>{
  const {open,services,prompts}=fixture(t,[{kind:'text',name:'讲义',text:'保持水温和容积相同。水温不同就不能直接比较。'}])
  const first=await open()
  const lib=await first.library()
  const original=services.generate
  services.generate=async(...args)=>{
    const result=await original(...args)
    if (prompts.length===2) result.text=JSON.stringify({title:titles[0],sourceId:'S1',text:'水温不同也能直接比较。'})
    return result
  }
  const blocked=await first.wait(await first.act(await first.draft(lib),{...await first.connect(),maxCalls:4}))
  assert.equal(blocked.errorCode,'INVALID_DRAFT')
  assert.equal(blocked.step,'chapter')
  assert.match(blocked.message,/S1.*水温/)
  assert.equal(blocked.calls,2)
  assert.equal(blocked.tokens,16)
  assert.equal(blocked.chapters.length,0)
  assert.doesNotMatch(blocked.markdown,/也能直接比较/)
  const next=await open()
  const resumed=await next.get(blocked.id)
  assert.match(resumed.rejected!,/水温不同也能直接比较/)
  await next.act(resumed,{action:'save',confirm:true,name:'尚未核对'},409)
  await next.act(resumed,{action:'correct',chapter:{title:titles[0],text:'水温不同也能直接比较。[S1]'}},422)
  const corrected=await next.act(resumed,{action:'correct',chapter:{title:titles[0],text:'先保持水温和容积相同，再看结果。[S1]'}})
  const done=await next.wait(await next.act(corrected,{action:'approve',confirm:true}))
  assert.equal(done.status,'ready',done.message)
  assert.equal(done.calls,4)
  assert.equal(done.rejected,undefined)
  assert.deepEqual(prompts.map(p=>p.step),['outline','chapter','chapter','review'])
  assert.deepEqual(await next.request('/libraries/'+lib+'/notes'),[])
})
