import { useEffect, useState, useRef, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { AlertCircle, BookOpen, Check, Columns2, FilePlus2, History, NotebookPen, PanelLeftOpen, PenLine, Save, X } from 'lucide-react'
import { AppError, type Capabilities, type Entry, type Library, type Note, type Revision, type Recent } from '../../../packages/contracts/index.ts'
import { Login, ServerBar, SessionLock } from './Server.tsx'
import { Guide, PrepareExample, StartupHelp } from './Onboarding.tsx'
import { ActivityView } from './Activity.tsx'
import type { Activity } from '../../../packages/contracts/activity.ts'
import type { Research as ResearchData } from '../../../packages/contracts/research.ts'
import { connect, problem, request, onServer } from './client.ts'
import { Editor, Preview } from './Markdown.tsx'
import { Welcome, AddLibrary, NewNote, Sidebar, Dialog, Access, title, type AddMode } from './Library.tsx'
import { live, Tasks, useTasks } from './Tasks.tsx'
import './style.css'
import { StartWriting, type Begin } from './StartWriting.tsx'
import { Writing } from './Writing.tsx'
import type { WritingSummary } from '../../../packages/contracts/writing.ts'
import { Preferences } from './Preferences.tsx'
import { Management } from './Management.tsx'
import type { ManageStart, ManageTask } from '../../../packages/contracts/management.ts'
import { Editing } from './Editing.tsx'
import type { EditRange } from '../../../packages/contracts/editing.ts'
import { Research } from './Research.tsx'

const narrow = () => matchMedia('(max-width: 760px)').matches
const modes = {edit:['编辑', PenLine], split:['分栏', Columns2], read:['阅读', BookOpen]} as const
type Mode = keyof typeof modes
type Panel = 'guide'|'help'|'tryExample'|'activity'|'management'|'beforeManage'|'editing'|'beforeEdit'|'start'|'writing'|'preferences'|'new'|'history'|'tasks'|'conflict'|'copy'|'access'|'research'

function HistoryView({note, close, restore}: {note:Note, close:()=>void, restore?:(text:string)=>void}) {
  const [revisions,setRevisions] = useState<Revision[]>()
  const [selected,setSelected] = useState('')
  const [text,setText] = useState<string>()
  const [error,setError] = useState('')
  const route = '/notes/'+note.id+'/history'
  useEffect(()=>{
    request<Revision[]>(route).then(items=>{setRevisions(items);setSelected(items[0]?.id ?? '')}).catch(e=>setError(problem(e)))
  },[route])
  useEffect(()=>{
    if (!selected) return
    let active = true
    setError('')
    setText(undefined)
    request<{text:string}>(route+'/'+selected).then(r=>{if (active) setText(r.text)}).catch(e=>{if (active) setError(problem(e))})
    return ()=>{active=false}
  },[route,selected])
  return <Dialog title="历史记录" close={close} wide>
    {error && <p role="alert">{error}</p>}
    {revisions && !revisions.length && <p className="help">暂无历史版本。每次保存更改前，会先保留原文。</p>}
    {!!revisions?.length && <>
      <label>保存前的版本<select value={selected} onChange={e=>{setText(undefined);setSelected(e.target.value)}}>
        {revisions.map((r,i)=><option key={r.id} value={r.id}>{new Date(r.createdAt).toLocaleString()} · 版本 {revisions.length-i}</option>)}
      </select></label>
      <pre className="snapshot">{text}</pre>
      {restore && <><p className="help">载入后可以继续编辑，点击保存才会写入文件。</p>
        <footer><button onClick={close}>取消</button><button disabled={text===undefined} className="primary" onClick={()=>restore(text!)}>载入此版本</button></footer></>}
    </>}
  </Dialog>
}

type SpaceProps = {
  lib: Library, libs:Library[], select:(id:string)=>void, add:(mode:AddMode)=>void,
  initial?: Note, flow?:Begin, own:()=>void, example:()=>void, warning?:string, changed:(next?:Library)=>void, recent:Map<string,string|null>
}
function Workspace({lib,libs,select,add,initial,flow,own,example,warning,changed,recent}:SpaceProps) {
  const [entries,setEntries] = useState<Entry[]>([])
  const [note,setNote] = useState<Note>()
  const [draft,setDraft] = useState('')
  const [mode,setMode] = useState<Mode>(!narrow() && lib.writable && !lib.sample ? 'split':'read')
  const [side,setSide] = useState(!narrow())
  const [error,setError] = useState(warning ?? '')
  const [message,setMessage] = useState('')
  const [panel,setPanel] = useState<Panel|undefined>(flow?flow.initialGoal||flow.initialRecord?'research':'writing':undefined)
  const [start,setStart]=useState<Begin>(flow ?? {})
  const [selection,setSelection]=useState<EditRange>()
  const [resumeId,setResumeId]=useState<string>()
  const [managed,setManaged]=useState<ManageTask>()
  const [batch,setBatch]=useState<ManageStart>()
  const [include,setInclude]=useState<string>()
  const [published,setPublished]=useState<string>()
  const [latest,setLatest]=useState<WritingSummary>()
  const [sameTopic,setSameTopic]=useState(false)
  function resume(id?:string) {writing(sameTopic?{}:{id})}
  function writing(next:Begin) {setResumeId(undefined);setStart(next);setPanel('writing')}
  function research(next:Begin={},fromEdit?:string) {setResumeId(fromEdit);setStart(next);setPanel('research')}
  function begin() {
    guard(()=>{
      if (lib.sample) own()
      else setPanel('start')
    })
  }
  useEffect(()=>{
    if (panel) return
    let active=true
    let timer:number
    async function update() {
      try {
        const list=await request<WritingSummary[]>('/writing?libraryId='+lib.id)
        if (!active) return
        const candidates=list.filter(item=>item.status!=='cancelled' && (item.retryCount || !(item.status==='ready' && item.noteId)))
        const last=candidates[0]
        setSameTopic(candidates.slice(1).some(item=>item.title===last.title ||
          last.goal!=='理解所选内容' && item.goal===last.goal))
        setLatest(last)
        if (last?.status==='running') timer=window.setTimeout(update,1800)
      } catch(e) {if(active)setError(problem(e))}
    }
    void update()
    return ()=>{active=false;window.clearTimeout(timer)}
  },[lib.id,panel])
  const [current,setCurrent] = useState<Note>()
  const [loading,setLoading] = useState(true)
  const [moving,setMoving] = useState(false)
  const locked = useRef(false)
  const [saving,setSaving] = useState(false)
  const [discard,setDiscard] = useState<()=>void>()
  const dirty = !!note && draft !== note.text
  const tasks = useTasks(lib.id,setError)
  const close = ()=>setPanel(undefined)
  const remember = useCallback((noteId?:string)=>{
    recent.set(lib.id,noteId ?? null)
    void request('/recent',{libraryId:lib.id,noteId}).catch(()=>setError('下次打开时可能需要重新选择笔记。'))
  },[lib.id,recent])
  const load = useCallback((item:Note)=>{
    remember(item.id)
    setSelection(undefined)
    setNote(item)
    setPublished(undefined)
    setDraft(item.text)
    setMessage('')
    setCurrent(undefined)
  },[remember])
  function guard(run:()=>void) {
    if (locked.current) return
    if (dirty) setDiscard(()=>run)
    else run()
  }
  const refresh = useCallback(async ()=>{
    const tree = await request<Entry[]>('/libraries/'+lib.id+'/notes')
    setEntries(tree)
    return tree
  },[lib.id])
  useEffect(()=>{
    let active = true
    async function start() {
      try {
        const tree = await refresh()
        if (!active) return
        const saved = recent.get(lib.id)
        const first = tree.find(e=>e.kind==='note' && e.id===saved) ?? tree.find(e=>e.kind==='note')
        if (initial) load(initial)
        else if (first) {
          const item = await request<Note>('/notes/'+first.id)
          if (active) load(item)
        } else remember()
      } catch(e) { if (active) setError(problem(e)) }
      finally {if(active) setLoading(false)}
    }
    void start()
    return ()=>{active=false}
  },[initial,lib.id,load,refresh,recent,remember])
  function open(id:string) {
    if (note?.id===id && dirty) {if(narrow()) setSide(false);return}
    if (loading) return
    guard(async ()=>{
      locked.current = true
      setMoving(true)
      setError('')
      try {load(await request<Note>('/notes/'+id)); if(narrow()) setSide(false)}
      catch(e) {setError(problem(e))}
      finally {locked.current = false;setMoving(false)}
    })
  }
  async function save(thenEdit=false) {
    if (!note || !dirty || !lib.writable || locked.current) return
    locked.current = true
    setSaving(true)
    setError('')
    try {
      const saved = await request<Note>('/notes/'+note.id, {text:draft}, note.version)
      setNote(saved)
      setMessage('已保存')
      if (thenEdit) setPanel(panel==='beforeManage'?'management':'editing')
    } catch(e) {
      if (e instanceof AppError && [412,404].includes(e.statusCode)) {
        setCurrent(undefined)
        try { setCurrent(await request<Note>('/notes/'+note.id)) } catch { /* Keep a detached draft. */ }
        setPanel('conflict')
      } else setError(problem(e))
    } finally {setSaving(false);locked.current=false}
  }
  useEffect(()=>{
    function keydown(e:KeyboardEvent) {
      if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s') {
        e.preventDefault()
        if (!document.querySelector('dialog[open]')) void save()
      }
    }
    function warn(e:BeforeUnloadEvent) {e.preventDefault();e.returnValue=true}
    window.addEventListener('keydown',keydown)
    if (dirty) window.addEventListener('beforeunload',warn)
    return ()=>{
      window.removeEventListener('keydown',keydown)
      window.removeEventListener('beforeunload',warn)
    }
  })
  function created(item:Note) {
    load(item)
    setMode(narrow()?'edit':'split')
    setError('')
    if(narrow()) setSide(false)
    close()
    void refresh().catch(e=>setError(problem(e)))
  }
  function manage(includeId?:string) {
    if (locked.current) return
    setError('')
    setResumeId(undefined)
    setBatch(undefined)
    setManaged(undefined)
    setInclude(includeId)
    setPanel(dirty?'beforeManage':'management')
  }
  async function leaveManagement(id?:string,work?:ManageStart) {
    if (locked.current) return
    locked.current=true
    setMoving(true)
    setError('')
    close()
    setBatch(undefined)
    setManaged(undefined)
    try {
      const tree=await refresh()
      const target=id??note?.id
      if (target && tree.some(e=>e.id===target && e.kind==='note')) {
        load(await request<Note>('/notes/'+target))
        if (work) {
          setBatch({...work,items:work.items.map(i=>i.noteId===id?{...i,editId:undefined,editVersion:undefined}:i)})
          setResumeId(undefined)
          setPanel('editing')
        }
      } else if (target) {
        setSelection(undefined)
        setNote(undefined)
        setDraft('')
        remember()
        if (id) setError('笔记不在当前库中，文件列表已刷新。')
      }
      if (narrow()) setSide(!target)
    } catch(e) {setError(problem(e))}
    finally {locked.current=false;setMoving(false)}
  }
  async function visit(row:Activity) {
    if (row.item.libraryId!==lib.id) throw Error()
    const id=encodeURIComponent(row.item.id)
    if (row.kind==='writing') return guard(()=>{
      setDraft(note?.text??'')
      writing({id})
    })
    if (row.kind==='research') {
      const record=await request<ResearchData>('/research/'+id)
      if (record.libraryId!==lib.id) throw Error()
      return research({initialRecord:record})
    }
    if (row.kind==='management') {
      const task=await request<ManageTask>('/management/'+id)
      if (task.libraryId!==lib.id) throw Error()
      return guard(()=>{
        setDraft(note?.text??'')
        setBatch(undefined)
        setResumeId(undefined)
        setInclude(undefined)
        setManaged(task)
        setPanel('management')
      })
    }
    const target=await request<Note>('/notes/'+encodeURIComponent(row.item.noteId))
    if (target.libraryId!==lib.id) throw Error()
    const editId=row.item.id
    guard(()=>{
      load(target)
      setBatch(undefined)
      setResumeId(editId)
      setPanel('editing')
    })
  }
  function refreshFiles() {
    setError('')
    void refresh().then(()=>setMessage('已刷新文件列表')).catch(e=>setError(problem(e)))
  }
  const create = ()=>guard(()=>setPanel('new'))
  const switchLib = (id:string)=>{if (id!==lib.id) guard(()=>select(id))}
  const edit = (text:string)=>{setDraft(text); setMessage('')}
  const toggle = <button className="icon" aria-label="打开侧栏" onClick={()=>setSide(true)}><PanelLeftOpen/></button>
  return <>
  {onServer() && <ServerBar logout={signedOut} disabled={moving||loading||saving} progress={()=>{if(narrow()) setSide(false);setPanel('activity')}}/>}
  <div className="workspace" inert={moving || loading}>
    {side && <><button className="mobile-cover" aria-label="关闭侧栏" onClick={()=>setSide(false)}/>
      <Sidebar {...{lib,libs,entries,note,open,create}} select={switchLib} add={mode=>guard(()=>add(mode))}
        hide={()=>setSide(false)} jobs={()=>setPanel('tasks')} active={tasks.jobs.filter(live).length}
        research={()=>research()} begin={begin} writing={id=>guard(()=>resume(id))} latest={latest} sameTopic={sameTopic}
        manage={()=>manage()} preferences={()=>setPanel('preferences')}
        access={()=>guard(()=>setPanel('access'))}
        guide={()=>setPanel('guide')} tryExample={()=>guard(()=>setPanel('tryExample'))} refresh={refreshFiles}/>
    </>}
    <main className="desk">
      <header className="bar">
        {!side && toggle}
        <div className="crumb" title={note?.path}>{note ? title(note) : lib.name}</div>
        {note && <>
          <div className="modes">{(Object.keys(modes) as Mode[]).map(m=>{
            const [label,Icon] = modes[m]
            return <button key={m} title={label} aria-label={label} aria-pressed={mode===m} onClick={()=>{if (m==='read') setSelection(undefined);setMode(m)}}>
              <Icon/><span>{label}</span></button>
          })}</div>
          <button className="edit-entry" aria-label="笔记工作台" title="整理、更新或美化笔记" disabled={saving}
            onClick={()=>{setError('');setResumeId(undefined);setPanel(dirty?'beforeEdit':'editing')}}>
            <NotebookPen/><span>{selection?'处理选区':'笔记工作台'}</span>
          </button>
          <button className="icon" title="历史记录" aria-label="历史记录" onClick={()=>setPanel('history')}><History/></button>
          {lib.writable && <button className="primary" disabled={!dirty||saving} onClick={()=>save()} aria-label="保存"><Save/><span>{saving?'保存中':'保存'}</span></button>}
        </>}
      </header>
      {note && published===note.id && !dirty && <div className="catalog-offer">
        <Check/><span>笔记已保存</span><button onClick={()=>manage(note.id)}>收录到目录</button>
        <button className="icon" aria-label="关闭收录提示" onClick={()=>setPublished(undefined)}><X/></button>
      </div>}
      {error && <div role="alert" className="notice"><AlertCircle/>{error}<button onClick={()=>setPanel('help')}>排查</button><button aria-label="关闭提示" onClick={()=>setError('')}><X/></button></div>}
      {note ? <>
        <div className={'panes '+mode}>
          {mode!=='read' && <Editor key={note.id} value={draft} onChange={edit} onSelection={setSelection} readOnly={!lib.writable}/>}
          {mode!=='edit' && <Preview key={'view'+note.id} path={note.path} text={draft} entries={entries} onOpen={open}/>}
        </div>
        <footer className="status"><span aria-live="polite">{!lib.writable?'只读':dirty?'有未保存的修改':<><Check/>{message||'已保存'}</>}</span>
          <span className="path">{note.path}</span><span>{draft.replace(/\s/g,'').length.toLocaleString()} 字</span><span>Markdown</span></footer>
      </> : loading ? <p className="hint">正在读取知识库…</p> :
        <div className="empty"><BookOpen/><h2>{latest?'继续上一次写作':entries.some(e=>e.kind==='note')?'选择一篇笔记':'今天想学什么？'}</h2>
          {latest && <button className="resume-card" onClick={()=>resume(latest.id)}>
            <b>{latest.title}</b><small>{lib.name} · {sameTopic?'有多篇相关草稿，点此选择':latest.message}</small></button>}
          <button className="primary" onClick={begin}><PenLine/>从讲义或问题开始</button>
          {lib.writable ? <button className="primary" onClick={create}><FilePlus2/>新建笔记</button> :
            <p className="help">当前目录为只读。可以在原目录放入 Markdown 文件，然后刷新文件列表。</p>}
          {!side && <button className="outline" onClick={()=>setSide(true)}>查看文件</button>}
        </div>}
    </main>
    {(panel==='guide'||panel==='help')&&<Guide lib={lib} close={close} troubleshoot={panel==='help'}
      add={mode=>guard(()=>{close();add(mode)})}
      example={()=>guard(()=>{close();if (narrow())setSide(false);example()})}
      write={()=>{close();begin()}} records={()=>guard(()=>writing({}))}
      refresh={()=>{close();refreshFiles()}} access={lib.kind==='connected'?()=>guard(()=>setPanel('access')):undefined}
      history={note?()=>setPanel('history'):undefined}/>}
    {panel==='activity' && <ActivityView lib={lib} close={close} open={visit}/>}
    {panel==='management' && <Management initialTask={managed} {...{lib,libs,entries}} noteId={note?.id} initialIncludeId={include}
      initialBatch={batch} close={()=>void leaveManagement()} open={id=>void leaveManagement(id)}
      edit={(id,work)=>void leaveManagement(id,work)}/>}
    {panel==='tasks' && <Tasks libraryId={lib.id} {...tasks} close={close}/>}
    {(panel==='start'||panel==='tryExample') && <StartWriting lib={lib} sample={panel==='tryExample'} close={close} open={(_,next)=>next.research?writing(next):research(next)}/>}
    {panel==='writing' && <Writing {...{lib,entries,start,close}} saved={item=>{created(item);setPublished(item.id)}} research={()=>research()}/>}
    {panel==='preferences' && <Preferences lib={lib} close={close}/>}
    {(panel==='beforeEdit'||panel==='beforeManage') && <Dialog title="先保存编辑器中的修改？" close={()=>!saving&&close()}>
      <p>{panel==='beforeManage'?'知识库管理将读取保存后的笔记。':'工作台将基于保存后的原文生成草稿。'}保存会在历史记录中保留当前磁盘版本。</p>
      {error && <p role="alert">{error}</p>}
      <footer><button disabled={saving} onClick={close}>返回编辑</button>
        <button disabled={saving} className="primary" onClick={()=>save(true)}>保存并继续</button></footer>
    </Dialog>}
    {panel==='editing' && note && <Editing {...{lib,note,entries,selection,resumeId}} batchGoal={batch?.goal} close={()=>{setResumeId(undefined);if (batch) setPanel('management');else close()}}
      research={id=>research({},id)} saved={next=>{
        load(next)
        setError('')
        void refresh().catch(e=>setError(problem(e)))
      }}/>}
    {panel==='research' && <Research {...{lib,entries,dirty}} close={()=>resumeId?setPanel('editing'):close()}
      editing={!!resumeId} initialGoal={start.initialGoal} initialRecord={start.initialRecord}
      write={record=>resumeId?setPanel('editing'):guard(()=>writing({research:record}))}/>}
    {panel==='access' && <Access lib={lib} close={close} changed={next=>{
      if (next) {setDraft(note?.text ?? '');setMode(next.writable && !narrow()?'split':'read')}
      close()
      changed(next)
    }}/>}
    {(panel==='new'||panel==='copy') && <NewNote entries={entries} lib={lib} done={created} cancel={close}
      copy={panel==='copy' && note ? {...note,text:draft}:undefined}/>}
    {panel==='history' && note && <HistoryView note={note} close={close}
      restore={lib.writable?text=>guard(()=>{edit(text);setMode(narrow()?'edit':'split');close()}):undefined}/>}
    {panel==='conflict' && <Dialog title="原文已变化" close={close} wide>
      <p className="help">保存已停止，你的草稿仍在编辑器中。{current?'下方为磁盘上的最新内容。':'原文件已移动、删除或不可访问。'}</p>
      {current && <pre className="snapshot">{current.text}</pre>}
      <footer><button onClick={close}>继续编辑</button>
        {current && <button onClick={()=>guard(()=>{load(current);close()})}>重新载入原文</button>}
        <button className="primary" onClick={()=>setPanel('copy')}>另存为新笔记</button></footer>
    </Dialog>}
    {discard && <Dialog title="放弃未保存的修改？" close={()=>setDiscard(undefined)}>
      <p className="help">当前草稿尚未保存。你也可以返回编辑器，先保存再继续。</p>
      <footer><button onClick={()=>setDiscard(undefined)}>返回编辑</button>
        <button className="primary" onClick={()=>{setDiscard(undefined);discard()}}>放弃修改并继续</button></footer>
    </Dialog>}
  </div></>
}

function App({caps, libraries, opened}: {caps:Capabilities,libraries:Library[],opened:Recent[]}) {
  const [recent] = useState(()=>new Map(opened.map(row=>[row.libraryId,row.noteId])))
  const [libs,setLibs]=useState(libraries)
  const [selected,setSelected]=useState<string|undefined>(opened[0]?.libraryId)
  const [mode,setMode]=useState<AddMode>()
  const [guide,setGuide]=useState(false)
  const [example,setExample]=useState(false)
  const [initial,setInitial]=useState<{first?:Note, warning?:string,flow?:Begin}>({})
  const [begin,setBegin]=useState<{sample?:boolean,goal?:string}>()
  const lib = libs.find(l=>l.id===selected) ?? libs[0]
  function select(id:string,first?:Note,warning?:string) {
    setInitial({first,warning})
    setSelected(id)
  }
  return <>
    {onServer() && <SessionLock/>}
    {!lib && onServer() && <ServerBar logout={signedOut}/>}
    {lib ? <Workspace key={lib.id} lib={lib} libs={libs} select={select} add={setMode} initial={initial.first} warning={initial.warning}
      recent={recent} flow={initial.flow} example={()=>setExample(true)} own={()=>setBegin({})} changed={next=>{
        if (next) setLibs(libs.map(l=>l.id===lib.id?next:l))
        else {
          setLibs(libs.filter(l=>l.id!==lib.id))
          setInitial({})
          setSelected(undefined)
          recent.delete(lib.id)
        }
      }}/> : <Welcome add={setMode} start={(sample,goal)=>setBegin({sample,goal})} guide={()=>setGuide(true)} example={()=>setExample(true)}/>}
    {guide&&<Guide close={()=>setGuide(false)} add={mode=>{setGuide(false);setMode(mode)}}
      example={()=>{setGuide(false);setExample(true)}} write={()=>{setGuide(false);setBegin({})}}/>}
    {example&&<PrepareExample close={()=>setExample(false)} done={(item,first)=>{
      if (!libs.some(l=>l.id===item.id)) setLibs([...libs,item])
      select(item.id,first)
      setExample(false)
    }}/>}
    {begin && <StartWriting sample={begin.sample} initialGoal={begin.goal} close={created=>{
        if (created && !libs.some(l=>l.id===created.id)) setLibs([...libs,created])
        setBegin(undefined)
      }}
      lib={libs.find(l=>l.kind==='managed' && (begin.sample?l.sample:!l.sample && l.name==='我的笔记'))}
      taken={libs.map(l=>l.name)}
      open={(library,flow)=>{
        if (!libs.some(l=>l.id===library.id)) setLibs([...libs,library])
        setInitial({flow})
        setSelected(library.id)
        setBegin(undefined)
      }}/>}
    {mode && <AddLibrary mode={mode} caps={caps} cancel={()=>setMode(undefined)} done={(item,first,warning)=>{
      setLibs([...libs,item]);select(item.id,first,warning);setMode(undefined)
    }}/>}
  </>
}

const root = createRoot(document.getElementById('root')!)
function signedOut() {
  root.render(<Login done={start}/>)
}
async function start() {
  try {
    const caps = await connect()
    if (!caps) return signedOut()
    const libraries = await request<Library[]>('/libraries')
    const opened = await request<Recent[]>('/recent')
    root.render(<App caps={caps} libraries={libraries} opened={opened}/>)
  } catch(e) {root.render(<main className="empty"><AlertCircle/><h2>无法打开知识库</h2><p>{problem(e)}</p><StartupHelp error={e}/><button className="outline" onClick={()=>void start()}>重新连接</button></main>)}
}
void start()
