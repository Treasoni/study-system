import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, BookOpenText, ChevronDown, CircleStop, FileSearch, History, LibraryBig, LoaderCircle, Plus, RefreshCw, Settings2, Trash2 } from 'lucide-react'
import type { Entry, Library } from '../../../packages/contracts/index.ts'
import { validCitations } from '../../../packages/contracts/research.ts'
import type { Provider, ProviderKind, Research as RecordData, ResearchAction, ResearchStatus, ResearchSummary, Source } from '../../../packages/contracts/research.ts'
import { Dialog } from './Library.tsx'
import { Connections, providerNames } from './Connections.tsx'
import { ResearchForm } from './ResearchForm.tsx'
import { problem, request } from './client.ts'
import './research.css'

const labels = {running:'研究中',blocked:'需要处理',completed:'已完成',cancelled:'已取消'}
const sourceNames = {material:'指定材料',note:'知识库',url:'指定网址',...providerNames}

function State({status}:{status:ResearchStatus}) {
  return <span className={'rs-state '+status}>{status==='running' && <LoaderCircle className="rs-spin"/>}{labels[status]}</span>
}

function Evidence({item,cited}:{item:Source,cited:boolean}) {
  return <details className="rs-evidence">
    <summary>
      <span className="rs-id">{item.id}</span>
      <span><b>{item.title}</b><small>{cited && '回答已引用 · '}{sourceNames[item.kind]} · {item.location}</small></span>
      <ChevronDown/>
    </summary>
    <p className="rs-quote">{item.text}</p>
    {item.url && <p className="rs-url" dir="ltr">{item.url}</p>}
    <small>{[item.publisher, item.publishedAt, '采集于 '+new Date(item.checkedAt).toLocaleString()].filter(Boolean).join(' · ')}</small>
    <small>版本 {item.version}</small>
  </details>
}

type Act = (data:ResearchAction)=>void
function Resume({item,act,settings}:{item:RecordData,act:Act,settings:(kind:ProviderKind)=>void}) {
  const [maxCalls,setMaxCalls] = useState(item.maxCalls)
  const [supplement,setSupplement] = useState('')
  const [accept,setAccept] = useState(false)
  const [pageAction,setPageAction] = useState('retry')
  const [skipSearch,setSkipSearch] = useState(false)
  const changed = item.errorCode==='DOC_CHANGED'
  const page = item.errorCode==='PAGE_FAILED'
  const failure = page ? item.failedPage : undefined
  const searchUnavailable = item.errorCode==='SEARCH_UNAVAILABLE'
  const retrying = page && pageAction!=='skip' || searchUnavailable && !skipSearch
  const budget = item.errorCode==='LIMIT_EXCEEDED' || (retrying && item.usage.calls>=item.maxCalls)
  const needMore = budget && maxCalls<=item.maxCalls
  const provider = item.search==='builtin'?'openai':item.search
  return <section className="rs-blocked">
    <h4>处理后继续</h4>
    <p>{item.message}</p>
    {(provider || item.model) && <div className="rs-inline">
      {provider && <button className="rs-link" onClick={()=>settings(provider)}><Settings2/>检查搜索连接</button>}
      {item.model && <button className="rs-link" onClick={()=>settings(item.model!)}><Settings2/>检查模型连接</button>}
    </div>}
    {changed && <label className="check"><input type="checkbox" checked={accept} onChange={e=>setAccept(e.target.checked)}/>重新读取当前版本</label>}
    {searchUnavailable && <label className="check">
      <input type="checkbox" checked={skipSearch} onChange={e=>setSkipSearch(e.target.checked)}/>
      跳过此次搜索，使用已有证据或补充资料
    </label>}
    {page && <>
      {failure && <p className="rs-url" dir="ltr">{failure.url}</p>}
      <label>网页读取失败后
        <select aria-label="网页读取失败后" value={pageAction} onChange={e=>setPageAction(e.target.value)}>
          <option value="retry">重试当前网页</option>
          {failure?.proxyDNS && <option value="dns">仅此页使用 Cloudflare 加密 DNS 重试</option>}
          {failure?.next && <option value="next">换下一个候选网页（{new URL(failure.next).hostname}）</option>}
          <option value="skip">跳过失败的网页，保留证据缺口</option>
        </select>
      </label>
      {pageAction==='dns' && <p className="rs-help">若代理仍返回保留地址，仅将此网页域名发给 Cloudflare。不会发送网址路径、检索词或笔记。重试计一次网页读取。</p>}
      {pageAction==='skip' && <p className="rs-help">将跳过本页和这组剩余候选。可以在下方粘贴正文，作为你补充的材料。</p>}
    </>}
    {budget && (item.maxCalls<10 ? <label>增加调用上限
      <select value={maxCalls} onChange={e=>setMaxCalls(Number(e.target.value))}>
        <option value={item.maxCalls}>请选择新上限</option>
        {Array.from({length:10-item.maxCalls},(_,i)=><option key={i} value={item.maxCalls+i+1}>{item.maxCalls+i+1} 次</option>)}
      </select>
    </label>:<p>已达到单次研究上限。请缩小范围后新建研究。</p>)}
    {item.materialCount<3 && <label>补充资料（可选）
      <textarea aria-label="补充资料" value={supplement} onChange={e=>setSupplement(e.target.value)} rows={2} maxLength={100000}
        placeholder="补充缺失的正文或说明…"/>
    </label>}
    <p className="rs-help">继续时沿用原授权。{item.allowWeb && '仍可访问已选网络来源。'}
      {item.modelConfig && item.shareWithModel && '新读取和补充的证据也会发给 '+item.modelConfig.model+'（'+item.modelConfig.endpoint+'）。'}</p>
    <div className="rs-inline">
      <button className="primary" disabled={changed && !accept || needMore} onClick={()=>act({
        action:'resume',version:item.version, acceptChanges:accept||undefined, skipFailed:pageAction==='skip'||undefined,
        nextPage:pageAction==='next'||undefined, dnsRetry:pageAction==='dns'||undefined,
        skipSearch:skipSearch||undefined,
        maxCalls:maxCalls!==item.maxCalls?maxCalls:undefined, supplement:supplement.trim()?supplement:undefined
      })}><RefreshCw/>继续研究</button>
      <button onClick={()=>act({action:'cancel',version:item.version})}>取消研究</button>
    </div>
  </section>
}

function ReviewDraft({item,act,busy}:{item:RecordData,act:Act,busy:boolean}) {
  const [answer,setAnswer]=useState(item.unverifiedDraft ?? '')
  const [confirmed,setConfirmed]=useState(false)
  const valid=validCitations(answer,item.sources)
  const edit=(text:string)=>{setAnswer(text);setConfirmed(false)}
  return <details className="rs-review">
    <summary>手动核对引用</summary>
    <fieldset disabled={busy}>
      <p className="rs-help">展开上方证据，核对每段内容后补上对应编号。保存仅更新这条研究记录，不会调用模型。</p>
      <textarea aria-label="核对后的回答" rows={4} maxLength={24000} value={answer} onChange={e=>edit(e.target.value)}/>
      <div className="rs-inline">
        {item.sources.map(s=><button className="outline" key={s.id} title={s.title}
          disabled={answer.length+s.id.length+2>24000 || answer.endsWith('['+s.id+']')}
          onClick={()=>edit(answer+'['+s.id+']')}>在末尾添加 [{s.id}]</button>)}
      </div>
      {!valid && <p className="rs-help">请保留正文，并将无效的编号改为实际使用的来源编号。</p>}
      <label className="check"><input type="checkbox" checked={confirmed} disabled={!valid}
        onChange={e=>setConfirmed(e.target.checked)}/>我已对照原文核对回答和引用</label>
      <button className="primary" disabled={!confirmed || !valid}
        onClick={()=>act({action:'review',version:item.version,reviewedAnswer:answer})}>保存核对结果</button>
    </fieldset>
  </details>
}

function Report({item,back,settings,update,reload,write,editing}:{
  editing?:boolean,
  write:(item:RecordData)=>void,
  item:RecordData, back:()=>void, settings:(kind:ProviderKind)=>void,
  update:(item:RecordData)=>void, reload:()=>void
}) {
  const [error,setError] = useState('')
  const [confirm,setConfirm] = useState(false)
  const [busy,setBusy] = useState(false)
  const usage = item.usage
  async function act(data?:ResearchAction) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const url = '/research/'+item.id
      if (data) update(await request<RecordData>(url+'/actions',data))
      else {
        await request(url+'/delete',{version:item.version})
        back()
      }
    } catch(e) {setError(problem(e));reload()}
    finally {setBusy(false)}
  }
  return <div className="rs-report">
    <div className="rs-record-nav">
      <button className="rs-link" onClick={back}><ArrowLeft/>所有记录</button>
      <State status={item.status}/>
      {item.status==='running'? <button disabled={busy} className="outline" onClick={()=>act({action:'cancel',version:item.version})}>
        <CircleStop/>取消研究</button> :
        <button className="icon" aria-label="删除研究记录" title="删除研究记录" disabled={busy} onClick={()=>setConfirm(true)}><Trash2/></button>}
    </div>
    {confirm && <Dialog title="删除研究记录？" close={()=>!busy && setConfirm(false)}>
      <p>本次研究记录与证据将被删除。独立保存的写作草稿、摘录和原始文件仍保留。</p>
      {error && <p role="alert">{error}</p>}
      <footer><button disabled={busy} onClick={()=>setConfirm(false)}>取消</button>
        <button disabled={busy} className="primary" onClick={()=>act()}>确认删除</button></footer>
    </Dialog>}
    <h3>{item.goal}</h3>
    <div className="rs-meta">
      <span>{item.mode==='selected'?'只用我选的资料':'自动找资料'}</span>
      <span>{item.search?providerNames[item.search]:'未启用搜索'}</span>
      <span>{item.model?providerNames[item.model]+' · '+item.modelConfig?.model:'仅收集证据'}</span>
      <span>{new Date(item.createdAt).toLocaleString()}</span>
    </div>
    {item.query && <small>公开检索词 · {item.query}</small>}
    <div className="rs-usage">
      <span>累计调用 <b>{usage.calls} / {item.maxCalls}</b></span>
      <span>搜索 <b>{usage.searches}</b></span>
      <span>网页读取 <b>{usage.fetches}</b></span>
      {usage.tokens!=null && <span>Tokens <b>{usage.tokens.toLocaleString()}</b></span>}
    </div>
    {error && <p role="alert">{error}</p>}
    {item.status==='blocked' ? <fieldset disabled={busy}>
      <Resume key={item.version} item={item} act={act} settings={settings}/>
    </fieldset>:<p role="status">{item.message}</p>}
    {item.status!=='running' && item.sources.length>0 && <div className="rs-inline">
      <button className="primary" disabled={busy} onClick={()=>write(item)}><BookOpenText/>{editing?'回到笔记工作台':'用选段写笔记'}</button>
      <small>{editing?'返回后点「选择依据」，勾选本次研究的原文。':'在本库创建独立草稿，下一步可勾选资料。此处不会调用模型。'}</small>
    </div>}
    {item.gaps.length>0 && <section className="rs-gaps">
      <h4>证据缺口</h4>
      <ul>{item.gaps.map((gap,i)=><li key={i}>{gap}</li>)}</ul>
    </section>}
    {item.unverifiedDraft && <details className="rs-gaps rs-answer">
      <summary>查看未通过引用检查的草稿</summary>
      <p>{item.unverifiedDraft}</p>
    </details>}
    {item.answer && <section className="rs-answer">
      <h4>{item.reviewedAt?'人工核对的回答':'模型回答'}</h4><p>{item.answer}</p>
    </section>}
    <section className="rs-sources">
      <h4>证据来源 · {item.sources.length}</h4>
      {item.answer && <p className="rs-help">按回答中的编号展开证据，核对原文是否支持结论。</p>}
      {item.sources.map(source=><Evidence key={source.id} item={source} cited={!!item.answer?.includes('['+source.id+']')}/>)}
      {item.sources.length===0 && <p className="rs-help">目前还没有可引用的材料。</p>}
    </section>
    {item.unverifiedDraft && item.status==='blocked' && ['BAD_CITATION','LIMIT_EXCEEDED'].includes(item.errorCode ?? '')
      && <ReviewDraft key={item.version} {...{item,act,busy}}/>}
  </div>
}

function Records({lib,record,select,settings,write,editing}:{
  editing?:boolean,
  write:(item:RecordData)=>void,
  lib:Library,record?:RecordData, select:(item?:RecordData)=>void,settings:(kind:ProviderKind)=>void
}) {
  const [list,setList] = useState<ResearchSummary[]>()
  const [version,reload] = useState(0)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  useEffect(()=>{if(container.current) container.current.scrollTop=0},[record?.id])
  useEffect(()=>{
    let stopped = false
    let timer:number
    async function refresh() {
      try {
        if (record) {
          const next = await request<RecordData>('/research/'+record.id)
          if (stopped) return
          if (next.libraryId===lib.id && next.version>record.version) select(next)
          if (next.status==='running') timer = window.setTimeout(refresh,900)
        } else {
          const records = await request<ResearchSummary[]>('/research?libraryId='+encodeURIComponent(lib.id))
          if (stopped) return
          setList(records)
          if (records.some(r=>r.status==='running')) timer = window.setTimeout(refresh,1800)
        }
        setError('')
      } catch(e) { if (!stopped) setError(problem(e)) }
    }
    void refresh()
    return ()=>{stopped=true;clearTimeout(timer)}
  },[lib.id,record?.id,record?.version,version,select])
  async function open(id:string) {
    setBusy(true)
    try {
      const item = await request<RecordData>('/research/'+id)
      if (item.libraryId===lib.id) select(item)
    } catch(e) {setError(problem(e))}
    finally {setBusy(false)}
  }
  return <div className="rs-records" ref={container}>
    {error && <p role="alert">{error} <button onClick={()=>reload(v=>v+1)}>重试</button></p>}
    {record ? <Report item={record} write={write} editing={editing} back={()=>{setList(undefined);select()}} settings={settings}
      update={select} reload={()=>reload(v=>v+1)}/> :
      <>
        {list?.length===0 && <div className="rs-no-results"><BookOpenText/><h3>还没有研究记录</h3><p>创建研究后，可以在这里查看来源和继续任务。</p></div>}
        {list?.map(r=><button disabled={busy} key={r.id} className="rs-row" onClick={()=>open(r.id)}>
          <FileSearch/><span><b>{r.goal}</b>
            <small>{new Date(r.createdAt).toLocaleString()} · {r.sourceCount} 条证据 · 调用 {r.usage.calls} 次</small>
          </span>
          <State status={r.status}/>
        </button>)}
      </>}
  </div>
}

const sections = {new:['新建研究',Plus],records:['研究记录',History],settings:['连接设置',Settings2]} as const
type Page = keyof typeof sections
export function Research({lib,entries,dirty,close,write,initialGoal,initialRecord,editing}:{
  editing?:boolean,
  write:(item:RecordData)=>void,initialGoal?:string,initialRecord?:RecordData,
  lib:Library,entries:Entry[],dirty:boolean,close:()=>void
}) {
  const [page,setPage] = useState<Page>(initialRecord?'records':'new')
  const [providers,setProviders] = useState<Provider[]>()
  const [revision,refresh] = useState(0)
  const [kind,setKind] = useState<ProviderKind>('openai')
  const [error,setError] = useState('')
  const [record,setRecord] = useState<RecordData|undefined>(initialRecord)
  const [formId,setFormId] = useState(0)
  const [draft,setDraft] = useState(false)
  const [discard,setDiscard] = useState(false)
  function reloadProviders() {
    setError('')
    setProviders(undefined)
    refresh(n=>n+1)
  }
  useEffect(()=>{
    let active = true
    request<Provider[]>('/providers').then(items=>{if(active)setProviders(items)}).catch(e=>{if(active)setError(problem(e))})
    return ()=>{active=false}
  },[revision])
  function submitted(item:RecordData) {
    setRecord(item)
    setPage('records')
    setDraft(false)
    setFormId(current=>current+1)
  }
  function settings(k:ProviderKind) {
    setKind(k)
    setPage('settings')
  }
  return <Dialog title="资料研究" className="rs-dialog" close={()=>draft?setDiscard(true):close()}>
    <nav className="rs-nav" aria-label="研究工具">
      {(Object.keys(sections) as Page[]).map(id=>{
        const [label,Icon] = sections[id]
        return <button key={id} aria-pressed={id===page} onClick={()=>{
          if (id==='records' && page==='records') setRecord(undefined)
          setPage(id)
        }}><Icon/>{label}</button>
      })}
      <span title={lib.name}><LibraryBig/>{lib.name}</span>
    </nav>
    {error && <p role="alert">{error} <button onClick={reloadProviders}>重新读取连接</button></p>}
    <div className="rs-draft" hidden={page!=='new'}>
      <ResearchForm key={formId} initialGoal={formId?undefined:initialGoal} {...{lib,entries,dirty,settings,submitted,reloadProviders}} providers={providers??[]} onDraft={setDraft}/>
    </div>
    {page==='records' && <Records editing={editing} write={item=>{if (!draft || window.confirm('离开会放弃尚未提交的研究表单，继续吗？')) write(item)}} lib={lib} record={record} select={setRecord} settings={settings}/>}
    {page==='settings' && !error && !providers && <p role="status" className="rs-no-results">正在读取连接…</p>}
    {page==='settings' && providers && <Connections initial={kind} providers={providers} onSaved={item=>{
      setProviders(old=>[item,...(old??[]).filter(p=>p.kind!==item.kind)])
      setError('')
    }}/>}
    {discard && <Dialog title="放弃尚未提交的研究？" close={()=>setDiscard(false)}>
      <p>关闭后将丢弃当前填写的问题和资料。已经提交的研究仍可在记录里查看。</p>
      <footer><button onClick={()=>setDiscard(false)}>返回</button><button className="primary" onClick={close}>放弃并关闭</button></footer>
    </Dialog>}
  </Dialog>
}
