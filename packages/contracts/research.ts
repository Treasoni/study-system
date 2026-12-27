export type ModelKind = 'openai' | 'deepseek' | 'custom' | 'local'
export type SearchKind = 'builtin' | 'brave' | 'searxng'
export type ProviderKind = ModelKind | Exclude<SearchKind,'builtin'>
export type Connection = {kind:ProviderKind, endpoint:string, model:string}
export type Provider = Connection & {managed?:boolean,configId:string,hasKey:boolean,needsKey:boolean,keyStorage:'system'|'session'|'none'}
export type ProviderInput = {kind:ProviderKind, endpoint?:string, model?:string, key?:string, clearKey?:boolean}
export type Usage = {calls:number, searches:number, fetches:number, tokens:number|null}
export type Material = {kind:'text',name:string,text:string} | {kind:'file',name:string,base64:string}
export type Scope = {kind:'library'} | {kind:'folder',id:string} | {kind:'notes',ids:string[]}
export type ResearchInput = {
  libraryId:string
  goal:string
  mode:'selected'|'auto'
  model?:ModelKind
  search?:SearchKind
  candidateLimit?:number
  modelConfigId?:string
  searchConfigId?:string
  query?:string
  readingOrder?:boolean
  materials?:Material[]
  urls?:string[]
  scope?:Scope
  allowWeb:boolean
  shareWithModel:boolean
  maxCalls:number
  timeoutMs:number
}
export type SourceKind = 'material'|'note'|'url'|SearchKind
export type Excerpt = {
  title:string
  location:string
  text:string
  version:string
  url?:string
  noteId?:string
  publisher?:string
  publishedAt?:string
}
export type Source = Excerpt & {id:string,kind:SourceKind,checkedAt:number}
export type ResearchStatus = 'running'|'blocked'|'completed'|'cancelled'
export type ResearchSummary = {
  id:string
  libraryId:string
  goal:string
  mode:'selected'|'auto'
  model?:ModelKind
  search?:SearchKind
  status:ResearchStatus
  message:string
  version:number
  createdAt:number
  updatedAt:number
  maxCalls:number
  usage:Usage
  sourceCount:number
}
export type Research = ResearchSummary & {
  allowWeb:boolean
  shareWithModel:boolean
  modelConfig?:Connection
  searchConfig?:Connection
  materialCount:number
  query?:string
  sources:Source[]
  gaps:string[]
  errorCode?:string
  failedPage?:{url:string, next?:string, proxyDNS:boolean}
  unverifiedDraft?:string
  reviewedAt?:number
  answer?:string
}
export type ResearchAction = {
  action:'resume'|'cancel'|'review'
  version:number
  maxCalls?:number
  acceptChanges?:boolean
  skipFailed?:boolean
  skipSearch?:true
  nextPage?:true
  dnsRetry?:true
  supplement?:string
  reviewedAnswer?:string
}

export function validCitations(text:string,sources:Source[]) {
  const ids=[...text.matchAll(/\[(S\d+)\]/g)].map(m=>m[1])
  return ids.length>0 && ids.every(id=>sources.some(s=>s.id===id)) &&
    /[\p{L}\p{N}]/u.test(text.replace(/\[S\d+\]/g,''))
}
export type CheckResult = {message:string,preview?:string,tokens?:number,links?:number}
