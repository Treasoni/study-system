import { lookup } from 'node:dns/promises'
import { request as http, type IncomingHttpHeaders } from 'node:http'
import { request as https } from 'node:https'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import { AppError } from '../../packages/contracts/index.ts'

export const searchEndpoint = 'http://searxng:8080/search'
export type NetworkRequest = {
  url: URL
  signal: AbortSignal
  purpose: 'page' | 'public' | 'configured' | 'sidecar'
  headers?: Record<string, string>
  body?: string
  dnsRetry?: boolean
}
type Reply = {status: number, body: Buffer, headers: IncomingHttpHeaders}
export type Transport = (req: NetworkRequest) => Promise<Reply>

const forbidden = () => new AppError(403, 'URL_DENIED', '只能读取公开网页，请检查网址、端口和跳转目标。')
const tooLarge = () => new AppError(413, 'RESPONSE_TOO_LARGE', '返回内容太大，请改用较短的材料。')
const hostname = (url: URL) => url.hostname.replace(/^\[|\]$/g, '')
export const loopback = (url: URL) => ['localhost', '127.0.0.1', '::1'].includes(hostname(url))

function publicAddress(address: string) {
  if (!isIP(address) || address.includes('%')) return false
  const ip = ipaddr.parse(address)
  if (ip.range() !== 'unicast') return false
  // Public IPv6 addresses are currently allocated from 2000::/3.
  return ip.kind() === 'ipv4' || (ip.toByteArray()[0] & 0xe0) === 0x20
}

export function publicURL(input: string) {
  if (typeof input !== 'string' || input.length > 4096 || /[\u0000-\u0020\\]/.test(input)) throw forbidden()
  const url = URL.parse(input)
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) throw forbidden()
  // Only public links are archived. Signed links and common login parameters
  // would otherwise end up in task snapshots, citation views and HTTP logs.
  for (const name of url.searchParams.keys()) {
    if (/(?:^|[_-])(?:access_?token|api_?key|auth|authorization|credential|jwt|key|pass(?:word)?|secret|session(?:id)?|sig(?:nature)?|token)$/i.test(name))
      throw new AppError(403, 'URL_DENIED', '请提供不含密钥、签名或登录参数的公开网址。')
  }
  const host = hostname(url).replace(/\.$/, '')
  if (isIP(host) ? !publicAddress(host) : (!host.includes('.') || /\.(localhost|local|internal|lan|home|onion)$/i.test(host)))
    throw forbidden()
  url.hash = ''
  return url
}

const deniedDNS = () => new AppError(403,'URL_DENIED','域名未解析到可验证的公网地址，已停止访问。请检查网络或代理的 DNS 设置。')

// A proxy may synthesize both 198.18.0.0/15 and 2001:2::/48. These
// addresses only qualify for a consent prompt, never a socket connection.
function isProxyAddress(ip:string) {
  const family=isIP(ip)
  if (family===4) return /^198\.1[89]\./.test(ip)
  return family===6 && !ip.includes('%') && ipaddr.parse(ip).range()==='benchmarking'
}

// A records must all belong to the requested name or to the last name in
// its CNAME chain. Records may arrive in any order. Only the socket layer
// selects an address, after it has checked every answer for public routing.
export function dnsAddresses(host:string,body:string):string[] {
  const name=(value:unknown)=>{
    if (typeof value!=='string' || !value || value==='.') throw deniedDNS()
    return value.toLowerCase().replace(/\.$/,'')
  }
  let response
  try { response=JSON.parse(body) } catch { throw deniedDNS() }
  if (response?.Status!==0 || response.TC!==false || !Array.isArray(response.Question) ||
      response.Question.length!==1 || response.Question[0]?.type!==1 ||
      name(response.Question[0].name)!==host || !Array.isArray(response.Answer)) throw deniedDNS()
  const aliases=new Map<string,string>()
  const ips:string[]=[]
  let owner:string|undefined
  for (const rr of response.Answer) {
    const from=name(rr?.name)
    if (rr.type===5 && !aliases.has(from)) aliases.set(from,name(rr.data))
    else if (rr.type===1 && typeof rr.data==='string' && isIP(rr.data)===4 && (!owner || owner===from)) {
      owner=from
      ips.push(rr.data)
    } else throw deniedDNS()
  }
  let target=host
  for (let i=0;i<aliases.size;i++) {
    const next=aliases.get(target)
    if (!next) throw deniedDNS()
    target=next
  }
  if (aliases.has(target) || target!==owner) throw deniedDNS()
  return ips
}

// Only an explicit retry of this HTTPS page can send its hostname to the
// resolver. The resolver gets no query terms, paths, service keys or cookies.
async function publicLookup(host:string, signal:AbortSignal) {
  const url = new URL('https://cloudflare-dns.com/dns-query')
  url.searchParams.set('name',host)
  url.searchParams.set('type','A')
  try {
    const reply = await download({url,signal,purpose:'public',headers:{Accept:'application/dns-json'}},'1.1.1.1')
    if (reply.status!==200 || reply.headers['content-type']?.split(';')[0].trim()!=='application/dns-json') throw deniedDNS()
    return dnsAddresses(host,reply.body.toString('utf8'))
  } catch {
    signal.throwIfAborted()
    throw new AppError(502,'DNS_FAILED','加密 DNS 查询失败。请检查网络、改用其他候选或粘贴网页正文。')
  }
}

export async function pageAddress(url:URL, addresses:string[], signal:AbortSignal, retry=false, lookupPublic=publicLookup) {
  const host=hostname(publicURL(url.href)).replace(/\.$/,'')
  signal.throwIfAborted()
  // Every answer must be synthetic. Never substitute IP literals or plain HTTP.
  if (url.protocol==='https:' && !isIP(host) && addresses.length && addresses.every(isProxyAddress)) {
    if (!retry) throw new AppError(403,'PROXY_DNS','代理为网页分配了保留地址，已停止访问。可检查系统 DNS 设置或手动重试。')
    addresses=await lookupPublic(host,signal)
    signal.throwIfAborted()
  }
  if (!addresses.length || !addresses.every(publicAddress)) throw deniedDNS()
  return addresses.find(a=>isIP(a)===4) ?? addresses[0]
}

async function resolve(req: NetworkRequest) {
  const {url, purpose, signal} = req
  if (purpose === 'page') publicURL(url.href)
  const sidecar = purpose === 'sidecar'
  if (sidecar && (url.origin + url.pathname !== searchEndpoint || req.body || req.headers?.Authorization)) throw forbidden()
  const privateService = purpose === 'configured' || sidecar
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (purpose === 'page' || sidecar || privateService && loopback(url)))) throw forbidden()
  if (url.username || url.password) throw forbidden()
  const host = hostname(url)
  if (privateService && host === 'localhost') return '127.0.0.1'
  const addresses = isIP(host) ? [host] : (await lookup(host, {all:true})).map(row=>row.address)
  signal.throwIfAborted()
  if (purpose==='page') return pageAddress(url,addresses,signal,req.dnsRetry)
  if (!addresses.length || !privateService && !addresses.every(publicAddress)) throw deniedDNS()
  return addresses.find(a=>isIP(a) === 4) ?? addresses[0]
}

// Pin the checked address for this socket. Keep the original URL for Host,
// certificate validation and SNI. Never reuse sockets between destinations.
function download(req: NetworkRequest, address: string) {
  const limit = req.purpose === 'page' ? 2 * 1024 * 1024 : 1024 * 1024
  const send = req.url.protocol === 'https:' ? https : http
  return new Promise<Reply>((accept, reject) => {
    const request = send(req.url, {
      method: req.body === undefined ? 'GET' : 'POST', signal: req.signal,
      headers: { 'User-Agent': 'Study-System-Research/2.0', 'Accept-Encoding':'identity', ...req.headers },
      agent: false, family: isIP(address),
      lookup: (_host, _options, callback) => callback(null, address, isIP(address))
    }, response => {
      const headers = response.headers
      const status = response.statusCode ?? 0
      if (status < 200 || status >= 300) {
        // Error bodies can contain credentials or echo the entire request.
        response.destroy()
        return accept({status, headers, body:Buffer.alloc(0)})
      }
      if (Number(headers['content-length']) > limit) {
        response.destroy()
        return reject(tooLarge())
      }
      if (headers['content-encoding'] && headers['content-encoding'] !== 'identity') {
        response.destroy()
        return reject(new AppError(422, 'UNSUPPORTED_ENCODING', '服务未按请求返回未压缩的正文。'))
      }
      let size = 0
      const chunks: Buffer[] = []
      response.on('error', reject)
      response.on('data', (chunk:Buffer) => {
        size += chunk.length
        if (size > limit) {
          reject(tooLarge())
          response.destroy()
        } else chunks.push(chunk)
      })
      response.on('end', () => accept({status, headers, body:Buffer.concat(chunks)}))
    })
    request.on('error', reject)
    request.end(req.body)
  })
}

export const transport: Transport = async req => {
  req.signal.throwIfAborted()
  const address = await resolve(req)
  req.signal.throwIfAborted()
  return download(req, address)
}
