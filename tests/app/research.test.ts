import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startApp } from '../../apps/server/app.ts'
import { createServices, type Services } from '../../apps/server/providers.ts'
import { pageAddress } from '../../apps/server/transport.ts'
import { AppError, api, type Capabilities, type Entry, type Library, type Note } from '../../packages/contracts/index.ts'
import type { Provider, ProviderInput, Research, ResearchAction, ResearchInput, ResearchSummary } from '../../packages/contracts/research.ts'

const reference = 'https://example.org/reference'
const source = 'https://example.org/selected'
const query = '公开检索词'
const lecture = {kind:'text', name:'内部讲义', text:'心跳间隔为 30 秒。'} as const

function fixture(t:TestContext) {
  const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'study research ')))
  const mount = join(base,'外接库')
  fs.mkdirSync(mount)
  const servers = new Set<Awaited<ReturnType<typeof startApp>>>()
  t.after(async()=>{
    for (const server of servers) await server.close()
    fs.rmSync(base,{recursive:true,force:true})
  })
  const searches:{kind:string,query:string}[] = [], pages:string[] = [], prompts:{kind:string,prompt:string}[] = []
  const services:Services = {
    async search({kind},_key,query) {
      searches.push({kind,query})
      return {links:[{title:'搜索摘要',url:reference}],tokens:3}
    },
    async page(url) {
      pages.push(url)
      return {title:url, location:'第 1 段', url, text:'公开正文 '+url,
        version:createHash('sha256').update(url).digest('hex')}
    },
    async generate({kind},_key,_system,prompt) {
      prompts.push({kind,prompt})
      return {text:'讲义介绍了心跳。[S1]',tokens:8}
    }
  }
  async function start() {
    const server = await startApp({dataDir:join(base,'数据库'), mounts:[mount], services, port:0})
    servers.add(server)
    const {origin,launch} = server
    const headers = {origin,'x-study-client':'1','Content-Type':'application/json'}
    const session = await fetch(origin+api+'/sessions',{method:'POST', headers, body:JSON.stringify({token:launch})})
    assert.equal(session.status,200)
    const cookie = session.headers.get('set-cookie')!.split(';')[0]
    async function request<T>(path:string, body?:unknown, expected=200, key:string=randomUUID()):Promise<T> {
      const res = await fetch(origin+api+path,{method:body===undefined?'GET':'POST',
        headers:{...headers,cookie,'Idempotency-Key':key},body:JSON.stringify(body)})
      const result = await res.json()
      assert.equal(res.status,expected,path+' '+res.status)
      return result as T
    }
    function provider(input:ProviderInput) { return request<Provider>('/providers',input) }
    async function managed() {
      return (await request<Library>('/libraries',{kind:'managed',name:'测试库'},201)).id
    }
    async function create(libraryId:string, opts:Partial<ResearchInput>, expected=202, key?:string) {
      const profiles = opts.model || opts.search ? await request<Provider[]>('/providers') : []
      const modelConfigId = profiles.find(p=>p.kind===opts.model)?.configId
      const searchConfigId = profiles.find(p=>p.kind===(opts.search==='builtin'?'openai':opts.search))?.configId
      const data:ResearchInput = {libraryId,goal:'心跳',mode:'selected',allowWeb:false,shareWithModel:false,
        timeoutMs:10000,maxCalls:6,modelConfigId,searchConfigId,...opts}
      return request<Research>('/research',data,expected,key)
    }
    const get = (id:string)=>request<Research>('/research/'+id)
    async function wait(job:Research, ready=(r:Research)=>r.status!=='running') {
      for (let i=0;i<200;i++) {
        const r = await get(job.id)
        if (ready(r)) return r
        await delay(10)
      }
      assert.fail('研究进度超时')
    }
    function action(job:Research, data:Omit<ResearchAction,'version'>, expected=200) {
      return request<Research>('/research/'+job.id+'/actions',{version:job.version,...data},expected)
    }
    async function close() { await server.close(); servers.delete(server) }
    return {request,provider,managed,create,get,wait,action,close}
  }
  return {start,mount,services,searches,pages,prompts,database:join(base,'数据库','app.sqlite')}
}

test('selected lecture remains local, blocks unapproved tools and replays only identical requests',async t=>{
  const {start,searches,pages,prompts} = fixture(t)
  const {provider,managed,create,wait,request} = await start()
  const id = await managed()
  await provider({kind:'openai',model:'example',key:randomUUID()})
  const data = {materials:[{kind:'file' as const,name:'内部讲义.md',base64:Buffer.from(lecture.text).toString('base64')}]}
  const key = randomUUID()
  const r = await wait(await create(id,data,202,key))
  assert.equal(r.status,'completed')
  assert.equal(r.sources.length,1)
  assert.equal(r.sources[0].text,lecture.text)
  assert.equal(r.usage.calls,0)
  assert.equal((await create(id,data,202,key)).id,r.id)
  await create(id,{...data,goal:'不同的问题'},409,key)
  await create(id,{...data,search:'builtin',query,allowWeb:true},403)
  await create(id,{...data,scope:{kind:'library'}},403)
  await create(id,{...data,urls:[source]},403)
  await create(id,{...data,model:'openai'},403)
  assert.deepEqual([searches,pages,prompts],[[],[],[]])
  const history = await request<ResearchSummary[]>('/research?libraryId='+id)
  assert.deepEqual(history.map(row=>row.id),[r.id])
  assert.ok(!JSON.stringify(history).includes(lecture.text))
})

test('library, folder and note scopes exclude same-name siblings and reject foreign IDs',async t=>{
  const {start,mount,prompts} = fixture(t)
  for (const dir of ['选中','选中副本']) {
    fs.mkdirSync(join(mount,dir))
    fs.writeFileSync(join(mount,dir,'同名.md'),'心跳正文 '+dir)
  }
  const {request,provider,managed,create,wait} = await start()
  const {mounts} = await request<Capabilities>('/capabilities')
  const {id} = await request<Library>('/libraries',{kind:'connected',name:'外接',mountId:mounts[0].id},201)
  const entries = await request<Entry[]>('/libraries/'+id+'/notes')
  const find = (path:string)=>entries.find(row=>row.path===path)!.id
  const folder = {kind:'folder',id:find('选中')} as const
  const noteId = find('选中/同名.md')
  const other = await managed()
  await create(other,{scope:{kind:'notes',ids:[noteId]}},403)
  await create(other,{mode:'auto',scope:folder},403)
  await create(id,{scope:folder},403)
  const library = await wait(await create(id,{mode:'auto',scope:{kind:'library'}}))
  assert.equal(library.sources.length,2)
  assert.equal(library.usage.calls,0)
  const selected = await wait(await create(id,{scope:{kind:'notes',ids:[noteId]},goal:'无关主题'}))
  assert.deepEqual(selected.sources.map(s=>s.noteId),[noteId])
  await provider({kind:'local',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'example'})
  const r = await wait(await create(id,{mode:'auto',scope:folder,model:'local',shareWithModel:true}))
  assert.equal(r.status,'completed')
  assert.deepEqual(r.sources.map(s=>s.noteId),[noteId])
  assert.doesNotMatch(prompts[0].prompt,/副本|同名\.md/)
  assert.deepEqual(await request('/research?libraryId='+other),[])
  await request('/libraries/'+id+'/access',{access:'disconnect'})
  await request('/research/'+r.id,undefined,404)
})

test('public search sends only the approved query, checks original pages and combines authorized sources',async t=>{
  const {start,searches,pages,prompts} = fixture(t)
  const {request,provider,managed,create,wait} = await start()
  const id = await managed()
  await provider({kind:'openai',model:'example',key:randomUUID()})
  await provider({kind:'brave',key:randomUUID()})
  await provider({kind:'searxng',endpoint:'http://127.0.0.1:8888/search'})
  for (const search of ['builtin','brave','searxng'] as const) {
    const r = await wait(await create(id,{mode:'auto',search,query,allowWeb:true}))
    assert.equal(r.status,'completed')
    assert.deepEqual(r.sources.map(s=>[s.kind,s.url,s.text]),[[search,reference,'公开正文 '+reference]])
    assert.deepEqual(r.usage,{calls:2,searches:1,fetches:1,tokens:3})
  }
  assert.deepEqual(searches,['openai','brave','searxng'].map(kind=>({kind,query})))
  assert.deepEqual(pages,[reference,reference,reference])
  assert.equal(prompts.length,0)
  const page = await wait(await create(id,{urls:[source],allowWeb:true}))
  assert.deepEqual(page.sources.map(s=>s.kind),['url'])
  assert.equal(searches.length,3)
  const note = await request<Note>('/libraries/'+id+'/notes',{name:'内部笔记',text:'心跳间隔需实测。'},201)
  const mixed = await wait(await create(id,{mode:'auto',goal:'未公开的问题',allowWeb:true,shareWithModel:true,
    model:'openai',search:'brave',query,materials:[lecture],urls:[source],scope:{kind:'notes',ids:[note.id]}}))
  assert.equal(mixed.status,'completed')
  assert.deepEqual(mixed.sources.map(s=>s.kind),['material','note','url','brave'])
  assert.deepEqual(mixed.usage,{calls:4,searches:1,fetches:2,tokens:11})
  assert.deepEqual(searches.at(-1),{kind:'brave',query})
  assert.match(mixed.answer!,/\[S1\]/)
  const {citationRule,...sent}=JSON.parse(prompts[0].prompt)
  assert.match(citationRule,/\[S1\].*\[S4\]/)
  assert.deepEqual(sent,{question:mixed.goal,evidence:mixed.sources.map(({id,text})=>({id,text}))})
})

test('both preset models, custom endpoint and local model each receive approved evidence',async t=>{
  const {start,prompts} = fixture(t)
  const {provider,managed,create,wait} = await start()
  const id = await managed()
  for (const kind of ['openai','deepseek','custom','local'] as const) {
    const endpoint = kind==='local' ? 'http://localhost:11434/v1/chat/completions'
      : kind==='custom' ? 'https://example.org/v1/chat/completions' : undefined
    await provider({kind,model:'example',key:randomUUID(),endpoint})
    const r = await wait(await create(id,{materials:[lecture],model:kind,shareWithModel:true}))
    assert.equal(r.status,'completed')
    assert.match(r.answer!,/\[S1\]/)
    assert.equal(prompts.at(-1)!.kind,kind)
    assert.deepEqual(JSON.parse(prompts.at(-1)!.prompt).evidence,[{id:'S1',text:lecture.text}])
  }
})

test('another window cannot redirect existing consent or connection tests to a replacement provider',async t=>{
  const {start,searches,pages,prompts} = fixture(t)
  const {provider,managed,request} = await start()
  const id = await managed()
  const model = await provider({kind:'custom',model:'example',endpoint:'https://a.example.org/v1/chat/completions'})
  const search = await provider({kind:'searxng',endpoint:'https://a.example.org/search'})
  const changed = await provider({kind:'custom',model:'example',endpoint:'https://b.example.org/v1/chat/completions'})
  const changedSearch = await provider({kind:'searxng',endpoint:'https://b.example.org/search'})
  assert.notEqual(model.configId,changed.configId)
  assert.notEqual(search.configId,changedSearch.configId)
  const data:ResearchInput = {libraryId:id,goal:'心跳',mode:'auto',materials:[lecture],allowWeb:true,
    shareWithModel:true,timeoutMs:10000,maxCalls:6}
  for (const [path,body] of [
    ['/research',{...data,model:'custom'}],
    ['/research',{...data,model:'custom',modelConfigId:model.configId}],
    ['/research',{...data,search:'searxng',query}],
    ['/research',{...data,search:'searxng',query,searchConfigId:search.configId}],
    ['/providers/test',{kind:'custom',configId:model.configId}],
    ['/providers/test',{kind:'searxng',configId:search.configId,query}]
  ] as const) {
    const error = await request<{code:string}>(path,body,409)
    assert.equal(error.code,'PROVIDER_CHANGED')
  }
  assert.deepEqual([searches,pages,prompts],[[],[],[]])
  assert.deepEqual(await request('/research?libraryId='+id),[])
  await request('/providers/test',{kind:'searxng',configId:changedSearch.configId,query})
  assert.deepEqual(searches,[{kind:'searxng',query}])
})

test('retry retains evidence through provider rejection, quota, invalid citation and budget exhaustion',async t=>{
  const {start,services,pages} = fixture(t)
  const {provider,managed,create,wait,action} = await start()
  const id = await managed()
  await provider({kind:'deepseek',key:randomUUID(),model:'example'})
  const generate = services.generate
  services.generate = async()=>{throw new AppError(422,'AUTH_FAILED','模拟 401')}
  const auth = await wait(await create(id,{urls:[source],allowWeb:true,model:'deepseek',shareWithModel:true,maxCalls:4}))
  assert.equal(auth.errorCode,'AUTH_FAILED')
  services.generate = async()=>{throw new AppError(429,'QUOTA_EXCEEDED','模拟额度不足')}
  const quota = await wait(await action(auth,{action:'resume'}))
  assert.equal(quota.errorCode,'QUOTA_EXCEEDED')
  await action(auth,{action:'resume'},409)
  services.generate = async()=>({text:'错误引用 [S1] [S99]',tokens:10})
  const invalid = await wait(await action(quota,{action:'resume'}))
  assert.equal(invalid.errorCode,'BAD_CITATION')
  assert.equal(invalid.answer,undefined)
  assert.equal(invalid.unverifiedDraft,'错误引用 [S1] [S99]')
  services.generate = generate
  const limit = await wait(await action(invalid,{action:'resume'}))
  assert.equal(limit.errorCode,'LIMIT_EXCEEDED')
  assert.equal(limit.usage.calls,4)
  const done = await wait(await action(limit,{action:'resume',maxCalls:5}))
  assert.equal(done.status,'completed')
  assert.equal(done.usage.calls,5)
  assert.equal(done.unverifiedDraft,undefined)
  assert.deepEqual(done.sources,auth.sources)
  assert.deepEqual(pages,[source])
})

test('failed page can be skipped and supplemented without using a search snippet as evidence',async t=>{
  const {start,services,searches} = fixture(t)
  const {provider,managed,create,wait,action} = await start()
  const id = await managed()
  await provider({kind:'brave',key:randomUUID()})
  services.page = async()=>{throw new Error('页面不可读')}
  const failed = await wait(await create(id,{mode:'auto',allowWeb:true,search:'brave',query}))
  assert.equal(failed.errorCode,'PAGE_FAILED')
  assert.equal(failed.sources.length,0)
  const empty = await wait(await action(failed,{action:'resume',skipFailed:true}))
  assert.equal(empty.errorCode,'NO_EVIDENCE')
  const done = await wait(await action(empty,{action:'resume',supplement:lecture.text}))
  assert.equal(done.status,'completed')
  assert.deepEqual(done.sources.map(s=>s.text),[lecture.text])
  assert.ok(done.gaps.some(g=>g.includes('跳过')))
  assert.equal(searches.length,1)
})

test('resume skips an explicitly declined URL even when search suggests that page again',async t=>{
  const {start,services,searches,pages} = fixture(t)
  const {provider,managed,create,wait,action} = await start()
  const id = await managed()
  await provider({kind:'brave',key:randomUUID()})
  services.page = async url=>{pages.push(url); throw new Error('页面不可读')}
  const failed = await wait(await create(id,{materials:[lecture],urls:[reference],allowWeb:true,
    mode:'auto',search:'brave',query}))
  assert.equal(failed.errorCode,'PAGE_FAILED')
  const done = await wait(await action(failed,{action:'resume',skipFailed:true}))
  assert.equal(done.status,'completed')
  assert.deepEqual(pages,[reference])
  assert.equal(searches.length,1)
  assert.equal(done.usage.calls,2)
  assert.deepEqual(done.sources,failed.sources)
})

test('empty search records an evidence gap and preserves other sources',async t=>{
  const {start,services,pages} = fixture(t)
  const {provider,managed,create,wait} = await start()
  const id = await managed()
  await provider({kind:'brave',key:randomUUID()})
  services.search = async()=>{throw new AppError(422,'NO_RESULTS','未找到结果')}
  const data = {allowWeb:true,mode:'auto',search:'brave',query} as const
  const done = await wait(await create(id,{...data,materials:[lecture]}))
  assert.equal(done.status,'completed')
  assert.equal(done.usage.calls,1)
  assert.deepEqual(done.sources.map(s=>s.kind),['material'])
  assert.ok(done.gaps.some(g=>/搜索|检索|结果|网页/.test(g)))
  const empty = await wait(await create(id,data))
  assert.equal(empty.errorCode,'NO_EVIDENCE')
  assert.deepEqual(pages,[])
})

test('cancel aborts the service and restart requires explicit resume before another charge',async t=>{
  const {start,services} = fixture(t)
  const first = await start()
  const id = await first.managed()
  await first.provider({kind:'local',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'example'})
  const generate = services.generate
  const signals:AbortSignal[] = []
  services.generate = async(_c,_k,_s,_p,signal)=>{
    signals.push(signal)
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  }
  async function begin() {
    const job = await first.create(id,{materials:[lecture],model:'local',shareWithModel:true})
    return first.wait(job,r=>r.usage.calls===1)
  }
  const job = await begin()
  const cancelled = await first.action(job,{action:'cancel'})
  assert.equal(cancelled.status,'cancelled')
  assert.equal(signals[0].aborted,true)
  assert.deepEqual(cancelled.sources,job.sources)
  const active = await begin()
  await first.close()
  assert.equal(signals[1].aborted,true)
  const second = await start()
  assert.equal((await second.get(job.id)).status,'cancelled')
  const interrupted = await second.get(active.id)
  assert.equal(interrupted.errorCode,'INTERRUPTED')
  assert.deepEqual(interrupted.sources,active.sources)
  assert.equal(interrupted.usage.calls,1)
  assert.equal(signals.length,2)
  services.generate = generate
  const done = await second.wait(await second.action(interrupted,{action:'resume'}))
  assert.equal(done.status,'completed')
  assert.equal(done.usage.calls,2)
  assert.deepEqual(done.sources,active.sources)
})

test('manual citation review requires evidence, rejects changed notes and never retries a paid call',async t=>{
  const {start,mount,services} = fixture(t)
  const path=join(mount,'指定讲义.md')
  fs.writeFileSync(path,lecture.text)
  const {provider,request,wait,create,action,get}=await start()
  const {mounts}=await request<Capabilities>('/capabilities')
  const {id}=await request<Library>('/libraries',{kind:'connected',name:'只读',mountId:mounts[0].id},201)
  const [note]=await request<Entry[]>('/libraries/'+id+'/notes')
  await provider({kind:'local',endpoint:'http://127.0.0.1:11434/v1/chat/completions',model:'example'})
  let calls=0
  services.generate=async()=>{calls++;return {text:'心跳间隔为三十秒。',tokens:15}}
  const input:Partial<ResearchInput>={scope:{kind:'notes',ids:[note.id]},model:'local',shareWithModel:true,maxCalls:1}
  const bad=await wait(await create(id,input))
  assert.equal(bad.errorCode,'BAD_CITATION')
  for (const reviewedAnswer of ['[S1]','心跳间隔。','心跳间隔。[S9]'])
    await action(bad,{action:'review',reviewedAnswer},422)
  const edit={action:'review',reviewedAnswer:'讲义给出的心跳间隔是 30 秒。[S1]'} as const
  const done=await action(bad,edit)
  assert.equal(done.status,'completed')
  assert.equal(done.answer,edit.reviewedAnswer)
  assert.ok(done.reviewedAt)
  assert.equal(done.unverifiedDraft,undefined)
  assert.equal(done.usage.calls,1)
  assert.equal(calls,1)
  await action(bad,edit,409)
  await action(done,edit,422)
  assert.equal(fs.readFileSync(path,'utf8'),lecture.text)
  const stale=await wait(await create(id,input))
  fs.writeFileSync(path,'间隔已改为 10 秒。')
  await action(stale,edit,409)
  const conflict=await get(stale.id)
  assert.equal(conflict.errorCode,'DOC_CHANGED')
  assert.equal(conflict.answer,undefined)
  assert.equal(calls,2)
})

test('search skips unsafe, duplicate and unreadable hits, stops at the first body and never sends snippets',async t=>{
  const {start,services,pages,prompts}=fixture(t)
  const {provider,managed,create,wait}=await start()
  await provider({kind:'brave',key:randomUUID()})
  await provider({kind:'local',endpoint:'http://localhost:11434/v1/chat/completions',model:'example'})
  const page=services.page
  services.search=async()=>({links:['http://127.0.0.1/',reference,reference+'#second',source,source+'/more']
    .map(url=>({url,title:'搜索摘要不得用作正文'})),tokens:null})
  services.page=async(url,signal)=>{
    if(url===reference){ pages.push(url);throw new AppError(502,'FETCH_FAILED','不可读') }
    return page(url,signal)
  }
  const r=await wait(await create(await managed(),{mode:'auto',allowWeb:true,search:'brave',query,
    candidateLimit:5,maxCalls:4,model:'local',shareWithModel:true}))
  assert.equal(r.status,'completed')
  assert.deepEqual(pages,[reference,source])
  assert.deepEqual(r.sources.map(s=>s.url),[source])
  assert.ok(r.gaps.some(g=>g.includes('候选页未能读取')))
  assert.equal(r.failedPage,undefined)
  assert.equal(r.usage.calls,4)
  assert.equal(r.usage.fetches,2)
  assert.equal(r.usage.searches,1)
  assert.doesNotMatch(prompts[0].prompt,/搜索摘要/)
})

test('candidate switching survives restart and explicitly increased budget without a second search',async t=>{
  const {start,services,pages,searches}=fixture(t)
  const first=await start()
  await first.provider({kind:'brave',key:randomUUID()})
  const search=services.search, page=services.page
  services.search=async(...args)=>{const s=await search(...args);s.links.push({url:source,title:'第二项'});return s}
  services.page=async(url,signal)=>{
    if(url===reference){pages.push(url);throw Error('不可读取')}
    return page(url,signal)
  }
  const blocked=await first.wait(await first.create(await first.managed(),{
    mode:'auto',allowWeb:true,search:'brave',query,candidateLimit:5,maxCalls:2}))
  assert.equal(blocked.errorCode,'PAGE_FAILED')
  assert.equal(blocked.failedPage?.next,source)
  assert.equal(blocked.usage.calls,2)
  await first.action(blocked,{action:'resume',dnsRetry:true},422)
  await first.action(blocked,{action:'resume',nextPage:true},409)
  await first.close()
  const second=await start()
  const saved=await second.get(blocked.id)
  assert.deepEqual(saved,blocked)
  const done=await second.wait(await second.action(saved,{action:'resume',maxCalls:3,nextPage:true}))
  assert.equal(done.status,'completed')
  assert.equal(searches.length,1)
  assert.deepEqual(pages,[reference,source])
  assert.equal(done.sources[0].url,source)
  assert.equal(done.usage.calls,3)
})

test('dual-stack proxy answers pause a search hit until one encrypted lookup can retrieve its body',async t=>{
  const {start,services,searches}=fixture(t)
  const first=await start()
  await first.provider({kind:'searxng',endpoint:'http://127.0.0.1:8080/search'})
  const names:string[]=[], connections:string[]=[]
  const text='The search API accepts both GET and POST requests.'
  services.page=createServices(async ({url,signal,dnsRetry})=>{
    const ip=await pageAddress(url,['198.18.0.8','2001:2::8'],signal,dnsRetry,async host=>{
      names.push(host)
      return ['93.184.216.34']
    })
    connections.push(ip)
    return {status:200,headers:{'content-type':'text/html'},body:Buffer.from('<main>'+text+'</main>')}
  }).page
  const blocked=await first.wait(await first.create(await first.managed(),{
    mode:'auto',allowWeb:true,search:'searxng',query,candidateLimit:1,maxCalls:3}))
  assert.equal(blocked.errorCode,'PAGE_FAILED')
  assert.deepEqual(blocked.failedPage,{url:reference,proxyDNS:true})
  assert.deepEqual([names,connections,blocked.sources],[[],[],[]])
  const done=await first.wait(await first.action(blocked,{action:'resume',dnsRetry:true}))
  assert.equal(done.status,'completed')
  assert.equal(done.usage.calls,3)
  assert.equal(searches.length,1)
  assert.deepEqual(names,['example.org'])
  assert.deepEqual(connections,['93.184.216.34'])
  assert.deepEqual(done.sources.map(s=>[s.id,s.url,s.text]),[['S1',reference,text]])
  await first.close()
  const second=await start()
  assert.deepEqual(await second.get(done.id),done)
})

test('only benchmark answers may prompt for retry and none may be used as a destination',async()=>{
  const signal=new AbortController().signal
  const url=new URL(reference)
  const dual=['198.19.1.1','2001:2::1']
  let queries=0
  const lookup=async()=>{ queries++; return ['93.184.216.34'] }
  for (const other of ['2001:2:1::1','2001:2::1%eth0','2001:db8::1','::ffff:198.18.0.1','fd00::1',
    'fe80::1','::1','10.0.0.1','169.254.169.254','93.184.216.34','2606:4700:4700::1111']) {
    for (const retry of [false,true])
      await assert.rejects(pageAddress(url,[...dual,other],signal,retry,lookup),{code:'URL_DENIED'})
  }
  for (const unsafe of ['http://example.org','https://[2001:2::1]','https://93.184.216.34'])
    await assert.rejects(pageAddress(new URL(unsafe),dual,signal,true,lookup),{code:'URL_DENIED'})
  await assert.rejects(pageAddress(url,['2001:0002:0000:ffff:ffff:ffff:ffff:ffff'],signal,false,lookup),{code:'PROXY_DNS'})
  assert.equal(queries,0)
  for (const ips of [['2001:2::1'],[...dual,'93.184.216.34'],['93.184.216.34','fd00::1']])
    await assert.rejects(pageAddress(url,dual,signal,true,async()=>ips),{code:'URL_DENIED'})
})

test('a dual-stack retry blocks a changed private answer even on a same-host redirect',async()=>{
  const connected:string[]=[], names:string[]=[]
  const services=createServices(async ({url,signal,dnsRetry})=>{
    const answers=['198.18.0.8','2001:2::8']
    if (url.pathname==='/redirected') answers.push('fd00::1')
    connected.push(await pageAddress(url,answers,signal,dnsRetry,async host=>{
      names.push(host)
      return ['93.184.216.34']
    }))
    return {status:302,headers:{location:'/redirected'},body:Buffer.alloc(0)}
  })
  await assert.rejects(services.page(reference,new AbortController().signal,true),{code:'URL_DENIED'})
  assert.deepEqual(names,['example.org'])
  assert.deepEqual(connected,['93.184.216.34'])
})

test('encrypted DNS consent is bound to the blocked page and cannot reach the next page',async t=>{
  const {start,services,pages}=fixture(t)
  const {managed,create,action,wait}=await start()
  const page=services.page, dns:boolean[]=[]
  services.page=async(url,signal,retry)=>{
    dns.push(!!retry)
    if(url===reference && !retry) throw new AppError(403,'PROXY_DNS','代理返回保留地址。')
    return page(url,signal)
  }
  const input={allowWeb:true,urls:[reference,source]}
  const id=await managed()
  await create(id,{...input,dnsRetry:true} as Partial<ResearchInput>,422)
  const blocked=await wait(await create(id,input))
  assert.deepEqual(blocked.failedPage,{url:reference,proxyDNS:true})
  assert.equal(blocked.sources.length,0)
  await action(blocked,{action:'resume',nextPage:true},422)
  await action(blocked,{action:'resume',dnsRetry:true,skipFailed:true},422)
  const done=await wait(await action(blocked,{action:'resume',dnsRetry:true}))
  assert.equal(done.status,'completed')
  assert.deepEqual(dns,[false,true,false])
  assert.deepEqual(pages,[reference,source])
  assert.equal(done.usage.fetches,3)
  assert.equal(done.failedPage,undefined)
})

test('all failed search pages retain a gap, stop at five and respect an explicit skip',async t=>{
  const {start,services,pages}=fixture(t)
  const {provider,managed,create,wait,action}=await start()
  await provider({kind:'brave',key:randomUUID()})
  services.search=async()=>({links:Array.from({length:7},(_,i)=>({url:reference+i,title:'未验证摘要'})),tokens:null})
  services.page=async url=>{pages.push(url);throw Error('未验证摘要')}
  const failed=await wait(await create(await managed(),{
    mode:'auto',allowWeb:true,search:'brave',query,candidateLimit:5,maxCalls:10,materials:[lecture]}))
  assert.equal(failed.errorCode,'PAGE_FAILED')
  assert.equal(failed.usage.calls,6)
  assert.deepEqual(pages,[0,1,2,3,4].map(i=>reference+i))
  assert.equal(failed.failedPage?.next,undefined)
  const done=await wait(await action(failed,{action:'resume',skipFailed:true}))
  assert.deepEqual(done.sources.map(s=>s.text),[lecture.text])
  assert.doesNotMatch(JSON.stringify(done),/未验证摘要/)
  assert.equal(done.status,'completed')
})


test('suspended upstream can be skipped without charging again, and old queued searches keep their one-page limit',async t=>{
  const {start,database,services,pages}=fixture(t)
  const first=await start()
  const id=await first.managed()
  const config={kind:'searxng',endpoint:'http://127.0.0.1:8080/search'} as const
  await first.provider(config)
  let calls=0
  services.search=async()=>{
    calls++
    throw new AppError(503,'SEARCH_UNAVAILABLE','暂时不可用。')
  }
  const input={mode:'auto',search:'searxng',query,allowWeb:true} as const
  const blocked=await first.wait(await first.create(id,{...input,maxCalls:1}))
  const done=await first.wait(await first.action(blocked,{action:'resume',skipSearch:true,supplement:lecture.text}))
  assert.equal(calls,1)
  assert.equal(done.status,'completed')
  assert.equal(done.usage.calls,1)
  assert.deepEqual(done.sources.map(s=>s.text),[lecture.text])
  await first.create(id,{...input,candidateLimit:6},422)
  await first.create(id,{urls:[reference],allowWeb:true,candidateLimit:5},422)
  const legacy=await first.wait(await first.create(id,{...input,candidateLimit:5}))
  await first.close()
  const db=new DatabaseSync(database)
  try {
    db.prepare("UPDATE research SET state=json_remove(state,'$.steps[0].candidateLimit') WHERE id=?").run(legacy.id)
  } finally { db.close() }
  services.search=async()=>({links:[reference,source].map(url=>({url,title:'候选'})),tokens:null})
  services.page=async url=>{pages.push(url);throw Error('拒绝')}
  const second=await start()
  const failed=await second.wait(await second.action(legacy,{action:'resume'}))
  assert.equal(failed.errorCode,'PAGE_FAILED')
  assert.equal(failed.failedPage?.next,undefined)
  assert.deepEqual(pages,[reference])
})
