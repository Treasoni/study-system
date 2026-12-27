import type { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { api, AppError, protocol } from '../../packages/contracts/index.ts'
import { ownerAccess, deviceLifetime, type ServerAccess } from './owner.ts'
import type { Handshake } from '../../packages/contracts/session.ts'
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
export type MountOptions = {
  mounts?: string[]
  pickFolder?: () => Promise<string | null>
  server?: ServerAccess
}

export function registerAccess(app: FastifyInstance, instance: string, options: MountOptions, db: DatabaseSync) {
  const owner = options.server && ownerAccess(db, instance, options.server)
  const configured = options.mounts ?? []
  let mounts = owner ? [] : configured.map(grant)
  const launch = owner ? '' : secret()
  const deadline = Date.now() + 10 * 60_000
  let used = false
  const localSessions = new Map<string, number>()
  const cookie = (owner?.secure ? '__Host-study_' : 'study_') + instance
  const attributes = (owner?.secure ? 'Secure; Path=/' : 'Path=' + api) + '; HttpOnly; SameSite=Strict; Max-Age='
  const sessionKey = (req: FastifyRequest) => hash(req.headers.cookie?.split(/; */)
    .find(c => c.startsWith(cookie + '='))?.slice(cookie.length + 1) ?? '')
  const authenticated = (req: FastifyRequest) => owner ? owner.authenticated(sessionKey(req))
    : (localSessions.get(sessionKey(req)) ?? 0) > Date.now()
  const requireSession = (req: FastifyRequest) => {
    if (!authenticated(req))
      throw new AppError(401, 'SESSION', owner ? '请重新登录服务器。' : '请重新从启动入口打开应用。')
  }

  app.addHook('onRequest', async (req, res) => {
    res.header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
    const port = req.raw.socket.localPort!
    const local = '127.0.0.1:' + port
    const route = req.routeOptions.url
    if (owner && route === '/health' && req.headers.host === local && !req.headers.origin &&
        ['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(req.raw.socket.remoteAddress ?? '')) return
    const origin = owner ? owner.origin(port) : 'http://' + local
    const writing = req.method !== 'GET' && req.method !== 'HEAD'
    const client = req.headers['x-study-client']
    if (req.headers.host !== new URL(origin).host || ((writing || req.headers.origin !== undefined) && req.headers.origin !== origin)
      || (writing && client === undefined) || (!owner && writing && client !== String(protocol))) {
      throw new AppError(403, 'ORIGIN', owner ? '请从已配置的服务器地址打开应用。' : '请从本机应用窗口操作。')
    }
    if (client !== undefined && client !== String(protocol))
      throw new AppError(426, 'INCOMPATIBLE', '接口版本不匹配，请更新应用后重新打开。')
    if (req.headers['x-study-instance'] !== undefined && req.headers['x-study-instance'] !== instance)
      throw new AppError(409, 'INSTANCE_CHANGED', '服务器实例已变更，请重新确认连接。')
    if (route === '/' || route === '/assets/:name' || route === api + '/handshake' ||
        (route === api + '/sessions' && req.method === 'POST')) return
    requireSession(req)
  })
  // A device may have been revoked while a large upload was in progress.
  if (owner) app.addHook('preHandler', async req => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.routeOptions.url !== api + '/sessions')
      requireSession(req)
  })
  if (owner) app.get('/health', () => ({ok:true}))
  app.get(api + '/handshake', (req): Handshake => ({
    protocol, instance, mode: owner ? 'server' : 'local', authenticated: authenticated(req)
  }))
  app.post(api + '/sessions', {bodyLimit:4096}, async (req, res) => {
    const value = secret()
    if (owner) {
      const {password, device} = body(req, ['password', 'device'])
      await owner.login(password, device, sessionKey(req), hash(value))
    } else {
      const {token} = body(req, ['token'])
      if (used || token !== launch || Date.now() > deadline) {
        throw new AppError(401, 'LAUNCH', '入口已失效，请重新启动应用。')
      }
      used = true
      localSessions.set(hash(value), Date.now() + 12 * 3600_000)
    }
    res.header('Set-Cookie', cookie + '=' + value + '; ' + attributes + (owner ? deviceLifetime : 43200))
    return {protocol}
  })
  app.delete(api + '/sessions/current', (req, res) => {
    if (owner) owner.logout(sessionKey(req))
    else localSessions.delete(sessionKey(req))
    res.header('Set-Cookie', cookie + '=; ' + attributes + '0')
    return {ok:true}
  })
  if (owner) {
    app.get(api + '/sessions', req => owner.devices(sessionKey(req)))
    app.delete<{Params:{id:string}}>(api + '/sessions/:id', req => {
      owner.revoke(field(req.params.id), sessionKey(req))
      return {ok:true}
    })
  }
  app.get(api + '/capabilities', (): Capabilities => {
    if (owner) {
      // A detached volume should not block access to other libraries. Reattach
      // with a new grant whenever its root or directory identity has changed.
      mounts = configured.flatMap(path => {
        try {
          const next = grant(path)
          return [mounts.find(m => m.root === next.root && m.identity === next.identity) ?? next]
        } catch { return [] }
      })
    }
    return {
      protocol, instance, desktop: !owner && !!options.pickFolder, mounts: mounts.map(({id,name}) => ({id,name})),
      ...(owner && mounts.length < configured.length ? {unavailableMounts: configured.length - mounts.length} : {})
    }
  })
  if (!owner && options.pickFolder) app.post(api + '/mounts/pick', async () => {
    const folder = await options.pickFolder!()
    if (!folder) return null
    const selected = grant(folder)
    mounts.push(selected)
    return {id: selected.id, name: selected.name}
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
