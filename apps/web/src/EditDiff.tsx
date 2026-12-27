import { useMemo, useState } from 'react'
import { diffContext, lineDiff } from './edit-diff.ts'

const pageSize=150
export function EditDiff({original,draft}:{original:string,draft:string}) {
  const [full,setFull]=useState(false)
  const [page,setPage]=useState(0)
  const rows=useMemo(()=>lineDiff(original,draft),[original,draft])
  const display=useMemo(()=>full?rows:diffContext(rows),[full,rows])
  const last=Math.max(0,Math.ceil(display.length/pageSize)-1)
  const current=Math.min(page,last)
  const added=rows.filter(r=>r.kind==='add').length
  const removed=rows.filter(r=>r.kind==='remove').length
  if(!added && !removed) return <p className="ed-hint">草稿与原文相同，没有需要写回的改动。</p>
  return <section className="edit-diff" aria-label="原文与草稿差异">
    <header>
      <span>− 原文 {removed} 行</span><span>＋ 草稿 {added} 行</span>
      <button onClick={()=>{setFull(!full);setPage(0)}}>{full?'仅看改动':'展开全文'}</button>
    </header>
    {last>0 && <nav>
      <button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button>
      <span>{current+1} / {last+1}</span>
      <button disabled={current===last} onClick={()=>setPage(current+1)}>下一页</button>
    </nav>}
    <div className="edit-diff-lines">
      {display.slice(pageSize*current,pageSize*(current+1)).map((row,i)=>typeof row==='number'
        ? <div key={i} className="gap">省略 {row} 行相同内容</div>
        : <div key={i} className={row.kind}>
          <small title="原文行号">{row.left}</small><small title="草稿行号">{row.right}</small>
          <b>{row.kind==='add'?'+':row.kind==='remove'?'−':''}</b>
          <code>{row.text || ' '}</code>
        </div>)}
    </div>
  </section>
}
