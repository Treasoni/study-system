import { useState, type ReactNode } from 'react'
import { AlertTriangle, Check, FileCheck2, LockKeyhole, Paperclip } from 'lucide-react'
import type { Entry, Library } from '../../../packages/contracts/index.ts'
import type { EditTask } from '../../../packages/contracts/editing.ts'
import { SourceCard, updateLabels, type Operation } from './EditOptions.tsx'
import { EditDiff } from './EditDiff.tsx'
import { Preview } from './Markdown.tsx'
import { Dialog } from './Library.tsx'

const assetLabels={verified:'已定位',missing:'未找到',ambiguous:'有多个同名项',unsupported:'无法核验'}
export type Confirmation='cancel'|'save'|'copy'|'restore'|'delete'

function Checks({item}:{item:EditTask}) {
  const unresolved=item.assets.filter(a=>a.status!=='verified')
  const locked=item.blocks.filter(b=>b.locked)
  const updates=item.plan.updates
  const blocks=new Map(item.blocks.map(b=>[b.id,b]))
  return <>
    {item.receipt && <div className="ed-result">
      <h3><FileCheck2/>{item.receipt.restoredVersion?'已恢复原稿':item.receipt.revisionId?'已备份并写回':'已另存副本'}</h3>
      <p>{item.receipt.path}</p><small>文件版本 {(item.receipt.restoredVersion??item.receipt.version).slice(0,12)}</small>
    </div>}
    {updates && <>
      <h3>更新核对单</h3>
      <p>已采用 {updates.filter(u=>u.enabled).length} 项 · 依据不足 {updates.filter(u=>u.status==='uncertain').length} 项</p>
      {updates.map(u=><details className="ed-report" key={u.id}>
        <summary>第 {blocks.get(u.id)!.line} 行 · {u.status==='change'&&!u.enabled?'已跳过':updateLabels[u.status]}</summary>
        <p className="ed-text">原句　{u.before}</p>
        {u.status==='change' && <p className="ed-text">建议　{u.after}</p>}
        <p className="ed-text">{u.reason}</p>
        {u.version && <b>版本或日期　{u.version}</b>}
        {item.sources.filter(s=>u.sourceIds.includes(s.id)).map(s=><SourceCard key={s.id} source={s}/>)}
      </details>)}
      <p className="ed-hint">请核对每条建议与依据是否相符。核对记录保留在任务中。</p>
    </>}
    <h3><LockKeyhole/>保护检查</h3>
    {item.checks.map((check,i)=><p className="ed-check" key={i}><Check/>{check}</p>)}
    {locked.length>0 && <details><summary>保留的原文 · {locked.length} 处</summary>
      {locked.map(b=><div key={b.id}>
        <small>第 {b.line} 行 · {b.locked}</small><p className="ed-text">{b.text}</p>
      </div>)}
    </details>}
    <h3><Paperclip/>链接与附件 · {item.assets.length}</h3>
    {!item.assets.length && <p className="ed-hint">没有识别到可核对的本库引用。</p>}
    {unresolved.length>0 && <p className="ed-warn">有 {unresolved.length} 处引用未能核验，请检查后再决定是否写回。</p>}
    {item.assets.map((a,i)=><details className="ed-asset" key={i}>
      <summary>{a.status==='verified'?<Check/>:<AlertTriangle/>}{assetLabels[a.status]} · {a.target}</summary>
      {a.path && <p>{a.path}</p>}
      {a.version && <small>文件版本 {a.version}</small>}
    </details>)}
    {!!item.warnings.length && <div className="ed-warn"><b>需要留意</b>{item.warnings.map((w,i)=><p key={i}>{w}</p>)}</div>}
    {item.instruction && <details><summary>处理要求</summary><p className="ed-text">{item.instruction}</p></details>}
    {item.advice && <p className="ed-text">{item.advice}</p>}
    <small>原稿版本 {item.noteVersion.slice(0,12)}</small>
  </>
}

export function EditPreview({item,entries}:{item:EditTask,entries:Entry[]}) {
  const [view,setView]=useState('查看差异')
  return <div className="ed-body ed-columns">
    <div className="ed-paper ed-preview">
      <div className="ed-switch">
        {['查看差异','阅读预览','查看原文'].map(label=><button key={label} aria-pressed={view===label}
          onClick={()=>setView(label)}>{label}</button>)}
      </div>
      {item.status==='restored' && <p className="ed-hint">文件已恢复。以下对比展示本次任务写回前后的内容。</p>}
      {view==='查看差异' ?
        item.original===item.draft ? <p className="ed-hint">本次草稿与原文一致，无需写回。</p> :
          <EditDiff original={item.original} draft={item.draft}/> :
        view==='阅读预览'?<Preview text={item.draft} path={item.path} entries={entries} onOpen={()=>{}}/>:
        <pre className="ed-text">{item.original}</pre>}
    </div>
    <aside className="ed-paper ed-quiet ed-checks"><Checks item={item}/></aside>
  </div>
}

const confirmation={
  save:['备份并写回原文件？','确认写回'],
  copy:['在原目录另存副本','确认另存'],
  restore:['恢复写回前的原稿？','确认恢复'],
  cancel:['取消这次处理？','确认取消任务'],
  delete:['删除这条处理记录？','确认删除']
}
export function ConfirmEdit({action,item,lib,entries,error,busy,close,act}:{
  action:Confirmation,item:EditTask,lib:Library,entries:Entry[],error:ReactNode,busy:boolean,close:()=>void,act:(operation:Operation)=>void
}) {
  const base=item.path.slice(0,item.path.lastIndexOf('/')+1)
  const [name,setName]=useState(()=>[...item.path.slice(base.length).replace(/\.md$/i,'')].slice(0,48).join('')+' 副本')
  const stem=name.trim().replace(/\.md$/i,'')
  const path=action==='copy'?base+stem+'.md':item.path
  const taken=action==='copy'&&entries.some(e=>e.path.toLowerCase().normalize()===path.toLowerCase().normalize())
  return <Dialog title={confirmation[action][0]} close={()=>!busy&&close()}>
    {action==='copy' && <label>副本名称<input disabled={busy} maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>}
    <p className="ed-destination">{lib.name} / {path}</p>
    {action==='copy' && <p className="help">将在原文件旁新建一份 Markdown 副本，保留原件。副本只包含刚预览的草稿。</p>}
    {taken && <p role="alert">已有同名文件，请换一个名称。</p>}
    {action==='save' && <>
      <p className="help">将核对原稿与附件，创建并检查备份后，用刚预览的草稿替换原文。备份可在「历史记录」中找到。</p>
      {item.plan.updates && <p className="help">请确认已逐项核对版本与出处。只会写入已采用的替换。</p>}
    </>}
    {action==='restore' && <p className="help">将再次验证当前文件和备份。保存后有其他改动时，恢复会停止。恢复前也会保留历史版本。</p>}
    {(action==='save'||action==='restore'||action==='copy') && item.assets.some(a=>a.status!=='verified') &&
      <p className="ed-warn">这篇笔记含有未能核验的引用，请确认已检查。</p>}
    {action==='cancel' && <p className="help">原件不变，草稿仍可查看和下载。取消后无法再继续这个任务。</p>}
    {action==='delete' && <p className="help">草稿、原文快照和核对记录会从工作区清除。笔记文件、独立研究和历史备份会保留。删除后无法撤销。</p>}
    {error}
    <footer>
      <button onClick={close} disabled={busy}>返回</button>
      <button className={action==='cancel'||action==='delete'?'ed-destructive':'primary'}
        disabled={busy||taken||action==='copy'&&!stem} onClick={()=>act({action,confirm:true,name:action==='copy'?name.trim():undefined})}>
        {confirmation[action][1]}</button>
    </footer>
  </Dialog>
}
