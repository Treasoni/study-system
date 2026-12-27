import { createHash } from 'node:crypto'
import { api, protocol } from '../../packages/contracts/index.ts'

const addressHelp = '请输入完整的 HTTPS 服务器地址，不含账号、路径或参数。本机可用 http://127.0.0.1 加端口。'
const unavailable = '无法连接服务器。请检查地址、网络和证书，然后重试。本机任务仍会继续。'
const wrongService = '这个地址没有返回 Study System 服务器信息。请检查地址和部署模式。'
const incompatible = '桌面版与服务器的协议不兼容。请升级到相互兼容的版本后重试。'

export class ConnectionError extends Error {}

export function serverOrigin(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length > 1024 || !/^https?:\/\/[^\s/?#%\\@\u0000-\u001f\u007f:]+(?::\d+)?\/?$/i.test(text)
    && !/^https?:\/\/\[[a-f0-9:]+\](?::\d+)?\/?$/i.test(text)) throw new ConnectionError(addressHelp)
  let url
  try { url = new URL(text) } catch { throw new ConnectionError(addressHelp) }
  // HTTP is only available for an explicitly spelled out loopback address.
  if (url.port === '0' || url.protocol === 'http:' &&
      !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/i.test(text)) throw new ConnectionError(addressHelp)
  return url.origin
}

// No session cookies, redirects or arbitrary response text from the candidate
// origin may reach the address dialog. Limit both response size and duration.
export async function negotiate(input, request, signal) {
  const origin = serverOrigin(input)
  try {
    const response = await request(origin + api + '/handshake', {
      signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Accept: 'application/json', 'X-Study-Client': String(protocol) }
    })
    if (response.status === 426) throw new ConnectionError(incompatible)
    if (response.status !== 200 || response.redirected || !response.body ||
        !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? ''))
      throw new ConnectionError(wrongService)
    const data = new Uint8Array(4096)
    let size = 0
    for await (const bytes of response.body) {
      if (size + bytes.byteLength > data.length) throw new ConnectionError(wrongService)
      data.set(bytes, size)
      size += bytes.byteLength
    }
    const info = JSON.parse(new TextDecoder().decode(data.subarray(0, size)))
    if (info?.mode !== 'server' || typeof info.instance !== 'string' ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(info.instance)) throw new ConnectionError(wrongService)
    if (info.protocol !== protocol) throw new ConnectionError(incompatible)
    const partition = 'study-server-' + createHash('sha256').update(origin + '\n' + info.instance).digest('hex')
    return { origin, instance: info.instance, partition }
  } catch (error) {
    if (error instanceof ConnectionError) throw error
    throw new ConnectionError(unavailable)
  }
}

export function allowedRequest(origin, request) {
  let url
  try { url = new URL(request.url) } catch { return false }
  if (url.origin !== origin || url.username || url.password || request.resourceType === 'subFrame') return false
  if (url.protocol === 'blob:') return request.resourceType === 'image'
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  return request.resourceType !== 'mainFrame' || (url.pathname === '/' && !url.search)
}

export function allowedDownload(origin, initiator, url) {
  if (initiator !== origin || !allowedRequest(origin, { url })) return false
  return /^\/api\/v1\/(?:assets\/[\w-]+|(?:writing|edits)\/[\w-]+\/markdown)$/.test(new URL(url).pathname)
}
