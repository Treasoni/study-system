import {randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {FastifyInstance, FastifyRequest} from 'fastify'
import {api,AppError} from '../../packages/contracts/index.ts'
import type {ManageAction,ManageInput,ManageRow,ManageStart,ManageSummary,ManageTask} from '../../packages/contracts/management.ts'
import type {Libraries} from '../../packages/storage/libraries.ts'
import {body,checkKey,field,hash,invalid} from './access.ts'
import type {EditService} from './editing.ts'
import {previewCatalog,saveCatalog} from './catalog.ts'
import {previewImport,applyImport,validateImportSelection} from './importing.ts'
import {previewMerge,reviewMerge,applyMerge,applyReduction,hasArchive,previewRestore,restoreMerge} from './merging.ts'

export const managementSchema = `
  CREATE TABLE management (
    id TEXT PRIMARY KEY, libraryId TEXT NOT NULL REFERENCES libraries(id),
    sourceId TEXT NOT NULL REFERENCES libraries(id), summary TEXT NOT NULL, state TEXT NOT NULL
  ) STRICT;
  CREATE INDEX management_by_library ON management(libraryId);
  CREATE INDEX management_by_source ON management(sourceId);
  CREATE TABLE management_requests (
    key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, taskId TEXT NOT NULL
  ) STRICT;
`

type Item={Params:{id:string}}
type Token={key:string,fingerprint:string}
type RecordState=ManageTask & {runVersion?:number}
const route=api+'/management'
const stale=()=>new AppError(409,'STALE_BATCH','记录或进度已经变化，请重新打开并核对。')
const missing=()=>new AppError(404,'NO_BATCH','找不到这批记录，或相关知识库已断开。')
const confirmation=()=>new AppError(403,'CONFIRM_REQUIRED','请先核对本次操作、范围和目标，再确认执行。')
const tooLarge=()=>new AppError(413,'BATCH_LIMIT','预览过大，请拆分为较小的批次。')
const titles={import:'导入笔记',update:'批量更新笔记',merge:'整合笔记',index:'整理目录'}
const interrupted='写入曾意外中断，请先核对文件和历史记录。不会自动重试。'
const message=(e:unknown)=>e instanceof AppError?e.message:'操作未完成，请核对可用空间、文件权限和来源变化。'
const reduction=(start:ManageStart)=>start.mode==='merge' && start.reduce===true
function compact(value:unknown,length:number) {
  if (typeof value!=='string' || !value.trim() || value.length>length || /[\0\r\n]/.test(value)) throw invalid()
  return value.trim()
}
function parseStart(req:FastifyRequest) {
  const options={import:['folderId','sourceLibraryId','migrate'],update:['goal'],merge:['goal','reduce'],index:['indexId']}
  const mode=(req.body as ManageStart|null)?.mode
  if (typeof mode!=='string' || !Object.hasOwn(options,mode)) throw invalid()
  const start=body(req,['libraryId','mode','items'],options[mode]) as ManageStart
  field(start.libraryId)
  if (!Array.isArray(start.items) || !start.items.length || start.items.length>100)
    throw new AppError(422,'BATCH_COUNT','每批请选择 1 至 100 篇笔记。')
  if (mode==='merge' || mode==='update') start.goal=compact(
    typeof start.goal==='string'?start.goal.replace(/[\r\n]+/g,' '):start.goal,500)
  if (mode==='index') field(start.indexId)
  if (start.sourceLibraryId!==undefined) field(start.sourceLibraryId)
  if (start.folderId!==undefined) field(start.folderId)
  for (const flag of [start.migrate,start.reduce]) if (flag!==undefined && typeof flag!=='boolean') throw invalid()
  const keys=['noteId','reason',...({merge:['name','group','role'],import:['name'],index:[],update:['editId','editVersion']})[mode]]
  const seen=new Set<string>()
  for (const item of start.items) {
    if (!item || typeof item!=='object' || Array.isArray(item) || Object.keys(item).some(k=>!keys.includes(k))) throw invalid()
    const id=field(item.noteId)
    if (seen.has(id)) throw new AppError(422,'DUPLICATE_NOTE','同一篇笔记只能加入一次。')
    seen.add(id)
    if (item.name!==undefined) {
      item.name=compact(item.name,80)
      if (/[\\/]/.test(item.name)) throw invalid()
    }
    if (item.reason!==undefined) item.reason=compact(item.reason,200)
    if (item.group!==undefined) item.group=compact(item.group,50)
    if (item.role!==undefined && !['main','merge','keep'].includes(item.role)) throw invalid()
    if (item.editId!==undefined || item.editVersion!==undefined) {
      field(item.editId)
      if (!Number.isSafeInteger(item.editVersion)) throw invalid()
    }
  }
  return start
}
function summary(t:ManageTask):ManageSummary {
  const {id,libraryId,mode,title,status,version,updatedAt,total,done,message}=t
  return {id,libraryId,mode,title,status,version,updatedAt,total,done,message}
}
function view(t:ManageTask):ManageTask {
  return {...summary(t),start:t.start,inputs:t.inputs,restorePreview:t.restorePreview,
    rows:t.rows.map(({internal,...visible})=>visible)}
}

function previewUpdate(service:EditService,start:ManageStart,item:ManageInput):ManageRow {
  const {noteId,path}=item
  const row:ManageRow={id:randomUUID(),noteId,path,target:path,assets:[],attempts:0,status:'skipped',message:item.reason??''}
  if (item.reason) return row
  try {
    const edit=service.updateFor(start.libraryId,noteId,item.editId,item.editVersion)
    if (!edit) return {...row,status:'blocked',message:'请先在笔记工作台选择依据，核对并暂存一份更新草稿。'}
    row.original=edit.original
    row.draft=edit.draft
    row.version=edit.noteVersion
    row.internal={editId:edit.id,version:edit.version}
    row.assets=edit.assets.map(a=>({path:a.target,status:({verified:'已定位',missing:'未找到',ambiguous:'有重名',unsupported:'需核对'})[a.status]}))
    const changes=edit.plan.updates!.filter(u=>u.enabled)
    row.notes=[...(edit.instruction?['本篇要求 · '+edit.instruction]:[]),
      ...changes.map(u=>'依据 '+u.sourceIds.join('、')+' · '+u.version+' · '+u.reason),
      ...edit.sources.filter(s=>changes.some(u=>u.sourceIds.includes(s.id))).map(s=>'['+s.id+'] '+s.title+' · '+s.location+' · '+s.text)]
    if (edit.original===edit.draft || !changes.length) return {...row,message:'尚无采用的替换，保留原文。'}
    if (edit.assets.some(a=>a.kind==='asset' && a.status!=='verified'))
      return {...row,status:'blocked',message:'有附件无法确认，请先核对附件，再重新预览。'}
    return {...row,status:'ready',message:'将写回 '+changes.length+' 处有依据的修改，可从单篇工作台恢复。'}
  } catch (error) {
    return {...row,status:'blocked',message:message(error)}
  }
}

function create(libraries:Libraries,service:EditService,start:ManageStart):RecordState {
  const {libraryId,mode,items}=start
  const source=start.sourceLibraryId??libraryId
  const entries=libraries.entries(libraryId)
  const sources=source===libraryId?entries:libraries.entries(source)
  if (start.folderId && !entries.some(e=>e.id===start.folderId && e.kind==='folder')) throw missing()
  if (start.indexId && !entries.some(e=>e.id===start.indexId && e.kind==='note')) throw missing()
  const paths=new Map(sources.filter(e=>e.kind==='note').map(e=>[e.id,e.path]))
  const inputs=items.map(item=>{
    const path=paths.get(item.noteId)
    if (!path) throw new AppError(409,'MISSING_NOTE','清单里有笔记不属于所选库或已移走，请刷新。')
    return {...item,path}
  })
  const rows=mode==='import'?previewImport(libraries,start):
    mode==='update'?inputs.map(i=>previewUpdate(service,start,i)):
    mode==='merge'?previewMerge(libraries,start):[previewCatalog(libraries,start,inputs,entries)]
  if (!rows.length || new Set(rows.map(row=>row.id)).size!==rows.length) throw invalid()
  const title=start.goal?.slice(0,80) || (start.migrate?'迁移旧项目':titles[mode])
  return {id:randomUUID(),libraryId,mode,title,start,inputs,rows,status:'preview',total:rows.length,done:0,
    message:'预览已保存，尚未写入知识库。',version:0,updatedAt:Date.now()}
}

export function registerManagement(app:FastifyInstance,db:DatabaseSync,libraries:Libraries,service:EditService) {
  const timers=new Map<string,ReturnType<typeof setTimeout>>()
  const put=db.prepare(`INSERT INTO management VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    summary=excluded.summary,state=excluded.state`)
  function authorize(t:ManageTask,write=false) {
    libraries.mergeRoots(t.libraryId,write)
    if (t.start.sourceLibraryId && t.start.sourceLibraryId!==t.libraryId) libraries.mergeRoots(t.start.sourceLibraryId)
  }
  function load(id:string) {
    const row=db.prepare('SELECT state FROM management WHERE id=?').get(id)
    if (!row) throw missing()
    const task=JSON.parse(String(row.state)) as RecordState
    authorize(task)
    return task
  }
  function token(req:FastifyRequest) {
    const key=field(req.headers['idempotency-key'])
    checkKey(db,key,'management_requests')
    const fingerprint=hash(JSON.stringify([req.url,req.body]))
    const prior=db.prepare('SELECT fingerprint,taskId FROM management_requests WHERE key=?').get(key)
    if (prior && prior.fingerprint!==fingerprint) throw new AppError(409,'KEY_CONFLICT','请求编号已用于其他操作。')
    return {key,fingerprint,prior:prior?String(prior.taskId):undefined}
  }
  function persist(t:RecordState,req?:Token,deleting=false) {
    t.version++
    t.updatedAt=Date.now()
    t.done=t.rows.filter(r=>r.status==='done'||r.status==='restored').length
    const state=JSON.stringify(t)
    if (req && !deleting && Buffer.byteLength(state)>24*1024*1024) throw tooLarge()
    db.exec('BEGIN IMMEDIATE')
    try {
      if (deleting) db.prepare('DELETE FROM management WHERE id=?').run(t.id)
      else put.run(t.id,t.libraryId,t.start.sourceLibraryId??t.libraryId,JSON.stringify(summary(t)),state)
      if (req) db.prepare('INSERT INTO management_requests VALUES(?,?,?)').run(req.key,req.fingerprint,t.id)
      db.exec('COMMIT')
    } catch(e) {db.exec('ROLLBACK');throw e}
  }
  function stopTimer(id:string) {
    clearTimeout(timers.get(id))
    timers.delete(id)
  }
  function recover(t:RecordState) {
    for (const row of t.rows) if (row.status==='writing') {
      row.status='uncertain'
      row.message=interrupted
    }
    t.status=t.rows.some(r=>r.status==='ready')?'paused':'partial'
    t.message=t.rows.some(r=>r.status==='uncertain')?interrupted:'服务已停止，可确认后继续未完成项。'
    persist(t)
  }
  // A receipt is never inferred from the presence of a file. Mark only the
  // in-flight unit uncertain, leaving untouched items available for resume.
  for (const rec of db.prepare("SELECT state FROM management WHERE json_extract(summary,'$.status')='running'").all())
    recover(JSON.parse(String(rec.state)))
  app.addHook('preClose',async()=>{
    for (const id of timers.keys()) {
      stopTimer(id)
      const row=db.prepare('SELECT state FROM management WHERE id=?').get(id)
      if (row) recover(JSON.parse(String(row.state)))
    }
  })

  function single(t:RecordState,row:ManageRow) {
    const {start}=t
    if (start.mode==='import') return applyImport(libraries,start,row,t.rows)
    if (start.mode==='index') return saveCatalog(libraries,start,row)
    if (start.mode==='merge') return applyMerge(libraries,start,row)
    const {editId,version}=row.internal as {editId:string,version:number}
    return service.saveUpdate(t.libraryId,row.noteId,editId,version)
  }
  function settle(t:RecordState) {
    const failures=t.rows.some(r=>['blocked','failed','uncertain'].includes(r.status))
    t.status=failures?'partial':'completed'
    t.message=failures?'部分项目未完成，请逐项查看原因。':'已处理所有选中项，跳过的笔记保持原样。'
  }
  function schedule(id:string) {
    stopTimer(id)
    timers.set(id,setTimeout(()=>{
      timers.delete(id)
      try {
        const t=load(id)
        if (t.status!=='running') return
        const row=t.rows.find(r=>r.status==='ready')
        if (!row) {settle(t);persist(t);return}
        row.status='writing'
        row.attempts++
        persist(t)
        try {
          authorize(t,true)
          const receipt=single(t,row)
          if (receipt.path.normalize('NFC')!==row.target.normalize('NFC') || !receipt.version || !receipt.noteId)
            throw new AppError(409,'WRITE_INTERRUPTED','写入回执与目标不符。请检查文件和历史记录。')
          row.receipt=receipt
          row.status='done'
          row.message=row.attempts>1?'重试成功，已核验写入结果。':'已核验写入结果。'
        } catch(error) {
          row.status=error instanceof AppError && error.code==='WRITE_INTERRUPTED'?'uncertain':'failed'
          row.message=message(error)
        }
        row.history??=[]
        row.history.push({at:Date.now(),message:row.message})
        if (t.rows.some(r=>r.status==='ready')) t.message='已处理 '+row.path
        else settle(t)
        persist(t)
        if (t.status==='running') schedule(id)
      } catch {
        // The directory may have gone offline, or recording the result may
        // itself have failed. Never replay a write without its completion.
        const row=db.prepare('SELECT state FROM management WHERE id=?').get(id)
        if (row) {
          try {recover(JSON.parse(String(row.state)))} catch { /* recover on next startup */ }
        }
      }
    },300))
  }

  // All groups whose backlinks overlap must share one archive and one
  // restore checkpoint. Never attempt to retry an individual archive row.
  function archive(t:RecordState,req:Token,restoring:boolean) {
    const rows=t.rows.filter(r=>r.status!=='skipped')
    if (!rows.length || !reduction(t.start)) throw stale()
    if (restoring) {
      if (t.status!=='restoring' || !t.restorePreview?.length) throw stale()
    } else if (t.status!=='reviewed' || rows.some(r=>r.status!=='ready')) throw stale()
    authorize(t,true)
    for (const row of rows) {
      row.status='writing'
      row.attempts++
    }
    t.status='running'
    t.message=restoring?'正在核对并恢复原件。':'正在核对整合稿和全库引用。'
    persist(t,req)
    try {
      if (restoring) restoreMerge(libraries,t.start,t.rows)
      else applyReduction(libraries,t.start,t.rows)
      t.status=restoring?'restored':'completed'
      t.message=restoring?'已核验并恢复原件。':'已完成整合、链接修复和库外归档。'
      for (const row of rows) {
        row.status=restoring?'restored':'done'
        row.message=t.message
      }
    } catch(e) {
      t.status='partial'
      t.message=message(e)
      // A stale source can fail before the backup even exists. Offer
      // recovery only when the archive exists or needs manual inspection.
      let archived=true
      try {archived=hasArchive(libraries,t.start,t.rows)} catch { /* directory unavailable */ }
      for (const row of rows) {row.status=archived?'uncertain':'failed';row.message=t.message}
    }
    for (const row of rows) {
      row.history??=[]
      row.history.push({at:Date.now(),message:(restoring?'恢复':'合并')+' · '+t.message})
    }
    delete t.restorePreview
    persist(t)
  }

  app.get<{Querystring:{libraryId:string}}>(route,req=>{
    const lib=field(req.query.libraryId)
    libraries.mergeRoots(lib)
    return db.prepare(`SELECT m.summary FROM management m JOIN libraries l ON l.id=m.sourceId
      WHERE m.libraryId=? AND l.revokedAt IS NULL ORDER BY m.rowid DESC`).all(lib)
      .map(row=>JSON.parse(String(row.summary)) as ManageSummary).sort((a,b)=>b.updatedAt-a.updatedAt)
  })
  app.get<Item>(route+'/:id',req=>view(load(req.params.id)))
  app.post(route,(req,res)=>{
    const key=token(req)
    if (key.prior) return res.code(201).send(view(load(key.prior)))
    const t=create(libraries,service,parseStart(req))
    authorize(t)
    persist(t,key)
    return res.code(201).send(view(t))
  })
  app.post<Item>(route+'/:id/actions',req=>{
    const d=body(req,['action','version'],['ids','confirm']) as ManageAction
    const key=token(req)
    if (key.prior) return d.action==='delete'?{ok:true}:view(load(key.prior))
    const t=load(req.params.id)
    if (d.action==='pause') {
      // A result can arrive between a poll and the user's pause. Pause only
      // this run, never a later retry that happens to use the same task ID.
      if (!Number.isSafeInteger(d.version) || t.status!=='running' || !t.runVersion ||
          d.version<t.runVersion || d.version>t.version || reduction(t.start)) throw stale()
      t.status='paused'
      t.message='已暂停。继续时只会处理剩余项目。'
      persist(t,key)
      stopTimer(t.id)
      return view(t)
    }
    if (t.version!==d.version || t.status==='running') throw stale()
    const reduce=reduction(t.start)
    if (d.action==='restorePreview') {
      if (!reduce || !['completed','partial','restoring'].includes(t.status)) throw stale()
      t.restorePreview=previewRestore(libraries,t.start,t.rows)
      if (!t.restorePreview.length) throw stale()
      t.status='restoring'
      t.message='请检查将要恢复的文件。确认前不会写入。'
      persist(t,key)
      return view(t)
    }
    if (d.confirm!==true) throw confirmation()
    if (d.action==='delete') {
      if (reduce && t.status!=='restored' && hasArchive(libraries,t.start,t.rows))
        throw new AppError(409,'KEEP_ARCHIVE','请保留归档回执，恢复后才能删除记录。')
      persist(t,key,true)
      return {ok:true}
    }
    if (d.action==='review') {
      if (!reduce || t.status!=='preview' || t.rows.some(r=>r.status==='blocked') ||
          !t.rows.some(r=>r.status==='ready')) throw stale()
      reviewMerge(libraries,t.start,t.rows)
      t.status='reviewed'
      t.message='整合稿已审阅。请逐项检查链接修改和库外归档清单。'
      persist(t,key)
    } else if (d.action==='restore' || reduce) {
      if (d.action!=='restore' && d.action!=='start') throw stale()
      if (d.ids!==undefined) throw invalid()
      archive(t,key,d.action==='restore')
    } else {
      authorize(t,true)
      if (d.action==='start') {
        if (t.status!=='preview') throw stale()
        const ids=d.ids
        const ready=new Set(t.rows.filter(r=>r.status==='ready').map(r=>r.id))
        if (!Array.isArray(ids) || !ids.length || new Set(ids).size!==ids.length || ids.some(id=>!ready.has(id))) throw invalid()
        if (t.mode==='import') validateImportSelection(t.rows,ids)
        for (const row of t.rows) if (row.status==='ready' && !ids.includes(row.id)) {
          row.status='skipped'
          row.message='本次未选择执行。'
        }
      } else if (d.action==='resume') {
        if (t.status!=='paused' || d.ids!==undefined) throw stale()
      } else if (d.action==='retry') {
        if (t.status!=='partial' || d.ids!==undefined) throw stale()
        for (const row of t.rows) if (row.status==='failed') {
          row.status='ready'
          row.message='等待重试。'
        }
      } else throw invalid()
      if (!t.rows.some(r=>r.status==='ready')) throw stale()
      t.status='running'
      t.runVersion=t.version+1
      t.message='正在逐项核对并写入。'
      persist(t,key)
      schedule(t.id)
    }
    return view(t)
  })
}
