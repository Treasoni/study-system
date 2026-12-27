import { useEffect, useState, useRef } from 'react'
import { ArrowRight, Check, ChevronDown, FileText, FolderOpen, Paperclip, Settings2, X } from 'lucide-react'
import { AppError, type Entry, type Library } from '../../../packages/contracts/index.ts'
import type { Material, ModelKind, Provider, ProviderKind, Research, ResearchInput, Scope, SearchKind } from '../../../packages/contracts/research.ts'
import { models, providerNames, providerReady, searches } from './Connections.tsx'
import { problem, request } from './client.ts'

export function readFile(file:File):Promise<Material> {
  return new Promise((resolve,reject)=>{
    const reader = new FileReader()
    reader.onerror = () => reject(new AppError(400,'FILE_READ','无法读取文件，请重新选择。'))
    reader.onload = () => resolve({kind:'file',name:file.name,base64:String(reader.result).split(',')[1]})
    reader.readAsDataURL(file)
  })
}

type FormProps = {
  initialGoal?:string
  lib:Library
  entries:Entry[]
  dirty:boolean
  providers:Provider[]
  reloadProviders:()=>void
  settings:(kind:ProviderKind)=>void
  submitted:(record:Research)=>void
  onDraft:(value:boolean)=>void
}

export function ResearchForm({lib,entries,dirty,providers,settings,submitted,onDraft,reloadProviders,initialGoal}:FormProps) {
  const picker = useRef<HTMLInputElement>(null)
  const retry = useRef<{fingerprint:string,key:string} | undefined>(undefined)
  const [goal,setGoal] = useState(initialGoal ?? '')
  const [mode,setMode] = useState<ResearchInput['mode']>(initialGoal?'auto':'selected')
  const [paste,setPaste] = useState('')
  const [files,setFiles] = useState<File[]>([])
  const [links,setLinks] = useState('')
  const [scope,setScope] = useState<Scope>()
  const [filter,setFilter] = useState('')
  const [model,setModel] = useState<ModelKind>()
  const [search,setSearch] = useState<SearchKind>()
  const [query,setQuery] = useState('')
  const [share,setShare] = useState(false)
  const [allowWeb,setAllowWeb] = useState(false)
  const [maxCalls,setMaxCalls] = useState(6)
  const [timeout,setTimeoutSec] = useState(30)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)

  const urls = links.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  const fileCount = files.length + Number(!!paste.trim())
  const online = !!search || urls.length > 0
  const notes = entries.filter(e=>e.kind==='note')
  const folders = entries.filter(e=>e.kind==='folder')
  const modelInfo = providers.find(p=>p.kind===model)
  const searchProvider = search==='builtin'?'openai':search
  const searchInfo = providers.find(p=>p.kind===searchProvider)
  const chosen = scope?.kind==='notes'?scope.ids:[]
  const sources = fileCount || urls.length || search || scope
  const pending = !!(goal || files.length || paste || links || scope || query)
  useEffect(()=>{onDraft(pending)},[onDraft,pending])
  // Consent applies only to the displayed sources and destination.
  useEffect(()=>setAllowWeb(false),[mode,search,searchInfo,query,links])
  useEffect(()=>setShare(false),[model,modelInfo,goal,mode,search,searchInfo,query,links,files,paste,scope])

  const incomplete = !goal.trim() ? '请填写研究问题。'
    : !sources ? '请至少提供一项资料，或选择检索范围。'
    : fileCount>3 ? '粘贴内容和文件合计最多 3 份。'
    : urls.length>3 || urls.some(u=>u.length>2048 || !/^https?:\/\//i.test(u)) ? '请填写最多 3 个完整的公开网址。'
    : scope?.kind==='notes' && !chosen.length ? '请勾选本次要读取的笔记。'
    : scope?.kind==='folder' && !scope.id ? '请选择本次检索的目录。'
    : search && !providerReady(searchInfo) ? '请先在连接设置中配置搜索服务。'
    : search && !query.trim() ? '请填写可公开的检索词。'
    : model && !providerReady(modelInfo) ? '请先在连接设置中配置模型。'
    : online && !allowWeb ? '请确认允许访问选定的网络来源。'
    : model && !share ? '请确认可发送给模型的内容。'
    : ''

  function addFiles(next:File[]) {
    setError('')
    if (fileCount+next.length>3) return setError('粘贴内容和文件合计最多 3 份。')
    if (next.some(f=>!/^.+\.(md|txt|pdf)$/i.test(f.name) || f.name.length>160 || !f.size || f.size>3*1024*1024)) {
      setError('请选择非空的 MD、TXT 或 PDF 文件，每份最多 3 MiB，文件名不超过 160 个字符。')
      return
    }
    setFiles([...files,...next])
  }

  async function start() {
    if (busy || incomplete) return
    setError('')
    setBusy(true)
    try {
      const materials = await Promise.all(files.map(readFile))
      if (paste.trim()) materials.unshift({kind:'text',name:'粘贴正文',text:paste})
      const input:ResearchInput = {
        libraryId:lib.id, goal:goal.trim(), mode, scope, model, search,
        modelConfigId:model?modelInfo?.configId:undefined, searchConfigId:search?searchInfo?.configId:undefined,
        query:search?query.trim():undefined, candidateLimit:search?5:undefined, materials:materials.length ? materials : undefined,
        urls:urls.length ? urls : undefined, allowWeb:online && allowWeb, shareWithModel:!!model && share,
        maxCalls, timeoutMs:timeout*1000
      }
      // A dropped response must not launch a second paid task. Keep only a
      // digest and the request key in memory until this draft succeeds.
      const bytes = new TextEncoder().encode(JSON.stringify(input))
      const digest = await crypto.subtle.digest('SHA-256',bytes)
      const fingerprint = new Uint8Array(digest).join('-')
      if (retry.current?.fingerprint!==fingerprint) retry.current={fingerprint,key:crypto.randomUUID()}
      const record = await request<Research>('/research',input,undefined,retry.current.key)
      retry.current=undefined
      submitted(record)
    } catch(e) {
      if (e instanceof AppError && e.code==='PROVIDER_CHANGED') {
        reloadProviders()
        setError('连接已变化，请核对最新地址和型号后重新授权。')
      } else setError(problem(e))
    }
    finally { setBusy(false) }
  }

  function changeMode(next:ResearchInput['mode']) {
    if (next===mode) return
    setMode(next)
    if (next==='selected') {
      if (scope?.kind!=='notes') setScope(undefined)
      setSearch(undefined)
      setQuery('')
    }
  }

  return <form className="rs-form" onChangeCapture={()=>setError('')} onSubmit={event=>{event.preventDefault(); void start()}}>
    <fieldset className="rs-form-body" disabled={busy}>
      <section>
        <label>研究问题
          <textarea rows={2} maxLength={500} value={goal} aria-label="研究问题"
            placeholder="例如，为什么每天的高潮时间都不同？" onChange={e=>setGoal(e.target.value)}/>
        </label>
        <div className="rs-mode">
          <button type="button" aria-pressed={mode==='selected'} onClick={()=>changeMode('selected')}>只用我选的资料</button>
          <button type="button" aria-pressed={mode==='auto'} onClick={()=>changeMode('auto')}>自动找资料</button>
        </div>
        <p className="rs-help">{mode==='selected'?'只读指定内容，不会额外搜索或抓取其他网页。':'按选定范围检索，可同时添加必读材料。联网搜索需要另外授权。'}</p>
        <label>粘贴正文
          <textarea rows={3} maxLength={100000} value={paste} aria-label="粘贴正文" spellCheck={false}
            placeholder="粘贴讲义、笔记片段或原文" onChange={e=>setPaste(e.target.value)}/>
        </label>
        <div className="rs-uploads">
          <input ref={picker} aria-label="上传文件" hidden type="file" multiple accept=".md,.txt,.pdf"
            onChange={e=>{addFiles(Array.from(e.currentTarget.files ?? []));e.currentTarget.value=''}}/>
          <button className="outline" type="button" disabled={fileCount>=3} onClick={()=>picker.current?.click()}><Paperclip/>选择文件</button>
          <small>MD、TXT 或 PDF，每份 ≤ 3 MiB，含粘贴共 {fileCount} / 3 份</small>
        </div>
        {files.map((f,i)=><div className="rs-file" key={i}>
          <FileText/><span>{f.name}</span>
          <button className="icon" aria-label={'移除 '+f.name} type="button" onClick={()=>setFiles(files.filter((_,n)=>n!==i))}><X/></button>
        </div>)}
        <label>指定网址
          <textarea rows={1} aria-label="指定网址" autoComplete="off" spellCheck={false} value={links}
            placeholder="每行一个公开网址，最多 3 个，请勿包含密钥" onChange={e=>setLinks(e.target.value)}/>
        </label>
        <label><span><FolderOpen/> 知识库范围</span>
          <select aria-label="知识库范围" value={scope?.kind ?? ''} onChange={e=>{
            setFilter('')
            const kind=e.target.value
            setScope(kind==='library'?{kind}:kind==='folder'?{kind,id:''}:kind==='notes'?{kind,ids:[]}:undefined)
          }}>
            <option value="">不读取知识库</option>
            <option value="notes" disabled={!notes.length}>指定笔记（最多 10 篇）</option>
            {mode==='auto' && <>
              <option value="folder" disabled={!folders.length}>仅一个文件夹</option>
              <option value="library">整个当前库 · {lib.name}</option>
            </>}
          </select>
        </label>
        {scope?.kind==='folder' && <select aria-label="选择文件夹" value={scope.id}
          onChange={e=>setScope({kind:'folder',id:e.target.value})}>
          <option value="">选择文件夹</option>
          {folders.map(f=><option key={f.id} value={f.id}>{f.path}</option>)}
        </select>}
        {scope?.kind==='notes' && <div className="rs-notes">
          <input type="search" placeholder={'按路径查找，已选 '+chosen.length+' 篇'} aria-label="筛选笔记" value={filter} onChange={e=>setFilter(e.target.value)}/>
          <div>{notes.filter(note=>note.path.toLowerCase().includes(filter.trim().toLowerCase())).map(note=>
            <label key={note.id} className="check">
              <input type="checkbox" checked={chosen.includes(note.id)} disabled={chosen.length>=10 && !chosen.includes(note.id)}
                onChange={e=>{
                  setScope({kind:'notes',ids:e.target.checked?[...chosen,note.id]:chosen.filter(id=>id!==note.id)})
                }}/>
              {note.path}
            </label>)}</div>
        </div>}
        {dirty && scope && <p className="rs-help">只读取已保存的版本，不包含编辑器中的草稿。</p>}
      </section>
      <section className="rs-options">
        <h3>本次研究</h3>
        {mode==='auto' && <>
          <label>搜索服务
            <select aria-label="搜索服务" value={search ?? ''} onChange={e=>{
              setSearch((e.target.value||undefined) as SearchKind|undefined)
            }}>
              <option value="">不联网搜索</option>
              {searches.map(k=><option key={k} value={k}>{providerNames[k]}{k==='builtin'?' · OpenAI':''}</option>)}
            </select>
          </label>
          {search && <label>公开检索词
            <input aria-label="公开检索词" value={query} maxLength={120} spellCheck={false} autoComplete="off"
              placeholder="请勿填写私人信息" onChange={e=>setQuery(e.target.value)}/>
          </label>}
          {searchProvider && !providerReady(searchInfo) && <button type="button" className="rs-link" onClick={()=>settings(searchProvider)}>
            <Settings2/>配置 {providerNames[searchProvider]}</button>}
        </>}
        <label>汇总模型
          <select aria-label="汇总模型" value={model ?? ''} onChange={e=>setModel((e.target.value||undefined) as ModelKind|undefined)}>
            <option value="">只收集证据，不生成回答</option>
            {models.map(k=><option key={k} value={k}>{providerNames[k]}</option>)}
          </select>
        </label>
        {model && <button type="button" className="rs-link" onClick={()=>settings(model)}>
          <Settings2/>{providerReady(modelInfo)?modelInfo?.model:'配置 '+providerNames[model]}
        </button>}
        <details className="rs-limits">
          <summary>调用上限 {maxCalls} 次 · 单步 {timeout} 秒<ChevronDown/></summary>
          <label>合计调用上限
            <select value={maxCalls} onChange={e=>setMaxCalls(Number(e.target.value))}>
              {Array.from({length:10},(_,i)=><option key={i} value={i+1}>{i+1} 次</option>)}
            </select>
          </label>
          <label>单步超时
            <select value={timeout} onChange={e=>setTimeoutSec(Number(e.target.value))}>
              {[3,5,10,20,30,45,60].map(s=><option key={s} value={s}>{s} 秒</option>)}
            </select>
          </label>
          <p className="rs-help">网页读取、搜索和模型调用共用次数。达到上限时保留已有进度。</p>
        </details>
        {online && <label className="check rs-consent">
          <input type="checkbox" aria-label="允许联网" checked={allowWeb} disabled={!!search && !providerReady(searchInfo)} onChange={e=>setAllowWeb(e.target.checked)}/>
          <span>允许联网{search && <>，将检索词发送给 {search==='builtin'?'OpenAI 内置搜索':providerNames[search]}
            {searchInfo && '（'+[searchInfo.model,search==='builtin'?new URL(searchInfo.endpoint).origin:searchInfo.endpoint].filter(Boolean).join(' · ')+'）'}，依次尝试最多 5 个候选，每次读取都计入上限，取得一页正文即停</>}{urls.length?'，访问指定网址':''}。
            {search && search!=='searxng' && '搜索服务可能收费。'}</span>
        </label>}
        {model && <label className="check rs-consent">
          <input type="checkbox" checked={share} disabled={!providerReady(modelInfo)} aria-label="允许将问题和证据发送给模型" onChange={e=>setShare(e.target.checked)}/>
          <span>允许将问题和证据发送给 {providerNames[model]}{modelInfo?'（'+modelInfo.model+' · '+modelInfo.endpoint+'）':''}。{model!=='local' && '服务商可能收费。'}</span>
        </label>}
        <p className="rs-help rs-storage">当前实例会暂存未提取的材料副本，提取后保留证据片段和研究记录。原笔记不会改动。</p>
      </section>
    </fieldset>
    <footer className="rs-submit">
      {error?<p role="alert">{error}</p>:<small>{incomplete || <><Check/> 已选资料和授权范围可用</>}</small>}
      <button type="submit" className="primary" disabled={busy || !!incomplete}>{busy?'正在提交…':'开始研究'}<ArrowRight/></button>
    </footer>
  </form>
}
