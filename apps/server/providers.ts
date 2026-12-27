import { createHash } from 'node:crypto'
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import { AppError } from '../../packages/contracts/index.ts'
import type { Connection, Excerpt, ProviderInput, ProviderKind } from '../../packages/contracts/research.ts'
import { searchEndpoint, loopback, publicURL, transport, type NetworkRequest, type Transport } from './transport.ts'

type Link = {title: string, url: string}
export type Services = {
  generate(config: Connection, key: string, system: string, prompt: string, signal: AbortSignal, outputLimit?:number, task?:'writing'|'editing'):
    Promise<{text: string, tokens: number | null}>
  search(config: Connection, key: string, query: string, signal: AbortSignal):
    Promise<{links: Link[], tokens: number | null}>
  page(url: string, signal: AbortSignal, dnsRetry?:boolean): Promise<Excerpt>
}

const endpoints = {
  openai: 'https://api.openai.com/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  brave: 'https://api.search.brave.com/res/v1/web/search',
  custom: '', local: '', searxng: ''
}
const invalid = (message: string) => new AppError(422, 'PROVIDER_INVALID', message)
const malformed = () => new AppError(502, 'INVALID_RESPONSE', '服务返回内容不完整或格式不兼容，请核对接口类型与模型。')
const unavailable = () => new AppError(502, 'FETCH_FAILED', '无法读取这个公开网页，请核对网址或改用粘贴正文。')
const credentials = () => new AppError(422, 'AUTH_FAILED', '请核对服务密钥与访问权限，再继续任务。')

export function normalizeConnection(input: ProviderInput, sharedSearch=false): Connection {
  if (!input || typeof input.kind !== 'string' || !Object.hasOwn(endpoints, input.kind))
    throw invalid('请选择支持的模型或搜索服务。')
  const {kind} = input
  const preset = endpoints[kind]
  const endpoint = input.endpoint ?? preset
  if (typeof endpoint !== 'string' || endpoint.length > 2048 || /[\s\\?#\u0000-\u001f]/.test(endpoint))
    throw invalid('请填写不含登录凭据、查询参数或片段的完整接口地址。')
  const url = URL.parse(endpoint)
  if (!url || url.username || url.password || !url.pathname.slice(1) ||
    !(sharedSearch && kind === 'searxng' && endpoint === searchEndpoint || url.protocol === 'https:' || url.protocol === 'http:' && loopback(url) && ['local','searxng'].includes(kind)))
    throw invalid('请填写完整的 HTTPS 接口路径。本机模型和本机 SearXNG 可使用回环 HTTP 地址。')
  if (preset && url.href !== preset) throw invalid('服务商预设地址不能更改。')
  if (kind === 'local' && !loopback(url)) throw invalid('本机模型限 127.0.0.1、localhost 或 [::1]。')
  let model = ''
  if (kind !== 'brave' && kind !== 'searxng') {
    if (typeof input.model !== 'string' || !input.model.trim() || input.model.length > 128 || /[\u0000-\u001f\u007f]/.test(input.model))
      throw invalid('请填写已开通或已部署的模型名称。')
    model = input.model.trim()
    if (kind === 'openai' && /-search(?:-|$)/i.test(model))
      throw invalid('请选择普通生成模型。网页搜索需单独授权。')
  }
  return {kind, model, endpoint:url.href}
}

function auth(kind: ProviderKind, key: string): Record<string,string> {
  if (!key && ['openai', 'deepseek', 'brave'].includes(kind)) throw credentials()
  if (!key) return {}
  if (!/^[\x21-\x7e]{1,4096}$/.test(key)) throw credentials()
  return kind === 'brave' ? {'X-Subscription-Token':key} : {Authorization:'Bearer ' + key}
}

function failure(status: number, page: boolean) {
  if (page) return unavailable()
  if (status === 401 || status === 403) return credentials()
  if (status === 402 || status === 429)
    return new AppError(429, 'QUOTA_EXCEEDED', '请求过于频繁或可用额度不足，请稍后重试或检查余额。')
  if (status >= 300 && status < 400) return invalid('服务尝试跳转，请填写最终接口地址。')
  if (status === 408 || status === 504)
    return new AppError(504, 'TIMEOUT', '服务响应超时，请稍后重试。')
  if (status >= 400 && status < 500)
    return invalid('服务未接受请求，请检查模型名称、上下文长度、工具权限及接口路径。')
  return new AppError(502, 'SERVICE_UNAVAILABLE', '服务暂时不可用，请检查连接后重试。')
}

async function send(network: Transport, req: NetworkRequest) {
  const {signal} = req
  const stop = () => signal.reason?.name === 'TimeoutError'
    ? new AppError(504, 'TIMEOUT', '请求超时，请检查连接或调整超时设置。')
    : new AppError(409, 'CANCELLED', '已停止本次请求。')
  if (signal.aborted) throw stop()
  let cancel: () => void
  const interrupted = new Promise<never>((_, reject) => {
    cancel = () => reject(stop())
    signal.addEventListener('abort', cancel, {once:true})
  })
  try {
    // Include DNS resolution in the deadline, even when the native resolver
    // cannot be interrupted. The transport rechecks the signal before connecting.
    return await Promise.race([network(req), interrupted])
  } catch (error) {
    if (signal.aborted) throw stop()
    if (error instanceof AppError) throw error
    throw failure(0, req.purpose === 'page')
  } finally {
    signal.removeEventListener('abort', cancel!)
  }
}

async function json(network: Transport, config: Connection, key: string, url: URL, signal: AbortSignal, data?: object) {
  const reply = await send(network, {
    signal, url, purpose:config.endpoint===searchEndpoint?'sidecar':endpoints[config.kind] ? 'public' : 'configured',
    headers: {Accept:'application/json', ...auth(config.kind,key), ...(data && {'Content-Type':'application/json'})},
    body: data && JSON.stringify(data)
  })
  if (reply.status < 200 || reply.status >= 300) throw failure(reply.status, false)
  if (!/^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(reply.headers['content-type'] ?? '')) throw malformed()
  try {
    const raw = new TextDecoder('utf-8', {fatal:true}).decode(reply.body)
    const result = JSON.parse(raw, (_name,value)=>{
      if (key.length >= 8 && typeof value === 'string' && value.includes(key)) throw malformed()
      return value
    })
    if (!result || typeof result !== 'object' || result.error) throw malformed()
    return result
  } catch { throw malformed() }
}

function tokens(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function searchLinks(candidates: unknown[]) {
  const links = new Map<string,Link>()
  for (const candidate of candidates) {
    const link = candidate as Partial<Link>
    if (!link || typeof link.url !== 'string') continue
    try {
      const url = publicURL(link.url)
      if (!links.has(url.href)) links.set(url.href, {
        url:url.href, title:typeof link.title === 'string' && link.title.trim() ? link.title.trim().slice(0,240) : url.hostname
      })
    } catch { /* A search result cannot authorize private browsing. */ }
    if (links.size === 5) break
  }
  if (!links.size) throw new AppError(422, 'NO_RESULTS', '没有可定位的公开来源，请更换检索词或补充材料。')
  return [...links.values()]
}

function article(html: string) {
  const document = parse(html)
  const main: string[] = []
  const body: string[] = []
  let title = '', publishedAt = ''
  function visit(node: DefaultTreeAdapterTypes.Node, inside: boolean, depth: number) {
    if (depth > 100) return
    if ('value' in node) {
      body.push(node.value)
      if (inside) main.push(node.value)
      return
    }
    if (!('childNodes' in node)) return
    const tag = 'tagName' in node ? node.tagName : ''
    if (tag === 'title') {
      title ||= node.childNodes.map(n=>'value' in n ? n.value : '').join('').trim()
      return
    }
    if ('attrs' in node) {
      if (node.attrs.some(a => a.name === 'hidden' || a.name === 'aria-hidden' && a.value === 'true')) return
      if (tag === 'meta' && node.attrs.some(a => ['property','name'].includes(a.name) && ['article:published_time','date'].includes(a.value))) {
        const date = node.attrs.find(a=>a.name==='content')?.value
        if (date && /^\d{4}-\d\d-\d\d/.test(date)) publishedAt = date.slice(0,10)
      }
    }
    if (/^(script|style|template|noscript|nav|footer|aside|iframe|svg|form)$/.test(tag)) return
    const primary = inside || tag === 'article' || tag === 'main'
    const boundary = /^(p|div|li|h[1-6]|br|tr|td|th|pre|section|blockquote)$/.test(tag)
    function emit(text: string) {
      body.push(text)
      if (primary) main.push(text)
    }
    if (boundary) emit('\n')
    if (/^h[1-6]$/.test(tag)) emit('#'.repeat(Number(tag[1]))+' ')
    for (const child of node.childNodes) visit(child,primary,depth+1)
    if (boundary) emit('\n')
  }
  visit(document, false, 0)
  return {title, publishedAt, text:main.join('').trim() || body.join('')}
}

function extract(url: URL, bytes: Buffer, type: string): Excerpt {
  const mime = type.split(';')[0].trim().toLowerCase()
  if (!['text/html','application/xhtml+xml','text/plain','text/markdown','application/markdown'].includes(mime))
    throw new AppError(422, 'PAGE_TYPE', '网页需提供 HTML、Markdown 或纯文本正文。')
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1] ?? 'utf-8'
  let raw: string
  try { raw = new TextDecoder(charset,{fatal:true}).decode(bytes) }
  catch { throw new AppError(422,'PAGE_ENCODING','网页编码无法识别，请改用粘贴正文。') }
  const parsed = mime.includes('html') ? article(raw) : {title:'',publishedAt:'',text:raw}
  const text = parsed.text.replace(/\r\n?/g, '\n').replace(/[ \t]+/g,' ').replace(/\n\s*\n/g,'\n').trim()
  if (text.replace(/\s/g,'').length < 20 || /^(?:#+\s*)?(?:access denied|403 forbidden|sign in to continue|请先登录|访问受限|请完成验证)/i.test(text))
    throw unavailable()
  const excerpt = text.slice(0,2400)
  const heading = /^#{1,6}\s+(.{1,120})/m.exec(excerpt)?.[1]
  return {
    title:(parsed.title || heading || url.hostname).slice(0,240),
    location:(heading ? heading + ' · ' : '') + '正文第 1–' + excerpt.length + ' 字符',
    version:createHash('sha256').update(bytes).digest('hex'), text:excerpt,
    publisher:url.hostname, url:url.href,
    ...(parsed.publishedAt && {publishedAt:parsed.publishedAt})
  }
}

export function createServices(network: Transport, sharedSearch=false): Services {
  return {
    async generate(input,key,system,prompt,signal,outputLimit=1024,task) {
      const config = normalizeConnection(input)
      if (config.kind === 'brave' || config.kind === 'searxng') throw invalid('请先选择生成模型。')
      const result = await json(network,config,key,new URL(config.endpoint),signal,{
        model:config.model, stream:false,
        ...(config.kind==='local' && task ? {temperature:0} : {}),
        ...(config.kind === 'openai' ? {max_completion_tokens:outputLimit, store:false} : {max_tokens:outputLimit}),
        messages:[{role:'system',content:system},{role:'user',content:prompt}]
      })
      const choice = result.choices?.[0]
      const text = choice?.message?.content
      if (typeof text !== 'string' || !text.trim() || text.length > 24000 || choice.message.refusal ||
        choice.message.tool_calls?.length || (choice.finish_reason && choice.finish_reason !== 'stop')) throw malformed()
      return {text:text.trim(), tokens:tokens(result.usage?.total_tokens)}
    },
    async search(input,key,query,signal) {
      const config = normalizeConnection(input,sharedSearch)
      if (config.endpoint===searchEndpoint && key) throw invalid('内置搜索不接受密钥。')
      if (!query.trim() || query.length > 400) throw invalid('请填写不超过 400 字的公开检索词。')
      if (config.kind === 'openai') {
        const result = await json(network,config,key,new URL('https://api.openai.com/v1/responses'),signal,{
          model:config.model, store:false, max_output_tokens:1024, max_tool_calls:1,
          tools:[{type:'web_search'}], tool_choice:'required', input:query
        })
        if (result.status !== 'completed' || !Array.isArray(result.output)) throw malformed()
        const candidates: unknown[] = []
        let searched = false
        for (const item of result.output) {
          if (item?.type === 'web_search_call') {
            if (item.status !== 'completed') throw new AppError(502,'SEARCH_FAILED','模型的内置搜索未完成。请核对该模型的搜索权限。')
            searched = true
          }
          if (item?.type !== 'message' || !Array.isArray(item.content)) continue
          for (const block of item.content) {
            if (block?.type !== 'output_text' || !Array.isArray(block.annotations)) continue
            for (const annotation of block.annotations) if (annotation?.type === 'url_citation') candidates.push(annotation)
          }
        }
        if (!searched) throw new AppError(422,'SEARCH_UNSUPPORTED','模型未执行搜索，请核对工具支持情况。')
        return {links:searchLinks(candidates), tokens:tokens(result.usage?.total_tokens)}
      }
      const url = new URL(config.endpoint)
      url.searchParams.set('q',query)
      if (config.kind === 'brave') url.searchParams.set('count','5')
      else if (config.kind === 'searxng') url.searchParams.set('format','json')
      else throw invalid('请选择已支持的搜索方式。')
      const result = await json(network,config,key,url,signal)
      const rows = config.kind === 'brave' ? result.web?.results : result.results
      if (!Array.isArray(rows)) throw malformed()
      // SearXNG may return HTTP 200 while its upstream engines are suspended.
      // Keep this search resumable. Do not expose provider details or retry it
      // without permission, and still accept usable results from other engines.
      if (config.kind==='searxng' && !rows.length && Array.isArray(result.unresponsive_engines) &&
          result.unresponsive_engines.length)
        throw new AppError(503,'SEARCH_UNAVAILABLE','搜索上游暂时不可用或已限流，本次未取得候选。请稍后继续，或改用指定网址。')
      return {links:searchLinks(rows), tokens:null}
    },
    async page(input,signal,dnsRetry) {
      let url = publicURL(input)
      for (let hops=0; hops<=3; hops++) {
        const reply = await send(network,{url,signal,purpose:'page',dnsRetry})
        if ([301,302,303,307,308].includes(reply.status)) {
          const dest = reply.headers.location && URL.parse(reply.headers.location, url)
          if (!dest || dest.hostname !== url.hostname || (url.protocol === 'https:' && dest.protocol !== 'https:'))
            throw new AppError(403,'PAGE_REDIRECT','页面跳转超出授权范围，请核对并直接提供最终公开网址。')
          url = publicURL(dest.href)
          continue
        }
        if (reply.status !== 200) throw unavailable()
        return extract(url,reply.body,reply.headers['content-type'] ?? '')
      }
      throw unavailable()
    }
  }
}

export const services: Services = createServices(transport)
