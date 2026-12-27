import { api, AppError, protocol } from '../../../packages/contracts/index.ts'
import type { Capabilities } from '../../../packages/contracts/index.ts'
import type { Handshake } from '../../../packages/contracts/session.ts'

let peer: Handshake | undefined
export const onServer = () => peer?.mode==='server'
export const problem = (error:unknown) => error instanceof AppError ? error.message :
  onServer() ? '无法连接服务器。请检查网络后重试，已提交的任务保留在服务器上。' : '无法连接服务，请检查地址和网络后重试。'

async function exchange<T>(route:string, method:string, payload?:object, version?:string, key?:string):Promise<T> {
  const response = await fetch(api + route, {
    method, redirect:'error', cache:'no-store',
    signal:route==='/handshake'?AbortSignal.timeout(8000):undefined,
    headers: {
      'X-Study-Client': String(protocol),
      ...(peer && {'X-Study-Instance':peer.instance}),
      ...(payload && {'Content-Type':'application/json','Idempotency-Key':key ?? crypto.randomUUID()}),
      ...(version && {'If-Match':'"'+version+'"'})
    },
    body:payload && JSON.stringify(payload)
  })
  const data = await response.json()
  if (!response.ok) {
    const error=new AppError(response.status,data.code,data.message)
    if (onServer() && ['SESSION','INSTANCE_CHANGED','INCOMPATIBLE'].includes(data.code))
      window.dispatchEvent(new CustomEvent('study-locked',{detail:error}))
    throw error
  }
  return data
}
export function request<T>(route:string,payload?:object,version?:string,idempotencyKey?:string) {
  return exchange<T>(route,version?'PUT':payload?'POST':'GET',payload,version,idempotencyKey)
}
export const revoke = (id:string)=>exchange('/sessions/'+encodeURIComponent(id),'DELETE')

export async function connect() {
  const token=location.hash.slice(1)
  const next=await request<Handshake>('/handshake')
  if (next.protocol!==protocol || !next.instance || !['local','server'].includes(next.mode))
    throw new AppError(426,'INCOMPATIBLE','接口版本不匹配，请更新应用并重新打开。')
  if (peer && (peer.instance!==next.instance || peer.mode!==next.mode))
    throw new AppError(409,'INSTANCE_CHANGED','连接目标已更换，请重新打开。')
  peer=next
  if (token) {
    history.replaceState(null,'','/')
    if (!onServer()) await request('/sessions',{token})
  }
  if (onServer() && !peer.authenticated) return
  const caps=await request<Capabilities>('/capabilities')
  if (caps.protocol!==protocol || caps.instance!==peer.instance)
    throw new AppError(409,'INSTANCE_CHANGED','连接目标已更换，请重新打开。')
  return caps
}
