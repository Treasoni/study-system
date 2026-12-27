import { useState } from 'react'
import { AppError } from '../../../packages/contracts/index.ts'
import { Check, CircleCheck, Globe, KeyRound, LoaderCircle, Plug, ScanText } from 'lucide-react'
import type { CheckResult, Provider, ProviderInput, ProviderKind, SearchKind } from '../../../packages/contracts/research.ts'
import { onServer, problem, request } from './client.ts'

type Setting = ProviderKind | 'page'
export const providerNames = {
  openai:'OpenAI', deepseek:'DeepSeek', custom:'自定义 API', local:'本地模型',
  builtin:'模型内置搜索', brave:'Brave Search', searxng:'SearXNG', page:'网页抓取'
}
export const models = ['openai','deepseek','custom','local'] as const
export const searches: SearchKind[] = ['builtin','brave','searxng']
export const providerReady = (provider?:Provider) => !!provider && (provider.hasKey || !provider.needsKey)
const groups: {name:string, items:readonly Setting[]}[] = [
  {name:'生成模型', items:models},
  {name:'独立搜索', items:['brave','searxng']},
  {name:'公开网页', items:['page']}
]
const examples = {
  local:'http://127.0.0.1:11434/v1/chat/completions',
  custom:'https://example.org/v1/chat/completions',
  searxng:'http://127.0.0.1:8080/search'
}
const hints: Record<Setting,string> = {
  openai:'使用 OpenAI 的生成接口。内置搜索需要模型支持，可单独检查。',
  deepseek:'使用 DeepSeek 官方接口。请填写服务商提供的模型名称。',
  custom:'使用兼容 OpenAI 聊天补全的 HTTPS 接口，地址要包含完整路径。',
  local:'连接本机已启动的聊天补全服务。例如 Ollama，请填已下载的模型名称。',
  brave:'使用 Brave 官方搜索 API。只发送你指定的公开检索词。',
  searxng:'填写自部署的搜索地址，并在服务中开启 JSON 输出。查询可能会发给上游搜索引擎。',
  page:'只读取下方指定的公开网页。请勿填写含凭证、私人信息或登录参数的链接。'
}

function SettingsForm({kind,provider,onSaved}:{
  kind:Setting, provider?:Provider, onSaved:(item:Provider)=>void
}) {
  const [endpoint,setEndpoint] = useState(provider?.endpoint ?? (kind==='local' || kind==='searxng' ? examples[kind] : ''))
  const [model,setModel] = useState(provider?.model ?? '')
  const [key,setKey] = useState('')
  const [clearKey,setClearKey] = useState(false)
  const [query,setQuery] = useState('')
  const [result,setResult] = useState<CheckResult>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [canRetryDNS,setCanRetryDNS] = useState(false)
  const page = kind==='page'
  const modelService = kind!=='brave' && kind!=='searxng' && !page
  const ownEndpoint = kind==='local' || kind==='custom' || kind==='searxng'
  const requiredKey = kind==='openai' || kind==='deepseek' || kind==='brave'
  const sameAddress = !ownEndpoint || provider?.endpoint===endpoint.trim()
  const hasKey = provider?.hasKey && sameAddress
  const missingKey = provider?.needsKey && !hasKey
  const changed = !provider || !sameAddress || clearKey || !!key || (modelService && model.trim()!==provider.model)
  const valid = (!ownEndpoint || endpoint.trim()) && (!modelService || model.trim())
    && (key.trim() || hasKey || !requiredKey && (!missingKey || clearKey))
  const testQuery = kind==='openai' || !modelService
  const canTest = !busy && (page || (!changed && providerReady(provider)))

  function reset() {
    setCanRetryDNS(false)
    setError('')
    setResult(undefined)
  }
  async function save() {
    if (busy || !valid || page) return
    reset()
    setBusy(true)
    try {
      const data:ProviderInput = {kind}
      if (ownEndpoint) data.endpoint = endpoint.trim()
      if (modelService) data.model = model.trim()
      if (key.trim()) data.key = key.trim()
      if (clearKey) data.clearKey = true
      const next = await request<Provider>('/providers',data)
      onSaved(next)
      setEndpoint(next.endpoint)
      setModel(next.model)
      setClearKey(false)
      setResult({message:providerReady(next)?'连接已保存。可在下方单独测试。':'密钥已移除。重新填写并保存密钥后可连接此服务。'})
    } catch(e) {setError(problem(e))}
    finally { setKey('');setBusy(false) }
  }
  async function test(search=false,dnsRetry=false) {
    if (!canTest) return
    reset()
    setBusy(true)
    try {
      const data = page ? {kind,url:query.trim(),dnsRetry:dnsRetry||undefined} : {
        kind:search && kind==='openai'?'builtin':kind,configId:provider?.configId,query:search?query.trim():undefined
      }
      setResult(await request<CheckResult>('/providers/test',data))
    } catch(e) {
      setCanRetryDNS(page && e instanceof AppError && ['PROXY_DNS','DNS_FAILED'].includes(e.code))
      setError(problem(e))
    } finally {setBusy(false)}
  }

  return <section className="rs-connection-form">
    <h3>{providerNames[kind]}</h3>
    <p className="rs-help">{onServer()&&kind==='local'?'使用服务器上的模型。回环地址指向运行服务的主机或容器。':hints[kind]}</p>
    <fieldset disabled={busy}>
      {provider?.managed && <p className="rs-help">已启用随服务器部署的 SearXNG。可以直接测试搜索。</p>}
      {!page && !provider?.managed && <>
        {ownEndpoint && <label>接口地址
          <input aria-label="接口地址" type="url" spellCheck={false} autoComplete="off" value={endpoint} maxLength={2048}
            onChange={e=>{setEndpoint(e.target.value);setKey('');setClearKey(false);reset()}} placeholder={examples[kind]}/>
        </label>}
        {modelService && <label>模型名称
          <input aria-label="模型名称" value={model} autoComplete="off" spellCheck={false} maxLength={128}
            onChange={e=>{setModel(e.target.value);reset()}} placeholder="与服务中显示的名称一致"/>
        </label>}
        <label><span>API 密钥{!requiredKey && '（可选）'}</span>
          <input aria-label="API 密钥" autoComplete="new-password" spellCheck={false} type="password" value={key} disabled={clearKey} maxLength={4096}
            onChange={e=>{setKey(e.target.value);reset()}} placeholder={hasKey?'已设置，留空保留':'请输入密钥'}/>
        </label>
        <p className="rs-help rs-security"><KeyRound/>{provider?.hasKey && !sameAddress
          ? '接口已修改，原密钥不会转发到新地址。'
          : provider?.keyStorage==='system'?'密钥已通过系统加密保存。':provider?.keyStorage==='session'
            ? '密钥仅本次服务运行时可用，重启后需要重新填写。':onServer()?'密钥仅在服务器运行期间有效，重启后需重新填写。':'应用不在浏览器中保存密钥。桌面端可用时使用系统加密，否则仅限本次运行。'}</p>
        {missingKey && <p role="alert">此连接缺少密钥，请重新填写并保存。{!requiredKey && '如果服务允许匿名访问，也可以移除密钥。'}</p>}
        {(hasKey || missingKey && !requiredKey) && <label className="check"><input type="checkbox" checked={clearKey} onChange={e=>{setKey('');setClearKey(e.target.checked);reset()}}/>保存时移除密钥</label>}
        <button type="button" className="primary" onClick={save} disabled={!changed || !valid}><Check/>保存连接</button>
        <hr/>
      </>}
      <h4>{page?'检查网页':'检查已保存的连接'}</h4>
      {!page && <p className="rs-help">测试会实际请求服务，可能产生费用。不会发送你的笔记。</p>}
      <div className="rs-inline">
        {modelService && <button type="button" className="outline" onClick={()=>test()} disabled={!canTest}><Plug/>测试生成</button>}
        {testQuery && <div className="rs-test">
          <input aria-label={page?'测试网址':'测试检索词'} type={page?'url':'text'} maxLength={page?2048:120}
            autoComplete="off" spellCheck={false} value={query} onChange={e=>{setQuery(e.target.value);reset()}}
            placeholder={page?'https://example.org/':'输入公开的检索词'}/>
          <button className="outline" type="button" disabled={!canTest || !query.trim()} onClick={()=>test(true)}>
            {page?<ScanText/>:<Globe/>}{page?'测试抓取':kind==='openai'?'测试内置搜索':'测试搜索'}
          </button>
        </div>}
      </div>
    </fieldset>
    {busy && <p role="status" className="rs-help"><LoaderCircle className="rs-spin"/>正在请求服务…</p>}
    {error && <p role="alert">{error}</p>}
    {canRetryDNS && <div>
      <p className="rs-help">若代理仍返回保留地址，可仅将此网页域名发给 Cloudflare 解析。不会发送路径或笔记。</p>
      <button className="outline" type="button" disabled={busy} onClick={()=>test(true,true)}>仅此页使用加密 DNS 重试</button>
    </div>}
    {result && <div role="status" className="rs-response">
      <b><CircleCheck/>{result.message}</b>
      {result.preview && <p>{result.preview}</p>}
      {result.links!=null && <small>可定位来源 {result.links} 条　</small>}
      {result.tokens!=null && <small>用量 {result.tokens} tokens</small>}
    </div>}
  </section>
}

export function Connections({providers,initial,onSaved}:{
  providers:Provider[],initial:Setting,onSaved:(item:Provider)=>void
}) {
  const [kind,setKind] = useState<Setting>(initial)
  return <div className="rs-connections">
    <nav aria-label="连接类型">
      {groups.map(group=><div key={group.name}>
        <h4>{group.name}</h4>
        {group.items.map(k=><button key={k} aria-pressed={kind===k} onClick={()=>setKind(k)}>
          {providerNames[k]}{providerReady(providers.find(p=>p.kind===k)) && <Check aria-hidden="true"/>}
        </button>)}
      </div>)}
    </nav>
    <SettingsForm key={kind} kind={kind} provider={providers.find(item=>item.kind===kind)} onSaved={onSaved}/>
  </div>
}
