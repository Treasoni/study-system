import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { api } from '../../packages/contracts/index.ts'
import type { ProviderInput, ProviderKind, ResearchAction, ResearchInput, CheckResult } from '../../packages/contracts/research.ts'
import type { Libraries } from '../../packages/storage/libraries.ts'
import { body, checkKey, field, invalid } from './access.ts'
import { Connections, type CredentialStore } from './connections.ts'
import { createServices, services, type Services } from './providers.ts'
import { modelKinds, searchKinds, shortText, ResearchQueue } from './research.ts'
import { publicURL, transport } from './transport.ts'

type Item = {Params:{id:string}}
export type ResearchOptions = {services?:Services, credential?:CredentialStore, sharedSearch?:boolean}

export function registerResearch(app:FastifyInstance, db:DatabaseSync, libraries:Libraries, options:ResearchOptions) {
  const profiles = new Connections(db,options.credential,options.sharedSearch)
  const tools = options.services ?? (options.sharedSearch ? createServices(transport,true) : services)
  const tasks = new ResearchQueue(db,libraries,profiles,tools)
  const shutdown = new AbortController()
  app.addHook('preClose',async()=>{
    shutdown.abort()
    tasks.close()
    profiles.clearSession()
  })

  function key(req:FastifyRequest) {
    const key=field(req.headers['idempotency-key'])
    checkKey(db,key,'research_requests')
    return key
  }

  app.get(api+'/providers',()=>profiles.list())
  app.post(api+'/providers',req=>{
    const input=body(req,['kind'],['model','endpoint','key','clearKey'])
    return profiles.save(input as ProviderInput)
  })
  app.post(api+'/providers/test',async(req):Promise<CheckResult>=>{
    const {kind,url,query,configId,dnsRetry}=body(req,['kind'],['url','query','configId','dnsRetry'])
    if (dnsRetry!==undefined && (kind!=='page' || dnsRetry!==true)) throw invalid()
    const signal=AbortSignal.any([shutdown.signal,AbortSignal.timeout(30000)])
    if (kind==='page') {
      const page=await tools.page(publicURL(shortText(url,2048)).href,signal,dnsRetry===true)
      return {message:'已读取公开网页正文',preview:page.title+' · '+page.location+'\n'+page.text.slice(0,240)}
    }
    const type=field(kind)
    if (!modelKinds.includes(type) && !searchKinds.includes(type)) throw invalid()
    const config=profiles.confirmed(type==='builtin'?'openai':type as ProviderKind,configId)
    const credential=await profiles.key(config)
    if (searchKinds.includes(type)) {
      const result=await tools.search(config,credential,shortText(query,120),signal)
      return {message:'搜索返回 '+result.links.length+' 个候选网页',links:result.links.length,
        preview:result.links[0]?.title?.slice(0,180),tokens:result.tokens ?? undefined}
    }
    const result=await tools.generate(config,credential,'你正在执行连接测试。','请仅用中文回复“连接成功”。',signal)
    return {message:'已收到模型回复',preview:result.text.slice(0,180),tokens:result.tokens ?? undefined}
  })

  app.post(api+'/research',{bodyLimit:14*1024*1024},(req,res)=>{
    const input=body(req,['libraryId','goal','mode','maxCalls','timeoutMs','allowWeb','shareWithModel'],
      ['scope','model','readingOrder','materials','urls','search','candidateLimit','query','searchConfigId','modelConfigId'])
    const result=tasks.create(input as ResearchInput,key(req))
    return res.code(202).send(result)
  })
  app.get<{Querystring:{libraryId:string}}>(api+'/research',req=>tasks.list(field(req.query.libraryId)))
  app.get<Item>(api+'/research/:id',req=>tasks.get(req.params.id))
  app.post<Item>(api+'/research/:id/actions',req=>{
    const action=body(req,['action','version'],['maxCalls','acceptChanges','skipFailed','skipSearch','nextPage','dnsRetry','supplement','reviewedAnswer'])
    return tasks.action(req.params.id,action as ResearchAction,key(req))
  })
  app.post<Item>(api+'/research/:id/delete',req=>{
    tasks.remove(req.params.id,body(req,['version']).version)
    return {ok:true}
  })
  return {tasks,profiles,tools}
}
