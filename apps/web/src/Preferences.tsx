import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import MarkdownIt from 'markdown-it'
import { createPortal } from 'react-dom'
import { Bookmark, Check, ChevronDown, Lightbulb, SlidersHorizontal } from 'lucide-react'
import type { Library } from '../../../packages/contracts/index.ts'
import {
  labels, defaults, examplePreview, legacyPreview, optionLabel, options, preferenceKeys, sourceLabels,
  type Overrides, type PreferenceAction, type PreferenceInfo, type PreferenceKey,
  type PreferenceSnapshot, type Scope
} from '../../../packages/contracts/preferences.ts'
import { request, problem } from './client.ts'
import { Dialog } from './Library.tsx'
import './preferences.css'

const scopeLabel = {library:'当前知识库',instance:'当前工作区的所有库'}
function update(input:Overrides,key:PreferenceKey,value:string) {
  const choices={...input}
  if (value) Object.assign(choices,{[key]:value})
  else delete choices[key]
  return choices
}

function useProfile(lib:Library) {
  const path='/libraries/'+lib.id+'/preferences'
  const [info,setInfo]=useState<PreferenceInfo>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const revision=useRef(0)
  const load=useCallback(async()=>{
    const token=++revision.current
    setInfo(undefined)
    setError('')
    setMessage('')
    try {
      const data=await request<PreferenceInfo>(path)
      if (revision.current===token) setInfo(data)
    } catch(e) {
      if (revision.current===token) {
        setInfo(undefined)
        setError(problem(e))
      }
    }
  },[path])
  useEffect(()=>{
    void load()
    return ()=>{revision.current++}
  },[load])
  async function commit(operation:PreferenceAction,notice:string) {
    if (!info || busy) return false
    setBusy(true)
    setMessage('')
    setError('')
    const token=++revision.current
    try {
      const result=await request<PreferenceInfo>(path,{revision:info.revision,operation})
      if (token!==revision.current) return false
      setInfo(result)
      setMessage(notice)
      return true
    } catch(e) {
      if (token===revision.current) setError(problem(e))
      return false
    } finally {setBusy(false)}
  }
  const status=<>
    {error && <div role="alert">{error} <button type="button" onClick={load}>刷新写法</button></div>}
    {message && <div role="status" className="pref-success"><Check/>{message}</div>}
  </>
  return {info,busy,load,commit,status,ready:!!info && !busy && !error}
}
type Profile=ReturnType<typeof useProfile>

function Suggestions({profile}:{profile:Profile}) {
  const {info,busy,commit}=profile
  return info?.suggestions.map(({id,key,value})=>
    <div className="pref-suggest" key={id}>
      <b><Lightbulb/>以后也要「{optionLabel(key,value)}」吗？</b>
      <p>你在这个库的三个不同任务中连续选择了这项写法。</p>
      <div className="pref-actions">
        <button type="button" className="primary" disabled={busy} onClick={()=>commit({action:'accept',id,scope:'library'},'已在当前库记住这项写法。')}>记在这个库</button>
        <button type="button" className="outline" disabled={busy} onClick={()=>commit({action:'accept',id,scope:'instance'},'已设为工作区通用写法，已有的库设置优先。')}>工作区所有库通用</button>
        <button type="button" disabled={busy} onClick={()=>commit({action:'dismiss',id},'已忽略这一次建议。')}>这次算了</button>
        <button type="button" disabled={busy} onClick={()=>commit({action:'mute',id},'已关闭本库关于「'+labels[key]+'」的提醒。')}>不再建议</button>
      </div>
    </div>)
}

function SelectChoice({name,value,placeholder,choose,disabled}:{
  name:PreferenceKey,value?:string,placeholder:string,choose:(v:string)=>void,disabled?:boolean
}) {
  return <select aria-label={labels[name]} value={value??''} disabled={disabled} onChange={e=>choose(e.target.value)}>
    <option value="">{placeholder}</option>
    {Object.entries(options[name]).map(([code,label])=><option key={code} value={code}>{label}</option>)}
  </select>
}

// A deterministic example lets someone compare ordering and tone before
// paying for the first draft. No personal text is needed for this preview.
function StylePreview({values}:{values:PreferenceSnapshot['values']}) {
  const {opening,depth,style,practice,reviewMode}=values
  const example={
    plain:'站在同一个位置，先手持拍一张招牌，再把手机靠稳，按倒计时重拍。',
    concise:'拍两张招牌。一张手持，一张固定手机，用倒计时拍。',
    formal:'保持位置、构图与曝光设置一致，分别手持拍摄和固定手机延时拍摄。'
  }[style]
  const theory={
    plain:'拍照时，手机在进光的这段时间里晃了，招牌的边缘就可能留下拖影。',
    concise:'曝光时手机晃动，静物也会模糊。',
    formal:'曝光期间的相机运动会使静止物体在感光面上的成像位置发生变化。'
  }[style]
  const summary='判断夜景为什么模糊，可以先比较两张照片中静止招牌的边缘。'
  const sentences=opening==='example'?[example,theory]:opening==='theory'?[theory,example]:[summary,example,theory]
  if (depth!=='basic') sentences.push('如果固定后招牌变清晰了，手抖可能是原因之一。')
  if (depth==='advanced') sentences.push('还需排除两次对焦位置不同造成的影响，并核对快门速度。')
  return <details className="pref-import pref-preview">
    <summary><ChevronDown/>看看这种写法 · 夜景示例</summary>
    <small>本机示例，不调用模型。{reviewMode==='manual'?'先看样稿，再逐章确认。':'自动复核到成稿。'}</small>
    <p>{sentences.join('')}</p>
    {practice==='yes' && <p><b>练习</b>　招牌清楚了，路人仍有拖影。下次你会怎样验证原因？</p>}
  </details>
}

type WriteProps={
  lib:Library, value:Overrides, onChange:(next:Overrides)=>void,
  snapshot?:PreferenceSnapshot, disabled?:boolean, reviewLocked?:boolean,
  refresh?:boolean, onRefresh?:()=>void
  onResolved?:(values?:PreferenceSnapshot['values'])=>void
}

export function WritingChoices({lib,value,onChange,snapshot,disabled,reviewLocked,refresh,onRefresh,onResolved}:WriteProps) {
  const profile=useProfile(lib)
  const {busy,info,load,commit}=profile
  const [settings,setSettings]=useState(false)
  const [remember,setRemember]=useState(false)
  const initial=info?.effective
  const inherited=useCallback((key:PreferenceKey)=>{
    // Task fields are supplied by the form. On reset show the underlying rule.
    if (key==='reviewMode' && reviewLocked && snapshot) return snapshot
    if (!refresh && snapshot && snapshot.sources[key].scope!=='task') return snapshot
    return initial
  },[initial,refresh,reviewLocked,snapshot])
  // Bind authorization to the choices displayed in this render. A profile reload
  // or a settings dialog invalidates the old preview until it has settled.
  const resolved=useMemo(()=>{
    if (!profile.ready || settings) return
    const values:PreferenceSnapshot['values']={...defaults}
    for (const key of preferenceKeys) {
      const option=value[key]??inherited(key)?.values[key]
      if (!option) return
      Object.assign(values,{[key]:option})
    }
    return values
  },[profile.ready,settings,value,inherited])
  useLayoutEffect(()=>{onResolved?.(resolved)},[onResolved,resolved])
  function choice(key:PreferenceKey) {
    const from=inherited(key)
    const locked=key==='reviewMode' && reviewLocked
    const name=from ? sourceLabels[from.sources[key].scope] : '默认'
    const fallback=optionLabel(key,from?.values[key]??defaults[key])
    return <label key={key}><span>{labels[key]}</span>
      <SelectChoice name={key} value={value[key]} disabled={locked}
        placeholder={fallback+' · '+name}
        choose={v=>onChange(update(value,key,v))}/>
    </label>
  }
  const selected=preferenceKeys.filter(k=>value[k]!==undefined)
  const old=preferenceKeys.some(k=>(!reviewLocked || k!=='reviewMode') && !value[k] && inherited(k)?.values[k]!==initial?.values[k])
  const current=preferenceKeys.filter(k=>k!=='reviewMode').map(k=>optionLabel(k,value[k]??inherited(k)?.values[k]??defaults[k]))
  async function save(scope:Scope) {
    if (await commit({action:'save',scope,choices:value},'已记在'+scopeLabel[scope]+'，用于以后的任务。')) setRemember(false)
  }
  return <fieldset className="pref-inline" disabled={disabled||busy}>
    <Suggestions profile={profile}/>
    <div className="pref-top">{choice('reviewMode')}
      <button type="button" className="pref-link" onClick={()=>setSettings(true)}>
        <SlidersHorizontal/>我的写法
      </button>
    </div>
    <details>
      <summary><ChevronDown/>调整本篇写法 <small>{current.join(' · ')}</small></summary>
      <div className="pref-grid">{preferenceKeys.filter(k=>k!=='reviewMode').map(choice)}</div>
      <small>本次调整只对这篇生效。自动复核仍需你确认才能写入知识库。</small>
    </details>
    {resolved && <StylePreview values={resolved}/>}
    {initial && old && !refresh && onRefresh &&
      <button type="button" className="pref-link" onClick={onRefresh}>本篇使用最新写法</button>}
    {selected.length>0 && info && <div className="pref-remember">
      <button type="button" className="pref-link" aria-expanded={remember} onClick={()=>setRemember(!remember)}>
        <Bookmark/>{remember?'收起':'以后都这样'}
      </button>
      {remember && <>
        <p>记住{selected.map(k=>'「'+optionLabel(k,value[k]!)+'」').join('、')}，替换所选范围的同项设置。当前库的选择始终优先。</p>
        <div className="pref-actions">
          <button type="button" className="primary" onClick={()=>save('library')}>记在这个库</button>
          <button type="button" className="outline" onClick={()=>save('instance')}>工作区所有库通用</button>
        </div>
      </>}
    </div>}
    {profile.status}
    {settings && createPortal(<Preferences lib={lib} close={()=>{setSettings(false);void load()}}/>,document.body)}
  </fieldset>
}

function sampleHeadings(input:string) {
  // Parse without rendering. Ignore code, quoted examples, frontmatter and nested lists.
  const text=input.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/,'')
  const tokens=new MarkdownIt({html:true}).parse(text,{})
  const headings:string[]=[]
  for (const [index,token] of tokens.entries()) {
    if (token.type!=='heading_open' || token.level!==0 || token.tag!=='h2') continue
    const inline=tokens[index+1]
    const body=tokens[index+3]
    const usable=body && ['paragraph_open','bullet_list_open','ordered_list_open','table_open'].includes(body.type)
    headings.push(usable && inline.children?.every(t=>t.type==='text') ? inline.content : '')
  }
  return headings
}

function ImportChoices({scope,profile,sample=false}:{scope:Scope,profile:Profile,sample?:boolean}) {
  const [preview,setPreview]=useState<ReturnType<typeof examplePreview>>()
  const [selected,setSelected]=useState<Overrides>({})
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  async function inspect(files:File[]) {
    setLoading(true)
    setError('')
    setPreview(undefined)
    setSelected({})
    try {
      if (sample) {
        const [note]=files
        if (files.length!==1 || !/\.(md|txt)$/i.test(note.name) || note.size>512*1024) throw Error()
        const text=new TextDecoder('utf-8',{fatal:true}).decode(await note.arrayBuffer())
        setPreview(examplePreview(sampleHeadings(text)))
        return
      }
      const file=(name:string)=>files.find(f=>f.name===name)
      const read=async(f?:File)=>f ? JSON.parse(await f.text()) as unknown : undefined
      if (!files.length || files.length>2 || new Set(files.map(f=>f.name)).size!==files.length ||
        files.some(f=>!['writing.json','study.local.json'].includes(f.name) || f.size>1024*1024))
        throw Error()
      setPreview(legacyPreview(await read(file('writing.json')),await read(file('study.local.json'))))
    } catch {
      setError(sample?'请选择一篇 UTF-8 编码的 .md 或 .txt 笔记，最多 512 KiB。':'请选择原名的 writing.json 或含 preferences 的 study.local.json。每份不能超过 1 MiB。')
    } finally {setLoading(false)}
  }
  async function apply() {
    if (await profile.commit({action:'save',scope,choices:selected},'所选写法已导入'+scopeLabel[scope]+'。')) {
      setSelected({})
      setPreview(undefined)
    }
  }
  return <details className="pref-import">
    <summary><ChevronDown/>{sample?'参考一篇旧笔记的写法':'从旧版项目导入'}</summary>
    {sample ? <p>选一份本机笔记，按 Markdown 二级标题（##）比较案例、原理和练习的顺序。只保存你勾选的写法，文件名、原文和标题都留在本机，不保留文件关联。</p> :
      <p>选择 writing.json 和 study.local.json 中的一份或两份。同名项以后者为准。只在本机预览，勾选后才保存。忽略路径、凭据和自定义文本。</p>}
    <input type="file" aria-label={sample?'选择写法范例':'选择旧版配置文件'} accept={sample?'.md,.txt':'.json'} multiple={!sample} disabled={loading}
      onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';if(files.length)void inspect(files)}}/>
    {error && <div role="alert">{error}</div>}
    {preview && <>
      {preferenceKeys.map(k=>{
        const value=preview.choices[k]
        if (!value) return null
        const existing=profile.info?.rules.find(r=>r.scope===scope && r.key===k)
        return <label key={k} className="check">
          <input type="checkbox" checked={!!selected[k]} onChange={e=>setSelected(update(selected,k,e.target.checked?value:''))}/>
          <span>{labels[k]}　{existing?optionLabel(k,existing.value)+' → ':''}{optionLabel(k,value)} <small>{sample?'依据为':'来自'} {preview.fields[k]}</small></span>
        </label>
      })}
      {preview.unsupported>0 && <p>已跳过 {preview.unsupported} 项无法直接转换的设置。</p>}
      {Object.keys(preview.choices).length===0?<p>{sample?'没有找到足够明确的章节顺序，可以在上方手动设置。':'文件中没有可用的写法。'}</p>:
        <button type="button" className="primary" disabled={!Object.keys(selected).length} onClick={apply}>{sample?'将所选写法记在':'导入所选项到'}{scopeLabel[scope]}</button>}
      <button type="button" onClick={()=>{setPreview(undefined);setSelected({})}}>清除预览</button>
    </>}
  </details>
}

export function Preferences({lib,close}:{lib:Library,close:()=>void}) {
  const profile=useProfile(lib)
  const {info,busy,commit}=profile
  const [scope,setScope]=useState<Scope>('library')
  const [edits,setEdits]=useState<Overrides>({})
  const [confirm,setConfirm]=useState('')
  const [changing,setChanging]=useState<boolean>()
  async function learning(enabled:boolean) {
    setChanging(enabled)
    await commit({action:'learn',enabled},enabled?'已开启本库建议。':'已关闭建议并清除待确认记录。')
    setChanging(undefined)
  }
  const current=scopeLabel[scope]
  const other=scopeLabel[scope==='library'?'instance':'library']
  const dirty=Object.keys(edits).length>0
  const preview={...defaults}
  if (info) {
    if (scope==='library') Object.assign(preview,info.effective.values)
    else for (const rule of info.rules)
      if (rule.enabled && rule.scope==='instance') Object.assign(preview,{[rule.key]:rule.value})
  }
  Object.assign(preview,edits)
  async function save() {
    if (await commit({action:'save',scope,choices:edits},'已更新'+current+'的写法。')) setEdits({})
  }
  return <Dialog title="我的写法" close={close} className="pref-dialog">
    <p className="pref-lede">「{lib.name}」中的设置优先。你还可以在写作时只调整当前这篇。</p>
    {profile.status}
    {!info && !busy && <small>正在读取写法…</small>}
    {info && <fieldset disabled={busy}>
      <Suggestions profile={profile}/>
      <div className="pref-scopes">
        {(['library','instance'] as const).map(s=>
          <button key={s} type="button" aria-pressed={scope===s} disabled={dirty} onClick={()=>{setScope(s);setConfirm('')}}>{scopeLabel[s]}</button>)}
      </div>
      <div className="pref-rules">{preferenceKeys.map(key=>{
        const saved=info.rules.find(r=>r.key===key && r.scope===scope)
        const from=info.effective.sources[key].scope
        const effective=optionLabel(key,info.effective.values[key])
        const inherited=scope==='library' ? info.rules.find(r=>r.scope==='instance' && r.key===key && r.enabled):undefined
        const fallback=inherited?optionLabel(key,inherited.value)+' · 工作区通用':optionLabel(key,defaults[key])+' · 默认'
        const pending=saved && (confirm===saved.id+'delete' || confirm===saved.id+'move')
        const deleting=saved && confirm===saved.id+'delete'
        return <div key={key} className="pref-row">
          <label><span>{labels[key]}</span>
            <SelectChoice name={key} value={edits[key]??saved?.value} placeholder={saved?'保留现有写法':fallback}
              choose={v=>{setEdits(update(edits,key,v===saved?.value?'':v));setConfirm('')}}/>
          </label>
          <small>{saved && !saved.enabled?'已停用 · ':''}本库使用「{effective}」 · {sourceLabels[from]}</small>
          {saved && !dirty && !pending && <div className="pref-actions">
            <button type="button" onClick={()=>commit({action:saved.enabled?'pause':'enable',id:saved.id},saved.enabled?'已停用这项写法。':'已启用这项写法。')}>{saved.enabled?'停用':'启用'}</button>
            {saved.enabled && !info.rules.some(r=>r.key===key && r.scope!==scope) &&
              <button type="button" onClick={()=>setConfirm(saved.id+'move')}>改为{other}</button>}
            <button type="button" onClick={()=>setConfirm(saved.id+'delete')}>删除</button>
          </div>}
          {saved && pending && !dirty && <div className="pref-confirm">
            <p>{deleting?'删除后，之后续写也会停用这项写法。已保存的正文不变。':'将这项设置移到'+other+'，原范围不再保留这条设置。'}</p>
            <div className="pref-actions"><button type="button" onClick={()=>setConfirm('')}>取消</button>
              <button type="button" className="primary" onClick={async()=>{
                if (await commit({action:deleting?'delete':'move',id:saved.id},deleting?'已删除这项写法。':'已改变作用范围。')) setConfirm('')
              }}>{deleting?'确认删除':'确认移动'}</button>
            </div>
          </div>}
        </div>
      })}</div>
      <StylePreview values={preview}/>
      {dirty && <div className="pref-actions pref-save">
        <button type="button" onClick={()=>setEdits({})}>放弃更改</button>
        <button type="button" className="primary" onClick={save}>保存到{current}</button>
      </div>}
      <fieldset className="pref-learning" disabled={dirty}>
        <label className="check"><input type="checkbox" checked={changing??info.learning}
          onChange={e=>learning(e.target.checked)}/>
          在这个库中发现重复选择时提醒我</label>
        <p>只统计不同写作任务中主动选择的选项，不分析正文。连续三次相同才建议，确认后再记住。关闭时清除统计，保留已保存的写法。</p>
        {info.observations>0 && <button type="button" className="pref-link" onClick={()=>commit({action:'clear'},'已清除待确认记录。')}>清除 {info.observations} 条选择记录</button>}
        {info.muted.length>0 && <button type="button" className="pref-link" onClick={()=>commit({action:'unmute'},'已恢复提醒。')}>恢复「{info.muted.map(k=>labels[k]).join('、')}」的提醒</button>}
      </fieldset>
      {!dirty && <>
        <ImportChoices key={'sample'+scope} scope={scope} profile={profile} sample/>
        <ImportChoices key={'config'+scope} scope={scope} profile={profile}/>
      </>}
    </fieldset>}
  </Dialog>
}
