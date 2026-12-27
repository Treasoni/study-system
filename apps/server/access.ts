import type { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { api, AppError, protocol } from '../../packages/contracts/index.ts'
import type { Capabilities } from '../../packages/contracts/index.ts'

export const secret = () => randomBytes(32).toString('hex')
export const hash = (text: string) => createHash('sha256').update(text).digest('hex')
export const invalid = () => new AppError(422, 'INVALID_INPUT', '请检查输入内容。')
// Request keys are unique across the instance, even across task families.
const requestTables=['requests','job_requests','research_requests','preference_requests','writing_requests','edit_requests','management_requests'] as const
export function checkKey(db:DatabaseSync,key:string,owner:typeof requestTables[number]) {
  const others=requestTables.filter(table=>table!==owner)
  const query=others.map(table=>'SELECT 1 FROM '+table+' WHERE key=?').join(' UNION ALL ')
  if (db.prepare(query).get(...others.map(()=>key)))
    throw new AppError(409,'KEY_CONFLICT','请求编号已用于其他操作。')
}

export function body(req: FastifyRequest, required: string[], optional: string[] = []) {
  const data = req.body
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || Object.keys(data).some(key => !required.includes(key) && !optional.includes(key))
    || required.some(key => !Object.hasOwn(data, key))) throw invalid()
  return data as Record<string, unknown>
}
export function field(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw invalid()
  return value
}

type Grant = {id: string, name: string, root: string, identity: string}
function grant(path: string): Grant {
  const resolved = resolve(path)
  const root = realpathSync(resolved)
  const info = lstatSync(resolved, {bigint: true})
  if (!info.isDirectory() || !basename(root)) throw invalid()
  return {id: randomUUID(), name: basename(root), root, identity: info.dev + ':' + info.ino}
}
export type MountOptions = {mounts?: string[], pickFolder?: () => Promise<string | null>}

export function registerAccess(app: FastifyInstance, instance: string, options: MountOptions) {
  const mounts = (options.mounts ?? []).map(grant)
  const publicGrant = ({id, name}: Grant) => ({id, name})
  const launch = secret()
  const deadline = Date.now() + 10 * 60_000
  let used = false
  const sessions = new Map<string, number>()
  const cookie = 'study_' + instance
  const sessionKey = (req: FastifyRequest) => hash(req.headers.cookie?.split(/; */)
    .find(c => c.startsWith(cookie + '='))?.slice(cookie.length + 1) ?? '')
  const authenticated = (req: FastifyRequest) => (sessions.get(sessionKey(req)) ?? 0) > Date.now()

  app.addHook('onRequest', async (req, res) => {
    res.header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
    const host = '127.0.0.1:' + req.raw.socket.localPort
    const writing = req.method !== 'GET' && req.method !== 'HEAD'
    if (req.headers.host !== host || ((writing || req.headers.origin) && req.headers.origin !== 'http://' + host)
      || (writing && req.headers['x-study-client'] !== String(protocol))) {
      throw new AppError(403, 'ORIGIN', '请从本机应用窗口操作。')
    }
    // All routes except the static web shell and session exchange require a live session.
    const route = req.routeOptions.url
    if (route === '/' || route === '/assets/:name' || (route === api + '/sessions' && req.method === 'POST')) return
    if (!authenticated(req)) throw new AppError(401, 'SESSION', '请重新从启动入口打开应用。')
  })
  app.post(api + '/sessions', (req, res) => {
    const {token} = body(req, ['token'])
    if (used || token !== launch || Date.now() > deadline) {
      throw new AppError(401, 'LAUNCH', '入口已失效，请重新启动应用。')
    }
    used = true
    const value = secret()
    sessions.set(hash(value), Date.now() + 12 * 3600_000)
    res.header('Set-Cookie', cookie + '=' + value + '; HttpOnly; Path=/api/v1; SameSite=Strict; Max-Age=43200')
    return {protocol}
  })
  app.delete(api + '/sessions/current', (req, res) => {
    sessions.delete(sessionKey(req))
    res.header('Set-Cookie', cookie + '=; HttpOnly; Path=/api/v1; SameSite=Strict; Max-Age=0')
    return {ok:true}
  })
  app.get(api + '/capabilities', (): Capabilities => ({
    protocol, instance, desktop: !!options.pickFolder, mounts: mounts.map(publicGrant)
  }))
  if (options.pickFolder) app.post(api + '/mounts/pick', async () => {
    const folder = await options.pickFolder!()
    if (!folder) return null
    const selected = grant(folder)
    mounts.push(selected)
    return publicGrant(selected)
  })
  function resolveMount(id: string) {
    const mount = mounts.find(m => m.id === id)
    if (mount) {
      try {
        const current = grant(mount.root)
        if (current.root === mount.root && current.identity === mount.identity) return mount.root
      } catch { /* Grant is no longer valid. */ }
    }
    throw new AppError(403, 'NO_MOUNT', '目录授权无效，请重新选择。')
  }
  return {launch, resolveMount, authenticated}
}
