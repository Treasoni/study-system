import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronRight, FileText, Link2, Pause, PencilLine, RotateCcw, ShieldCheck } from 'lucide-react'
import type { Library } from '../../../packages/contracts/index.ts'
import type { ManageAction, ManageRow, ManageTask } from '../../../packages/contracts/management.ts'
import { Dialog } from './Library.tsx'
import { EditDiff } from './EditDiff.tsx'

export type Operation=Omit<ManageAction,'version'>
const labels={ready:'待处理',skipped:'已跳过',blocked:'无法执行',writing:'写入中',done:'已完成',failed:'失败',restored:'已恢复',uncertain:'需核实'}
const roles={main:'主笔记',merge:'合并',keep:'独立保留'}
const statuses:Record<string,string>={
  verified:'已核验',missing:'未找到',unsupported:'不支持',ambiguous:'同名待确认',
  copied:'已复制',existing:'已存在',ready:'待复制',copy:'复制',reuse:'复用',blocked:'无法写入',conflict:'冲突'
}

function Paths({title,paths,warning=false,expand=false}:{title:string,paths?:string[],warning?:boolean,expand?:boolean}) {
  if(!paths?.length) return null
  return <details className="mg-expand" open={expand}>
    <summary className={warning?'mg-danger':''}>{title} · {paths.length}</summary>
    <ul className="mg-list">{paths.map((path,i)=><li key={i}>{path}</li>)}</ul>
  </details>
}

function Inventory({task}:{task:ManageTask}) {
  return <details className="mg-expand">
    <summary>原始清单 · {task.inputs.length} 篇</summary>
    <ol className="mg-list">{task.inputs.map((input,i)=>
      <li key={i}>
        <b>{input.path}</b>
        {input.group&&input.role&&<small> · {input.group} / {roles[input.role]}</small>}
        {input.name&&<small> · 副本 {input.name}</small>}
        {input.reason&&<small> · 跳过，{input.reason}</small>}
      </li>
    )}</ol>
  </details>
}

function Impact({task}:{task:ManageTask}) {
  const links=task.rows.flatMap(row=>row.links??[])
  const archives=task.rows.flatMap(row=>row.archives??[])
  if(!task.start.reduce||task.status==='preview') return null
  return <div className="mg-impact">
    <h3><Link2/>全库影响</h3>
    <Paths title="库外归档" paths={archives} expand={archives.length<=8} warning/>
    <details className="mg-expand" open={links.length<=8}>
      <summary>链接修复 · {links.length} 处</summary>
      {links.map(({path,before,after},i)=><div className="mg-repair" key={i}>
        <small>{path}</small><del>{before}</del><ins>{after}</ins>
      </div>)}
    </details>
  </div>
}

function Detail({row,task,open,edit,busy}:{
  row:ManageRow,task:ManageTask,open:(id:string)=>void,edit:(id:string)=>void,busy:boolean
}) {
  const [full,setFull]=useState(false)
  const result=row.receipt
  const changed=row.draft!==undefined && row.draft!==row.original
  return <>
    <div className="mg-title">
      <h3 className="mg-wrap"><FileText/>{row.target||row.path}</h3>
      <span className={'mg-state mg-'+row.status}>{labels[row.status]}</span>
    </div>
    {row.target&&row.path!==row.target&&<p className="ed-hint">来源　{row.path}</p>}
    {row.message&&<p className={['failed','blocked','uncertain'].includes(row.status)?'ed-warn':'ed-hint'}>{row.message}</p>}
    {result&&<div className="ed-result">
      <h3><Check/>{row.status==='restored'?'已恢复原件':'写入回执'}</h3>
      <p>{result.path}</p>
      <details><summary>版本与备份</summary>
        <small>文件版本　{result.version}</small>
        {result.revisionId&&<small>备份编号　{result.revisionId}</small>}
        {result.assets?.map((path,i)=><small key={i}>{path}</small>)}
      </details>
      {row.status==='done'&&<button disabled={busy} className="ed-link" onClick={()=>open(result.noteId)}>打开笔记<ArrowRight/></button>}
    </div>}
    {task.mode==='update'&&task.status!=='running'&&['ready','blocked','failed','skipped'].includes(row.status)&&
      <button className="ed-link" disabled={busy} onClick={()=>edit(row.noteId)}>去笔记工作台核对<ArrowRight/></button>}
    {row.history?.length?<details className="mg-expand" open={row.history.length>1}>
      <summary>执行记录 · {row.attempts} 次尝试</summary>
      <ol className="mg-list">{row.history.map((h,i)=><li key={i}><small>{new Date(h.at).toLocaleString()}</small> {h.message}</li>)}</ol>
    </details>:null}
    <Paths title="需核对的矛盾" paths={row.conflicts} warning expand/>
    {row.sources?.length?<details className="mg-expand" open>
      <summary>原文去向 · {row.sources.length} 篇</summary>
      {row.sources.map((src,i)=><div className="mg-destination" key={i}>
        <b>{src.path}</b> {src.section&&<>→ {src.section}</>}
        <p className="ed-text">{src.unique}</p>
        <small>原文版本 {src.version.slice(0,12)}</small>
      </div>)}
    </details>:null}
    {task.mode==='index'&&<p className="ed-hint">
      待添加 {row.added?.length??0} · 已有 {row.existing?.length??0} · 需核对 {row.broken?.length??0}
    </p>}
    <Paths title="待添加链接" paths={row.added} expand/>
    <Paths title="已有链接" paths={row.existing}/>
    <Paths title="失效或需核对的链接" paths={row.broken} expand warning/>
    <Paths title="处理说明" paths={row.notes} expand/>
    {!!row.assets.length&&<details className="mg-expand" open>
      <summary>链接与附件 · {row.assets.length}</summary>
      <ul className="mg-list">{row.assets.map((a,i)=><li key={i}>
        <b>{statuses[a.status]??a.status}</b> · {a.path}{a.target&&a.target!==a.path&&' → '+a.target}
      </li>)}</ul>
    </details>}
    {row.draft!==undefined&&<section className="mg-text">
      {row.original!==undefined&&changed?<div className="ed-switch">
        <button aria-pressed={!full} onClick={()=>setFull(false)}>查看差异</button>
        <button aria-pressed={full} onClick={()=>setFull(true)}>草稿全文</button>
      </div>:<h4>{changed?'草稿全文':'正文保持原样'}</h4>}
      {row.original!==undefined&&changed&&!full?
        <EditDiff original={row.original} draft={row.draft}/>:<pre className="ed-text">{row.draft}</pre>}
    </section>}
  </>
}

type PreviewProps={
  task:ManageTask,lib:Library,libs:Library[],busy:boolean,error:string,
  change:()=>void,act:(operation:Operation)=>void,ask:(operation:Operation)=>void,
  open:(noteId:string)=>void,edit:(noteId:string)=>void,close:()=>void
}

export function ManagementPreview({task,lib,libs,busy,error,change,act,ask,open,edit,close}:PreviewProps) {
  const {rows,status,start}=task
  const [selected,setSelected]=useState<string>()
  const [excluded,setExcluded]=useState<string[]>([])
  const details=useRef<HTMLDivElement>(null)
  const overview=useRef<HTMLElement>(null)
  const review=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    if(status!=='reviewed'&&status!=='restoring') return
    if(overview.current) overview.current.scrollTop=0
    if(review.current) review.current.scrollTop=0
  },[status])
  const focused=rows.find(r=>r.id===selected)??rows.find(r=>r.status==='failed'||r.status==='uncertain')??
    rows.find(r=>r.status!=='skipped')??rows[0]
  const ready=rows.filter(r=>r.status==='ready')
  const ids=ready.map(r=>r.id).filter(id=>!excluded.includes(id))
  const failed=rows.filter(r=>r.status==='failed').length
  const skipped=rows.filter(r=>r.status==='skipped').length
  const blocked=rows.filter(r=>r.status==='blocked'||r.status==='uncertain').length
  const running=status==='running'
  const canSelect=status==='preview'&&!start.reduce
  const reduce=!!start.reduce
  const untouched=status==='preview'||status==='reviewed'
  const canRestore=reduce&&!untouched&&!running&&status!=='restored'&&
    rows.some(row=>['done','uncertain'].includes(row.status))
  const source=libs.find(l=>l.id===(start.sourceLibraryId??lib.id))
  const select=(row:ManageRow)=>{
    setSelected(row.id)
    if(details.current) {
      details.current.scrollTop=0
      if(matchMedia('(max-width:760px)').matches) details.current.scrollIntoView({block:'start'})
    }
  }
  return <>
    <div className="ed-progress">
      <span role="status">{task.message}</span>
      <small>共 {task.total} 项{task.done>0&&' · 已完成 '+task.done}{!!ready.length&&' · 待处理 '+ready.length}
        {!!skipped&&' · 已跳过 '+skipped}{!!blocked&&' · 需核对 '+blocked}{!!failed&&' · 失败 '+failed}</small>
    </div>
    <div className="ed-body mg-review" ref={review}>
      <aside className="ed-paper ed-quiet mg-overview" ref={overview}>
        <h3>{task.title}</h3>
        <p className="ed-hint">{start.mode==='import'?(source?.name??'原来源已断开')+' → '+lib.name:lib.name}</p>
        {start.goal&&start.goal!==task.title&&<p className="ed-text">{start.goal}</p>}
        <Inventory task={task}/>
        {task.restorePreview&&<div className="ed-warn">
          <b>恢复预览</b>
          <ul className="mg-list">{task.restorePreview.map((p,i)=><li key={i}>{p}</li>)}</ul>
        </div>}
        {reduce&&status==='preview'&&<p className="ed-warn">先核对各组内容和原文去向。确认整合稿后可查看全库链接修复和归档位置。</p>}
        <Impact task={task}/>
        <div className="mg-title">
          <h4>{canSelect?'选择执行项':untouched?'逐组核对':'逐项结果'}</h4>
          {canSelect&&!!ready.length&&<button className="ed-link" disabled={busy}
            onClick={()=>setExcluded(ids.length===ready.length?ready.map(r=>r.id):[])}>
            {ids.length===ready.length?'取消全选':'全部选中'}
          </button>}
        </div>
        {canSelect&&ready.length>0&&<p className="ed-hint">未勾选的项目将跳过。</p>}
        {rows.map(row=><div key={row.id} className={'mg-row'+(row===focused?' is-active':'')}>
          {canSelect&&row.status==='ready'&&<input type="checkbox" aria-label={'执行 '+row.path} disabled={busy}
            checked={ids.includes(row.id)} onChange={e=>setExcluded(e.target.checked?
              excluded.filter(id=>id!==row.id):[...excluded,row.id])}/>}
          <button aria-pressed={row===focused} onClick={()=>select(row)}>
            <span><b>{row.path}</b><small>{labels[row.status]}{row.target&&row.target!==row.path?' · '+row.target:''}</small></span><ChevronRight/>
          </button>
        </div>)}
      </aside>
      <div className="ed-paper mg-detail" ref={details}>
        <button className="ed-link mg-back" onClick={()=>overview.current?.scrollIntoView({block:'start'})}>返回项目清单</button>
        {focused?<Detail key={focused.id} row={focused} task={task} {...{open,edit,busy}}/>:
          <p className="mg-empty">本批没有可处理的内容。请查看原始清单中的跳过说明。</p>}
      </div>
    </div>
    {error&&<div role="alert" className="ed-error">{error}</div>}
    <footer className="ed-actions">
      {!lib.writable?<small>目标库只读，请先在知识库设置中允许写入。</small>:
        canSelect?<small>已选 {ids.length} 项 · 确认前不改动文件</small>:
        status==='running'?<small>暂停时会完成当前项，已成功的项目不会重复执行。</small>:
        status==='reviewed'?<small>请先核对归档清单和全库影响。</small>:null}
      {!running&&status!=='restoring'&&<button disabled={busy} onClick={change}><PencilLine/>{untouched?'调整清单':'按此清单新建'}</button>}
      {status==='running'&&!reduce&&<button className="outline" disabled={busy} onClick={()=>act({action:'pause'})}><Pause/>暂停</button>}
      {status==='paused'&&<button className="primary" disabled={busy||!lib.writable} onClick={()=>ask({action:'resume'})}>继续未完成项</button>}
      {status==='partial'&&!reduce&&!!failed&&<button className="primary" disabled={busy||!lib.writable} onClick={()=>ask({action:'retry'})}>重试失败项</button>}
      {canSelect&&<button className="primary" disabled={busy||!lib.writable||!ids.length} onClick={()=>ask({action:'start',ids})}>开始执行<ArrowRight/></button>}
      {status==='preview'&&reduce&&<button className="primary" disabled={busy||!ready.length||rows.some(r=>r.status==='blocked')}
        onClick={()=>ask({action:'review'})}><ShieldCheck/>确认整合稿</button>}
      {status==='reviewed'&&<button className="primary ed-destructive" disabled={busy||!lib.writable||!ready.length}
        onClick={()=>ask({action:'start'})}>应用合并</button>}
      {canRestore&&(!task.restorePreview?<button className="outline" disabled={busy}
        onClick={()=>act({action:'restorePreview'})}><RotateCcw/>预览恢复</button>:
        <button className="outline" disabled={busy||!lib.writable} onClick={()=>ask({action:'restore'})}>
          <RotateCcw/>恢复原件</button>)}
      {!untouched&&!running&&<button disabled={busy} onClick={close}>{status==='partial'?'关闭记录':status==='restoring'||status==='paused'?'稍后继续':'完成'}</button>}
    </footer>
  </>
}

export function ConfirmManage({task,operation,close,confirm,error,busy,lib}:{
  task:ManageTask,operation:Operation,close:()=>void,confirm:()=>void,error:string,busy:boolean,lib:Library
}) {
  const reduce=task.start.reduce
  const archive=reduce&&operation.action==='start'
  const targets=task.rows.filter(r=>operation.ids?.includes(r.id)??(operation.action==='retry'?r.status==='failed':r.status==='ready'))
  const count=targets.length
  const archives=task.rows.flatMap(row=>row.archives??[])
  const links=task.rows.flatMap(row=>row.links??[])
  const [title,label,message]={
    review:['已经核对各组整合稿？','确认审阅','请确认已检查原文去向和矛盾。接下来会扫描全库受影响的链接，生成归档清单。本步不会写入文件。'],
    start:archive?['确认合并并归档？','确认合并并归档','将写回主笔记，修复 '+links.length+' 处链接，移出 '+archives.length+' 篇原件。请确认已核对影响清单。']:
      ['执行选中的 '+count+' 项？','确认执行',task.mode==='update'||task.mode==='index'?'将为目标笔记建立备份，再写回预览中的修改。':'将按预览新建副本，原件保留。'],
    resume:['继续未完成的项目？','确认继续','只继续未执行的项目，已经完成的项目不会重复写入。'],
    retry:['重试失败的项目？','确认重试','仅重试失败项。若来源或目标已变化，请重新生成预览。'],
    restore:['恢复归档前的文件？','确认恢复','将按恢复预览还原原件及链接。如文件后来又被编辑，应用会停止恢复。'],
    delete:['删除这条处理记录？','确认删除','预览、清单和回执将从记录中移除。不会撤销已完成的写入。'],
    pause:[],restorePreview:[]
  }[operation.action]
  return <Dialog title={title} close={()=>!busy&&close()}>
    <p>{lib.name} / {task.title}</p><p className="help">{message}</p>
    {operation.action!=='delete'&&<ul className="mg-list mg-confirm">
      {(operation.action==='restore'?task.restorePreview??[]:targets.map(r=>r.target||r.path)).map((path,i)=><li key={i}>{path}</li>)}
      {archive&&archives.map((path,i)=><li key={'archive'+i}>归档　{path}</li>)}
    </ul>}
    {error&&<p role="alert">{error}</p>}
    <footer><button disabled={busy} onClick={close}>返回核对</button>
      <button className={'primary'+(archive||operation.action==='delete'?' ed-destructive':'')} disabled={busy}
        onClick={confirm}>{label}</button></footer>
  </Dialog>
}
