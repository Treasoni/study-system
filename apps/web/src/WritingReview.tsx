import { useMemo, useRef, useState } from 'react'
import { BookOpenCheck, Check, CircleHelp, CircleStop, Download, NotebookPen, Pause, PenLine, Play, RefreshCw, Settings2 } from 'lucide-react'
import { parseDraftJSON, repeatedPassages, shortExcerpt, type Quiz, type Writing } from '../../../packages/contracts/writing.ts'
import { optionLabel } from '../../../packages/contracts/preferences.ts'
import { Dialog } from './Library.tsx'
import { WritingChoices } from './Preferences.tsx'
import { Duplicates, Evidence, Gaps, download, selectedSources, type Changes, type Controls } from './WritingDraft.tsx'

type Target={mode:'correct'|'revise'|'choices',index?:number}
type RevisionProps=Controls & {target:Target,close:()=>void}
const limit=(n:number)=>Array.from({length:21-n},(_,i)=><option key={i} value={n+i}>{n+i} 次</option>)

function label(item:Writing,index?:number) {
  if (item.status==='ready') return index===-1?'大纲和样稿':index===undefined?'回顾与自测':'第 '+(index+1)+' 章'
  return item.step==='outline'?'大纲和样稿':item.step==='chapter'?'第 '+(item.approved+1)+' 章':'回顾与自测'
}

// Restore just the editable fields from a failed generation, never interpret
// the response as markup or treat it as a checked chapter.
function rejected(item:Writing): Record<string,unknown> {
  const raw=item.rejected
  if (!raw) return {}
  try {
    const value=parseDraftJSON(raw)
    if (!value || typeof value!=='object' || Array.isArray(value)) return {}
    const fields=value as Record<string,unknown>
    if (shortExcerpt(item,selectedSources(item))) {
      const id=fields.sourceId
      const mark=(input:unknown)=>{
        const text=string(input).trim()
        if (!text || id!==item.selected[0] || /[\r\n]|\[\s*s\s*\d/i.test(text)) return text
        return text+'['+id+']'
      }
      const sample=fields.sample
      if (sample && typeof sample==='object' && !Array.isArray(sample)) {
        fields.sample=Object.entries(sample).map(([q,a])=>q+' '+mark(a)).join('\n\n')
      }
      fields.text=mark(fields.text)
      fields.summary=mark(fields.summary)
      if (Array.isArray(fields.quiz)) {
        fields.quiz=fields.quiz.map(q=>({question:string(q?.question),answer:mark(q?.answer)}))
      }
    }
    return fields
  } catch { /* The original response remains visible next to the form. */ }
  return {}
}
const string=(value:unknown)=>typeof value==='string'?value:''

function Revision(props:RevisionProps) {
  const {item,lib,target:{mode,index},busy,error,act,changed,close}=props
  const ready=item.status==='ready'
  const outline=ready?index===-1:item.step==='outline'
  const chapter=ready?index!==undefined && index>=0:item.step==='chapter'
  const pos=ready?index??0:item.approved
  const practice=item.preferences.values.practice==='yes'
  const [parsed]=useState(()=>rejected(item))
  const [titles,setTitles]=useState(()=>(item.outline?.titles ??
    (Array.isArray(parsed.titles)?parsed.titles.map(string):[])).join('\n'))
  const [text,setText]=useState(()=>outline?item.outline?.sample??string(parsed.sample):
    chapter?item.chapters[pos]?.text??string(parsed.text):item.evaluation?.summary??string(parsed.summary))
  const [quiz,setQuiz]=useState<Quiz[]>(()=>{
    if (!practice) return []
    const retry=parsed.quiz
    const existing=item.evaluation?.quiz??(Array.isArray(retry)?
      retry.slice(0,5).map(q=>({question:string(q?.question),answer:string(q?.answer)})):[])
    return existing.length?existing:[{question:'',answer:''}]
  })
  const [feedback,setFeedback]=useState(item.feedback)
  const [maxCalls,setMaxCalls]=useState(item.maxCalls)
  const [overrides,setOverrides]=useState(item.overrides)
  const [refresh,setRefresh]=useState(false)
  const [confirm,setConfirm]=useState(false)
  const [dirty,setDirty]=useState(false)
  const [discard,setDiscard]=useState(false)
  const count=[...text.replace(/\s/gu,'')].length
  const editing=mode==='correct'
  const rewrite=mode==='revise'
  const step=label(item,index)
  const name=editing?'手动修改'+step:rewrite?'重写'+step:'本篇写法'
  const reset=(ready || item.rewriting==='ready') && mode!=='choices'
  const needsConfirm=reset || rewrite
  function mark() {setDirty(true);changed(true);setConfirm(false)}
  function leave() {changed(false);close()}
  function guard() {if (!busy) dirty?setDiscard(true):leave()}
  function alter(i:number,values:Partial<Quiz>) {
    mark()
    setQuiz(quiz.map((q,j)=>i===j?{...q,...values}:q))
  }
  async function apply() {
    const patch:Changes={action:mode==='choices'?'edit':mode,index,confirm:needsConfirm?confirm:undefined}
    if (editing) {
      if (outline) patch.outline={titles:titles.split('\n').map(t=>t.trim()).filter(Boolean),sample:text}
      else if (chapter) patch.chapter={title:item.outline!.titles[pos],text}
      else patch.evaluation={summary:text,quiz}
    } else Object.assign(patch,{feedback,overrides,refreshPreferences:refresh||undefined,maxCalls})
    if (await act(patch)) leave()
  }
  return <Dialog title={name} close={guard} className="wr-dialog wr-revision">
    <div className="wr-scroll">
      <fieldset className="wr-paper" disabled={busy}>
        <Evidence item={item}/>
        {item.rejected && <details className="wr-details">
          <summary>模型返回的原文 · 尚未通过检查</summary>
          <pre className="snapshot">{item.rejected}</pre>
        </details>}
        {editing ? <>
          <p className="wr-hint">只保存核对结果，不调用模型。正文、回顾和参考答案每段都要有出处，例如 [{item.selected[0]}]。</p>
          {outline && <label>章节标题（每行一个，共 2–6 章）
            <textarea rows={4} aria-label="章节标题" value={titles} onChange={e=>{mark();setTitles(e.target.value)}}/>
          </label>}
          {chapter && <h4>{item.outline?.titles[pos]}</h4>}
          <label>{outline?'样稿':chapter?'章节正文':'复核摘要'}
            <textarea aria-label={outline?'样稿':chapter?'章节正文':'复核摘要'} rows={8} maxLength={outline?2000:chapter?6000:3000} value={text} onChange={e=>{mark();setText(e.target.value)}}/>
          </label>
          <div className="wr-row">
            {selectedSources(item).map(s=><button className="outline" key={s.id} title={s.title+' · '+s.location}
              onClick={()=>{mark();setText(text+'['+s.id+']')}}>添加 [{s.id}]</button>)}
            {outline && <small>{count} 字 · 要求 300–500 字</small>}
          </div>
          {!outline && !chapter && practice && <>
            {quiz.map((q,i)=><div key={i} className="wr-quiz">
              <label>自测题 {i+1}<input value={q.question} maxLength={300} onChange={e=>alter(i,{question:e.target.value})}/></label>
              <label>参考答案 {i+1}<textarea rows={3} aria-label={'参考答案 '+(i+1)} maxLength={1000} value={q.answer} onChange={e=>alter(i,{answer:e.target.value})}/></label>
              {quiz.length>1 && <button onClick={()=>{mark();setQuiz(quiz.filter((_,j)=>j!==i))}}>移除这道题</button>}
            </div>)}
            {quiz.length<5 && <button className="wr-link" onClick={()=>{mark();setQuiz([...quiz,{question:'',answer:''}])}}>添加自测题</button>}
          </>}
        </>:<>
          <WritingChoices lib={lib} snapshot={item.preferences} value={overrides} onChange={v=>{mark();setOverrides(v)}}
            disabled={busy} reviewLocked refresh={refresh} onRefresh={()=>{
              mark()
              setRefresh(true)
              setOverrides(item.overrides.reviewMode?{reviewMode:item.overrides.reviewMode}:{})
            }}/>
          <label>补充要求（可选）
            <textarea aria-label="补充要求" rows={3} value={feedback} maxLength={1000} onChange={e=>{mark();setFeedback(e.target.value)}}/>
          </label>
          <label>本次写作调用上限<select aria-label="本次写作调用上限" value={maxCalls} onChange={e=>{mark();setMaxCalls(Number(e.target.value))}}>
            {limit(Math.max(1,item.calls))}</select></label>
          {rewrite && maxCalls<=item.calls && <p className="wr-hint">{item.calls>=20?'本篇已达到调用上限，可手动修改。':'请先增加写作调用上限。'}</p>}
          <p className="wr-hint">下一次生成会将本次调整{rewrite?'和待修改的原稿':''}发送给 {item.modelName}。审阅方式仍为{optionLabel('reviewMode',item.reviewMode)}。</p>
          {!rewrite && <p className="wr-hint">调整只影响之后生成的内容。当前草稿保持原样。</p>}
        </>}
        {reset && <p className="wr-warn">
          {outline?'将清空本篇全部章节、回顾与自测。':chapter?'将替换本章，清空后续章节、回顾与自测。':'将替换回顾与自测。'}
          已写入的笔记不受影响。<button className="wr-link" onClick={()=>download(item)}>先下载当前成稿</button>
        </p>}
        {needsConfirm && <label className="check">
          <input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>
          {rewrite?'确认调用原模型重写，可能产生费用':'确认替换上述内容并重新复核'}
        </label>}
      </fieldset>
    </div>
    {error}
    <footer className="wr-actions">
      <button disabled={busy} onClick={guard}>返回</button>
      <button className="primary" disabled={busy || needsConfirm&&!confirm || rewrite&&maxCalls<=item.calls} onClick={apply}>
        {editing?'保存修正':rewrite?'确认重写':'应用到本篇'}</button>
    </footer>
    {discard && <Dialog title="放弃本次调整？" close={()=>setDiscard(false)}>
      <p>尚未保存的调整将丢失，原草稿保留。</p>
      <footer><button onClick={()=>setDiscard(false)}>返回编辑</button><button className="primary" onClick={leave}>放弃调整</button></footer>
    </Dialog>}
  </Dialog>
}

function QuizList({item,act,busy}:Controls) {
  return item.evaluation?.quiz.map(({question,answer},i)=>{
    const mark=item.mastery[i]
    return <section key={i} className="wr-quiz">
      <h4><CircleHelp/>{question}</h4>
      <details className="wr-details"><summary>查看参考答案</summary><p>{answer}</p></details>
      {item.status==='ready' && <div className="wr-row">
        <button disabled={busy} className="outline" aria-pressed={mark==='retry'}
          onClick={()=>act({action:'mastery',index:i,mastery:'retry'})}>再练一次</button>
        <button disabled={busy} className="outline" aria-pressed={mark==='done'}
          onClick={()=>act({action:'mastery',index:i,mastery:'done'})}>已掌握</button>
        <small>{mark==='done'?'已记录掌握情况':mark==='retry'?'下次打开可继续练习':''}</small>
      </div>}
    </section>
  })
}

export function Review(props:Controls & {research:()=>void}) {
  const {item,lib,busy,act,error,deliver,settings,research}=props
  const [stop,setStop]=useState(false)
  const [revision,setRevision]=useState<Target>()
  const quiz=useRef<HTMLDivElement>(null)
  const overlap=useMemo(()=>repeatedPassages(item),[item])
  const completed=Object.values(item.mastery).filter(m=>m==='done').length
  const retryCount=Object.values(item.mastery).filter(m=>m==='retry').length
  const questions=item.evaluation?.quiz.length??0
  const [budget,setBudget]=useState<{version:number,limit:number}>()
  const {status,step}=item
  const running=status==='running'
  const pending=status==='blocked'||status==='paused'
  const review=status==='review'
  const ready=status==='ready'
  const cancelled=status==='cancelled'
  const used=item.calls
  const cap=budget?.version===item.version?budget.limit:item.maxCalls
  const retry=item.errorCode==='DOC_CHANGED'
  const canEdit=review||status==='blocked'&&!!item.rejected
  function actions(index?:number) {
    return <div className="wr-row">
      <button className="outline" disabled={busy} onClick={()=>setRevision({mode:'correct',index})}><PenLine/>手动修改</button>
      <button className="wr-link" disabled={busy} onClick={()=>setRevision({mode:'revise',index})}><RefreshCw/>按要求重写</button>
    </div>
  }
  return <>
    <div className="wr-scroll wr-columns wr-reading" key={step+':'+item.approved}>
      <section className="wr-paper">
        <h3>{item.title}</h3>
        <div role="status" className={status==='blocked'?'wr-warn':'wr-update'}>{item.message}</div>
        {ready && questions>0 && <button className="wr-link" onClick={()=>{
          quiz.current?.scrollIntoView({block:'start'})
          quiz.current?.focus({preventScroll:true})
        }}><CircleHelp/>查看自测 · 已掌握 {completed}/{questions}{retryCount>0?' · 待复习 '+retryCount:''}</button>}
        {(ready||review) && <p className="wr-hint">请对照原文核实时间、数值和比较条件，尤其留意模型是否把可能的原因写成了确定的结论。</p>}
        {item.rewriting && <p className="wr-hint">当前显示重写前的内容。新稿通过检查后才会替换。</p>}
        {pending && <>
          {retry ? <button className="outline" onClick={research}>重新核对资料</button> : <>
            <p className="wr-hint">继续会使用原模型，已发出的请求可能计费。可先检查连接或调整写法。</p>
            {used>=item.maxCalls && (used<20?<label>增加写作调用上限
              <select aria-label="增加写作调用上限" value={cap} onChange={e=>setBudget({version:item.version,limit:Number(e.target.value)})}>{limit(item.maxCalls)}</select>
            </label>:<p className="wr-warn">已达到 20 次上限，无法再调用模型。</p>)}
          </>}
          {item.rejected && <details className="wr-details">
            <summary>未通过检查的原文</summary><pre className="snapshot">{item.rejected}</pre>
          </details>}
        </>}
        {review && step!=='review' && used>=item.maxCalls && <p className="wr-warn">已用完本次调用次数。确认后将暂停，增加上限才能继续生成。</p>}
        {(pending||cancelled) && <button disabled={busy} className="outline" onClick={()=>act({action:'copy'})}>
          用原选段和批注另起草稿</button>}
        {canEdit && actions()}
        {item.outline && <details className="wr-section" open={step==='outline'}>
          <summary>大纲和样稿</summary>
          <ol>{item.outline.titles.map((t,i)=><li key={i}>{t}</li>)}</ol>
          <p>{item.outline.sample}</p>
          {ready && actions(-1)}
        </details>}
        {item.chapters.map((ch,i)=><details key={i} className="wr-section" open={ready||step==='review'||i===item.approved}>
          <summary>第 {i+1} 章　{ch.title}{i<item.approved && <Check/>}</summary>
          {overlap.chapters[i] && <p className="wr-warn">本章与{overlap.chapters[i]}有较长的相同表述，请核对是否需要保留。</p>}
          <p>{ch.text}</p>
          {ready && actions(i)}
        </details>)}
        {item.evaluation && <section className="wr-section">
          <h3><BookOpenCheck/>回顾与待核实项</h3>
          {overlap.summary && <p className="wr-warn">回顾与{overlap.summary}有较长的相同表述，建议提炼结论和待核实项。</p>}
          <p>{item.evaluation.summary}</p>
          {questions>0 && <div ref={quiz} tabIndex={-1} className="wr-checkin"><QuizList {...props}/></div>}
          {ready && actions()}
        </section>}
      </section>
      <aside className="wr-paper wr-quiet">
        <h3><NotebookPen/>本篇进度</h3>
        <p className="wr-hint">{lib.name} · {ready?'复核完成':label(item)}</p>
        <ol className="wr-steps">
          <li aria-current={step==='outline'?'step':undefined}>大纲和样稿</li>
          <li aria-current={step==='chapter'?'step':undefined}>已确认章节 {item.approved} / {item.total||'待定'}</li>
          <li aria-current={step==='review'?'step':undefined}>全篇复核</li>
          <li aria-current={step==='done'?'step':undefined}>预览与保存</li>
        </ol>
        <p className="wr-hint">{item.modelName} · {optionLabel('reviewMode',item.reviewMode)}</p>
        <p>已调用 {used} / {item.maxCalls} 次{item.tokens!==null?' · '+item.tokens.toLocaleString()+' tokens':''}</p>
        {item.model && !running && !cancelled && <button className="wr-link" onClick={()=>settings(item.model!)}><Settings2/>检查原连接</button>}
        <div className="wr-break"/>
        <p>本篇采用{optionLabel('opening',item.preferences.values.opening)}，{optionLabel('style',item.preferences.values.style)}。</p>
        {!running && !cancelled && <button className="wr-link" onClick={()=>setRevision({mode:'choices'})}>查看或调整本篇写法</button>}
        <details className="wr-details"><summary>学习目标与我的理解</summary><p>{item.goal}</p><p>{item.reflection}</p></details>
        <Evidence item={item}/>
        <Duplicates item={item}/>
        <Gaps item={item}/>
        {item.delivery && <p className="wr-hint">上次保存到 {item.delivery.path}</p>}
      </aside>
    </div>
    {error}
    <footer className="wr-actions">
      {item.rewriting ? <button disabled={busy} onClick={()=>act({action:'restore'})}>放弃重写，保留原稿</button> : !cancelled && !ready && <button disabled={busy} onClick={()=>setStop(true)}><CircleStop/>取消写作</button>}
      {running && <button disabled={busy} onClick={()=>act({action:'pause'})}><Pause/>暂停写作</button>}
      <button onClick={()=>download(item)}><Download/>下载 Markdown</button>
      {review && <button className="primary" disabled={busy} onClick={()=>act({action:'approve',confirm:true})}>
        <Check/>{step==='review'?'确认成稿':'确认并继续'}</button>}
      {pending && !retry && <button className="primary" disabled={busy||cap<=used}
        onClick={()=>act({action:'resume',maxCalls:cap})}><Play/>继续写作</button>}
      {ready && <button className="primary" disabled={busy} onClick={deliver}>预览与保存</button>}
    </footer>
    {revision && <Revision {...props} target={revision} close={()=>setRevision(undefined)}/>}
    {stop && !ready && !cancelled && <Dialog title="取消这次写作？" close={()=>!busy&&setStop(false)}>
      <p>取消后仍可查看和下载已有内容，但无法继续写作。只想暂时离开时可以关闭窗口，稍后再回来。</p>
      {error}
      <footer><button disabled={busy} onClick={()=>setStop(false)}>返回</button>
        <button disabled={busy} className="primary" onClick={async()=>{if(await act({action:'cancel'})) setStop(false)}}>确认取消写作</button></footer>
    </Dialog>}
  </>
}
