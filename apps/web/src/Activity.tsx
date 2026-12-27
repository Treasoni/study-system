import { useEffect, useState } from 'react'
import { ChevronRight, FilePenLine, Files, LibraryBig, PenLine, RefreshCw, Search } from 'lucide-react'
import type { Activity } from '../../../packages/contracts/activity.ts'
import type { Library } from '../../../packages/contracts/index.ts'
import { problem, request } from './client.ts'
import { Dialog } from './Library.tsx'

const types={writing:['写作',PenLine],research:['研究',Search],editing:['改稿',FilePenLine],management:['管理',Files]} as const
const labels={
  draft:'草稿',running:'进行中',review:'待审阅',paused:'已暂停',blocked:'等待处理',ready:'已成稿',
  preview:'待核对',reviewed:'待确认归档',partial:'需要处理',restoring:'待确认恢复',
  cancelled:'已取消',completed:'已完成',saved:'已保存',restored:'已恢复'
}
function title(row:Activity) {
  if (row.kind==='research') return row.item.goal
  if (row.kind==='editing') return row.item.path
  return row.item.title
}
function pending(row:Activity) {
  if (row.kind==='writing' && row.item.noteId && !row.item.retryCount) return false
  return !['completed','saved','restored','cancelled'].includes(row.item.status)
}
const filters=['全部','待处理','进行中'] as const
export function ActivityView({lib,close,open}:{lib:Library,close:()=>void,open:(row:Activity)=>Promise<void>}) {
  const [list,setList]=useState<Activity[]>()
  const [filter,setFilter]=useState<typeof filters[number]>('全部')
  const [busy,setBusy]=useState(false)
  const [issue,setIssue]=useState('')
  const [openError,setOpenError]=useState('')
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{
    if (busy) return
    let active=true
    let timer:number
    async function poll() {
      if (!document.hidden) {
        try {
          const rows=await request<Activity[]>('/libraries/'+lib.id+'/activity')
          if (active) {setList(rows);setIssue('')}
        } catch(e) {if (active) setIssue(problem(e))}
      }
      if (active) timer=window.setTimeout(poll,3500)
    }
    void poll()
    return ()=>{active=false;clearTimeout(timer)}
  },[lib.id,refresh,busy])
  async function choose(row:Activity) {
    setBusy(true)
    setOpenError('')
    try {await open(row)}
    catch(e) {setOpenError(problem(e))}
    finally {setBusy(false)}
  }
  const rows=list?.filter(row=>filter==='全部'||(filter==='进行中'?row.item.status==='running':pending(row)&&row.item.status!=='running'))
  return <Dialog title="进度与审阅" close={()=>!busy&&close()} className="activity">
    <div className="activity-source"><LibraryBig/><b>{lib.name}</b>
      <button disabled={busy} onClick={()=>{setOpenError('');setRefresh(n=>n+1)}}><RefreshCw/>刷新</button></div>
    <div className="activity-filter">{filters.map(f=>
      <button key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f}</button>)}</div>
    {openError && <p role="alert">{openError}</p>}
    {issue && <p role="alert">{issue}</p>}
    {!list&&!issue && <p role="status">正在读取进度…</p>}
    {rows && !rows.length && <p className="help">{list?.length?'此列表暂无任务。':'还没有任务。可以从讲义或问题开始，也可以在笔记工作台改稿。'}</p>}
    {rows?.map(row=>{
      const {item,kind}=row
      const [label,Icon]=types[kind]
      const count=row.kind==='writing'&&row.item.total?row.item.chapterCount+' / '+row.item.total+' 章'
        :row.kind==='management'?row.item.done+' / '+row.item.total+' 项':''
      return <button className="activity-row" key={item.id} disabled={busy} onClick={()=>void choose(row)}>
        <span><Icon/>{label}<time>{new Date(item.updatedAt).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>
          <em data-pending={pending(row)}>{labels[item.status]}</em></span>
        <strong>{title(row)}</strong>
        <small>{count&&count+' · '}{item.message}</small><ChevronRight/>
      </button>
    })}
    {!!list?.length && <p className="help">自动更新最近 60 条记录。选择任务查看详情，关闭页面后服务器仍会继续处理。</p>}
  </Dialog>
}
