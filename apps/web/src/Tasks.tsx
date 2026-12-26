import { useEffect, useState } from 'react'
import { ListChecks, Pause, Play, Plus, Square } from 'lucide-react'
import { api, type Job, type JobAction, type JobEvent } from '../../../packages/contracts/index.ts'
import { Dialog } from './Library.tsx'
import { problem, request } from './client.ts'

const labels = {running:'检查中', completed:'已完成', paused:'已暂停', cancelled:'已取消', failed:'失败', queued:'排队中'}
export const live = (job:Job) => job.status === 'queued' || job.status === 'running'
export function useTasks(libraryId:string, report:(message:string)=>void) {
  const [jobs, setJobs] = useState<Job[]>([])
  function update(job:Job) {
    if (job.libraryId !== libraryId) return
    setJobs(old=>{
      const last = old.find(j=>j.id===job.id)
      if (last && last.version >= job.version) return old
      return [job,...old.filter(j=>j.id!==job.id)].sort((a,b)=>b.createdAt-a.createdAt)
    })
  }
  useEffect(()=>{
    let alive = true
    async function refresh() {
      try {
        const list = await request<Job[]>('/jobs?libraryId='+libraryId)
        if (alive) setJobs(current=>{
          const latest = new Map(list.map(j=>[j.id,j]))
          for (const j of current) if ((latest.get(j.id)?.version ?? -1) < j.version) latest.set(j.id,j)
          return Array.from(latest.values()).sort((a,b)=>b.createdAt-a.createdAt)
        })
      } catch(e) { if (alive) report(problem(e)) }
    }
    void refresh()
    const timer = setInterval(refresh, 8000)
    return ()=>{alive=false;clearInterval(timer)}
  },[libraryId,report])
  const current = jobs.find(j=>j.status==='running') ?? jobs.filter(live).at(-1)
  useEffect(()=>{
    if (!current) return
    // One live stream per instance. Reconnection replays only unseen versions.
    const stream = new EventSource(api+'/jobs/'+current.id+'/events?after='+current.version)
    stream.onmessage = message=>{
      const event:JobEvent = JSON.parse(message.data)
      update(event.job)
      if (!live(event.job)) stream.close()
    }
    return ()=>stream.close()
  },[current?.id])
  return {jobs,update}
}

type Props = ReturnType<typeof useTasks> & {libraryId:string,close:()=>void}
export function Tasks({libraryId,jobs,update,close}:Props) {
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  async function action(job?:Job, action?:JobAction) {
    setBusy(true)
    setError('')
    try {
      update(job ? await request<Job>('/jobs/'+job.id+'/actions',{version:job.version,action})
        : await request<Job>('/jobs',{kind:'demo',libraryId}))
    } catch(e) {
      setError(problem(e))
      if (job) try {update(await request<Job>('/jobs/'+job.id))} catch { /* retain error */ }
    } finally {setBusy(false)}
  }
  return <Dialog title="任务列表" close={close}>
    <p className="help">演示任务分五步检查内置样例，不会读取或改写你的笔记。关闭窗口后可在下次启动时继续。</p>
    <button className="primary" disabled={busy} onClick={()=>action()}><Plus/>运行示例检查</button>
    {error && <p role="alert">{error}</p>}
    <div className="task-list">
      {!jobs.length && <p className="hint">这个知识库还没有任务</p>}
      {jobs.map(j=><section key={j.id}>
        <div className="row"><ListChecks/><b>示例笔记检查</b><small>{new Date(j.createdAt).toLocaleTimeString()}</small><span>{labels[j.status]}</span></div>
        <progress value={j.step} max={j.total} aria-label="检查进度"/>
        <small>{j.step} / {j.total}　{j.message}</small>
        {(live(j) || j.status==='paused') && <footer>
          <button disabled={busy} onClick={()=>action(j,'cancel')}><Square/>取消任务</button>
          {live(j)?<button className="outline" disabled={busy} onClick={()=>action(j,'pause')}><Pause/>暂停</button>
          : <button className="outline" disabled={busy} onClick={()=>action(j,'resume')}><Play/>继续</button>}
        </footer>}
      </section>)}
    </div>
  </Dialog>
}
