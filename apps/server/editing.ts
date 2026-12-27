import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { api, AppError } from '../../packages/contracts/index.ts'
import type { EditAction, EditStart, EditSummary, EditTask, EditPlan } from '../../packages/contracts/editing.ts'
import type { Libraries } from '../../packages/storage/libraries.ts'
import type { PreferenceRefs, Choices } from '../../packages/contracts/preferences.ts'
import type { Connections } from './connections.ts'
import type { Services } from './providers.ts'
import { body, checkKey, field, hash, invalid } from './access.ts'
import { validateOverrides, type Preferences } from './preferences.ts'
import { modelKinds, type ResearchQueue } from './research.ts'
import { analyze, applyPlan } from './edit-engine.ts'
import { editPrompt, parseAdvice } from './edit-advice.ts'

export const editingSchema = `
  CREATE TABLE edits (
    id TEXT PRIMARY KEY, libraryId TEXT NOT NULL REFERENCES libraries(id),
    noteId TEXT NOT NULL REFERENCES entries(id), summary TEXT NOT NULL, state TEXT NOT NULL
  ) STRICT;
  CREATE INDEX edits_by_note ON edits(noteId);
  CREATE INDEX edits_by_library ON edits(libraryId);
  CREATE TABLE edit_requests (
    key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, editId TEXT NOT NULL, pending INTEGER NOT NULL DEFAULT 0
  ) STRICT;
`
type Item={Params:{id:string}}
type RecordData=Omit<EditTask,'preferences'> & {refs:PreferenceRefs}
type Request={key:string,fingerprint:string}
const route=api+'/edits'
const stale=()=>new AppError(409,'STALE_EDIT','改稿记录已变化，请重新打开最新记录后再操作。')
const missing=()=>new AppError(404,'NO_EDIT','找不到这份记录，或目录已断开。')
const changed=()=>new AppError(412,'VERSION_CONFLICT','原文已变化，未覆盖磁盘内容。请重新读取原文，或将草稿另存为副本。')
const confirmation=()=>new AppError(403,'CONFIRM_REQUIRED','请核对预览与目标，并确认本次操作。')
const interrupted='写入过程曾中断，请先检查文件和历史记录。应用不会自动重复写入。'
const styleKeys=['opening','depth','style'] as const

function summary(task:EditTask):EditSummary {
  const {id,libraryId,noteId,path,mode,status,message,version,updatedAt,calls}=task
  return {id,libraryId,noteId,path,mode,status,message,version,updatedAt,calls}
}
function instruction(value:unknown) {
  if (typeof value!=='string' || value.length>1000 || value.includes('\0')) throw invalid()
  return value.trim()
}
function draftFor(task:EditTask,plan:EditPlan) {
  const draft=applyPlan(task.original,task.range,task.mode,plan,task.sources)
  if (Buffer.byteLength(draft)>2*1024*1024) throw new AppError(413,'TOO_LARGE','草稿超过 2 MiB，请缩短改动。')
  return draft
}
function setPlan(task:EditTask,plan:EditPlan) {
  task.draft=draftFor(task,plan)
  task.plan=plan
}
function checkStyle(task:EditTask,expected?:Choices) {
  if (styleKeys.some(k=>expected?.[k]!==task.preferences.values[k]))
    throw new AppError(409,'STALE_PREFERENCES','写法发生变化，请重新核对本篇设置。')
}

export function registerEditing(app:FastifyInstance,db:DatabaseSync,libraries:Libraries,prefs:Preferences,
  research:ResearchQueue,profiles:Connections,tools:Services) {
  const active=new Map<string,AbortController>()
  function authorize(libraryId:string) {
    if (!libraries.list().some(lib=>lib.id===libraryId)) throw missing()
  }
  function load(id:string):EditTask {
    const row=db.prepare('SELECT state,libraryId FROM edits WHERE id=?').get(id)
    if (!row) throw missing()
    authorize(String(row.libraryId))
    const {refs,...task}:RecordData=JSON.parse(String(row.state))
    return {...task,preferences:prefs.restore(task.libraryId,refs)}
  }
  function transaction(run:()=>void) {
    db.exec('BEGIN IMMEDIATE')
    try {run();db.exec('COMMIT')}
    catch (e) {db.exec('ROLLBACK');throw e}
  }
  function request(req:FastifyRequest):Request {
    const key=field(req.headers['idempotency-key'])
    checkKey(db,key,'edit_requests')
    return {key,fingerprint:hash(JSON.stringify([req.url,req.body]))}
  }
  function replay(req:Request) {
    const row=db.prepare('SELECT fingerprint,editId,pending FROM edit_requests WHERE key=?').get(req.key)
    if (!row) return
    if (req.fingerprint!==row.fingerprint) throw new AppError(409,'KEY_CONFLICT','请求编号已用于其他操作。')
    if (row.pending) throw new AppError(409,'WRITE_INTERRUPTED',interrupted)
    return load(String(row.editId))
  }
  function record(req:Request,id:string,pending=0) {
    db.prepare('INSERT INTO edit_requests VALUES(?,?,?,?)').run(req.key,req.fingerprint,id,pending)
  }
  function persist(task:EditTask,req?:Request,writing=false) {
    task.version++
    task.updatedAt=Date.now()
    const {preferences,...fields}=task
    const state:RecordData={...fields,refs:prefs.freeze(preferences)}
    transaction(()=>{
      db.prepare(`INSERT INTO edits VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        summary=excluded.summary,state=excluded.state`)
        .run(task.id,task.libraryId,task.noteId,JSON.stringify(summary(task)),JSON.stringify(state))
      if (req && writing) db.prepare('UPDATE edit_requests SET pending=0 WHERE key=?').run(req.key)
      else if (req) record(req,task.id)
    })
  }
  function checkOriginal(task:EditTask) {
    const note=libraries.read(task.noteId)
    if (note.libraryId!==task.libraryId || note.version!==task.noteVersion || note.path!==task.path) throw changed()
  }
  function checkSources(task:EditTask) {
    for (const s of task.sources) {
      if (!s.noteId) continue
      const note=libraries.read(s.noteId)
      if (note.libraryId!==task.libraryId || note.version!==s.version)
        throw new AppError(409,'SOURCE_CHANGED','引用的依据已经变化，请重新研究并选择最新证据。')
    }
  }
  function attach(task:EditTask,d:EditAction) {
    if (task.mode!=='update') throw invalid()
    const result=research.get(field(d.researchId))
    if (result.libraryId!==task.libraryId) throw missing()
    if (result.version!==d.researchVersion || (result.status==='running' || result.status==='cancelled'))
      throw new AppError(409,'STALE_RESEARCH','研究记录已变化，请重新选择。')
    const ids=d.sourceIds
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size!==ids.length) throw invalid()
    const sources=result.sources.filter(s=>ids.includes(s.id))
    if (sources.length!==ids.length) throw invalid()
    task.sources=sources
    checkSources(task)
    task.researchId=result.id
    task.researchVersion=result.version
    delete task.advice
    setPlan(task,analyze(task.original,task.range,task.mode).plan)
    task.message='已绑定所选依据，请逐段核对。'
  }
  function revise(task:EditTask,d:EditAction) {
    if (d.instruction!==undefined) task.instruction=instruction(d.instruction)
    if (d.overrides!==undefined) {
      const next=validateOverrides(d.overrides)
      if (next.reviewMode!==undefined || next.practice!==undefined || task.mode==='beautify') throw invalid()
      const resolved=prefs.resolve(task.libraryId,next)
      for (const k of styleKeys) {
        if (next[k]!==task.overrides[k]) {
          Object.assign(task.preferences.values,{[k]:resolved.values[k]})
          task.preferences.sources[k]=resolved.sources[k]
        }
      }
      task.overrides=next
    }
    if (d.plan!==undefined) setPlan(task,d.plan)
    if (d.plan || d.instruction!==undefined) delete task.advice
    task.message='预览已更新，原文件尚未改动。'
  }
  function block(task:EditTask,error?:unknown) {
    const reason=error instanceof AppError ? error :
      new AppError(409,'GENERATION_FAILED','未能取得修改建议，保留原草稿。可检查连接后再次授权。')
    task.status='blocked'
    task.errorCode=reason.code
    task.message=reason.message
    persist(task)
  }
  function interrupt(id:string) {
    block(load(id),new AppError(409,'INTERRUPTED','生成已中断，草稿已保留。请求可能已计费，请核对后再决定是否重试。'))
  }
  for (const row of db.prepare("SELECT id FROM edits WHERE json_extract(summary,'$.status')='running'").all())
    interrupt(String(row.id))
  app.addHook('preClose',async()=>{
    for (const [id,controller] of active) {
      controller.abort()
      interrupt(id)
    }
    active.clear()
  })

  // One explicit authorization covers exactly one request. Restart, validation
  // errors and stop never cause an implicit retry or a write to the library.
  async function generate(id:string,d:EditAction,c:AbortController) {
    let task=load(id)
    try {
      const config=profiles.confirmed(d.model!,d.modelConfigId)
      const token=await profiles.key(config)
      if (c.signal.aborted) return
      task=load(id)
      profiles.confirmed(d.model!,d.modelConfigId)
      checkStyle(task,d.expectedPreferences)
      checkOriginal(task)
      checkSources(task)
      const {system,prompt}=editPrompt(task)
      task.calls++
      task.message='正在逐段核对，原文件保持不变。'
      persist(task)
      const signal=AbortSignal.any([c.signal,AbortSignal.timeout(90000)])
      const result=await tools.generate(config,token,system,prompt,signal,4096,'editing')
      if (c.signal.aborted) return
      signal.throwIfAborted()
      if (result.tokens!==null) task.tokens=(task.tokens??0)+result.tokens
      profiles.confirmed(d.model!,d.modelConfigId)
      checkOriginal(task)
      checkSources(task)
      task.preferences=prefs.recheck(task.libraryId,task.preferences)
      const {plan,advice}=parseAdvice(task,result.text)
      setPlan(task,plan)
      task.advice=advice
      task.status='preview'
      task.message=plan.updates?.every(row=>row.status==='uncertain')
        ? '所选依据不足，已保留原文。请补充明确版本或日期的原文后再核对。'
        : '已生成建议。请核对改动和依据，再决定是否写回。'
      persist(task)
    } catch (error) {
      if (!c.signal.aborted) block(task,error)
    } finally {if (active.get(id)===c) active.delete(id)}
  }
  function start(task:EditTask,d:EditAction,req:Request) {
    if (d.shareWithModel!==true) throw confirmation()
    if (!d.model || !modelKinds.includes(d.model) || task.mode==='beautify') throw invalid()
    if (active.size) throw new AppError(409,'EDIT_BUSY','已有改稿正在生成，请先等待或停止。')
    if (task.calls>=12) throw new AppError(409,'EDIT_LIMIT','本次改稿已用完 12 次调用额度，可继续手动调整。')
    checkStyle(task,d.expectedPreferences)
    checkOriginal(task)
    checkSources(task)
    editPrompt(task)
    const config=profiles.confirmed(d.model,d.modelConfigId)
    task.model=d.model
    task.modelName=config.model
    task.status='running'
    task.message='正在准备本次模型请求。'
    persist(task,req)
    const controller=new AbortController()
    active.set(task.id,controller)
    queueMicrotask(()=>void generate(task.id,d,controller))
  }

  function deliver(task:EditTask,d:EditAction,req:Request) {
    if (d.confirm!==true) throw confirmation()
    if (d.action==='restore') {
      if (task.status!=='saved' || !task.receipt?.revisionId || task.receipt.noteId!==task.noteId) throw stale()
    } else {
      if (task.status!=='preview' && task.status!=='blocked') throw stale()
      if (task.draft===task.original || draftFor(task,task.plan)!==task.draft)
        throw new AppError(422,'NO_CHANGE','没有可写入的修改。请先核对草稿。')
      if (d.action==='save') checkOriginal(task)
      checkSources(task)
    }
    // Reserve the exact operation before touching the filesystem. If killed
    // after rename, never execute the same request again on another version.
    record(req,task.id,1)
    try {
      if (d.action==='restore') {
        const receipt=task.receipt!
        const {text}=libraries.revision(task.noteId,receipt.revisionId!)
        if (text!==task.original) throw new AppError(409,'INVALID_BACKUP','备份与本次原稿不符，恢复已停止。')
        const result=libraries.saveEdit(task.noteId,receipt.version,text,task.assets)
        receipt.restoredVersion=result.note.version
        task.status='restored'
        task.message='已恢复原稿。恢复前的版本已加入历史记录。'
      } else {
        const {note,revisionId}=d.action==='save'
          ? libraries.saveEdit(task.noteId,task.noteVersion,task.draft,task.assets,task.sources)
          : {note:libraries.copyEdit(task.noteId,field(d.name),task.draft,task.assets,task.sources),revisionId:undefined}
        task.receipt={noteId:note.id,path:note.path,version:note.version,revisionId}
        task.status='saved'
        task.message=revisionId?'已核验备份并写回原文。':'已在原目录另存副本。'
      }
    } catch (error) {
      db.prepare('DELETE FROM edit_requests WHERE key=? AND pending=1').run(req.key)
      throw error
    }
    delete task.errorCode
    persist(task,req,true)
  }

  app.get<{Querystring:{noteId:string}}>(route,req=>{
    const noteId=field(req.query.noteId)
    const entry=db.prepare("SELECT libraryId FROM entries WHERE id=? AND kind='note'").get(noteId)
    if (!entry) throw missing()
    authorize(String(entry.libraryId))
    return db.prepare('SELECT summary FROM edits WHERE noteId=? ORDER BY rowid DESC').all(noteId)
      .map(row=>JSON.parse(String(row.summary)) as EditSummary).sort((a,b)=>b.updatedAt-a.updatedAt)
  })
  app.get<Item>(route+'/:id',req=>load(req.params.id))
  app.get<Item & {Querystring:{version:string}}>(route+'/:id/markdown',(req,res)=>{
    const task=load(req.params.id)
    if (String(task.version)!==req.query.version) throw stale()
    const name=task.path.split('/').at(-1)!.replace(/\.md$/i,'')+'-改稿.md'
    const encoded=encodeURIComponent(name).replace(/'/g,'%27')
    return res.type('text/markdown; charset=utf-8')
      .header('Content-Disposition',"attachment; filename=\"draft.md\"; filename*=UTF-8''"+encoded)
      .send(task.draft)
  })
  app.post(route,(req,res)=>{
    const input=body(req,['noteId','noteVersion','mode','range'],['instruction']) as EditStart
    const token=request(req)
    const prior=replay(token)
    if (prior) return res.code(201).send(prior)
    const note=libraries.read(field(input.noteId))
    if (note.version!==input.noteVersion) throw changed()
    const {range,mode}=input
    if (!['organize','update','beautify'].includes(mode) || !range || typeof range!=='object' ||
        Object.keys(range).length!==2 || !Number.isInteger(range.from) || !Number.isInteger(range.to) ||
        range.from<0 || range.to>note.text.length || range.from>=range.to) throw invalid()
    const analysis=analyze(note.text,range,mode)
    const task:EditTask={
      id:randomUUID(),libraryId:note.libraryId,noteId:note.id,noteVersion:note.version,path:note.path,
      range,mode,original:note.text,draft:note.text,instruction:instruction(input.instruction??''),
      status:'preview',version:0,calls:0,updatedAt:0,message:'草稿已保存在工作区，原文件尚未改动。',
      assets:libraries.editAssets(note.id,note.text),sources:[],preferences:prefs.resolve(note.libraryId),overrides:{},
      ...analysis
    }
    setPlan(task,analysis.plan)
    persist(task,token)
    return res.code(201).send(task)
  })
  app.post<Item>(route+'/:id/actions',req=>{
    const fields:Record<EditAction['action'],string[]>={
      revise:['instruction','plan','overrides'],evidence:['researchId','researchVersion','sourceIds'],
      generate:['model','modelConfigId','shareWithModel','expectedPreferences'],
      stop:[],cancel:['confirm'],save:['confirm'],copy:['confirm','name'],restore:['confirm'],delete:['confirm']
    }
    const action=(req.body as EditAction|null)?.action
    if (typeof action!=='string' || !Object.hasOwn(fields,action)) throw invalid()
    const d=body(req,['action','version'],fields[action]) as EditAction
    const token=request(req)
    if (action==='delete' && db.prepare('SELECT 1 FROM edit_requests WHERE key=? AND fingerprint=?').get(token.key,token.fingerprint))
      return {ok:true}
    const prior=replay(token)
    if (prior) return prior
    const task=load(req.params.id)
    if (task.version!==d.version) throw stale()
    if (action==='delete') {
      if (d.confirm!==true) throw confirmation()
      if (task.status==='running') throw stale()
      transaction(()=>{
        db.prepare('DELETE FROM edits WHERE id=?').run(task.id)
        record(token,task.id)
      })
      return {ok:true}
    }
    if (action==='save' || action==='copy' || action==='restore') {
      deliver(task,d,token)
      return task
    }
    if (task.status==='running') {
      if (action!=='stop' && action!=='cancel') throw stale()
    } else if (action==='stop' || !['preview','blocked'].includes(task.status)) throw stale()
    delete task.errorCode
    if (action==='generate') {
      start(task,d,token)
      return task
    }
    task.status='preview'
    if (action==='revise') revise(task,d)
    if (action==='evidence') attach(task,d)
    if (action==='stop') task.message='已停止生成，原草稿保留。已发出的请求可能计费。'
    if (action==='cancel') {
      if (d.confirm!==true) throw confirmation()
      task.status='cancelled'
      task.message='已取消改稿，原文件没有变化。'
    }
    persist(task,token)
    active.get(task.id)?.abort()
    active.delete(task.id)
    return task
  })

  // A batch can select a reviewed update, never supply a draft or borrow a
  // receipt. Use the same version, asset, evidence and backup guards as a
  // single-note save so the original workbench also offers restoration.
  function updateFor(libraryId:string,noteId:string,id?:string,version?:number) {
    if (!id) {
      const summaries=db.prepare('SELECT summary FROM edits WHERE libraryId=? AND noteId=? ORDER BY rowid DESC')
        .all(libraryId,noteId).map(r=>JSON.parse(String(r.summary)) as EditSummary)
        .sort((a,b)=>b.updatedAt-a.updatedAt)
      id=summaries.find(item=>item.mode==='update' && ['blocked','preview'].includes(item.status))?.id
    }
    if (!id) return
    const task=load(id)
    if (task.libraryId!==libraryId || task.noteId!==noteId || task.mode!=='update' ||
        !['preview','blocked'].includes(task.status) || version!==undefined && task.version!==version) throw stale()
    checkOriginal(task)
    checkSources(task)
    if (draftFor(task,task.plan)!==task.draft) throw stale()
    return task
  }
  return {updateFor, saveUpdate(libraryId:string,noteId:string,id:string,version:number) {
    const task=updateFor(libraryId,noteId,id,version)
    if (!task) throw stale()
    deliver(task,{action:'save',version,confirm:true},{key:randomUUID(),fingerprint:hash(id+':'+version)})
    return task.receipt!
  }}
}

export type EditService = ReturnType<typeof registerEditing>
