import { api, AppError, protocol } from '../../../packages/contracts/index.ts'
import type { Capabilities } from '../../../packages/contracts/index.ts'

export const problem = (error:unknown) => error instanceof AppError ? error.message : '无法连接本机服务，请检查应用是否还在运行。'

export async function request<T>(route: string, payload?: object, version?: string, idempotencyKey?: string): Promise<T> {
  const response = await fetch(api + route, payload ? {
    method: version ? 'PUT' : 'POST',
    headers: {
      'X-Study-Client': String(protocol), 'Content-Type':'application/json',
      'Idempotency-Key': idempotencyKey ?? crypto.randomUUID(), ...(version ? {'If-Match': '"' + version + '"'} : {})
    },
    body: JSON.stringify(payload)
  } : {})
  const data = await response.json()
  if (!response.ok) throw new AppError(response.status, data.code, data.message)
  return data
}

export async function connect() {
  const token = location.hash.slice(1)
  if (token) {
    history.replaceState(null, '', '/')
    await request('/sessions', {token})
  }
  const capabilities = await request<Capabilities>('/capabilities')
  if (capabilities.protocol !== protocol)
    throw new AppError(409, 'INCOMPATIBLE', '接口版本不匹配，请更新应用并重新打开。')
  return capabilities
}
