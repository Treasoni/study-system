import { useEffect, useState, type ReactNode } from 'react'
import { BookOpenCheck, Check, ChevronDown, Download, FilePlus2, FileSearch, LibraryBig, NotebookPen, Save, Settings2, Sparkles } from 'lucide-react'
import { api, type Entry, type Library } from '../../../packages/contracts/index.ts'
import type { ModelKind, Provider, Source } from '../../../packages/contracts/research.ts'
import type { Writing, WritingAction } from '../../../packages/contracts/writing.ts'
import { optionLabel, type Overrides, type PreferenceSnapshot } from '../../../packages/contracts/preferences.ts'
import { Dialog } from './Library.tsx'
import { Preview } from './Markdown.tsx'
import { models, providerNames, providerReady } from './Connections.tsx'
import { WritingChoices } from './Preferences.tsx'

export type Changes = Omit<WritingAction,'version'>
export type Controls = {
  item:Writing, lib:Library, busy:boolean, error:ReactNode,
  act:(input:Changes)=>Promise<boolean>, deliver:()=>void,
  providers:Provider[], settings:(kind:ModelKind)=>void, changed:(dirty:boolean)=>void
}

export function selectedSources(item:Writing) {
  return item.sources.filter(s=>item.selected.includes(s.id))
}

function Passage({s,selected,toggle}:{s:Source,selected?:boolean,toggle?:()=>void}) {
  const [expanded,setExpanded]=useState(false)
  const caption = <span className="wr-location"><b>[{s.id}]</b> {s.title} · {s.location}</span>
  return <div className={'wr-passage'+(selected?' wr-picked':'')}>
    {toggle ? <label className="check">
      <input type="checkbox" checked={selected} onChange={toggle}/>{caption}
    </label> : caption}
    <p>{!expanded && s.text.length>180?s.text.slice(0,180)+'…':s.text}</p>
    {s.text.length>180 && <button className="wr-link" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded?'收起':'展开完整选段'}<ChevronDown/></button>}
    {s.url && <small dir="ltr">{s.url}</small>}
  </div>
}

export function Evidence({item}:{item:Writing}) {
  const sources=selectedSources(item)
  return <details className="wr-details">
    <summary>核对原文 · {sources.length} 个片段</summary>
    {item.researchReviewedAt && <small>原研究回答经人工核对，本文引用仍需核实。</small>}
    {sources.map(s=><Passage key={s.id} s={s}/>)}
  </details>
}

export function Duplicates({item}:{item:Writing}) {
  if (!item.checkLibrary) return null
  return <div className="wr-duplicates">
    已查 {item.checkedNotes} 篇{item.searchTruncated?'，仅覆盖部分笔记。':'。'}
    {item.duplicates.length ? <>
      发现相似笔记，请核对是否需要另写。
      <ul>{item.duplicates.map(path=><li key={path}>{path}</li>)}</ul>
    </>:'已查范围内没有相似笔记。'}
  </div>
}

export function Gaps({item}:{item:Writing}) {
  return !!item.gaps.length && <details className="wr-details wr-warn">
    <summary>有 {item.gaps.length} 项资料局限，请核对</summary>
    <ul>{item.gaps.map((g,i)=><li key={i}>{g}</li>)}</ul>
  </details>
}

export function Draft({item,lib,busy,act,deliver,changed,model,error}:Controls & {model:()=>void}) {
  const [title,setTitle]=useState(item.title)
  const [goal,setGoal]=useState(item.goal)
  const [reflection,setReflection]=useState(item.reflection)
  const [checkLibrary,setCheckLibrary]=useState(item.checkLibrary)
  const [selected,setSelected]=useState(item.selected)
  const [saved,setSaved]=useState(false)
  const picked=item.sources.filter(s=>selected.includes(s.id))
  const modified=title!==item.title || goal!==item.goal || reflection!==item.reflection ||
    checkLibrary!==item.checkLibrary || selected.join()!==item.selected.join()
  const missing=!title.trim()?'请填写笔记标题。':!goal.trim()?'请填写学习目标。':!picked.length?'请至少勾选一个片段。':''
  useEffect(()=>changed(modified),[changed,modified])
  function edit() {setSaved(false);changed(true)}
  function select(ids:string[]) {edit();setSelected(ids)}
  async function commit(next?:()=>void) {
    if (modified || !next) {
      if (!await act({action:'edit',title,goal,reflection,checkLibrary,selected})) return
      setTitle(title.trim())
      setGoal(goal.trim())
      setSaved(true)
    }
    changed(false)
    next?.()
  }
  return <>
    <div className="wr-scroll wr-columns">
      <fieldset className="wr-materials" disabled={busy}>
        <div className="wr-row">
          <h3><BookOpenCheck/>选取原文</h3>
          <small>已选 {picked.length} / {item.sources.length}</small>
          <button className="wr-link" onClick={()=>select(picked.length===item.sources.length?[]:item.sources.map(s=>s.id))}>
            {picked.length===item.sources.length?'取消全选':'全选'}
          </button>
        </div>
        {item.researchReviewedAt && <small>原研究回答已人工核对。请按这篇笔记的目标重新选择原文。</small>}
        <Gaps item={item}/>
        {item.sources.map(s=><Passage key={s.id} s={s} selected={selected.includes(s.id)}
          toggle={()=>select(item.sources.filter(v=>v.id===s.id?!selected.includes(s.id):selected.includes(v.id)).map(v=>v.id))}/>)}
      </fieldset>
      <fieldset disabled={busy} className="wr-paper">
        <h3><NotebookPen/>摘录与理解</h3>
        <label>笔记标题<input maxLength={160} value={title} onChange={e=>{edit();setTitle(e.target.value)}}/></label>
        <label>学习目标<textarea aria-label="学习目标" rows={2} maxLength={500} value={goal}
          placeholder="想解决什么问题？" onChange={e=>{edit();setGoal(e.target.value)}}/></label>
        <label>我的理解<textarea aria-label="我的理解" rows={5} maxLength={5000} value={reflection}
          placeholder="用自己的话记下重点、疑问或想尝试的练习…" onChange={e=>{edit();setReflection(e.target.value)}}/></label>
        <p className="wr-hint">草稿只保留勾选的原文和出处。研究记录单独保管，摘录无需连接模型。</p>
        <label className="check"><input type="checkbox" checked={checkLibrary} onChange={e=>{edit();setCheckLibrary(e.target.checked)}}/>
          允许在「{lib.name}」中按标题和正文查重</label>
        {checkLibrary && <button className="outline" disabled={!!missing} onClick={()=>commit()}><FileSearch/>暂存并查重</button>}
        {!modified && <Duplicates item={item}/>}
      </fieldset>
    </div>
    {error}
    <footer className="wr-actions">
      <small role="status">{missing || (modified?'有未暂存的修改':saved?'草稿已暂存':'仅保存在当前工作区')}</small>
      <button disabled={busy||!!missing} onClick={()=>commit()}><Save/>暂存草稿</button>
      <button disabled={busy||!!missing} className="outline" onClick={()=>commit(model)}><Sparkles/>用 AI 写作</button>
      <button disabled={busy||!!missing} className="primary" onClick={()=>commit(deliver)}>预览与保存</button>
    </footer>
  </>
}

export function ModelSetup({item,lib,busy,act,providers,settings,changed,error,back}:Controls & {back:()=>void}) {
  const [selected,setKind]=useState<ModelKind>()
  const kind=selected ?? models.find(m=>providerReady(providers.find(p=>p.kind===m))) ?? 'openai'
  const [maxCalls,setMaxCalls]=useState(8)
  const [overrides,setOverrides]=useState<Overrides>(item.overrides)
  const [refresh,setRefresh]=useState(false)
  const [feedback,setFeedback]=useState(item.feedback)
  const [consent,setConsent]=useState('')
  const [expectedPreferences,setExpectedPreferences]=useState<PreferenceSnapshot['values']>()
  const provider=providers.find(p=>p.kind===kind)
  const sources=selectedSources(item)
  const chars=sources.reduce((n,s)=>n+s.text.length,0)
  const data={overrides,feedback,refreshPreferences:refresh||undefined}
  const scope=JSON.stringify([item.version,provider?.configId,maxCalls,data,expectedPreferences])
  useEffect(()=>setConsent(''),[scope])
  const ready=providerReady(provider)
  const over=chars>16000
  const share=ready && !!expectedPreferences && consent===scope
  const dirty=refresh || JSON.stringify(overrides)!==JSON.stringify(item.overrides) || feedback!==item.feedback
  useEffect(()=>changed(dirty),[changed,dirty])
  return <>
    <div className="wr-scroll wr-columns">
      <fieldset disabled={busy} className="wr-paper">
        <h3>这篇想怎么写？</h3>
        <p className="wr-hint">{item.goal}</p>
        <WritingChoices lib={lib} snapshot={item.preferences} value={overrides} disabled={busy} onResolved={setExpectedPreferences}
          onChange={value=>{changed(true);setOverrides(value)}} refresh={refresh}
          onRefresh={()=>{changed(true);setRefresh(true);setOverrides({})}}/>
        <label>补充要求（可选）
          <textarea aria-label="补充要求" value={feedback} maxLength={1000} rows={3} placeholder="例如，每章最后加一个生活中的例子"
            onChange={e=>{changed(true);setFeedback(e.target.value)}}/>
        </label>
        <p className="wr-hint">自动复核会连续生成到成稿。选逐步确认，可以先改样稿，再一章章确认。</p>
      </fieldset>
      <fieldset disabled={busy} className="wr-paper wr-quiet">
        <h3>确认发送范围</h3>
        <label>写作模型
          <select aria-label="写作模型" value={kind} onChange={e=>{setConsent('');setKind(e.target.value as ModelKind)}}>
            {models.map(m=><option key={m} value={m}>{providerNames[m]}</option>)}
          </select>
        </label>
        <button className="wr-link" onClick={()=>{setConsent('');settings(kind)}}><Settings2/>{ready?'检查连接':'配置 '+providerNames[kind]}</button>
        {provider && <p className="wr-hint">{provider.model} · {provider.endpoint}</p>}
        <label>本次写作调用上限
          <select aria-label="本次写作调用上限" value={maxCalls} onChange={e=>setMaxCalls(Number(e.target.value))}>
            {Array.from({length:20},(_,i)=><option key={i} value={i+1}>{i+1} 次</option>)}
          </select>
        </label>
        <p className="wr-hint">生成大纲、各章和复核都会消耗次数，服务商可能收费。达到上限会暂停。</p>
        <div className="wr-break"/>
        <p>本次发送学习目标、我的理解、补充要求、写法选项和勾选的 {sources.length} 个片段（{chars.toLocaleString()} 字）。后续步骤还会使用大纲、样稿和章节。</p>
        <p className="wr-hint">不会额外搜索或发送本库查重结果。</p>
        {chars<300 && <p className="wr-hint">所选原文较短。样稿需要 300 至 500 字，建议补充有出处的例子或规则。只需简短答案时可以用「资料研究」。</p>}
        {over && <p role="alert">选段合计超过 16,000 字，请返回摘录减少片段。</p>}
        <Evidence item={item}/>
        <Gaps item={item}/>
        <Duplicates item={item}/>
        <p role="status">{expectedPreferences
          ? <><b>本次采用{optionLabel('reviewMode',expectedPreferences.reviewMode)}</b>
              {expectedPreferences.reviewMode==='manual'?'，先确认样稿，再逐章确认。':'，可在调用上限内连续生成到成稿。'}</>
          : '正在核对本篇写法。请等待设置加载完成。'}</p>
        <label className="check"><input type="checkbox" aria-label="允许发送写作材料" disabled={!ready || over || !expectedPreferences}
          checked={share} onChange={e=>setConsent(e.target.checked?scope:'')}/>
          允许将上述写作材料发送给 {provider?.model||providerNames[kind]}</label>
      </fieldset>
    </div>
    {error}
    <footer className="wr-actions">
      <button disabled={busy} onClick={async()=>{if (!dirty || await act({action:'edit',...data})) {changed(false);back()}}}>返回摘录</button>
      <small>{!ready?'请先配置写作模型。':!share?'请核对发送范围。':'写作完成后由你决定是否保存到库。'}</small>
      <button className="primary" disabled={busy||!share||over} onClick={async()=>{
        if (!share || !expectedPreferences) return
        setConsent('')
        await act({action:'start',model:kind,modelConfigId:provider?.configId,shareWithModel:true,maxCalls,...data,expectedPreferences})
      }}><Sparkles/>开始写作</button>
    </footer>
  </>
}

function filename(value:string) {
  return value.replace(/[<>:"/\\|?*\x00-\x1F]/g,' ').trim().replace(/\.md$/i,'').slice(0,106).trim().replace(/[. ]+$/,'') || '我的笔记'
}

export function download(item:Writing) {
  const link=document.createElement('a')
  link.href=api+'/writing/'+encodeURIComponent(item.id)+'/markdown?version='+item.version
  link.download=filename(item.title)+'.md'
  link.click()
}

function availableName(entries:Entry[],base:string,value:string) {
  const stem=filename(value)
  let candidate=stem
  const taken=new Set(entries.map(e=>e.path.toLowerCase().normalize()))
  for (let i=1;taken.has((base+candidate+'.md').toLowerCase().normalize());i++) candidate=stem+' '+i
  return candidate
}

export function Delivery({item,lib,entries,busy,act,error,close}:Controls & {entries:Entry[],close:()=>void}) {
  const [folderId,setFolder]=useState('')
  const [name,setName]=useState(()=>availableName(entries,'',item.title))
  const [confirm,setConfirm]=useState(false)
  const folder=entries.find(e=>e.id===folderId)
  const base=folder?folder.path+'/':''
  const path=base+name.trim().replace(/\.md$/i,'')+'.md'
  const conflict=entries.some(e=>e.path.toLowerCase().normalize()===path.toLowerCase().normalize())
  const valid=!!name.trim() && !conflict
  return <Dialog className="wr-dialog wr-delivery" title="预览与保存" close={()=>!busy&&close()}>
    <div className="wr-scroll wr-columns">
      <div className="wr-preview"><Preview text={item.markdown} path="" entries={[]} onOpen={()=>{}}/></div>
      <fieldset className="wr-paper wr-quiet" disabled={busy}>
        <h3><LibraryBig/>{lib.name}</h3>
        {lib.writable ? <>
          <label>笔记名称<input maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
          <label>保存位置
            <select aria-label="保存位置" value={folderId} onChange={e=>setFolder(e.target.value)}>
              <option value="">{lib.name} /</option>
              {entries.filter(e=>e.kind==='folder').map(e=><option key={e.id} value={e.id}>{e.path}</option>)}
            </select>
          </label>
          {conflict && <p role="alert">已有同名笔记，请另取名称。<button onClick={()=>setName(availableName(entries,base,name))} className="wr-link">使用新名称</button></p>}
          {name!==filename(item.title) && !conflict && <small>文件名可以和笔记标题不同。</small>}
          <p className="wr-hint">仅新建 Markdown 文件，保留已有笔记。需要修改正文时，可以在保存后继续编辑。</p>
        </> : <p className="wr-hint">这个库为只读，无法新建笔记。你仍可下载副本。</p>}
        <Duplicates item={item}/>
        <Gaps item={item}/>
        {item.delivery && <p className="wr-hint">上次保存到 {item.delivery.path}</p>}
      </fieldset>
    </div>
    {!confirm && error}
    <footer className="wr-actions">
      <button disabled={busy} onClick={close}>返回草稿</button>
      <button className="outline" onClick={()=>download(item)}><Download/>下载 Markdown</button>
      {lib.writable && <button disabled={busy||!valid} className="primary" onClick={()=>setConfirm(true)}><FilePlus2/>保存为新笔记</button>}
    </footer>
    {confirm && <Dialog title="确认新建笔记？" close={()=>!busy&&setConfirm(false)}>
      <p>将写入「{lib.name}」中的 {path}。原有文件不会被覆盖。</p>
      {error}
      <footer><button disabled={busy} onClick={()=>setConfirm(false)}>返回检查</button>
        <button disabled={busy} className="primary" onClick={()=>act({action:'save',name:name.trim().replace(/\.md$/i,''),folderId:folderId||undefined,confirm:true})}>
          <Check/>确认保存</button></footer>
    </Dialog>}
  </Dialog>
}
