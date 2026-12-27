import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, BookOpenText, Check, FileSearch, LockKeyhole, Settings2, Sparkles } from 'lucide-react'
import type { EditAction, EditPlan, EditTask, EditUpdate, FormatOptions } from '../../../packages/contracts/editing.ts'
import { labels, optionLabel, options, sourceLabels, type Overrides } from '../../../packages/contracts/preferences.ts'
import type { ModelKind, Provider, Research, ResearchSummary, Source } from '../../../packages/contracts/research.ts'
import { request, problem } from './client.ts'
import { Dialog } from './Library.tsx'
import { Connections, models, providerNames, providerReady } from './Connections.tsx'

export type Adjustments={plan:EditPlan, instruction:string, overrides:Overrides}
export type Operation=Omit<EditAction,'version'>
type Popup={
  item:EditTask, busy:boolean, error:ReactNode, close:()=>void, act:(data:Operation)=>void
}

export function SourceCard({source}:{source:Source}) {
  return <details className="ed-source">
    <summary><b>[{source.id}]</b> {source.title} · {source.location}</summary>
    <p className="ed-text">{source.text}</p>
    {source.url && <p dir="ltr">{source.url}</p>}
    <small>{[source.publisher,source.publishedAt,'采集于 '+new Date(source.checkedAt).toLocaleString()].filter(Boolean).join(' · ')}</small>
    <small>原文版本 {source.version}</small>
  </details>
}

export function EvidencePicker({item,busy,error,close,act,research}:Popup & {research:()=>void}) {
  const [list,setList]=useState<ResearchSummary[]>()
  const [target,setTarget]=useState('')
  const [record,setRecord]=useState<Research>()
  const [ids,setIds]=useState<string[]>([])
  const [confirm,setConfirm]=useState(false)
  const [issue,setIssue]=useState('')
  useEffect(()=>{
    let active=true
    request<ResearchSummary[]>('/research?libraryId='+item.libraryId).then(records=>{
      if (active) setList(records.filter(r=>r.sourceCount && r.status!=='running' && r.status!=='cancelled'))
    }).catch(e=>{if(active)setIssue(problem(e))})
    return ()=>{active=false}
  },[item.libraryId])
  useEffect(()=>{
    let active=true
    if (!target) return
    request<Research>('/research/'+target).then(r=>{
      if (!active) return
      if (r.libraryId!==item.libraryId || r.status==='running' || r.status==='cancelled') return setIssue('此记录不可用，请重新选择。')
      setRecord(r)
      if (item.researchId===r.id && item.researchVersion===r.version) setIds(item.sources.map(s=>s.id))
    }).catch(e=>{if(active)setIssue(problem(e))})
    return ()=>{active=false}
  },[target,item])
  const changed=record && (item.researchId!==record.id || item.researchVersion!==record.version ||
    ids.length!==item.sources.length || !item.sources.every(s=>ids.includes(s.id)))
  const reset=item.sources.length>0 || item.plan.updates?.some(u=>u.status!=='uncertain')
  return <Dialog title="选择更新依据" wide close={()=>!busy&&close()}>
    <p className="help">从当前库的研究记录中勾选原文。选段会随任务保存在工作区。</p>
    {!!list?.length && <label>研究记录
      <select aria-label="研究记录" value={target} disabled={busy} onChange={e=>{
        setRecord(undefined);setIssue('');setIds([]);setConfirm(false);setTarget(e.target.value)
      }}>
        <option value="">选择一条研究记录</option>
        {list.map(r=><option key={r.id} value={r.id}>{r.goal} · {r.sourceCount} 段 · {new Date(r.updatedAt).toLocaleString()}</option>)}
      </select>
    </label>}
    {list && !list.length && <p>还没有可用的原文。去资料研究中添加讲义或核查官网，再回到这份草稿。</p>}
    {(!list||target&&!record)&&!issue && <p role="status">正在读取研究记录…</p>}
    {record && <div className="ed-picker">
      {record.gaps.length>0 && <details className="ed-warn"><summary>资料局限 · {record.gaps.length} 项</summary>
        {record.gaps.map((g,i)=><p key={i}>{g}</p>)}</details>}
      {record.sources.map(s=><div key={s.id} className="ed-pick">
        <input aria-label={'选用 ['+s.id+']'} type="checkbox" disabled={busy} checked={ids.includes(s.id)}
          onChange={e=>{setConfirm(false);setIds(e.target.checked?[...ids,s.id]:ids.filter(id=>s.id!==id))}}/>
        <SourceCard source={s}/>
      </div>)}
    </div>}
    {reset && changed && <label className="check"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>
      更换依据会清空本任务的更新建议，我要重新核对。</label>}
    {issue && <p role="alert">{issue}</p>}
    {error}
    <footer>
      <button className="ed-link" onClick={research} disabled={busy}><FileSearch/>去资料研究</button>
      <button onClick={close} disabled={busy}>返回</button>
      <button className="primary" disabled={busy||!changed||!ids.length||!!reset&&!confirm}
        onClick={()=>record&&act({action:'evidence',researchId:record.id,researchVersion:record.version,sourceIds:ids})}>
        确认选段</button>
    </footer>
  </Dialog>
}

const styleKeys=['opening','depth','style'] as const

export function Generate({item,busy,error,close,act}:Popup) {
  const [providers,setProviders]=useState<Provider[]>()
  const [issue,setIssue]=useState('')
  const [settings,setSettings]=useState(false)
  const [model,setModel]=useState<ModelKind>()
  const [consent,setConsent]=useState('')
  useEffect(()=>{
    let active=true
    request<Provider[]>('/providers').then(value=>{if(active)setProviders(value)})
      .catch(e=>{if(active)setIssue(problem(e))})
    return ()=>{active=false}
  },[settings])
  const kind=model??models.find(k=>providerReady(providers?.find(p=>p.kind===k)))??'openai'
  const provider=providers?.find(p=>p.kind===kind)
  const ready=providerReady(provider)
  const blocks=item.blocks.filter(b=>!b.locked)
  const chars=blocks.reduce((n,b)=>n+b.text.length,0)
  const sources=item.sources.reduce((n,s)=>n+s.text.length,0)
  const tooLong=blocks.length>80||chars>16000||sources>16000
  const scope=JSON.stringify([item.id,item.version,kind,provider?.configId,item.preferences.values])
  const agree=ready&&consent===scope&&!tooLong&&!!blocks.length&&item.calls<12
  return <Dialog title="查看发送范围" wide close={()=>!busy&&close()}>
    <p className="help">只发送下面列出的可调整段落、处理要求、写法和选定依据。请先确认内容中没有需要保密的信息。</p>
    <div className="ed-inline">
      <label>生成模型
        <select aria-label="生成模型" disabled={busy} value={kind} onChange={e=>{setConsent('');setModel(e.target.value as ModelKind)}}>
          {models.map(m=><option key={m} value={m}>{providerNames[m]}</option>)}
        </select>
      </label>
      <button className="outline" disabled={busy||!providers} onClick={()=>{setConsent('');setSettings(true)}}><Settings2/>连接设置</button>
    </div>
    {provider && <p className="ed-endpoint">{provider.model} · {provider.endpoint}</p>}
    <div className="ed-picker">
      <details><summary>原文 · {blocks.length} 段，{chars} 字</summary>
        {blocks.map(b=><p key={b.id} className="ed-text"><small>第 {b.line} 行 </small>{b.text}</p>)}</details>
      {!!item.sources.length && <details><summary>已选依据 · {item.sources.length} 段，{sources} 字</summary>
        {item.sources.map(s=><p key={s.id} className="ed-text">[{s.id}] {s.publishedAt} {s.text}</p>)}</details>}
      <p className="ed-text"><b>处理要求　</b>{item.instruction||'无附加要求'}</p>
      <p><b>写法　</b>{styleKeys.map(k=>optionLabel(k,item.preferences.values[k])).join(' · ')}</p>
    </div>
    {tooLong && <p role="alert">一次最多处理 80 段，原文和依据分别最多 16,000 字。请缩小范围。</p>}
    {issue && <p role="alert">{issue}</p>}
    {!ready && providers && <p className="help">请先在连接设置中配置模型。</p>}
    <p className="help">将调用 1 次，可能计费。本任务已调用 {item.calls} / 12 次。生成成功后将替换当前建议，原文保持不变。</p>
    <label className="check"><input type="checkbox" aria-label="允许发送改稿材料" disabled={busy||!ready||tooLong||!blocks.length||item.calls>=12}
      checked={agree} onChange={e=>setConsent(e.target.checked?scope:'')}/>允许向 {provider?.model||providerNames[kind]} 发送上述内容</label>
    {error}
    <footer>
      <button disabled={busy} onClick={close}>返回调整</button>
      <button className="primary" disabled={busy||!agree} onClick={()=>{
        setConsent('')
        act({action:'generate',model:kind,modelConfigId:provider?.configId,shareWithModel:true,expectedPreferences:item.preferences.values})
      }}><Sparkles/>生成建议</button>
    </footer>
    {settings && providers && <Dialog title="连接设置" className="rs-dialog" close={()=>setSettings(false)}>
      <Connections providers={providers} initial={kind} onSaved={p=>setProviders(old=>[p,...(old??[]).filter(i=>i.kind!==p.kind)])}/>
      <footer><button className="primary" onClick={()=>setSettings(false)}>返回改稿</button></footer>
    </Dialog>}
  </Dialog>
}

const formatting={
  headings:['标题间距','统一 # 与标题之间的空格'],
  lists:['列表间距','对齐列表标记和正文'],
  tables:['表格留白','在单元格两侧留出空格'],
  callouts:['提示框','统一标记间距，识别独立的提示段落']
}

export const updateLabels={change:'建议替换',keep:'核实无误',uncertain:'依据不足'}
export function incomplete(plan:EditPlan) {
  const index=plan.updates?.findIndex(u=>!u.reason.trim() || u.status!=='uncertain' &&
    (!u.version.trim() || !u.sourceIds.length || u.status==='change' && (!u.after.trim()||u.after===u.before)))
  return index===undefined||index<0 ? '' : '请补齐第 '+(index+1)+' 项的核对信息。依据不足时可保留原句。'
}

function UpdateRow({value,index,line,sources,change}:{
  value:EditUpdate,index:number,line:number,sources:Source[],change:(next:EditUpdate)=>void
}) {
  const kind=value.status
  const label='第 '+(index+1)+' 项'
  return <details className="ed-update" open={index===0}>
    <summary>{label} · 原第 {line} 行
      <b className={kind==='change'&&value.enabled?'ed-change':''}>{kind==='change'&&!value.enabled?'已跳过':updateLabels[kind]}</b>
    </summary>
    <p className="ed-quote ed-text">{value.before}</p>
    <div className="ed-inline">
      <label>核对结果<select aria-label={label+'核对结果'} value={kind} onChange={e=>{
        const status=e.target.value as EditUpdate['status']
        change({...value,status,enabled:status==='change',after:value.before,
          ...(status==='uncertain'?{reason:'证据不足，保留原文。',sourceIds:[],version:''}:{reason:''})})
      }}>
        <option value="uncertain">依据不足，保留原文</option>
        <option value="keep">已核实，保持不变</option>
        <option value="change">需要替换</option>
      </select></label>
      {kind==='change' && <label className="check"><input type="checkbox" checked={value.enabled}
        onChange={e=>change({...value,enabled:e.target.checked})}/>采用这条替换</label>}
    </div>
    {kind==='change' && <>
      <label>替换为<textarea rows={3} aria-label={label+'替换为'} value={value.after} onChange={e=>change({...value,after:e.target.value})}/></label>
      {!value.enabled && <p className="ed-warn">本条将跳过。建议仍须填写完整，也可改为「依据不足」。</p>}
    </>}
    {kind!=='uncertain' && <>
      <b>勾选支持本项的原文</b>
      {sources.map(s=><div key={s.id} className="ed-pick">
        <input type="checkbox" aria-label={label+'依据 ['+s.id+']'} checked={value.sourceIds.includes(s.id)}
          onChange={e=>change({...value,sourceIds:e.target.checked?[...value.sourceIds,s.id]:value.sourceIds.filter(id=>id!==s.id)})}/>
        <SourceCard source={s}/>
      </div>)}
      <label>依据的版本或日期<input aria-label={label+'版本或日期'} placeholder="例如，文档对应的版本号或发布日期"
        value={value.version} maxLength={160} onChange={e=>change({...value,version:e.target.value})}/></label>
    </>}
    <label>判断理由<textarea aria-label={label+'理由'} rows={2} maxLength={1000} value={value.reason}
      onChange={e=>change({...value,reason:e.target.value})}/></label>
  </details>
}

type Props={
  item:EditTask, value:Adjustments, set:(next:Adjustments)=>void, busy:boolean, evidence:()=>void, generate:()=>void
}

export function EditOptions({item,value,set,busy,evidence,generate}:Props) {
  const {plan,instruction,overrides}=value
  const {order,updates,format}=plan
  const byId=new Map(item.blocks.map(b=>[b.id,b]))
  const editable=item.blocks.filter(b=>!b.locked)
  const ready=item.mode!=='update'||!!item.sources.length
  const canGenerate=ready && item.calls<12 && !!editable.length
  function move(i:number,step:number) {
    const ids=order!.slice()
    ids.splice(i+step,0,...ids.splice(i,1))
    set({...value,plan:{order:ids}})
  }
  let slot=0
  return <div className="ed-body ed-columns">
    <fieldset className="ed-paper" disabled={busy}>
      {order && <>
        <div className="ed-inline">
          <h3><ArrowUpDown/>调整段落顺序</h3>
          <button className="ed-link" disabled={order.every((id,i)=>id===editable[i].id)}
            onClick={()=>set({...value,plan:{order:editable.map(b=>b.id)}})}>还原原文顺序</button>
        </div>
        <p className="ed-hint">可上下移动完整段落，带锁的内容固定在原位。</p>
        {order.length<2 && <p className="ed-warn">当前范围内不足两个可移动的段落，请换一个范围。</p>}
        {item.blocks.map((block,position)=>{
          if (block.locked) return <details key={position} className="ed-anchor">
            <summary><LockKeyhole/>第 {block.line} 行 · {block.locked}　{block.text.slice(0,30)}</summary>
            <p className="ed-text">{block.text}</p>
          </details>
          const i=slot++
          const b=byId.get(order[i])!
          const label='第 '+(i+1)+' 段'
          return <div className="ed-block" key={position}>
            <div><small>{label} · 原第 {b.line} 行</small><p className="ed-text">{b.text}</p></div>
            <div>
              <button className="icon" title={'上移'+label} aria-label={'上移'+label} disabled={!i} onClick={()=>move(i,-1)}><ArrowUp/></button>
              <button className="icon" title={'下移'+label} aria-label={'下移'+label} disabled={i+1===order.length} onClick={()=>move(i,1)}><ArrowDown/></button>
            </div>
          </div>
        })}
      </>}
      {updates && <>
        <div className="ed-inline">
          <h3><FileSearch/>逐项核对</h3>
          <button className="outline" onClick={evidence}>选择依据</button>
        </div>
        {!updates.length && <p className="ed-warn">范围内没有可更新的段落，请重新选择。</p>}
        {ready?<p className="ed-hint">已选 {item.sources.length} 段依据。逐项勾选原文并说明判断，或请 AI 提出建议。行内命令需在依据中逐字出现。</p>:
          <p className="ed-warn">还没有依据。请先选一份研究中的原文，证据不足的内容保持原样。</p>}
        {ready?updates.map((u,i)=><UpdateRow key={u.id} value={u} index={i} line={byId.get(u.id)!.line}
          sources={item.sources} change={next=>set({...value,plan:{updates:updates.map(old=>old.id===u.id?next:old)}})}/>):
          updates.map(u=><p key={u.id} className="ed-quote ed-text">{u.before}</p>)}
        {item.blocks.filter(b=>b.locked).map(b=><details className="ed-anchor" key={b.id}>
          <summary><LockKeyhole/>第 {b.line} 行 · {b.locked}</summary><p className="ed-text">{b.text}</p>
        </details>)}
      </>}
      {format && <>
        <h3><Check/>排版选项</h3>
        <p className="ed-hint">仅调整所选范围内的 Markdown 排版。可以逐项关闭，预览后再决定是否写回。</p>
        {(Object.keys(formatting) as (keyof FormatOptions)[]).map(k=><label key={k} className="ed-option check">
          <input type="checkbox" aria-label={formatting[k][0]} checked={format[k]}
            onChange={e=>set({...value,plan:{format:{...format,[k]:e.target.checked}}})}/>
          <span><b>{formatting[k][0]}</b><small>{formatting[k][1]}</small></span>
        </label>)}
      </>}
      {item.warnings.length>0 && <div className="ed-warn"><b>需要留意</b>
        {item.warnings.map((w,i)=><p key={i}>{w}</p>)}</div>}
    </fieldset>
    <fieldset className="ed-paper ed-quiet" disabled={busy}>
      {format?<><h3><BookOpenText/>原文范围</h3><p className="ed-text">{item.original.slice(item.range.from,item.range.to)}</p></>:<>
        <label>处理要求<textarea aria-label="处理要求" maxLength={1000} value={instruction} rows={3}
          placeholder={order?'例如，把排错经历移到对应的安装步骤后面':'例如，核对安装命令与版本，保留排错经历'}
          onChange={e=>set({...value,instruction:e.target.value})}/></label>
        <details><summary>本篇写法</summary>
          {styleKeys.map(k=>{
            const from=item.preferences.sources[k].scope
            const inherited=from==='task'?'重新继承默认写法':optionLabel(k,item.preferences.values[k])+' · '+sourceLabels[from]
            return <label key={k}>{labels[k]}<select aria-label={labels[k]} value={overrides[k]??''} onChange={e=>{
              const next={...overrides}
              if (e.target.value) Object.assign(next,{[k]:e.target.value})
              else delete next[k]
              set({...value,overrides:next})
            }}>
              <option value="">{inherited}</option>
              {Object.entries(options[k]).map(([v,label])=><option key={v} value={v}>{label}</option>)}
            </select></label>
          })}
        </details>
        <p className="ed-hint">手动调整无需调用模型。若想按要求自动处理，请先查看要发送给模型的材料。</p>
        <button className="outline" disabled={!canGenerate} onClick={generate}><Sparkles/>AI 建议</button>
        {item.calls>=12 && <p className="ed-warn">已用完本任务的 12 次调用。可以继续手动调整。</p>}
        {item.advice && <div className="ed-advice"><b>修改说明</b><p className="ed-text">{item.advice}</p></div>}
        {!!item.sources.length && <><h4>已选原文</h4>{item.sources.map(s=><SourceCard key={s.id} source={s}/>)}</>}
      </>}
    </fieldset>
  </div>
}
