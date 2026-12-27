import type { DatabaseSync } from 'node:sqlite'
import { AppError } from '../../packages/contracts/index.ts'
import type { Connection, Provider, ProviderInput, ProviderKind } from '../../packages/contracts/research.ts'
import { hash, invalid } from './access.ts'
import { searchEndpoint } from './transport.ts'
import { normalizeConnection } from './providers.ts'

export type CredentialStore = (operation:'seal'|'open', value:string)=>Promise<string|null>

export const connectionSchema = `
  CREATE TABLE providers (
    kind TEXT PRIMARY KEY, endpoint TEXT NOT NULL, model TEXT NOT NULL,
    sealed TEXT, needsKey INTEGER NOT NULL
  ) STRICT;
`

type Stored = Connection & {sealed:string|null,needsKey:number}
const needKey = () => new AppError(422, 'MISSING_KEY', '请在连接设置中重新填写并保存此服务的密钥。')
const required = (kind:ProviderKind) => ['openai','deepseek','brave'].includes(kind)
const changed = () => new AppError(409, 'PROVIDER_CHANGED', '服务地址或模型已改变。请恢复原连接后继续，或按新设置另建研究。')
const identity = (c:Connection) => JSON.stringify([c.kind,c.endpoint,c.model])
const publicConfig = ({kind,endpoint,model}:Connection):Connection => ({kind,endpoint,model})

export class Connections {
  private readonly db: DatabaseSync
  private readonly credential?: CredentialStore
  private readonly temporary = new Map<ProviderKind,string>()
  private saving = false
  private readonly sharedSearch: boolean

  constructor(db: DatabaseSync, credential?: CredentialStore, sharedSearch=false) {
    this.sharedSearch = sharedSearch
    this.db = db
    this.credential = credential
  }

  private read(kind:ProviderKind):Stored|undefined {
    // A deployment preset shadows the owner's setting without replacing it.
    if (this.sharedSearch && kind==='searxng') return {kind,endpoint:searchEndpoint,model:'',sealed:null,needsKey:0}
    return this.db.prepare('SELECT * FROM providers WHERE kind=?').get(kind) as Stored|undefined
  }
  private describe(row:Stored):Provider {
    const keyStorage = row.sealed && this.credential ? 'system' : this.temporary.has(row.kind) ? 'session' : 'none'
    return {...publicConfig(row),configId:hash(identity(row)),keyStorage,hasKey:keyStorage !== 'none',
      needsKey:required(row.kind) || !!row.needsKey}
  }
  list():Provider[] {
    const rows = this.db.prepare('SELECT * FROM providers ORDER BY rowid').all() as Stored[]
    const list = rows.filter(row=>!this.sharedSearch || row.kind!=='searxng').map(row=>this.describe(row))
    if (this.sharedSearch) list.push({...this.describe(this.read('searxng')!),managed:true})
    return list
  }
  config(kind:ProviderKind) {
    const row = this.read(kind)
    if (!row) throw new AppError(422,'NOT_CONFIGURED','请先在连接设置中保存所选服务。')
    const config = publicConfig(row)
    if (identity(normalizeConnection(config,this.sharedSearch)) !== identity(config)) throw changed()
    return config
  }
  // A second window may have replaced the destination since consent was given.
  confirmed(kind:ProviderKind, configId:unknown) {
    const config = this.config(kind)
    if (configId !== hash(identity(config))) throw changed()
    return config
  }

  async save(input:ProviderInput):Promise<Provider> {
    if (this.sharedSearch && input.kind==='searxng')
      throw new AppError(403,'DEPLOYMENT_SEARCH','已启用随服务器部署的搜索，不能在这里替换。')
    if (this.saving) throw new AppError(409,'BUSY','正在保存连接，请稍后重试。')
    if (input.clearKey !== undefined && typeof input.clearKey !== 'boolean') throw invalid()
    if (input.key !== undefined && (typeof input.key !== 'string' || !/^[!-~]{0,4096}$/.test(input.key))) throw invalid()
    if (input.clearKey && input.key) throw invalid()
    const config = normalizeConnection(input)
    const {kind,endpoint,model} = config
    const last = this.read(kind)
    const preserve = !input.clearKey && last?.endpoint === endpoint
    let sealed = preserve ? last.sealed : null
    let temporary = preserve ? this.temporary.get(kind) : undefined
    this.saving = true
    try {
      if (input.key) {
        const payload = JSON.stringify([kind,endpoint,input.key])
        sealed = await this.credential?.('seal',payload) ?? null
        temporary = sealed ? undefined : input.key
      }
      if (required(kind) && !input.clearKey && !sealed && !temporary) throw needKey()
      const needsKey = !!(sealed || temporary || (preserve && last?.needsKey))
      this.db.prepare('INSERT OR REPLACE INTO providers VALUES (?,?,?,?,?)')
        .run(kind,endpoint,model,sealed,Number(needsKey))
      if (temporary) this.temporary.set(kind,temporary)
      else this.temporary.delete(kind)
      return this.describe(this.read(kind)!)
    } finally { this.saving = false }
  }

  // Re-validate the endpoint on every use, including resumption. Sessions
  // without an OS key store never write plaintext credentials to SQLite.
  async key(config:Connection):Promise<string> {
    const {kind,endpoint} = config
    if (identity(this.config(kind)) !== identity(config)) throw changed()
    const row = this.read(kind)!
    const key = this.temporary.get(kind)
    if (key) return key
    if (row.sealed && this.credential) {
      const payload = await this.credential('open',row.sealed)
      if (!payload) throw needKey()
      if (this.read(kind)?.sealed !== row.sealed || identity(this.config(kind)) !== identity(config)) throw changed()
      try {
        const [savedKind,savedEndpoint,value] = JSON.parse(payload)
        if (kind===savedKind && endpoint===savedEndpoint && typeof value==='string' && value) return value
      } catch { /* A damaged or misplaced sealed value must never be sent. */ }
      throw needKey()
    }
    if (required(kind) || row.needsKey) throw needKey()
    return ''
  }

  clearSession() { this.temporary.clear() }
}
