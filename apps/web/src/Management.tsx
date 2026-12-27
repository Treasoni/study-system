import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, History, RefreshCw, Trash2 } from 'lucide-react'
import type { Entry, Library } from '../../../packages/contracts/index.ts'
import type { ManageAction, ManageMode, ManageStart, ManageSummary, ManageTask } from '../../../packages/contracts/management.ts'
import { Dialog } from './Library.tsx'
import { problem, request } from './client.ts'
import { ManagementForm, modes } from './ManagementForm.tsx'
import { ConfirmManage, ManagementPreview, type Operation } from './ManagementPreview.tsx'
import './editing.css'
import './management.css'

type Props={
  lib:Library, libs:Library[], entries:Entry[], noteId?:string, initialIndexId?:string, initialIncludeId?:string, initialBatch?:ManageStart, initialTask?:ManageTask,
  close:()=>void, open:(noteId:string)=>void, edit:(noteId:string,batch:ManageStart)=>void
}

const status={
  preview:'待核对',reviewed:'待确认归档',running:'执行中',paused:'已暂停',partial:'需要处理',
  completed:'已完成',restoring:'待确认恢复',restored:'已恢复'
}
const endpoint='/management'
const path=(id:string)=>endpoint+'/'+encodeURIComponent(id)

export function Management({lib,libs,entries,initialIndexId,initialIncludeId,initialBatch,initialTask,close,open,edit}:Props) {
  const [config,setConfig]=useState<ManageStart>(()=>initialBatch??({
    libraryId:lib.id,mode:initialIndexId||initialIncludeId?'index':'import',indexId:initialIndexId,
    items:initialIncludeId&&initialIncludeId!==initialIndexId?[{noteId:initialIncludeId}]:[]
  }))
  const [drafts,setDrafts]=useState<Partial<Record<ManageMode,ManageStart>>>({})
  const [task,setTask]=useState<ManageTask|undefined>(initialTask)
  const [history,setHistory]=useState<ManageSummary[]>()
  const [operation,setOperation]=useState<Operation>()
  const [discard,setDiscard]=useState<()=>void>()
  const [issue,setIssue]=useState('')
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  const last=useRef<{fingerprint:string,key:string}|undefined>(undefined)
  const running=task?.status==='running'
  const dirty=Object.keys(drafts).length>0
  const held=!!history||!!operation||!!discard
  const check=(next:ManageTask,id?:string)=>{
    if (next.libraryId!==lib.id || next.start.libraryId!==lib.id || id&&next.id!==id)
      throw Error('任务不属于当前知识库。')
    return next
  }

  useEffect(()=>{
    if (!dirty) return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[dirty])

  // Poll only while the user is viewing progress. Reopening never sends a
  // command, and a confirmation always refers to the version the user saw.
  useEffect(()=>{
    if (!task||!running||held||busy||issue) return
    let active=true
    const timer=window.setTimeout(async()=>{
      try {
        const next=check(await request<ManageTask>(path(task.id)),task.id)
        if (active&&!lock.current) setTask(next)
      } catch(e) {if(active&&!lock.current)setIssue(problem(e))}
    },450)
    return ()=>{active=false;window.clearTimeout(timer)}
  },[task,running,held,busy,issue,lib.id])

  function guard(next:()=>void) {
    if (lock.current) return
    if (dirty) setDiscard(()=>next)
    else next()
  }
  function change(next:ManageStart) {
    if(next.mode!==config.mode) {
      setConfig(drafts[next.mode]??next)
    } else {
      setConfig(next)
      setDrafts(old=>({...old,[next.mode]:next}))
    }
    setIssue('')
  }
  function form(next?:ManageStart) {
    setTask(undefined)
    setIssue('')
    setHistory(undefined)
    setConfig(next??drafts[config.mode]??{libraryId:lib.id,mode:config.mode,items:[]})
  }
  function show(next:ManageTask) {
    setTask(next)
    setHistory(undefined)
    setOperation(undefined)
    setIssue('')
  }
  function dismiss() {
    if(lock.current) return
    setIssue('')
    setHistory(undefined)
    setOperation(undefined)
  }
  async function run(fn:()=>Promise<void>) {
    if(lock.current) return
    lock.current=true
    setBusy(true)
    setIssue('')
    try {await fn()}
    catch(e) {setIssue(problem(e))}
    finally {setBusy(false);lock.current=false}
  }
  async function post(url:string,body:ManageStart|ManageAction) {
    const fingerprint=JSON.stringify([url,body])
    if(last.current?.fingerprint!==fingerprint) last.current={fingerprint,key:crypto.randomUUID()}
    const result=await request<ManageTask>(url,body,undefined,last.current.key)
    last.current=undefined
    return result
  }
  function historyList() {
    void run(async()=>{
      const rows=await request<ManageSummary[]>(endpoint+'?libraryId='+encodeURIComponent(lib.id))
      setHistory(rows.filter(row=>row.libraryId===lib.id))
    })
  }
  function load(id:string) {
    void run(async()=>show(check(await request<ManageTask>(path(id)),id)))
  }
  function preview() {
    void run(async()=>{
      const next=check(await post(endpoint,config))
      setDrafts(old=>{const copy={...old};delete copy[config.mode];return copy})
      show(next)
    })
  }
  function ask(operation:Operation) {
    setIssue('')
    setOperation(operation)
  }
  function act(operation:Operation) {
    if(!task) return
    void run(async()=>{
      const result=await post(path(task.id)+'/actions',{...operation,version:task.version})
      if(operation.action==='delete') {
        setOperation(undefined)
        form()
      } else show(check(result,task.id))
    })
  }
  const finish=()=>guard(close)
  const goEdit=(id:string)=>edit(id,task?.start??config)
  const goOpen=(id:string)=>guard(()=>open(id))
  const error=held?'':issue

  return <Dialog title="知识库管理" className="ed-dialog mg-dialog" close={finish}>
    <div className="ed-nav mg-nav">
      {task&&<button className="ed-link" disabled={busy} onClick={()=>form()}><ArrowLeft/>新建任务</button>}
      <span className="ed-name" title={lib.name}>{lib.name}{task&&' / '+modes[task.mode].title}</span>
      {task&&<span className="ed-badge">{status[task.status]}</span>}
      <button className="ed-link" disabled={busy} onClick={historyList}><History/>处理记录</button>
      {task&&<>
        <button aria-label="刷新进度" title="刷新进度" className="icon" disabled={busy} onClick={()=>load(task.id)}><RefreshCw/></button>
        {!running&&<button aria-label="删除处理记录" title="删除处理记录" className="icon" disabled={busy||
          !!task.start.reduce&&task.status!=='restored'&&task.rows.some(r=>r.status==='done')}
          onClick={()=>ask({action:'delete'})}><Trash2/></button>}
      </>}
    </div>
    {!task?<ManagementForm data={config} {...{lib,libs,entries,change,busy,error,preview}} edit={goEdit}/>:
      <ManagementPreview key={task.id} {...{task,lib,libs,busy,error,act,ask}}
        change={()=>form(task.start)} open={goOpen} edit={goEdit} close={finish}/>}
    {history&&<Dialog title="处理记录" wide close={dismiss}>
      <p className="help">{lib.name} · 继续查看已保存的清单、预览和执行结果。</p>
      {!history.length&&<p className="mg-empty">还没有处理记录。生成预览后可在这里继续。</p>}
      <div className="mg-history">{history.map(record=>
        <button className="ed-record" disabled={busy} key={record.id} onClick={()=>load(record.id)}>
          <span><b>{record.title}</b>
            <small>{modes[record.mode].title} · {status[record.status]} · 共 {record.total} 项</small>
            <small>{new Date(record.updatedAt).toLocaleString()} · {record.message}</small>
          </span>
          <ChevronRight/>
        </button>)}</div>
      {issue&&<p role="alert">{issue}</p>}
      <footer><button className="outline" disabled={busy} onClick={dismiss}>返回</button></footer>
    </Dialog>}
    {task&&operation&&<ConfirmManage {...{task,operation,lib,busy}} error={issue} close={dismiss}
      confirm={()=>act({...operation,confirm:true})}/>}
    {discard&&<Dialog title="放弃尚未预览的清单？" close={()=>setDiscard(undefined)}>
      <p>未生成预览的选择和调整将丢失。已经保存的预览和执行记录不受影响。</p>
      <footer><button onClick={()=>setDiscard(undefined)}>继续编辑</button>
        <button className="primary" onClick={()=>{setDiscard(undefined);discard()}}>放弃清单</button></footer>
    </Dialog>}
  </Dialog>
}
