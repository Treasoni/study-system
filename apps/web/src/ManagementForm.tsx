import { useEffect, useState } from 'react'
import { ArrowRight, BookOpenCheck, FileInput, FileText, FolderTree, GitMerge, Info, Search, X } from 'lucide-react'
import type { Entry, Library } from '../../../packages/contracts/index.ts'
import type { ManageMode, ManageSelection, ManageStart } from '../../../packages/contracts/management.ts'
import type { EditSummary } from '../../../packages/contracts/editing.ts'
import { problem, request } from './client.ts'

export const modes={
  import:{title:'导入笔记',hint:'保留原件，生成副本',icon:FileInput},
  update:{title:'批量更新笔记',hint:'逐篇核对更新草稿',icon:BookOpenCheck},
  merge:{title:'整合笔记',hint:'围绕问题合并内容',icon:GitMerge},
  index:{title:'整理目录',hint:'补充链接，检查失效项',icon:FolderTree}
}

type FormProps={
  lib:Library, libs:Library[], entries:Entry[], data:ManageStart, change:(next:ManageStart)=>void,
  busy:boolean, error:string, preview:()=>void, edit:(id:string)=>void
}

const limit=100
const fallbackGroup='1'
type Patch=(data:Partial<ManageSelection>)=>void

function UpdateChoice({item,patch,edit}:{item:ManageSelection,patch:Patch,edit:()=>void}) {
  const [edits,setEdits]=useState<EditSummary[]>()
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    request<EditSummary[]>('/edits?noteId='+encodeURIComponent(item.noteId)).then(all=>{
      if (active) setEdits(all.filter(e=>e.noteId===item.noteId && e.mode==='update' &&
        (e.status==='preview'||e.status==='blocked')))
    }).catch(e=>{if(active)setError(problem(e))})
    return ()=>{active=false}
  },[item.noteId])
  const stale=item.editId&&!edits?.some(e=>e.id===item.editId&&e.version===item.editVersion)
  return <>
    <label>使用哪份更新草稿
      <select aria-label="使用哪份更新草稿" value={stale?'stale':item.editId??''} onChange={event=>{
        const edit=edits?.find(e=>e.id===event.target.value)
        patch({editId:edit?.id,editVersion:edit?.version})
      }}>
        {stale&&<option value="stale" disabled>已选草稿已变化或不可用</option>}
        <option value="">最新待核对的更新</option>
        {edits?.map(e=><option key={e.id} value={e.id}>{new Date(e.updatedAt).toLocaleString()} · {e.message}</option>)}
      </select>
    </label>
    {edits&&!edits.length&&<p className="ed-hint">还没有待核对的更新。请在笔记工作台选择依据并暂存建议。</p>}
    {error&&<p role="alert">{error}</p>}
    <button className="ed-link" onClick={edit}>去笔记工作台</button>
  </>
}

function SelectedNote({data,item,path,patch,remove,edit}:{
  data:ManageStart,item:ManageSelection,path:string,patch:Patch,remove:()=>void,edit:()=>void
}) {
  const [expand,setExpand]=useState(!!item.editId || !!item.name || item.reason!==undefined)
  const isMerge=data.mode==='merge'
  const canName=data.mode==='import'||isMerge&&!data.reduce&&item.role==='main'
  const skip=item.reason!==undefined
  return <div className="mg-card">
    <div className="mg-title">
      <b>{path}</b>
      <button className="icon" aria-label={'移除 '+path} title="从本次清单移除" onClick={remove}><X/></button>
    </div>
    {isMerge&&<div className="mg-pair">
      <label>分组
        <input aria-label={'分组 '+path} maxLength={50} value={item.group??''} onChange={e=>patch({group:e.target.value})}/>
      </label>
      <label>处理方式
        <select aria-label={'处理方式 '+path} value={item.role} onChange={e=>patch({role:e.target.value as ManageSelection['role'],name:undefined})}>
          <option value="main">主笔记</option>
          <option value="merge">{data.reduce?'合并并归档':'合并内容'}</option>
          <option value="keep">独立保留</option>
        </select>
      </label>
    </div>}
    {(!isMerge||canName)&&<details open={expand} onToggle={e=>setExpand(e.currentTarget.open)}>
      <summary>{skip?'已列为跳过':canName?(item.name?'副本　'+item.name:'指定副本名称'+(isMerge?'':'或跳过')):
        data.mode==='update'?'选择草稿或跳过':'跳过并说明原因'}</summary>
      {!isMerge&&<label className="check">
        <input type="checkbox" aria-label={'跳过 '+path} checked={skip}
          onChange={e=>patch({reason:e.target.checked?'':undefined,name:undefined,editId:undefined,editVersion:undefined})}/>
        跳过并保留记录
      </label>}
      {skip?<label>跳过原因
        <input aria-label={'跳过原因 '+path} maxLength={200} placeholder="例如，内容已核实" value={item.reason} onChange={e=>patch({reason:e.target.value})}/>
      </label>:canName?<label>副本名称
        <input aria-label={'副本名称 '+path} maxLength={80} placeholder="留空使用默认名称" value={item.name??''} onChange={e=>patch({name:e.target.value||undefined})}/>
      </label>:data.mode==='update'&&expand&&<UpdateChoice item={item} patch={patch} edit={edit}/>}
    </details>}
  </div>
}

function issue(data:ManageStart) {
  if (data.mode==='index'&&!data.indexId) return '请选择需要更新的目录页。'
  if (!data.items.length) return '请勾选本次要处理的笔记。'
  if ((data.mode==='merge'||data.mode==='update')&&!data.goal?.trim()) return data.mode==='merge'?'写下想用这些笔记回答的问题。':'请填写这批笔记的共同更新目标。'
  if (data.items.some(i=>i.reason!==undefined&&!i.reason.trim())) return '请为每篇跳过的笔记填写原因。'
  if (data.mode==='merge') {
    if(data.items.some(i=>!i.group?.trim())) return '请为每篇笔记填写分组。'
    const groups=new Set(data.items.filter(i=>i.role!=='keep').map(i=>i.group!.trim()))
    if(!groups.size) return '请至少选择一篇主笔记和一篇要合并的笔记。'
    for(const group of groups) {
      const members=data.items.filter(i=>i.group!.trim()===group)
      if(members.filter(i=>i.role==='main').length!==1 || !members.some(i=>i.role==='merge'))
        return '「'+group+'」组需要一篇主笔记和至少一篇要合并的笔记。'
    }
  }
  return ''
}

export function ManagementForm({lib,libs,entries,data,change,busy,error,preview,edit}:FormProps) {
  const {mode,items}=data
  const source=mode==='import'?(data.sourceLibraryId??lib.id):lib.id
  const [external,setExternal]=useState<{source:string,entries?:Entry[],error?:string}>()
  const [filter,setFilter]=useState('')
  const [folder,setFolder]=useState('')
  const [page,setPage]=useState(0)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    if (source===lib.id) return
    let active=true
    setExternal(undefined)
    request<Entry[]>('/libraries/'+encodeURIComponent(source)+'/notes')
      .then(value=>{if (active) setExternal({source,entries:value.filter(item=>item.libraryId===source)})})
      .catch(e=>{if(active)setExternal({source,error:problem(e)})})
    return ()=>{active=false}
  },[source,lib.id,retry])
  const tree=source===lib.id?entries:external?.source===source?external.entries:undefined
  const byId=new Map(tree?.map(n=>[n.id,n]))
  const notes=tree?.filter(n=>n.kind==='note')??[]
  const needle=filter.trim().toLocaleLowerCase()
  const visible=notes.filter(n=>n.id!==data.indexId&&(!folder||n.path.startsWith(folder+'/'))&&n.path.toLocaleLowerCase().includes(needle))
  const size=50
  const last=Math.max(0,Math.ceil(visible.length/size)-1)
  const current=Math.min(last,page)
  const chosen=new Set(items.map(i=>i.noteId))
  const unselected=visible.filter(n=>!chosen.has(n.id))
  const invalid=issue(data) || (data.indexId&&!entries.some(e=>e.id===data.indexId&&e.kind==='note')?'原目录页已移走，请重新选择。':
    data.folderId&&!entries.some(e=>e.id===data.folderId&&e.kind==='folder')?'目标文件夹已移走，请重新选择。':'')
  const unavailable=!!tree&&items.some(i=>!byId.has(i.noteId))
  const selected=(next:ManageSelection[])=>change({...data,items:next})
  function add(ids:string[]) {
    const prior=items.find(item=>item.role==='main')
    selected([...items,...ids.map((noteId,i):ManageSelection=>mode==='merge'?
      {noteId,group:prior?.group||fallbackGroup,role:!prior&&!i?'main':'merge'}:{noteId})])
  }
  function patch(id:string,values:Partial<ManageSelection>) {
    const original=items.find(i=>i.noteId===id)!
    selected(items.map(item=>{
      if(item.noteId===id) return {...item,...values}
      if(values.role==='main'&&item.group===original.group&&item.role==='main') return {...item,role:'merge',name:undefined}
      return item
    }))
  }
  function reset(next:ManageStart) {
    setFilter('');setFolder('');setPage(0)
    change(next)
  }
  return <div className="mg-form">
    <div className="mg-modes">
      {(Object.keys(modes) as ManageMode[]).map(m=>{
        const {title,hint,icon:Icon}=modes[m]
        return <button key={m} disabled={busy} aria-label={title} aria-pressed={m===mode} onClick={()=>{
          if(m!==mode) reset({mode:m,libraryId:lib.id,items:[]})
        }}><Icon/><span><b>{title}</b><small>{hint}</small></span></button>
      })}
    </div>
    <div className="ed-body mg-columns" key={mode}>
      <fieldset disabled={busy} className="ed-paper mg-select">
        <div className="mg-title"><h3>选择{mode==='index'?'收录范围':'笔记'}</h3><small>已选 {items.length} / {limit} 篇</small></div>
        {mode==='import'&&<label>来源知识库
          <select aria-label="来源知识库" value={source} onChange={e=>reset({...data,sourceLibraryId:e.target.value,items:[]})}>
            {libs.map(l=><option key={l.id} value={l.id}>{l.name}{l.id===lib.id?'（当前库）':
              libs.some(s=>s.name===l.name&&s.id!==l.id)?' · '+l.id.slice(0,6):''}</option>)}
            {!libs.some(l=>l.id===source)&&<option value={source} disabled>原来源已断开</option>}
          </select>
        </label>}
        {mode==='index'&&<label>目录页
          <select aria-label="目录页" value={data.indexId??''} onChange={e=>{
            const indexId=e.target.value||undefined
            change({...data,indexId,items:items.filter(i=>i.noteId!==indexId)})
            setPage(0)
          }}>
            <option value="">请选择一篇目录笔记</option>
            {data.indexId&&!byId.has(data.indexId)&&<option value={data.indexId} disabled>原目录页不可用</option>}
            {notes.map(n=><option key={n.id} value={n.id}>{n.path}</option>)}
          </select>
        </label>}
        {tree?.some(e=>e.kind==='folder')&&<label>筛选文件夹
          <select aria-label="筛选文件夹" value={folder} onChange={e=>{setFolder(e.target.value);setPage(0)}}>
            <option value="">所有文件夹</option>
            {tree.filter(e=>e.kind==='folder').map(e=><option key={e.id} value={e.path}>{e.path}</option>)}
          </select>
        </label>}
        <div className="mg-search"><Search/>
          <input aria-label="查找笔记" type="search" placeholder="按文件名或路径查找" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}/>
        </div>
        <div className="mg-tools">
          <small>找到 {visible.length} 篇</small>
          <button className="ed-link" disabled={!unselected.length||items.length>=limit}
            onClick={()=>add(unselected.slice(0,limit-items.length).map(n=>n.id))}>
            {unselected.length+items.length>limit?'选前 '+(limit-items.length)+' 篇':'选中筛选结果'}
          </button>
          <button className="ed-link" disabled={!items.length} onClick={()=>selected([])}>清空选择</button>
        </div>
        {!tree?external?.source===source&&external.error?<p role="alert">{external.error} <button className="ed-link" onClick={()=>setRetry(retry+1)}>重新读取</button></p>:
          <p role="status">正在读取来源…</p>:!notes.length?<p className="mg-empty">{mode==='import'?'当前来源没有笔记。可以选择其他已连接的知识库。':'请先在知识库里新建或导入笔记。'}</p>:
          !visible.length?<p className="mg-empty">未找到可选笔记。请检查目录页或筛选条件。</p>:
          <div className="mg-rows">{visible.slice(size*current,size*(current+1)).map(n=>
            <label key={n.id} className="mg-file">
              <input type="checkbox" aria-label={'选择 '+n.path} checked={chosen.has(n.id)} disabled={!chosen.has(n.id)&&items.length>=limit}
                onChange={e=>e.target.checked?add([n.id]):selected(items.filter(i=>i.noteId!==n.id))}/>
              <FileText/><span>{n.path}</span>
            </label>)}</div>}
        {last>0&&<div className="mg-tools">
          <button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button>
          <small>{current+1} / {last+1}</small>
          <button disabled={current===last} onClick={()=>setPage(current+1)}>下一页</button>
        </div>}
      </fieldset>
      <fieldset disabled={busy} className="ed-paper ed-quiet mg-settings">
        <h3>{mode==='import'?'导入位置':mode==='update'?'本次核查':mode==='merge'?'整合方式':'目录更新'}</h3>
        {mode==='import'&&<>
          <label>目标文件夹
            <select aria-label="目标文件夹" value={data.folderId??''} onChange={e=>change({...data,folderId:e.target.value||undefined})}>
              <option value="">{lib.name} / 根目录</option>
              {data.folderId&&!entries.some(e=>e.id===data.folderId)&&<option value={data.folderId} disabled>原目标文件夹不可用</option>}
              {entries.filter(e=>e.kind==='folder').map(e=><option key={e.id} value={e.id}>{lib.name} / {e.path}</option>)}
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={!!data.migrate} onChange={e=>change({...data,migrate:e.target.checked})}/>搬迁旧项目</label>
          <p className="ed-hint">{data.migrate?'从旧项目的 notes、vault 或 output/final_note.md 识别成稿。只复制成稿和引用的附件，列出跳过的过程材料。':'将笔记整理为副本。可为每篇指定名称，避免同名冲突。'}</p>
        </>}
        {(mode==='merge'||mode==='update')&&<>
          <label>{mode==='merge'?'想回答的问题':'共同更新目标'}
            <textarea aria-label={mode==='merge'?'想回答的问题':'共同更新目标'} rows={2} value={data.goal??''} maxLength={500} placeholder={mode==='merge'?'例如，安装后如何验证并排查问题？':'例如，核对所有安装命令是否适用于新版'}
              onChange={e=>change({...data,goal:e.target.value.replace(/[\r\n]+/g,' ')})}/>
          </label>
          {mode==='merge'?<>
            <label className="check"><input type="checkbox" checked={!!data.reduce}
              onChange={e=>change({...data,reduce:e.target.checked,items:items.map(({name,...i})=>i)})}/>合并后减少篇数</label>
            {data.reduce?<div className="ed-warn">确认后将改写主笔记、修复全库相关链接，并把合并的原件移到库外。先核对每组整合稿，再审阅影响清单。</div>:
              <p className="ed-hint">每组另存一篇到主笔记所在文件夹，保留全部原件。</p>}
            <p className="ed-hint">同一组填相同的组名，每组指定一篇主笔记。独立保留的笔记不会归档。</p>
          </>:<p className="ed-hint">使用笔记工作台中已选用的更新建议。可逐篇指定草稿，缺少依据的笔记会在预览中标出。</p>}
        </>}
        {mode==='index'&&<p className="ed-hint">选择已有目录页和要收录的笔记。先检查已有、待添加和失效的链接，再决定是否更新。</p>}
        <div className="mg-section">
          <h4>待处理清单 · {items.length}</h4>
          {unavailable&&<p role="alert">部分来源已经移走，请移除并重新选择。</p>}
          {!items.length?<p className="ed-hint">勾选后可在这里{mode==='merge'?'分组并选择主笔记':'逐篇调整，或说明跳过原因'}。</p>:
            <div className="mg-stack">{items.map(i=><SelectedNote key={i.noteId} data={data} item={i} path={byId.get(i.noteId)?.path??'原笔记不可用'}
              patch={values=>patch(i.noteId,values)} remove={()=>selected(items.filter(item=>item.noteId!==i.noteId))}
              edit={()=>edit(i.noteId)}/>)}</div>}
        </div>
        <p className="mg-info"><Info/>{lib.writable?'预览只保存在工作区。核对并确认后才会写入知识库。':'目标库只读，可以预览。写入前请先在知识库设置中授权。'}</p>
      </fieldset>
    </div>
    {error&&<div role="alert" className="ed-error">{error}</div>}
    <footer className="ed-actions">
      <small>{invalid||'准备预览 '+items.length+' 篇笔记'}</small>
      <button className="primary" disabled={busy||!!invalid||!tree||unavailable} onClick={preview}>生成预览<ArrowRight/></button>
    </footer>
  </div>
}
