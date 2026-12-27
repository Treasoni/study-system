import { useState, useRef, useEffect, type ReactNode } from 'react'
import { CircleHelp, LibraryBig, NotebookPen, PenLine, SlidersHorizontal, ArrowRight, BookOpen, BookOpenText, Check, ChevronRight, ChevronsUpDown, CirclePlus, FilePlus2, FileSearch, FileText, Folder, FolderOpen, FolderPlus, Image, ListChecks, Monitor, PanelLeftClose, Plus, RefreshCw, Search, X } from 'lucide-react'
import { api, type Capabilities, type Entry, type Library, type Note } from '../../../packages/contracts/index.ts'
import type { Cleanup, LibraryRecords, WritingSummary } from '../../../packages/contracts/writing.ts'
import { onServer, problem, request } from './client.ts'

export function Brand() {
  return <div className="brand"><span><BookOpen size={20}/></span>Study System</div>
}

export function Dialog({title, close, children, wide=false, className}: {title:string, close:()=>void, children:ReactNode, wide?:boolean, className?:string}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} onCancel={event => {event.preventDefault(); event.stopPropagation(); close()}} aria-label={title} className={className ?? (wide?'wide':'')}>
    <div className="dialog-title"><h2>{title}</h2><button className="icon" onClick={close} aria-label="关闭"><X/></button></div>
    {children}
  </dialog>
}

// A small, self-contained illustration for the empty library.
export function Bookplate() {
  return <svg viewBox="0 0 390 322" className="bookplate" role="img" aria-label="展开的书页与远山">
    <defs>
      <clipPath id="window"><path d="M69 226V145a127 127 0 0 1 254 0v81Z"/></clipPath>
      <pattern id="lines" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(38)"><path stroke="#398373" strokeWidth="1" d="M0 0v6"/></pattern>
    </defs>
    <g clipPath="url(#window)">
      <path fill="#e2efe9" d="M20 0h340v231H20z"/>
      <circle cx="236" cy="87" r="30" fill="#edac53"/>
      <path d="M42 132Q110 91 183 137T335 96V240H42" fill="#bfdbcf"/>
      <path d="M40 105C116 91 153 172 227 163S299 94 353 113V260H40" fill="#8ebdab"/>
      <path d="M42 157Q110 106 198 165T365 158V256H40" fill="url(#lines)"/>
      <path d="M39 171Q98 140 165 179T294 162L354 140V242H39" fill="#448572"/>
      <path d="M191 203c-34-16-6-21 19-28s29-15 5-23c48 10 30 18 10 26s-18 14 4 23" fill="#fbf4db"/>
    </g>
    <g fill="none" stroke="#205e50" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M126 74q8-2 15 6 1-8 12-11m13 27q4-3 9 3 3-6 9-6M44 133h14m-7-7v14m284-65h16m-8-8v16"/>
      <path d="M34 262q68-26 145 3c9 16 26 17 35 0q68-30 142-4l-38-70-123 25L71 189Z" fill="#1a6254"/>
      <path d="M39 251q68-27 156 14 83-42 155-14l-31-67-124 27-126-27Z" fill="#eedbc0"/>
      <path d="M44 241q79-21 151 24 68-47 150-24l-35-65q-60-12-115 29-63-43-116-29Z" fill="#fffdf6"/>
      <path d="M195 205v60m-130-41q54-12 111 21m-98-36q47-8 87 14m-82-27q44-4 74 12m68 14q38-21 83-12m-89 29q46-25 102-14m-79-24q30-11 61-5" opacity=".53"/>
      <path d="m251 238 12 46 8-14 15 5-15-44" fill="#eeb460"/>
      <path d="M28 291h157m37 0h136m-167 0h19"/>
    </g>
  </svg>
}

export type AddMode = 'managed' | 'connected'
export function Welcome({add,start,guide,example}: {guide:()=>void,example:()=>void,add:(mode:AddMode)=>void,start:(sample:boolean,goal?:string)=>void}) {
  const [goal,setGoal]=useState('')
  return <div className="welcome">
    <header><Brand/><div className="welcome-help">
      {!onServer()&&<span className="location"><Monitor/> 本机运行</span>}
      <button onClick={guide}><CircleHelp/>入门指南</button>
    </div></header>
    <main>
      <div className="welcome-copy">
        <h1>今天想学什么？</h1>
        <p>从一个问题或一份讲义开始。笔记保存在{onServer()?'服务器':'电脑'}上，<br className="desktop-only"/>需要 AI 讲解时再连接模型。</p>
        <form className="topic" onSubmit={e=>{e.preventDefault();start(false,goal.trim())}}>
          <input aria-label="学习问题" maxLength={500} value={goal} onChange={e=>setGoal(e.target.value)} placeholder="例如，为什么夜景总是拍糊？"/>
          <button type="submit" className="primary" aria-label="开始学习"><ArrowRight/></button>
        </form>
        <div className="first-actions">
          <button className="primary" onClick={()=>start(false,goal.trim())}><NotebookPen/>用我的讲义开始</button>
          <button className="outline" onClick={()=>start(true)}>先试示例</button>
        </div>
        <div className="first-more">
          <button onClick={()=>add('connected')}><FolderOpen/>连接已有目录</button>
          <button onClick={()=>add('managed')}><Plus/>新建知识库</button>
          <button onClick={example}><LibraryBig/>打开示例库</button>
        </div>
        <Retained/>
      </div>
      <Bookplate/>
    </main>
  </div>
}

const sample = [
  '# 海边的潮汐', '', '> 海水涨落有节律，为什么每天的高潮时间并不固定？', '',
  '## 观察方法', '', '在同一处海岸连续记录几天，比较相邻高潮出现的时间。把时间和水位写进 [[潮位表]]。', '',
  '~~~mermaid', 'flowchart LR', '  A[低潮] --> B[涨潮] --> C[高潮] --> D[落潮]', '~~~', '',
  '## 计算间隔', '', '假设两次高潮相隔 745 分钟，可以把它换算成小时和分钟。', '',
  '~~~js', 'const minutes = 745', 'const hours = Math.floor(minutes / 60)', 'const rest = minutes % 60', '~~~', ''
].join('\n')

export function AddLibrary({mode, caps, done, cancel}: {
  mode:AddMode, caps:Capabilities, done:(lib:Library, first?:Note, warning?:string)=>void, cancel:()=>void
}) {
  const managed = mode === 'managed'
  const [mount,setMount] = useState(caps.mounts[0])
  const [name,setName] = useState(managed ? '' : mount?.name ?? '')
  const [writable,setWritable] = useState(false)
  const [example,setExample] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  async function pick() {
    setError('')
    setBusy(true)
    try {
      const grant = await request<Capabilities['mounts'][number] | null>('/mounts/pick', {})
      if (grant) {setMount(grant); setName(grant.name); setWritable(false)}
    } catch(e) {setError(problem(e))} finally {setBusy(false)}
  }
  async function create() {
    setError('')
    setBusy(true)
    try {
      const lib = await request<Library>('/libraries', managed ? {name,kind:mode} : {name,kind:mode,mountId:mount?.id,writable})
      let first:Note|undefined
      if (managed && example) {
        try {
          first = await request<Note>('/libraries/'+lib.id+'/notes', {name:'海边的潮汐', text:sample})
          await request('/libraries/'+lib.id+'/notes', {name:'潮位表', text:'# 潮位表\n\n| 次序 | 高潮时间 |\n| --- | --- |\n| 1 | 06:10 |\n| 2 | 18:35 |\n\n返回 [[海边的潮汐]]\n'})
        } catch (e) { done(lib, first, '知识库已创建，示例未全部写入。' + problem(e)); return }
      }
      done(lib, first)
    } catch(e) {setError(problem(e)); setBusy(false)}
  }
  return <Dialog title={managed?'新建知识库':'连接已有目录'} close={()=>!busy && cancel()}>
    <form onSubmit={e=>{e.preventDefault(); void create()}}>
      {!managed && (caps.desktop ? <button disabled={busy} type="button" onClick={pick} className="outline"><FolderOpen/>{mount?.name ?? '选择本机文件夹'}</button>
        : !caps.mounts.length && onServer()?<p className="help">{caps.unavailableMounts?'已配置的目录不可访问，请检查服务器挂载和目录权限，恢复后重新打开页面。':'服务器尚未开放笔记目录。请配置目录挂载并重启，或新建独立知识库。'}</p>
        : !caps.mounts.length ? <p className="help">浏览器只显示启动时授权的目录。请用桌面版直接选择文件夹，或在启动本机服务时用 <code>--mount</code> 指定目录。</p>
        : <label>已授权目录<select value={mount?.id} onChange={e=>{
          const m = caps.mounts.find(item=>item.id===e.target.value)!
          setMount(m); setName(m.name); setWritable(false)
        }}>{caps.mounts.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label>)}
      {(managed || mount) && <>
        <label>知识库名称<input autoFocus maxLength={120} required value={name} onChange={e=>setName(e.target.value)} placeholder="例如，我的学习笔记"/></label>
        {managed ? <label className="check"><input type="checkbox" checked={example} onChange={e=>setExample(e.target.checked)}/>添加两篇示例，试试双链、图表和代码</label>
          : <><label className="check"><input type="checkbox" checked={writable} onChange={e=>setWritable(e.target.checked)}/>允许在原目录创建和保存笔记</label>
            <p className="help">{writable?'保存时会修改原文件，应用会先保留历史版本。':'默认只读，保留现有文件和目录结构。'}</p></>}
      </>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={cancel}>取消</button>
        <button disabled={busy||!name.trim()||(!managed&&!mount)} className="primary">{managed?'创建知识库':'连接知识库'}</button>
      </footer>
    </form>
  </Dialog>
}

export function NewNote({entries,lib,cancel,done,copy}: {
  entries:Entry[],lib:Library,cancel:()=>void,done:(note:Note)=>void,copy?:Note
}) {
  const [name,setName] = useState(copy ? title(copy)+' 副本':'')
  const parent = copy?.path.slice(0,copy.path.lastIndexOf('/')+1)
  const original = entries.find(e=>e.kind==='folder' && e.path+'/'===parent)?.id ?? ''
  const [folderId,setFolder] = useState(original)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  return <Dialog title={copy?'另存为新笔记':'新建笔记'} close={()=>!busy && cancel()}>
    <form onSubmit={async e=>{
      e.preventDefault()
      setBusy(true)
      try {
        const note = await request<Note>('/libraries/'+lib.id+'/notes', {name:name.trim().replace(/\.md$/i,''),folderId:folderId||undefined,text:copy?.text})
        done(note)
      } catch(error) {setError(problem(error));setBusy(false)}
    }}>
      <label>笔记名称<input autoFocus required maxLength={120} placeholder="输入标题" value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>保存位置<select value={folderId} onChange={e=>setFolder(e.target.value)}>
        <option value="">{lib.name} /</option>
        {entries.filter(e=>e.kind==='folder').map(e=><option value={e.id} key={e.id}>{e.path}</option>)}
      </select></label>
      {copy && (folderId!==original || (parent && !original)) &&
        <p className="help">保存位置有变，请检查图片、双链和附件的相对路径。</p>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" onClick={cancel} disabled={busy}>取消</button><button className="primary" disabled={busy||!name.trim()}>创建笔记</button></footer>
    </form>
  </Dialog>
}
export const title = (entry:Entry) => entry.path.split('/').pop()!.replace(/\.md$/i,'')

type SideProps = {
  guide:()=>void, tryExample:()=>void,
  manage:()=>void, begin:()=>void, writing:(id?:string)=>void, latest?:WritingSummary, sameTopic:boolean, preferences:()=>void,
  libs: Library[], lib: Library, entries: Entry[], note?: Note, active:number,
  select:(id:string)=>void, open:(id:string)=>void, add:(mode:AddMode)=>void,
  refresh:()=>void, create:()=>void, jobs:()=>void, hide:()=>void, access:()=>void, research:()=>void
}
export function Sidebar({libs,lib,entries,note,active,select,open,add,refresh,create,jobs,hide,access,research,begin,writing,latest,sameTopic,preferences,manage,guide,tryExample}:SideProps) {
  const [menu,setMenu]=useState(false)
  const [query,setQuery]=useState('')
  const [closed,setClosed]=useState(new Set<string>())
  const filter = query.trim().toLowerCase()
  const hidden = new Set<string>()
  const visible = entries.filter(item=>{
    if (filter) return item.kind!=='folder' && item.path.toLowerCase().includes(filter)
    const parent = item.path.slice(0,item.path.lastIndexOf('/')+1)
    const skip = hidden.has(parent)
    if (item.kind==='folder' && (skip || closed.has(item.id))) hidden.add(item.path+'/')
    return !skip
  })
  return <aside className="sidebar" aria-label="知识库">
    <div className="side-head"><Brand/>
      <button onClick={guide} className="icon guide-tool" aria-label="入门指南" title="入门指南与常见问题"><CircleHelp/></button>
      <button className="icon" aria-label="收起侧栏" onClick={hide}><PanelLeftClose/></button></div>
    <button className="switcher" aria-expanded={menu} onClick={()=>setMenu(!menu)}>
      <BookOpenText/><span>{lib.name}</span><ChevronsUpDown/></button>
    {menu && <><button className="dismiss" aria-label="收起知识库列表" onClick={()=>setMenu(false)}/>
      <div className="lib-menu">
        {libs.map(l=><button className={l.id===lib.id?'selected':''} key={l.id} onClick={()=>{setMenu(false);select(l.id)}}>
          <BookOpenText/><span>{l.name}</span>{lib.id===l.id && <Check/>}</button>)}
        <hr/>
        <button onClick={()=>{setMenu(false);add('managed')}}><CirclePlus/>新建知识库</button>
        <button onClick={()=>{setMenu(false);add('connected')}}><FolderPlus/>连接已有目录</button>
        <Retained/>
      </div></>}
    <button className="primary start-link" onClick={begin}><PenLine/>写笔记</button>
    {lib.sample&&<button className="example-start" onClick={tryExample}><BookOpen/>试写示例<ArrowRight/></button>}
    {latest && <button className="latest-link" title={latest.message} onClick={()=>writing(latest.id)}>
      <span>{sameTopic?'选择草稿':latest.retryCount?'待复习 '+latest.retryCount+' 题':'继续'} · {latest.title}</span><ArrowRight/></button>}
    <label className="search"><Search/><input type="search" aria-label="查找文件" placeholder="查找文件" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="side-section">文件<button className="icon" onClick={refresh} aria-label="刷新文件列表"><RefreshCw/></button>
      {lib.writable && <button className="icon" onClick={create} aria-label="新建笔记"><FilePlus2/></button>}</div>
    <nav className="tree">
      {!visible.length && <p className="hint">{filter?'没有匹配的文件':'还没有文件'}</p>}
      {visible.map(e=>{
        const name = filter?e.path:title(e)
        const style = {paddingLeft: (filter ? 10 : 10+Math.min(6,e.path.split('/').length-1)*14)+'px'}
        if (e.kind === 'asset') return <a download key={e.id} style={style} title={e.path} href={api+'/assets/'+e.id}><Image/><span>{name}</span></a>
        const folder = e.kind === 'folder'
        return <button key={e.id} title={e.path} style={style} aria-current={note?.id===e.id?'page':undefined} aria-expanded={folder?!closed.has(e.id):undefined}
          onClick={()=>{
            if (!folder) return open(e.id)
            const next = new Set(closed)
            if (!next.delete(e.id)) next.add(e.id)
            setClosed(next)
          }}>
          {folder?<><ChevronRight className={closed.has(e.id)?'':'expanded'}/><Folder/></>:<FileText/>}<span>{name}</span>
        </button>
      })}
    </nav>
    <button className="jobs-link" onClick={()=>writing()}><NotebookPen/>写作记录</button>
    <button className="jobs-link" onClick={preferences}><SlidersHorizontal/>我的写法</button>
    <button className="jobs-link research-link" onClick={research}><FileSearch/>资料研究</button>
    <button className="jobs-link" onClick={manage}><LibraryBig/>知识库管理</button>
    <button className="jobs-link" onClick={jobs}><ListChecks/>任务列表{active>0 && <b>{active}</b>}</button>
    <div className="side-foot"><Monitor/>{lib.kind==='managed'?(onServer()?'服务器知识库':'本机知识库'):'已连接目录'}
      {lib.kind==='connected'?<button onClick={access} aria-label="管理目录权限">{lib.writable?'可编辑':'只读'} · 管理</button>:<span>可编辑</span>}</div>
  </aside>
}

export function Access({lib,close,changed}: {lib:Library,close:()=>void,changed:(next?:Library)=>void}) {
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [disconnect,setDisconnect] = useState(false)
  const [impact,setImpact]=useState<LibraryRecords>()
  useEffect(()=>{
    if (!disconnect) return
    let active=true
    setError('')
    setImpact(undefined)
    request<LibraryRecords>('/libraries/'+lib.id+'/impact')
      .then(value=>{if(active)setImpact(value)}).catch(e=>{if(active)setError(problem(e))})
    return ()=>{active=false}
  },[lib.id,disconnect])
  async function apply() {
    setBusy(true)
    try {
      const result = await request<Library>('/libraries/'+lib.id+'/access',
        {access:disconnect?'disconnect':lib.writable?'read':'write',revision:disconnect?impact?.revision:undefined})
      changed(disconnect ? undefined : result)
    } catch (e) {setError(problem(e));setBusy(false)}
  }
  return <Dialog title={disconnect?'断开目录连接？':'管理目录权限'} close={()=>!busy && close()}>
    <b>{lib.name}</b>
    <p className="help">{disconnect?'原目录和备份会保留。断开后将无法在应用内查看旧历史和任务，重新连接会作为新库打开。'
      :lib.writable?'这个目录允许创建和保存笔记。改为只读后，仍然可以浏览原文与历史。':'这个目录当前只读。允许编辑后，保存会写回原文件，应用会先保留历史版本。'}</p>
    {error && <p role="alert">{error}</p>}
    {disconnect && impact && <>
      <p className="help">还有 {impact.unfinished} 份未另存草稿、{impact.pending} 项待续研究和 {impact.edits} 份单篇改稿记录。需要保留的内容请先返回对应工作台，下载 Markdown 或另存笔记。断开不会删除工作区记录。</p>
      {impact.batches>0 && <p className="help">有 {impact.batches} 批管理记录涉及这个库。断开后无法再从这些记录继续或恢复。若有待恢复的归档，请先返回知识库管理。</p>}
      <ClearRecords item={impact} updated={setImpact}/>
    </>}
    <footer><button disabled={busy} onClick={()=>setDisconnect(!disconnect)}>{disconnect?'返回':'断开连接'}</button>
      <button disabled={busy||disconnect&&!impact} className="primary" onClick={apply}>{disconnect?'确认断开':lib.writable?'改为只读':'允许编辑原目录'}</button>
    </footer>
  </Dialog>
}

function hasPreferences(item:LibraryRecords) {
  return item.learning || item.muted>0 || item.rules>0 || item.candidates>0
}

function ClearRecords({item,updated}:{item:LibraryRecords,updated:(value:LibraryRecords)=>void}) {
  const [groups,setGroups]=useState<Cleanup[]>([])
  const [confirm,setConfirm]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const labels:Record<Cleanup,string>={
    batches:'知识库管理（'+item.batches+' 批，含从此库导入的记录。清理后不能继续或恢复，不删除库外备份）',
    edits:'单篇改稿记录（'+item.edits+' 份，含原稿、草稿和依据，不删除历史备份）',
    writing:'写作记录与自测（'+item.drafts+' 份，含选段和未保存草稿）',
    research:'研究与证据（'+item.research+' 项）',
    preferences:[
      '本库写法（'+item.rules+' 条）','候选选择（'+item.candidates+' 次）',
      item.learning && '本库建议开关（将关闭）',item.muted>0 && '不再建议的设置（'+item.muted+' 项）'
    ].filter(Boolean).join('、')
  }
  const alsoChoices=groups.includes('writing') && !groups.includes('preferences') && item.candidates>0
    ? <p>删除写作记录也会清除关联的 {item.candidates} 条候选选择。已保存的写法和建议设置会保留。</p>
    : null
  async function clear() {
    setBusy(true)
    try {
      const next=await request<LibraryRecords>('/libraries/'+item.id+'/clear-records',{groups,revision:item.revision,confirm:true})
      setGroups([])
      setConfirm(false)
      updated(next)
    } catch(e) {setError(problem(e))}
    finally {setBusy(false)}
  }
  return <section className="retained">
    {item.running ? <p>有任务运行中，请先等待完成或取消。</p> :
      <>{(['writing','research','preferences','edits','batches'] as const).map((group,i)=>
        <label key={group} className="check">
          <input type="checkbox" checked={groups.includes(group)}
            disabled={![item.drafts,item.research,hasPreferences(item),item.edits,item.batches][i]}
            onChange={e=>setGroups(e.target.checked?[...groups,group]:groups.filter(g=>g!==group))}/>
          {labels[group]}
        </label>)}
        {alsoChoices}
        <button className="outline" disabled={!groups.length} onClick={()=>{setError('');setConfirm(true)}}>清理所选记录</button>
      </>}
    {confirm && <Dialog title="永久清理所选记录？" close={()=>!busy&&setConfirm(false)}>
      <p>将从工作区清除「{item.name}」的{groups.map(g=>labels[g]).join('、')}。此操作无法撤销。已保存的文件、备份和通用写法保持不变。</p>
      {alsoChoices}
      {error && <p role="alert">{error}</p>}
      <footer><button disabled={busy} onClick={()=>setConfirm(false)}>取消</button>
        <button className="primary" disabled={busy} onClick={clear}>确认清理</button></footer>
    </Dialog>}
  </section>
}

function Retained() {
  const [items,setItems]=useState<LibraryRecords[]>([])
  const [open,setOpen]=useState(false)
  useEffect(()=>{
    void request<LibraryRecords[]>('/retained').then(setItems).catch(()=>{})
  },[])
  if (!items.length && !open) return null
  return <>
    <button onClick={()=>setOpen(true)}>管理已断开的目录记录</button>
    {open && <Dialog title="已断开的目录" close={()=>setOpen(false)}>
      <p className="help">此处只能清理工作区记录，无法重新读取原目录。勾选项目后单独确认。</p>
      {!items.length && <p>没有剩余记录。</p>}
      {items.map(r=><div key={r.id}>
        <b>{r.name}</b> · {new Date(r.revokedAt!).toLocaleString()}
        <ClearRecords item={r} updated={next=>setItems(current=>current.map(item=>item.id===r.id?next:item)
          .filter(item=>hasPreferences(item) || item.drafts+item.research+item.edits+item.batches>0))}/>
      </div>)}
    </Dialog>}
  </>
}
