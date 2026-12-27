import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpDown, ChevronRight, Download, FileSearch, History, LoaderCircle, Paintbrush, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react'
import { api, AppError, type Entry, type Library, type Note } from '../../../packages/contracts/index.ts'
import type { EditMode, EditRange, EditStart, EditSummary, EditTask } from '../../../packages/contracts/editing.ts'
import { EditOptions, EvidencePicker, Generate, incomplete, type Adjustments, type Operation } from './EditOptions.tsx'
import { EditPreview, ConfirmEdit, type Confirmation } from './EditPreview.tsx'
import { Dialog } from './Library.tsx'
import { problem, request } from './client.ts'
import './editing.css'

type Props={
  lib:Library, note:Note, entries:Entry[], selection?:EditRange, resumeId?:string, batchGoal?:string,
  close:()=>void, saved:(next:Note)=>void, research:(resumeId:string)=>void
}
const modes={
  organize:{title:'整理',icon:ArrowUpDown,summary:'调整段落顺序',detail:'原句整段移动，过时信息单独提醒。'},
  update:{title:'更新',icon:FileSearch,summary:'逐项核实内容',detail:'依据研究选段替换过时表述，依据不足时保留原文。'},
  beautify:{title:'美化',icon:Paintbrush,summary:'统一笔记排版',detail:'整理标题、列表、表格和提示框，保留文字与代码。'}
}
const labels={preview:'待核对',running:'生成中',blocked:'需要处理',saved:'已保存',restored:'已恢复',cancelled:'已取消'}
type Popup=Confirmation|'evidence'|'generate'
function adjustable(item:EditTask) {
  return item.status==='preview'||item.status==='blocked'
}
function span(text:string,range:EditRange) {
  if (range.from===0&&range.to===text.length) return '整篇笔记'
  const first=text.slice(0,range.from).split(/\r\n?|\n/).length
  const last=first+text.slice(range.from,range.to).trimEnd().split(/\r\n?|\n/).length-1
  return first===last?'第 '+first+' 行':'第 '+first+' – '+last+' 行'
}
function download(item:EditTask) {
  const a=document.createElement('a')
  a.href=api+'/edits/'+encodeURIComponent(item.id)+'/markdown?version='+item.version
  a.download=item.path.split('/').at(-1)!.replace(/\.md$/i,'')+' 草稿.md'
  a.click()
}

export function Editing({lib,note,entries,selection,resumeId,batchGoal,close,saved,research}:Props) {
  const [mode,setMode]=useState<EditMode>(batchGoal?'update':'organize')
  const [selected,setSelected]=useState(!!selection)
  const [instruction,setInstruction]=useState(batchGoal??'')
  const [list,setList]=useState<EditSummary[]>()
  const [target,setTarget]=useState(resumeId)
  const [item,setItem]=useState<EditTask>()
  const [edits,setEdits]=useState<Adjustments>()
  const [review,setReview]=useState(false)
  const [busy,setBusy]=useState(false)
  const [popup,setPopup]=useState<Popup>()
  const [discard,setDiscard]=useState<()=>void>()
  const [issue,setIssue]=useState('')
  const [conflict,setConflict]=useState<'file'|'assets'>()
  const lock=useRef(false)
  const last=useRef<{data:string,key:string}|undefined>(undefined)
  const range=selected&&selection?selection:{from:0,to:note.text.length}
  const sample=note.text.slice(range.from,range.to)
  const kind=modes[mode]
  const dirty=item ? !!edits : !!instruction && instruction!==batchGoal
  const running=item?.status==='running'
  const canEdit=item&&adjustable(item)
  const changed=item&&item.original!==item.draft
  const stale=!!conflict || !!item && !!canEdit && item.noteVersion!==note.version
  const values=item&&(edits??{plan:item.plan,instruction:item.instruction,overrides:item.overrides})

  useEffect(()=>{
    if (!dirty) return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[dirty])

  function clear() {
    setIssue('');setPopup(undefined);setEdits(undefined);setConflict(undefined)
    setList(undefined);setInstruction('');setItem(undefined);setReview(false)
  }
  function home() {clear();setTarget(undefined)}
  function guard(next:()=>void) {
    if (lock.current) return
    if (dirty) setDiscard(()=>next)
    else next()
  }
  function load(next:EditTask) {
    setItem(next)
    setReview(!adjustable(next)&&next.status!=='running')
    setEdits(undefined)
    setPopup(undefined)
  }
  function check(next:EditTask) {
    if (next.noteId!==note.id||next.libraryId!==lib.id)
      throw new AppError(409,'OTHER_NOTE','这条记录与打开的笔记不一致，请重新选择。')
    return next
  }
  useEffect(()=>{
    if (item) return
    let active=true
    async function read() {
      try {
        if (target) {
          const next=check(await request<EditTask>('/edits/'+encodeURIComponent(target)))
          if (active) load(next)
        } else {
          const records=await request<EditSummary[]>('/edits?noteId='+encodeURIComponent(note.id))
          if (active) setList(records)
        }
      } catch (e) {if(active)setIssue(problem(e))}
    }
    void read()
    return ()=>{active=false}
  },[target,item,note.id,note.version,lib.id])

  // Reopening a task only reads it. A failed or interrupted call always
  // requires the user to check the target and authorize another request.
  useEffect(()=>{
    if (!item || !running || busy || issue) return
    let active=true
    const timer=window.setTimeout(async()=>{
      try {
        const next=check(await request<EditTask>('/edits/'+item.id))
        if (active) load(next)
      } catch(e) {if(active)setIssue(problem(e))}
    },500)
    return ()=>{active=false;window.clearTimeout(timer)}
  },[item,running,busy,issue])

  async function run(fn:()=>Promise<void>) {
    if (lock.current) return
    lock.current=true
    setBusy(true);setIssue('')
    try {await fn()}
    catch(e) {
      if (e instanceof AppError && (e.statusCode===412 || (e.code==='ASSETS_CHANGED'&&popup!=='copy'))) {
        setConflict(e.statusCode===412?'file':'assets')
        setPopup(undefined)
      }
      setIssue(problem(e))
    } finally {setBusy(false);lock.current=false}
  }
  function post(url:string,body:EditStart|Operation & {version:number}) {
    const data=JSON.stringify([url,body])
    if (last.current?.data!==data) last.current={data,key:crypto.randomUUID()}
    return request<EditTask>(url,body,undefined,last.current.key).then(next=>{
      last.current=undefined
      return next
    })
  }
  function create() {
    void run(async()=>{
      const next=check(await post('/edits',{noteId:note.id,noteVersion:note.version,mode,range,
        instruction:mode==='beautify'?undefined:instruction}))
      clear()
      load(next)
    })
  }
  function reread() {
    guard(()=>void run(async()=>{
      const next=await request<Note>('/notes/'+note.id)
      saved(next)
      setSelected(false)
      home()
    }))
  }
  function reload() {
    if (!item) return
    guard(()=>void run(async()=>{
      const next=check(await request<EditTask>('/edits/'+item.id))
      load(next)
    }))
  }
  function prepare(next?:'generate'|'evidence'|'review') {
    if (!item||!canEdit) return
    void run(async()=>{
      if (edits) {
        const invalid=incomplete(edits.plan)
        if (invalid) {setIssue(invalid);return}
        // Send only the changed sections. A formatting task cannot change
        // preferences or submit freeform text.
        const payload:Operation={action:'revise'}
        if (edits.plan!==item.plan) payload.plan=edits.plan
        if (edits.instruction!==item.instruction) payload.instruction=edits.instruction
        if (edits.overrides!==item.overrides) payload.overrides=edits.overrides
        const result=check(await post('/edits/'+item.id+'/actions',{...payload,version:item.version}))
        load(result)
        if (!adjustable(result)) return
      }
      if (next==='review') setReview(true)
      else if (next) setPopup(next)
    })
  }
  function act(operation:Operation) {
    if (!item) return
    void run(async()=>{
      const {action}=operation
      const url='/edits/'+item.id+'/actions'
      if (action==='delete') {
        await request(url,{action,confirm:true,version:item.version})
        home()
        return
      }
      const next=check(await post(url,{...operation,version:item.version}))
      load(next)
      if (action==='save'||action==='copy'||action==='restore') {
        if (!next.receipt) return
        try {
          const current=await request<Note>('/notes/'+next.receipt.noteId)
          if (action==='copy') close()
          saved(current)
        } catch {
          setIssue('文件操作已完成。重新打开笔记可查看结果，请勿重复写入。')
        }
      }
    })
  }
  function ask(action:Confirmation) {
    setIssue('')
    setPopup(action)
  }
  function dismiss() {
    if (!lock.current) setPopup(undefined)
  }
  const error=issue && <div role="alert" className="ed-error">{issue}
    {!popup && item && <button className="ed-link" disabled={busy} onClick={reload}><RefreshCw/>刷新任务</button>}
  </div>
  const controls={busy,error,act,close:dismiss}
  return <Dialog title="笔记工作台" className="ed-dialog" close={()=>guard(close)}>
    <div className="ed-nav">
      {(item||target) && <button className="ed-link" disabled={busy} onClick={()=>guard(home)}><ArrowLeft/>本篇记录</button>}
      <span className="ed-name" title={note.path}>{lib.name} / {note.path}</span>
      {item && <>
        <small className="ed-badge">{modes[item.mode].title} · {labels[item.status]}</small>
        {!running && <button disabled={busy} className="icon" aria-label="删除处理记录" title="删除处理记录"
          onClick={()=>guard(()=>ask('delete'))}><Trash2/></button>}
      </>}
    </div>
    {!item&&!target && <>
      <div className="ed-body ed-columns">
        <fieldset className="ed-paper" disabled={busy}>
          <h3>想怎样处理这篇笔记？</h3>
          {batchGoal && <p className="ed-hint">暂存核对结果后关闭工作台，即可回到批量更新清单。批量执行前请保留草稿，暂不写回。</p>}
          <div className="ed-modes">
            {(Object.keys(modes) as EditMode[]).map(m=>{
              const {title,summary,icon:Icon}=modes[m]
              return <button key={m} aria-label={title+'笔记'} aria-pressed={m===mode} onClick={()=>setMode(m)}>
                <Icon/><b>{title}笔记</b><small>{summary}</small>
              </button>
            })}
          </div>
          <p>{kind.detail}</p>
          <h4>处理范围</h4>
          {selection && <div className="ed-switch">
            <button aria-pressed={selected} onClick={()=>setSelected(true)}>所选内容</button>
            <button aria-pressed={!selected} onClick={()=>setSelected(false)}>整篇笔记</button>
          </div>}
          {!selection && <p className="ed-hint">只改一部分？先在编辑器中选中文字，再打开工作台。</p>}
          <details className="ed-range"><summary>{span(note.text,range)} · {sample.length.toLocaleString()} 字符</summary>
            <p className="ed-text">{sample}</p></details>
          {mode!=='beautify' && <label>处理要求（可选）
            <textarea aria-label="处理要求" maxLength={1000} rows={3} value={instruction}
              placeholder={mode==='organize'?'例如，把排错经历移到安装步骤之后':'例如，核实文中的安装命令，保留我的批注'}
              onChange={e=>setInstruction(e.target.value)}/>
            <small className="ed-hint">可在下一步手动调整。选择「AI 建议」并授权后，模型才会按这些要求处理。</small>
          </label>}
        </fieldset>
        <aside className="ed-paper ed-quiet">
          <h3><History/>本篇处理记录</h3>
          {!list&&!issue && <p role="status">正在读取记录…</p>}
          {list&&!list.length && <>
            <p className="ed-hint">这篇笔记还没有处理记录。开始后可以在这里找回草稿，或恢复写回前的原文。</p>
            <ol className="ed-steps">
              <li><b>先准备草稿</b><p>工作区会保存原文快照和改稿，随时可以回来。</p></li>
              <li><b>对照原文</b><p>逐行查看差异，检查链接、图片和批注。</p></li>
              <li><b>决定保存位置</b><p>{lib.writable?'下载草稿、另存副本，或确认备份后写回。':'本库只读。可下载草稿，保留原目录不变。'}</p></li>
            </ol>
          </>}
          {list?.map(record=><button className="ed-record" disabled={busy} key={record.id} onClick={()=>guard(()=>{
            clear();setTarget(record.id)
          })}>
            <span><b>{modes[record.mode].title}笔记 · {labels[record.status]}</b>
              <small>{new Date(record.updatedAt).toLocaleString()}</small><small>{record.message}</small></span>
            <ChevronRight/>
          </button>)}
        </aside>
      </div>
      {error}
      <footer className="ed-actions">
        <small>{lib.writable?'确认前不改原文。':'当前库只读，草稿可下载。'}{mode!=='beautify'&&' AI 需另行授权。'}</small>
        {issue&&<button onClick={reread} disabled={busy}>重读原文</button>}
        <button className="primary" disabled={busy||!sample.trim()} onClick={create}>开始{kind.title}<ArrowRight/></button>
      </footer>
    </>}
    {!item&&target && <div className="ed-paper">{error||'正在读取任务…'}</div>}
    {item&&values && <>
      <div className={'ed-progress'+(item.status==='blocked'?' ed-warn':'')} role="status">
        <span>{span(item.original,item.range)} · {edits?'有未暂存的调整':item.message}</span>
        {item.calls>0 && <small>{item.modelName} · {item.calls} 次{item.tokens!=null?' · '+item.tokens+' tokens':''}</small>}
      </div>
      {stale && <div className="ed-warning">
        <span>{conflict==='assets'?'链接或附件已变化，请重读后重新核对。':
          canEdit?'原文已变化。请另存草稿或重读后开始新任务。':'写回后原文有变化，请检查当前文件与历史记录。'}</span>
        <button className="ed-link" disabled={busy} onClick={reread}>重读原文</button>
      </div>}
      {running?<div className="ed-running"><LoaderCircle/><h3>正在生成建议</h3>
        <p>关闭窗口后仍会继续，稍后可在本篇记录中查看。</p></div>:
        review?<EditPreview item={item} entries={entries}/>:
        <EditOptions key={item.version} item={item} value={values} set={setEdits} busy={busy}
          evidence={()=>prepare('evidence')} generate={()=>prepare('generate')}/>}
      {!popup&&error}
      <footer className="ed-actions">
        {running?<button disabled={busy} className="outline" onClick={()=>act({action:'stop'})}>停止生成</button>:
          canEdit&&!review?<><button disabled={busy} onClick={()=>guard(()=>ask('cancel'))}>取消任务</button>
            <button disabled={busy||!edits} className="outline" onClick={()=>prepare()}>暂存调整</button>
            <button disabled={busy} className="primary" onClick={()=>prepare('review')}>预览改动<ArrowRight/></button>
          </>:<>
            {canEdit&&<button disabled={busy} onClick={()=>{setIssue('');setReview(false)}}>返回调整</button>}
            <button disabled={busy} aria-label="下载草稿" title="下载草稿" onClick={()=>download(item)}><Download/>下载草稿</button>
            {canEdit && (lib.writable?<><button disabled={busy||!changed||conflict==='assets'} className="outline" onClick={()=>ask('copy')}>另存副本</button>
              <button disabled={busy||!changed||stale} className="primary" onClick={()=>ask('save')}><Save/>备份并写回</button></>:
              <small>当前库只读，可下载草稿。</small>)}
            {lib.writable && item.status==='saved'&&item.receipt?.revisionId &&
              <button className="outline" disabled={busy||stale} onClick={()=>ask('restore')}><RotateCcw/>恢复原稿</button>}
            {!canEdit && <button disabled={busy} className="primary" onClick={close}>完成</button>}
          </>}
      </footer>
      {popup==='evidence'?<EvidencePicker {...controls} item={item} research={()=>research(item.id)}/>:
        popup==='generate'?<Generate {...controls} item={item}/>:
        popup?<ConfirmEdit {...controls} {...{lib,item,entries}} action={popup}/>:null}
    </>}
    {discard && <Dialog title="放弃未暂存的调整？" close={()=>setDiscard(undefined)}>
      <p>还没有暂存的内容将丢失，已保留的草稿和笔记文件不受影响。</p>
      <footer><button onClick={()=>setDiscard(undefined)}>返回编辑</button>
        <button className="primary" onClick={()=>{
          setDiscard(undefined);setEdits(undefined);setInstruction('');discard()
        }}>放弃调整</button></footer>
    </Dialog>}
  </Dialog>
}
