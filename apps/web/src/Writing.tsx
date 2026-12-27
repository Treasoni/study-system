import { useEffect, useState, useRef } from 'react'
import { ArrowLeft, BookOpenText, ChevronRight, FileSearch, LibraryBig, LoaderCircle, RefreshCw, Trash2 } from 'lucide-react'
import { AppError, type Entry, type Library, type Note } from '../../../packages/contracts/index.ts'
import type { ModelKind, Provider, Research } from '../../../packages/contracts/research.ts'
import type { Writing as RecordData, WritingStart, WritingStatus, WritingSummary } from '../../../packages/contracts/writing.ts'
import { Connections } from './Connections.tsx'
import { Dialog } from './Library.tsx'
import { problem, request } from './client.ts'
import { Delivery, Draft, ModelSetup, type Changes } from './WritingDraft.tsx'
import { Review } from './WritingReview.tsx'
import './research.css'
import './writing.css'

type Start = {research?:Research, id?:string}
type Props = {
  lib:Library, entries:Entry[], start:Start, close:()=>void, saved:(note:Note)=>void, research:()=>void
}
const labels:Record<WritingStatus,string> = {
  draft:'摘录草稿',running:'写作中',review:'待确认',paused:'已暂停',blocked:'需要处理',ready:'已成稿',cancelled:'已取消'
}

function List({items,open,research}:{items:WritingSummary[],open:(id:string)=>void,research:()=>void}) {
  return <div className="wr-scroll wr-list">
    <div className="wr-row">
      <h3>我的草稿</h3>
      <button className="primary" onClick={research}><FileSearch/>从资料开始</button>
    </div>
    {!items.length && <div className="rs-no-results"><BookOpenText/><h3>还没有写作记录</h3>
      <p>打开资料研究，选择讲义或查找资料，再把摘录写成笔记。</p>
    </div>}
    {items.map(item=><button key={item.id} className="wr-record" onClick={()=>open(item.id)}>
      <span><b>{item.title}</b>{item.goal!==item.title && item.goal!=='理解所选内容' && <small>{item.goal}</small>}<small>{new Date(item.updatedAt).toLocaleString()} · {item.message}</small></span>
      <span className={'wr-tag '+item.status}>{item.retryCount?'待复习 '+item.retryCount+' 题':labels[item.status]}</span><ChevronRight/>
    </button>)}
  </div>
}

export function Writing({lib,entries,start,close,saved,research}:Props) {
  const [target,setTarget]=useState(start)
  const [item,setItem]=useState<RecordData>()
  const [items,setItems]=useState<WritingSummary[]>()
  const [providers,setProviders]=useState<Provider[]>([])
  const [settings,setSettings]=useState<ModelKind>()
  const [model,setModel]=useState(false)
  const [preview,setPreview]=useState(false)
  const [busy,setBusy]=useState(false)
  const [dirty,setDirty]=useState(false)
  const [discard,setDiscard]=useState<()=>void>()
  const [deleting,setDeleting]=useState(false)
  const [message,setMessage]=useState('')
  const [reload,setReload]=useState(false)
  const [createKey]=useState(()=>crypto.randomUUID())
  const key=useRef<{body:string,token:string} | undefined>(undefined)
  const locked=useRef(false)

  useEffect(()=>{
    let active=true
    if (!model && !settings) return
    request<Provider[]>('/providers').then(p=>{if (active) setProviders(p)})
      .catch(e=>{if (active) setMessage(problem(e))})
    return ()=>{active=false}
  },[model,settings])

  useEffect(()=>{
    let active=true
    async function load() {
      try {
        if (!target.id && !target.research) {
          const list=await request<WritingSummary[]>('/writing?libraryId='+encodeURIComponent(lib.id))
          if (active) setItems(list)
          return
        }
        const input:WritingStart|undefined=target.research && {
          libraryId:lib.id,researchId:target.research.id,researchVersion:target.research.version
        }
        const next=input?await request<RecordData>('/writing',input,undefined,createKey):
          await request<RecordData>('/writing/'+target.id)
        if (active) {
          if (next.libraryId!==lib.id) throw new AppError(403,'OTHER_LIBRARY','这份草稿不属于当前知识库。')
          setItem(next)
        }
      } catch (e) {if (active) {setMessage(problem(e));setReload(true)}}
    }
    void load()
    return ()=>{active=false}
  },[lib.id,target,createKey])

  // Never replay a model action while reconnecting. Only read its latest state.
  useEffect(()=>{
    if (!item || busy || item.status!=='running' || reload) return
    let active=true
    let timer:number
    async function poll() {
      try {
        const next=await request<RecordData>('/writing/'+item!.id)
        if (!active) return
        if (next.version!==item!.version) setItem(next)
        else timer=window.setTimeout(poll,700)
      } catch(e) {if (active) {setMessage(problem(e));setReload(true)}}
    }
    timer=window.setTimeout(poll,400)
    return ()=>{active=false;window.clearTimeout(timer)}
  },[item,busy,reload])

  useEffect(()=>{
    if (!dirty) return
    function warn(e:BeforeUnloadEvent) {e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[dirty])

  function guard(go:()=>void) {
    if (locked.current) return
    if (dirty) setDiscard(()=>go)
    else go()
  }
  function open(next:Start) {
    setReload(false)
    setDirty(false)
    setPreview(false)
    setModel(false)
    setDeleting(false)
    setMessage('')
    setItems(undefined)
    setItem(undefined)
    setTarget(next)
  }
  async function act(input:Changes | {action:'delete'}) {
    if (!item || locked.current) return false
    locked.current=true
    setBusy(true)
    setMessage('')
    setReload(false)
    const url='/writing/'+item.id
    try {
      if (input.action==='delete') {
        await request(url+'/delete',{version:item.version,confirm:true})
        open({})
      } else {
        const data={...input,version:item.version}
        const body=JSON.stringify([item.id,data])
        if (key.current?.body!==body) key.current={body,token:crypto.randomUUID()}
        const next=await request<RecordData>(url+'/actions',data,undefined,key.current.token)
        if (input.action==='copy') setTarget({id:next.id})
        setItem(next)
        setDirty(false)
        if (next.status!=='draft') setModel(false)
        if (input.action==='save' && next.noteId) {
          setPreview(false)
          try {saved(await request<Note>('/notes/'+next.noteId))}
          catch {setMessage('笔记已保存，但未能打开。请刷新文件列表，避免重复保存。')}
        }
      }
      return true
    } catch (e) {
      setMessage(problem(e))
      setReload(!(e instanceof AppError) || e.statusCode===409 || e.statusCode===404)
      return false
    } finally {
      locked.current=false
      setBusy(false)
    }
  }
  const error=message && <div role="alert" className="wr-error">{message}
    {reload && <button className="wr-link" disabled={busy} onClick={()=>guard(()=>open(item?{id:item.id}:{...target}))}>
      <RefreshCw/>重新读取</button>}
  </div>
  const controls=item && {item,lib,error,act,busy,settings:setSettings,changed:setDirty,providers,deliver:()=>setPreview(true)}
  const loading=!items && !item && !message
  return <Dialog title="智能写作" className="wr-dialog" close={()=>guard(close)}>
    <div className="wr-nav">
      {(item||target.id||target.research) && <button className="wr-link" disabled={busy} onClick={()=>guard(()=>open({}))}>
        <ArrowLeft/>我的草稿</button>}
      <span title={lib.name}><LibraryBig/>{lib.name}</span>
      {item && <>
        <span role="status" className={'wr-tag '+item.status}>{item.status==='running' && <LoaderCircle className="rs-spin"/>}{labels[item.status]}</span>
        {item.status!=='running' && <button className="icon" aria-label="删除写作记录" disabled={busy} onClick={()=>setDeleting(true)}><Trash2/></button>}
      </>}
    </div>
    {loading && <p className="rs-no-results" role="status">正在读取草稿…</p>}
    {!item && error}
    {items && <List items={items} open={id=>open({id})} research={research}/>}
    {controls && (controls.item.status==='draft'
      ? model?<ModelSetup {...controls} back={()=>setModel(false)}/>:<Draft {...controls} model={()=>setModel(true)}/>
      : <Review {...controls} research={()=>guard(research)}/>)}
    {controls && preview && <Delivery {...controls} entries={entries} close={()=>setPreview(false)}/>}
    {settings && <Dialog title="连接设置" className="rs-dialog" close={()=>setSettings(undefined)}>
      <Connections initial={settings} providers={providers}
        onSaved={p=>setProviders(old=>[p,...old.filter(s=>s.kind!==p.kind)])}/>
      <footer className="wr-actions"><button className="primary" onClick={()=>setSettings(undefined)}>返回写作</button></footer>
    </Dialog>}
    {deleting && <Dialog title="删除这份写作记录？" close={()=>!busy&&setDeleting(false)}>
      <p>将删除草稿、选段副本、自测进度和本篇的候选写法记录{dirty?'，未暂存的修改也会丢失':''}。已写入的笔记、研究记录和保存的写法会保留。</p>
      {error}
      <footer><button disabled={busy} onClick={()=>setDeleting(false)}>返回</button>
        <button className="primary" disabled={busy} onClick={()=>act({action:'delete'})}>确认删除</button></footer>
    </Dialog>}
    {discard && <Dialog title="放弃未暂存的修改？" close={()=>setDiscard(undefined)}>
      <p>此操作会丢失尚未暂存的文字和选项。已经保存的内容仍可在写作记录中查看。</p>
      <footer><button onClick={()=>setDiscard(undefined)}>返回编辑</button>
        <button className="primary" onClick={()=>{setDiscard(undefined);setDirty(false);discard()}}>放弃修改并继续</button></footer>
    </Dialog>}
  </Dialog>
}
