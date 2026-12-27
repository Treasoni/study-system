import { useEffect, useRef, useState } from 'react'
import { ArrowRight, FileText, Paperclip, Search, X } from 'lucide-react'
import type { Library } from '../../../packages/contracts/index.ts'
import type { Material, Research } from '../../../packages/contracts/research.ts'
import { problem, request } from './client.ts'
import { Dialog } from './Library.tsx'
import { readFile } from './ResearchForm.tsx'

const example:Material = {
  name:'手机夜景实验讲义',kind:'text',text:[
    '观察一张夜景照片，先看静止的招牌和移动的人是否一起模糊。两者都出现同方向的拖影，可以先检查手机有没有晃动。',
    '把手机靠在稳固的支架上，使用倒计时拍摄。对比前后两张照片，观察远处招牌的边缘有没有变清晰。',
    '如果招牌清楚，路人仍有拖影，请让同伴先站定再走动，保持构图和照明不变。比较两次成像，判断主体移动的影响。'
  ].join('\n\n')
}
export type Begin = {research?:Research,initialGoal?:string,initialRecord?:Research,id?:string}
type Props = {
  lib?:Library, sample?:boolean, initialGoal?:string, close:(created?:Library)=>void, taken?:string[],
  open:(lib:Library,next:Begin)=>void
}

export function StartWriting({lib,sample,initialGoal,close,open,taken=[]}:Props) {
  const [goal,setGoal]=useState(initialGoal ?? (sample?'夜景为什么拍糊了？':''))
  const [background,setBackground]=useState('')
  const [outcome,setOutcome]=useState('')
  const [text,setText]=useState('')
  const [file,setFile]=useState<File>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [drag,setDrag]=useState(false)
  const [discard,setDiscard]=useState(false)
  const [created,setCreated]=useState<Library>()
  const [createKey]=useState(()=>crypto.randomUUID())
  const retry=useRef<{fingerprint:string,key:string}|undefined>(undefined)
  const picker=useRef<HTMLInputElement>(null)
  const mounted=useRef(true)
  useEffect(()=>()=>{mounted.current=false},[])
  const hasMaterial=sample || file || text.trim()
  const base=sample?'示例练习':'我的笔记'
  let name=lib?.name ?? base
  for (let n=2;!lib && taken.includes(name);n++) name=base+' '+n
  function pick(input?:File) {
    if (!input) return
    if (!/\.(txt|md|pdf)$/i.test(input.name) || !input.size || input.size>3*1024*1024 || input.name.length>160)
      return setError('请选择一份非空的 TXT、Markdown 或文字 PDF，最多 3 MiB。')
    setError('')
    setFile(input)
  }
  function cancel() {
    if (busy) return
    if (file || text || outcome || background || goal.trim() && goal!==initialGoal && !sample) setDiscard(true)
    else close(created)
  }
  async function start() {
    if (busy) return
    const question=[goal.trim()||'理解所选内容',background.trim() && '我的基础是'+background.trim(),
      outcome.trim() && '学完后我希望能'+outcome.trim()].filter(Boolean).join('。')
    if(question.length>500) return setError('学习问题和补充说明合计最多 500 个字符，请缩短后继续。')
    setError('')
    setBusy(true)
    try {
      const material=sample?example:file?await readFile(file):{kind:'text',name:'讲义摘录',text}
      const library=lib ?? created ?? await request<Library>('/libraries',{name,kind:'managed',sample:sample||undefined},undefined,createKey)
      setCreated(library)
      if (!hasMaterial) return open(library,{initialGoal:question})
      const input={
        libraryId:library.id,goal:question,mode:'selected',materials:[material],readingOrder:true,
        maxCalls:1,timeoutMs:30000,allowWeb:false,shareWithModel:false
      }
      // A disconnect may occur after submission or during the progress checks.
      const bytes=new TextEncoder().encode(JSON.stringify(input))
      const fingerprint=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)).join('-')
      if (retry.current?.fingerprint!==fingerprint) retry.current={fingerprint,key:crypto.randomUUID()}
      let record=await request<Research>('/research',input,undefined,retry.current.key)
      for (let i=0; i<80 && record.status==='running';i++) {
        await new Promise(resolve=>setTimeout(resolve,200))
        if (!mounted.current) return
        record=await request<Research>('/research/'+record.id)
      }
      open(library,record.status==='completed'?{research:record}:{initialRecord:record})
    } catch(e) {setError(problem(e))}
    finally {setBusy(false)}
  }
  return <Dialog title={sample?'试写一篇夜景笔记':'写笔记'} close={cancel}>
    <p className="help">保存在「{name}」{lib?.writable===false?'的草稿区，原目录只读':''}。{sample?'示例与自己的笔记分开放。':'整理选段无需密钥。'}</p>
    <fieldset className="start-writing" disabled={busy}>
      <label>今天想学什么？<input autoFocus maxLength={500} placeholder="有材料时可以留空" value={goal} onChange={e=>setGoal(e.target.value)}/></label>
      <details>
        <summary>补充学习目标（可选）</summary>
        <label>你已经会什么？<input maxLength={120} value={background} onChange={e=>setBackground(e.target.value)} placeholder="例如，会调整曝光，还没用过三脚架"/></label>
        <label>学完想做到什么？<input maxLength={120} value={outcome} onChange={e=>setOutcome(e.target.value)} placeholder="例如，判断照片模糊的原因"/></label>
      </details>
      {sample ? <p className="sample-text">《手机夜景实验讲义》<br/>比较招牌和路人的清晰度，试一次只保留自己需要的段落。</p>
        : file ? <div className="selected-doc"><FileText/><span>{file.name}</span>
            <button className="icon" onClick={()=>setFile(undefined)} aria-label="移除讲义"><X/></button>
          </div>
        : <>
          <input type="file" ref={picker} hidden aria-label="讲义文件" accept=".md,.txt,.pdf"
            onChange={e=>{pick(e.target.files?.[0]);e.target.value=''}}/>
          <button className={'drop-doc'+(drag?' hovering':'')} disabled={!!text.trim()} onClick={()=>picker.current?.click()}
            onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)}
            onDrop={e=>{e.preventDefault();setDrag(false);if(!text.trim()&&!busy)pick(e.dataTransfer.files[0])}}>
            <Paperclip/>选择或拖入讲义<small>TXT、Markdown、文字 PDF · 3 MiB 以内</small>
          </button>
          <label>或直接粘贴原文<textarea rows={4} maxLength={100000} placeholder="一小段原文也能开始" value={text} onChange={e=>setText(e.target.value)}/></label>
        </>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button disabled={busy} onClick={cancel}>返回</button>
      <button className="primary" disabled={busy||(!hasMaterial&&!goal.trim())} onClick={start}>
        {busy?'正在读取…':hasMaterial?<>选取段落<ArrowRight/></>:<><Search/>选择研究资料</>}
      </button>
    </footer>
    {discard && <Dialog title="放弃这次输入？" close={()=>setDiscard(false)}>
      <p>尚未提交的文字和文件选择不会保留。</p><footer>
        <button onClick={()=>setDiscard(false)}>继续填写</button><button className="primary" onClick={()=>close(created)}>放弃并返回</button>
      </footer></Dialog>}
  </Dialog>
}
