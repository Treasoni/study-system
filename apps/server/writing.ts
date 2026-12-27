import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { api, AppError } from '../../packages/contracts/index.ts'
import type { Chapter, Cleanup, Evaluation, LibraryRecords, Outline, Writing, WritingAction, WritingSummary } from '../../packages/contracts/writing.ts'
import { preferenceKeys, type PreferenceRefs } from '../../packages/contracts/preferences.ts'
import type { Libraries } from '../../packages/storage/libraries.ts'
import { body, checkKey, field, hash, invalid } from './access.ts'
import { validateOverrides, type Preferences } from './preferences.ts'
import { modelKinds, shortText, type ResearchQueue } from './research.ts'
import { score, termsFor } from './materials.ts'
import { markdownFor, parseOutput, promptFor } from './composition.ts'
import type { Connections } from './connections.ts'
import type { Services } from './providers.ts'

// Paid work has different recovery semantics from the original demo scheduler.
export const writingSchema = `
  CREATE TABLE writing_examples (
    libraryId TEXT PRIMARY KEY REFERENCES libraries(id)
  ) STRICT;
  CREATE TABLE writing (
    id TEXT PRIMARY KEY, libraryId TEXT NOT NULL REFERENCES libraries(id),
    summary TEXT NOT NULL, state TEXT NOT NULL
  ) STRICT;
  CREATE INDEX writing_library ON writing(libraryId);
  CREATE TABLE writing_requests (
    key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, writingId TEXT NOT NULL, receipt TEXT
  ) STRICT;
  CREATE TABLE writing_events (
    writingId TEXT NOT NULL REFERENCES writing(id) ON DELETE CASCADE, version INTEGER NOT NULL,
    status TEXT NOT NULL, step TEXT NOT NULL, approved INTEGER NOT NULL,
    calls INTEGER NOT NULL, createdAt INTEGER NOT NULL, PRIMARY KEY(writingId,version)
  ) STRICT;
`
type Item = {Params:{id:string}}
type Stored = Omit<Writing,'markdown'|'preferences'> & { refs:PreferenceRefs }
type Request = {key:string, fingerprint:string}
const stale = () => new AppError(409,'STALE_WRITING','写作任务已变化，请重新打开最新版本。')
const lost = () => new AppError(404,'NO_WRITING','写作记录不存在，或目录已断开。')
const conflict = () => new AppError(409,'KEY_CONFLICT','请求编号已用于其他操作。')
const badAction = () => new AppError(409,'WRITING_ACTION','这一步不能执行此操作，请刷新任务。')
const changed = () => new AppError(409,'DOC_CHANGED','引用的笔记已经变化，请回到资料研究重新核对。当前草稿已保留。')

function summary(w:Writing):WritingSummary {
  const {id,libraryId,title,goal,status,step,version,updatedAt,message,chapterCount,total,calls,maxCalls,noteId}=w
  const retryCount=Object.values(w.mastery).filter(value=>value==='retry').length
  return {id,libraryId,title,goal,status,step,version,updatedAt,message,chapterCount,total,calls,maxCalls,noteId,retryCount}
}

function optionalText(value:unknown,max:number) {
  if (typeof value!=='string' || value.length>max || value.includes('\0')) throw invalid()
  return value
}

function checkSources(w:Writing,libraries:Libraries) {
  for (const s of w.sources) {
    if (!w.selected.includes(s.id) || !s.noteId) continue
    try {
      const note=libraries.read(s.noteId)
      if (note.libraryId!==w.libraryId || note.version!==s.version) throw changed()
    } catch {throw changed()}
  }
}

// Only the user-selected library is searched. Nothing from this local check is
// included in the model prompt. Always disclose partial coverage.
function checkDuplicates(w:Writing,libraries:Libraries) {
  w.checkedNotes=0
  w.searchTruncated=false
  w.duplicates=[]
  if (!w.checkLibrary) return
  const terms=termsFor([w.title,w.goal,...(w.outline?.titles ?? [])].join(' '))
  const hits:{path:string,rank:number}[]=[]
  let bytes=0
  for (const item of libraries.entries(w.libraryId)) {
    if (item.kind!=='note') continue
    if (w.checkedNotes>=2000 || bytes>=64*1024*1024) {w.searchTruncated=true;break}
    try {
      const note=libraries.read(item.id)
      bytes+=Buffer.byteLength(note.text)
      const rank=3*score(note.path,terms)+score(note.text,terms)
      if (rank) hits.push({path:note.path,rank})
      w.checkedNotes++
    } catch { w.searchTruncated=true }
  }
  w.duplicates=hits.sort((a,b)=>b.rank-a.rank).slice(0,10).map(h=>h.path)
}

function assignOutput(w:Writing,text:string,kind:'model'|'manual') {
  const value=parseOutput(w,text,kind)
  // Commit the replacement only after validation. Timeouts, pauses and invalid
  // model replies must leave the original Markdown and self-test intact.
  if (w.rewriting==='ready') {
    delete w.noteId
    w.mastery={}
    delete w.evaluation
    w.chapters=w.chapters.slice(0,w.approved)
  }
  delete w.rewriting
  switch (w.step) {
    case 'outline': w.outline=value as Outline; break
    case 'chapter': w.chapters[w.approved]=value as Chapter; break
    case 'review': w.evaluation=value as Evaluation; break
    default: throw badAction()
  }
  delete w.errorCode
  delete w.rejected
  w.status='review'
  w.message=w.step==='outline'?'核对大纲和样稿，再开始逐章写作。':
    w.step==='chapter'?'第 '+(w.approved+1)+' 章等待核对。':'请核对整篇笔记与自测。'
}

function advance(w:Writing) {
  if (w.status!=='review' || !w.outline) throw badAction()
  if (w.step==='review') {
    if (!w.evaluation) throw badAction()
    w.status='ready'
    w.step='done'
    w.message='草稿已完成。请核对出处，确认后再保存到知识库。'
    return
  }
  if (w.step==='chapter') w.approved++
  w.step=w.approved===w.outline.titles.length?'review':'chapter'
  w.status='running'
  w.message='已保留确认的内容，正在继续。'
}

function revisit(w:Writing,index?:number) {
  if (w.status!=='ready' || index!==undefined && (!Number.isInteger(index)||index< -1||index>=w.chapters.length)) throw badAction()
  w.rewriting='ready'
  if (index===undefined) {
    w.step='review'
  } else {
    w.approved=Math.max(index,0)
    w.step=index===-1?'outline':'chapter'
  }
}

export function registerWriting(app:FastifyInstance, db:DatabaseSync, libraries:Libraries, prefs:Preferences,
    research:ResearchQueue, profiles:Connections, tools:Services) {
  const active=new Map<string,AbortController>()
  const authorized=(id:string)=>{
    if (!libraries.list().some(lib=>lib.id===id)) throw lost()
  }
  function list(libraryId:string):WritingSummary[] {
    authorized(libraryId)
    return db.prepare('SELECT summary FROM writing WHERE libraryId=? ORDER BY rowid DESC').all(libraryId)
      .map(row=>JSON.parse(String(row.summary))).sort((a,b)=>b.updatedAt-a.updatedAt)
  }
  function load(id:string):Writing {
    const row=db.prepare('SELECT libraryId,state FROM writing WHERE id=?').get(id)
    if (!row) throw lost()
    authorized(String(row.libraryId))
    const {refs,...state}:Stored=JSON.parse(String(row.state))
    const w={...state,preferences:prefs.restore(state.libraryId,refs),markdown:''}
    // Extra choices are borrowed only while the original research still
    // exists at that exact version. Never re-import it after a cleanup.
    if (w.status==='draft' && w.researchVersion!==undefined) {
      try {
        const r=research.get(w.researchId)
        if (r.libraryId===w.libraryId && r.version===w.researchVersion) w.sources=r.sources
      } catch (e) {
        if (!(e instanceof AppError && e.statusCode===404)) throw e
      }
    }
    w.markdown=markdownFor(w)
    return w
  }

  function transaction(run:()=>void) {
    db.exec('BEGIN IMMEDIATE')
    try {run();db.exec('COMMIT')}
    catch (error) { db.exec('ROLLBACK');throw error }
  }
  function persist(w:Writing, request?:Request, record?:Writing["overrides"]) {
    w.version++
    w.chapterCount=w.chapters.length
    w.total=w.outline?.titles.length ?? 0
    w.retryCount=summary(w).retryCount
    w.updatedAt=Date.now()
    w.markdown=markdownFor(w)
    const {preferences,markdown,...rest}=w
    const sources=w.sources.filter(source=>w.selected.includes(source.id))
    const state:Stored={...rest,sources,refs:prefs.freeze(preferences)}
    transaction(()=>{
      db.prepare(`INSERT INTO writing VALUES (?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET summary=excluded.summary,state=excluded.state`)
        .run(w.id,w.libraryId,JSON.stringify(summary(w)),JSON.stringify(state))
      db.prepare('INSERT INTO writing_events VALUES (?,?,?,?,?,?,?)')
        .run(w.id,w.version,w.status,w.step,w.approved,w.calls,w.updatedAt)
      if (request) db.prepare('INSERT INTO writing_requests VALUES (?,?,?,?)').run(request.key,request.fingerprint,w.id,
        w.noteId && w.delivery ? JSON.stringify({noteId:w.noteId,delivery:w.delivery}) : null)
      if (record) prefs.record(w.libraryId,w.id,w.overrides,record)
    })
  }
  function key(req:FastifyRequest):Request {
    const key=field(req.headers['idempotency-key'])
    checkKey(db,key,'writing_requests')
    return {key,fingerprint:hash(JSON.stringify([req.url,req.body]))}
  }
  function replay(request:Request) {
    const row=db.prepare('SELECT * FROM writing_requests WHERE key=?').get(request.key)
    if (!row) return
    if (row.fingerprint!==request.fingerprint) throw conflict()
    const w=load(String(row.writingId))
    // A late retry of an earlier save must open its own file, not a later export.
    if (row.receipt) Object.assign(w,JSON.parse(String(row.receipt)))
    return w
  }

  function block(w:Writing,code:string,message:string) {
    w.status='blocked'
    w.errorCode=code
    w.message=message
    persist(w)
  }
  function interrupted(w:Writing) {
    block(w,'INTERRUPTED','上次写作已中断，已保留章节与用量。已发出的请求可能计费，请确认后继续。')
  }
  for (const row of db.prepare("SELECT id FROM writing WHERE json_extract(summary,'$.status')='running'").all())
    interrupted(load(String(row.id)))

  app.addHook('preClose',async()=>{
    for (const [id,c] of active) {
      c.abort()
      interrupted(load(id))
    }
    active.clear()
  })

  async function generate(id:string,c:AbortController) {
    let w=load(id)
    try {
      while (!c.signal.aborted && w.status==='running') {
        if (w.calls>=w.maxCalls) {
          block(w,'LIMIT_EXCEEDED','已达到写作调用上限。保留已有章节，可增加预算后继续。')
          break
        }
        const config=profiles.confirmed(w.model!,w.modelConfigId)
        const token=await profiles.key(config)
        if (c.signal.aborted) return
        profiles.confirmed(w.model!,w.modelConfigId)
        w=load(id) // Recheck rule retirement even when another window changed it mid-task.
        checkSources(w,libraries)
        const previous=!w.rewriting ? undefined : w.step==='outline' ? w.outline :
          w.step==='chapter' ? w.chapters[w.approved] : w.evaluation
        const {system,prompt}=promptFor(w,previous)
        w.calls++
        w.message=w.step==='outline'?'正在起草大纲和样稿':w.step==='review'?'正在复核章节并准备自测':'正在写第 '+(w.approved+1)+' 章'
        persist(w)
        const signal=AbortSignal.any([c.signal,AbortSignal.timeout(90000)])
        const response=await tools.generate(config,token,system,prompt,signal,4096,'writing')
        if (c.signal.aborted) return
        signal.throwIfAborted()
        if (response.tokens!==null) w.tokens=(w.tokens ?? 0)+response.tokens
        profiles.confirmed(w.model!,w.modelConfigId)
        checkSources(w,libraries)
        w.preferences=prefs.recheck(w.libraryId,w.preferences)
        try {assignOutput(w,response.text,'model')}
        catch (e) {
          w.rejected=response.text.slice(0,50000)
          if (e instanceof AppError && e.code==='INVALID_DRAFT' && w.step==='outline' &&
              w.sources.filter(s=>w.selected.includes(s.id)).reduce((n,s)=>n+s.text.trim().length,0)<300)
            throw new AppError(422,e.code,e.message+'所选原文较短，建议补充有出处的例子或规则后重新起草，也可以手动修改。')
          throw e
        }
        if (w.reviewMode==='auto') {
          if (w.step==='outline') checkDuplicates(w,libraries)
          advance(w)
        }
        persist(w)
      }
    } catch (e) {
      if (!c.signal.aborted) {
        if (e instanceof AppError) block(w,e.code,e.message)
        else block(w,'GENERATION_FAILED','未能完成这一步，已保留进度。请检查连接后继续。')
      }
    } finally {if (active.get(id)===c) active.delete(id)}
  }
  function launch(w:Writing) {
    const c=new AbortController()
    active.set(w.id,c)
    queueMicrotask(()=>void generate(w.id,c))
  }

  app.get<{Querystring:{libraryId:string}}>(api+'/writing',req=>list(field(req.query.libraryId)))
  app.get<Item>(api+'/writing/:id',req=>load(req.params.id))
  app.get<Item & {Querystring:{version:string}}>(api+'/writing/:id/markdown',(req,res)=>{
    const w=load(req.params.id)
    if (String(w.version)!==req.query.version) throw stale()
    const base=w.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').trim().replace(/\.md$/i,'')
    const name=encodeURIComponent([...base].slice(0,60).join('') || '学习笔记').replace(/'/g,'%27')
    return res.type('text/markdown; charset=utf-8')
      .header('Content-Disposition',"attachment; filename=\"note.md\"; filename*=UTF-8''"+name+'.md')
      .send(w.markdown)
  })
  app.post(api+'/writing',(req,res)=>{
    const {libraryId,researchId,researchVersion}=body(req,['libraryId','researchId','researchVersion'])
    const request=key(req)
    const existing=replay(request)
    if (existing) return res.code(201).send(existing)
    const lib=field(libraryId)
    authorized(lib)
    const r=research.get(field(researchId))
    if (r.libraryId!==lib) throw lost()
    if (r.version!==researchVersion || r.status==='running') throw stale()
    if (!r.sources.length) throw new AppError(422,'NO_EVIDENCE','请先在资料研究中补充可定位的原文。')
    const preferences=prefs.resolve(lib)
    const name=r.goal==='理解所选内容'?r.sources[0].title.replace(/\.(md|pdf|txt)$/i,''):r.goal
    const title=[...name.replace(/[\\/:*?"<>|\r\n]/g,' ').trim()].slice(0,60).join('') || '学习笔记'
    const w:Writing={
      id:randomUUID(),libraryId:lib,title,goal:r.goal,reflection:'',feedback:'',researchId:r.id,researchVersion:r.version,researchReviewedAt:r.reviewedAt,
      selected:r.sources.map(s=>s.id),sources:r.sources,gaps:r.gaps,markdown:'',
      preferences,overrides:{},reviewMode:preferences.values.reviewMode,
      version:0,createdAt:Date.now(),updatedAt:Date.now(),status:'draft',step:'outline',
      approved:0,chapterCount:0,total:0,chapters:[],calls:0,maxCalls:8,tokens:null,mastery:{},
      duplicates:[],checkLibrary:false,checkedNotes:0,searchTruncated:false,
      message:'选段已存为草稿。可直接整理，也可以用 AI 生成大纲。'
    }
    persist(w,request)
    return res.code(201).send(w)
  })

  function configure(w:Writing,data:WritingAction) {
    if (data.feedback!==undefined) w.feedback=optionalText(data.feedback,1000)
    if (data.maxCalls!==undefined) {
      if (!Number.isInteger(data.maxCalls)||data.maxCalls<1||data.maxCalls>20||data.maxCalls<w.calls) throw invalid()
      w.maxCalls=data.maxCalls
    }
    if (data.overrides!==undefined || data.refreshPreferences) {
      const next=data.overrides===undefined?w.overrides:validateOverrides(data.overrides)
      if (w.model && next.reviewMode!==w.overrides.reviewMode) throw badAction()
      const resolved=prefs.resolve(w.libraryId,next)
      if (!data.refreshPreferences) {
        for (const k of Object.keys(resolved.sources) as (keyof typeof resolved.sources)[]) {
          if (w.overrides[k]===next[k]) {
            resolved.sources[k]=w.preferences.sources[k]
            Object.assign(resolved.values,{[k]:w.preferences.values[k]})
          }
        }
      }
      if (w.model) {
        resolved.values.reviewMode=w.reviewMode
        resolved.sources.reviewMode=w.preferences.sources.reviewMode
      } else w.reviewMode=resolved.values.reviewMode
      w.overrides=next
      w.preferences=resolved
    }
  }
  function edit(w:Writing,data:WritingAction) {
    if (data.title!==undefined) {
      w.title=shortText(data.title,160)
      if (/[\r\n]/.test(w.title)) throw invalid()
    }
    if (data.goal!==undefined) w.goal=shortText(data.goal,500)
    if (data.reflection!==undefined) w.reflection=optionalText(data.reflection,5000)
    if (data.selected!==undefined) {
      const ids=data.selected
      if (!Array.isArray(ids) || !ids.length || ids.length>w.sources.length || new Set(ids).size!==ids.length ||
          ids.some(id=>!w.sources.some(s=>s.id===id))) throw invalid()
      w.selected=w.sources.filter(s=>ids.includes(s.id)).map(s=>s.id)
    }
    if (data.checkLibrary!==undefined) {
      if (typeof data.checkLibrary!=='boolean') throw invalid()
      w.checkLibrary=data.checkLibrary
    }
    checkDuplicates(w,libraries)
    w.message='工作区草稿已更新。'
  }

  function act(w:Writing,d:WritingAction) {
    const {action}=d
    if ((action==='approve' || action==='revise' || (action==='correct' && (w.status==='ready' || w.rewriting==='ready'))) && d.confirm!==true)
      throw new AppError(403,'CONFIRM_REQUIRED','请确认本次审阅或重写范围。')
    if (d.refreshPreferences!==undefined && typeof d.refreshPreferences!=='boolean') throw invalid()
    if (w.status==='cancelled' || (w.status==='running' && action!=='pause' && action!=='cancel' && action!=='restore')) throw badAction()
    if (w.status!=='draft' && [d.selected,d.title,d.goal,d.reflection,d.checkLibrary].some(v=>v!==undefined)) throw badAction()
    if (action!=='start' && (d.model!==undefined || d.modelConfigId!==undefined)) throw invalid()
    switch (action) {
      case 'edit':
        configure(w,d)
        if (w.status==='draft') {
          edit(w,d)
          if (markdownFor(w)!==w.markdown) delete w.noteId
        }
        break
      case 'start': {
        if (w.status!=='draft' || !d.model || !modelKinds.includes(d.model)) throw badAction()
        if (d.shareWithModel!==true) throw new AppError(403,'MODEL_CONSENT_REQUIRED','请先确认写作内容与目标模型。')
        configure(w,d)
        if (preferenceKeys.some(k=>d.expectedPreferences?.[k]!==w.preferences.values[k]))
          throw new AppError(409,'WRITING_PREFERENCES_CHANGED','本篇写法已变化，请重新打开写作设置，核对审阅方式和发送范围。')
        edit(w,d)
        const config=profiles.confirmed(d.model,d.modelConfigId)
        checkSources(w,libraries)
        promptFor(w)
        delete w.noteId
        w.sources=w.sources.filter(s=>w.selected.includes(s.id))
        w.model=d.model
        w.modelConfigId=d.modelConfigId
        w.modelName=config.model
        w.status='running'
        w.message='正在准备大纲。'
        break
      }
      case 'pause':
        if (w.status!=='running') throw badAction()
        w.status='paused'
        w.message='写作已暂停，已发出的请求可能计费。'
        break
      case 'restore':
        if (!w.rewriting) throw badAction()
        w.status=w.rewriting
        if (w.status==='ready') {
          w.approved=w.chapters.length
          w.step='done'
        }
        delete w.errorCode
        delete w.rejected
        delete w.rewriting
        w.message='已保留重写前的内容。已发出的请求可能计费。'
        break
      case 'cancel':
        if (w.status==='ready' || w.rewriting) throw badAction()
        w.status='cancelled'
        w.message='已取消，保留已生成的内容。'
        break
      case 'resume':
        if (w.status!=='paused' && w.status!=='blocked') throw badAction()
        configure(w,d)
        w.status='running'
        break
      case 'approve':
        if (w.status!=='review') throw badAction()
        if (w.step==='outline') checkDuplicates(w,libraries)
        checkSources(w,libraries)
        advance(w)
        break
      case 'correct':
      case 'revise': {
        if (w.status==='ready') {
          revisit(w,d.index)
        } else if (w.status==='review' && action==='revise') w.rewriting='review'
        else if (w.status!=='review' && !(w.status==='blocked' && w.rejected)) throw badAction()
        configure(w,d)
        if (action==='correct') {
          const output=w.step==='outline'?d.outline:w.step==='chapter'?d.chapter:d.evaluation
          if (!output) throw invalid()
          assignOutput(w,JSON.stringify(output),'manual')
        } else w.status='running'
        break
      }
      case 'mastery':
        if (w.status!=='ready' || d.index===undefined || !Number.isInteger(d.index) || !w.evaluation?.quiz[d.index] ||
            (d.mastery!=='retry' && d.mastery!=='done')) throw invalid()
        w.mastery[d.index]=d.mastery
        break
      case 'save': {
        if (w.status!=='draft' && w.status!=='ready') throw badAction()
        if (d.confirm!==true) throw new AppError(403,'CONFIRM_REQUIRED','请确认预览和目标位置。')
        checkSources(w,libraries)
        const note=libraries.createNote(w.libraryId,field(d.name),d.folderId===undefined?undefined:field(d.folderId),w.markdown)
        w.noteId=note.id
        w.delivery={path:note.path,version:note.version}
        w.message='已保存为 '+note.path
        break
      }
      default: throw invalid()
    }
    if (w.status==='running') {
      if (active.size) throw new AppError(409,'WRITING_BUSY','已有一篇正在生成，请等待完成或先暂停那一篇。')
      profiles.confirmed(w.model!,w.modelConfigId)
      checkSources(w,libraries)
      if (w.calls>=w.maxCalls && action!=='approve')
        throw new AppError(409,'LIMIT_EXCEEDED','请先增加调用上限。')
      delete w.errorCode
      delete w.rejected
      w.message='正在准备下一步。'
    }
  }
  app.post<Item>(api+'/writing/:id/actions',req=>{
    const data=body(req,['version','action'],['title','goal','reflection','selected','checkLibrary','overrides',
      'feedback','model','modelConfigId','shareWithModel','maxCalls','outline','chapter','evaluation','index',
      'mastery','name','folderId','confirm','refreshPreferences','expectedPreferences']) as WritingAction
    const request=key(req)
    const existing=replay(request)
    if (existing) return existing
    const w=load(req.params.id)
    if (w.version!==data.version) throw stale()
    if (data.action==='copy') {
      if (w.status==='running') throw badAction()
      // Return to the original excerpts without destroying the failed attempt or its usage ledger.
      const {libraryId,title,goal,sources,selected,gaps,reflection,researchId,researchReviewedAt}=w
      const preferences=prefs.resolve(libraryId)
      const copy:Writing={
        id:randomUUID(),libraryId,title,goal,sources:sources.filter(s=>selected.includes(s.id)),selected,gaps,reflection,researchId,researchReviewedAt,
        createdAt:Date.now(),updatedAt:Date.now(),feedback:'',version:0,reviewMode:preferences.values.reviewMode,
        status:'draft',step:'outline',message:'已恢复摘录与批注。原任务仍在写作记录中。',
        calls:0,maxCalls:8,tokens:null,preferences,overrides:{},approved:0,chapters:[],chapterCount:0,total:0,
        checkLibrary:false,checkedNotes:0,duplicates:[],searchTruncated:false,markdown:'',mastery:{}
      }
      persist(copy,request)
      return copy
    }
    const previous=w.overrides
    act(w,data)
    persist(w,request,previous!==w.overrides?previous:undefined)
    if (w.status==='running') launch(w)
    else if (active.has(w.id)) {
      active.get(w.id)!.abort()
      active.delete(w.id)
    }
    return w
  })
  app.post<Item>(api+'/writing/:id/delete',req=>{
    const {version,confirm}=body(req,['version','confirm'])
    const w=load(req.params.id)
    if (w.status==='running' || w.version!==version) throw stale()
    if (confirm!==true) throw invalid()
    transaction(()=>{
      prefs.forgetTask(w.libraryId,w.id)
      db.prepare('UPDATE writing_requests SET receipt=NULL WHERE writingId=?').run(w.id)
      db.prepare('DELETE FROM writing WHERE id=?').run(w.id)
    })
    return {ok:true}
  })
  // Once a grant is revoked, only aggregate counts are visible. Reconnecting
  // this path always allocates a fresh ID, independent of retained records.
  function impact(id:string):LibraryRecords {
    const lib=db.prepare('SELECT name,revokedAt FROM libraries WHERE id=? AND kind=?').get(id,'connected')
    if (!lib) throw lost()
    const summaries=(table:'writing'|'research'|'edits')=>db.prepare('SELECT summary FROM '+table+' WHERE libraryId=? ORDER BY rowid')
      .all(id).map(row=>JSON.parse(String(row.summary)))
    const batches=db.prepare('SELECT summary FROM management WHERE libraryId=? OR sourceId=? ORDER BY rowid')
      .all(id,id).map(row=>JSON.parse(String(row.summary)))
    const edits=summaries('edits')
    const studies=summaries('research')
    const drafts=summaries('writing')
    const counts=prefs.impact(id)
    const revisions=db.prepare('SELECT revision FROM preference_state WHERE owner=?').get(id)
    const revision=hash(JSON.stringify([id,lib.revokedAt,batches,edits,drafts,studies,counts,revisions]))
    return {id,name:String(lib.name),revokedAt:lib.revokedAt===null?null:Number(lib.revokedAt),revision,...counts,
      drafts:drafts.length,unfinished:drafts.filter(w=>!w.noteId && w.status!=='cancelled').length,
      research:studies.length,pending:studies.filter(s=>s.status==='blocked').length,
      batches:batches.length,edits:edits.length,running:[...batches,...edits,...drafts,...studies].some(s=>s.status==='running')}
  }
  app.get<Item>(api+'/libraries/:id/impact',req=>{
    authorized(req.params.id)
    return impact(req.params.id)
  })
  app.get(api+'/retained',()=>db.prepare('SELECT id FROM libraries WHERE revokedAt IS NOT NULL ORDER BY revokedAt DESC')
    .all().map(row=>impact(String(row.id))).filter(r=>r.learning || r.muted+r.rules+r.candidates+r.research+r.drafts+r.edits+r.batches>0))
  app.post<Item>(api+'/libraries/:id/clear-records',req=>{
    const {revision,confirm,groups}=body(req,['revision','confirm','groups'])
    const id=field(req.params.id)
    const current=impact(id)
    const valid:Cleanup[]=['preferences','research','writing','edits','batches']
    if (confirm!==true || !Array.isArray(groups) || !groups.length || groups.some(s=>!valid.includes(s))) throw invalid()
    if (current.revision!==revision || current.running)
      throw new AppError(409,'STALE_RECORDS','任务仍在运行或记录已变化，请返回重新查看清单。')
    transaction(()=>{
      if (groups.includes('preferences')) prefs.clear(id)
      if (groups.includes('batches')) db.prepare('DELETE FROM management WHERE libraryId=? OR sourceId=?').run(id,id)
      if (groups.includes('edits')) db.prepare('DELETE FROM edits WHERE libraryId=?').run(id)
      if (groups.includes('research')) db.prepare('DELETE FROM research WHERE libraryId=?').run(id)
      if (groups.includes('writing')) {
        prefs.forgetChoices(id)
        db.prepare('UPDATE writing_requests SET receipt=NULL WHERE writingId IN (SELECT id FROM writing WHERE libraryId=?)').run(id)
        db.prepare('DELETE FROM writing WHERE libraryId=?').run(id)
      }
    })
    return impact(id)
  })
  return {list,impact}
}
