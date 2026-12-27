import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, posix } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { AppError, type Entry } from '../../packages/contracts/index.ts'
import type { ManageReceipt, ManageRow, ManageStart } from '../../packages/contracts/management.ts'
import type { Libraries } from '../../packages/storage/libraries.ts'
import { indexLinks, normalize, properties } from '../../src/migration/notes.mjs'
import { absolute, child, key, portableName, sha, stat } from '../../src/migration/storage.mjs'
import { publish } from '../../src/publishing/atomic.mjs'

// Match the CLI's legacy-project boundary. In particular, a chapter, research
// report or workflow record does not become a deliverable by ending in .md.
const deliverable=/^(?:(?:notes|vault)\/.+|(?:workspace\/(?:[^/]+\/)?)?output\/final_note)\.md$/i
const legacyFile=/^(?:notes|vault|output|workspace|assets|attachments)\//i
const processFile=/(?:^|\/)(?:node_modules|__pycache__|workflow-runs|learnings|preferences|backups|cache)\//i
const processNote=/(?:^|\/)(?:todo|[^/]+\.workflow)\.md$/i
const invalid=(message:string)=>new AppError(422,'INVALID_IMPORT',message)
const changed=()=>new AppError(409,'IMPORT_CHANGED','原文、附件或目标已变化，请重新预览。')
const conflict=()=>new AppError(409,'ALREADY_EXISTS','目标已有同名内容，请修改副本名称。')
const failed=(e:unknown)=>e instanceof AppError?e:invalid('无法核验文件、属性区或链接，请检查原文和目录权限。')

type Asset={from:string,to:string,hash:string,copy:boolean}
type Plan={body:string,assets:Asset[],dependencies:Map<string,string>}
type Candidate={entry:Entry,row:ManageRow}
type Peer={noteId:string,sourceVersion:string,targetVersion:string}
type ImportState={snapshot:unknown,peers:Peer[]}

function title(input:string) {
  const name=input.trim().normalize('NFC').replace(/\.md$/i,'')
  if (!portableName(name) || name.startsWith('.') || name.length>120 ||
      Buffer.byteLength(name+'.md')>255 || Buffer.from(name).toString('utf8')!==name)
    throw invalid('请使用不带目录和特殊字符的副本名称。')
  return name+'.md'
}

function identity(path:string) {
  const s=fs.lstatSync(path,{bigint:true})
  if (!s.isDirectory() || absolute(path)!==path) throw changed()
  return [s.dev,s.ino,s.birthtimeNs].join(':')
}

function prepare(libraries:Libraries,start:ManageStart) {
  if (start.mode!=='import' || !start.items.length || new Set(start.items.map(s=>s.noteId)).size!==start.items.length)
    throw invalid('请选择不重复的来源笔记。')
  const {libraryId,folderId,migrate}=start
  const source=start.sourceLibraryId??libraryId
  const {vault}=libraries.mergeRoots(source)
  const target=libraries.mergeRoots(libraryId)
  const sourceName=libraries.list().find(l=>l.id===source)!.name
  const entries=libraries.entries(source)
  const destinations=source===libraryId?entries:libraries.entries(libraryId)
  const folder=folderId===undefined?undefined:destinations.find(f=>f.id===folderId && f.kind==='folder')
  if (folderId!==undefined && !folder) throw invalid('请重新选择当前库内的目标文件夹。')
  const prefix=folder?folder.path+'/':''
  const directory=folder?child(target.vault,folder.path):target.vault
  const parent=identity(directory)
  // Include entries normally hidden by the file browser (for example a
  // symlink or hard link) when deciding whether a destination is occupied.
  const occupied=new Set(fs.readdirSync(directory).map(key))
  // A new basename in another folder can make a previously unique short
  // wikilink ambiguous. Check the destination inventory without reading
  // the bodies of unrelated, unselected notes.
  const existingNotes=new Set(destinations.filter(e=>e.kind==='note').map(e=>key(posix.basename(e.path))))
  const existingAssets=new Map<string,Entry[]>()
  for (const entry of destinations) if (entry.kind==='asset') {
    const name=key(posix.basename(entry.path))
    const matches=existingAssets.get(name)??[]
    matches.push(entry)
    existingAssets.set(name,matches)
  }
  const candidates=new Map<string,Candidate>()
  const names=new Map<string,ManageRow>()
  for (const item of start.items) {
    const entry=libraries.scopedEntry(source,item.noteId)
    if (entry.kind!=='note') throw invalid('只能选择来源库内的笔记。')
    const row:ManageRow={id:randomUUID(),noteId:entry.id,path:entry.path,target:'',status:'ready',
      message:migrate?'成稿 · 仅搬迁规范化副本和引用附件。':'规范化副本 · 保留原件。',assets:[],attempts:0}
    candidates.set(entry.id,{entry,row})
    if (item.reason?.trim()) {
      row.status='skipped'
      row.message=item.reason.trim()
    } else if (migrate && (!deliverable.test(entry.path) || processFile.test(entry.path) || processNote.test(entry.path))) {
      row.status='skipped'
      row.message='内部过程材料或未识别成稿，保留在原项目。'
    } else {
      try {
        const file=posix.basename(entry.path)
        const name=title(item.name?.trim() || (source===libraryId?file.replace(/\.md$/i,' 副本'):file))
        row.target=prefix+name
        const other=names.get(key(name))
        if (other) {
          other.status='blocked'
          other.message='本批有重名目标，请分别命名。'
          throw invalid(other.message)
        }
        names.set(key(name),row)
        if (occupied.has(key(name))) throw conflict()
        if (existingNotes.has(key(name)))
          throw invalid('目标库其他目录已有同名笔记。为避免短双链指错，请在清单中另设副本名称。')
      } catch (e) {
        row.status='blocked'
        row.message=failed(e).message
      }
    }
  }

  // Use the migration parser's lookup, including legacy project-local wiki
  // names. Only selected notes will ever be read. Other entries supply paths.
  const hits:Entry[]=[]
  const visible=entries.filter(e=>!migrate || (legacyFile.test(e.path) && !processFile.test(e.path)))
  const lookup=indexLinks(visible.map(e=>({...e,from:e.path})),migrate?'legacy-project':'vault',
    (_:unknown,match:Entry)=>hits.push(match))
  function find(from:string,url:string,wiki:boolean) {
    const issues=new Set<string>()
    lookup({from},url,wiki,issues)
    return {entry:hits.pop(),issue:[...issues][0]}
  }
  return {source,sourceName,vault,libraryId,folderId,target,directory,parent,prefix,
    destinations,existingAssets,candidates,find}
}
type Context=ReturnType<typeof prepare>

function destination(url:string,path:string,prefix:string,wiki:boolean) {
  const suffix=url.trim().slice(url.trim().split(/[?#]/,1)[0].length)
  if (wiki) {
    if (/[\[\]#?%]/.test(path)) throw invalid('双链目标含特殊字符，请换一个名称或目录。')
    return path.replace(/\.md$/i,'')+suffix
  }
  return posix.relative(prefix||'.',path).split('/').map(s=>encodeURIComponent(s)
    .replaceAll('(','%28').replaceAll(')','%29')).join('/')+suffix
}

function planFor(libraries:Libraries,ctx:Context,candidate:Candidate) {
  const {entry,row}=candidate
  if (row.status!=='ready') throw invalid(row.message)
  const note=libraries.read(entry.id)
  row.original=note.text
  row.version=note.version
  if (!properties(note.text,entry.path).body.trim() || /^\uFEFF?\+\+\+[ \t]*\r?\n/.test(note.text))
    throw invalid('正文为空或属性区格式暂不支持，请先检查原文。')
  const file=child(ctx.vault,entry.path)
  const item={from:entry.path,modified:fs.statSync(file).mtime.toISOString()}
  const dependencies=new Map<string,string>([[file,note.version]])
  const assets=new Map<string,Asset>()
  const copies=new Map<string,{target:string,hash:string}>()
  const warnings=new Set<string>()
  const broken=new Set<string>()
  const links=new Map<string,string>()
  const same=ctx.source===ctx.libraryId

  function locateAsset(asset:Entry) {
    const prior=copies.get(asset.id)
    if (prior) return prior.target
    const from=child(ctx.vault,asset.path)
    const hash=sha(libraries.asset(asset.id).data)
    dependencies.set(from,hash)
    let path=asset.path
    let action='沿用本库附件'
    if (!same) {
      // Content-address the copy to prevent two equally named screenshots
      // from ever pointing at the wrong bytes, even on a later retry.
      const ext=posix.extname(asset.path).toLowerCase()
      const stem=posix.basename(asset.path).slice(0,-ext.length).normalize('NFC').replace(/[#%^\[\]]/g,'-')
      const name=[...stem].slice(0,36).join('')+'-'+hash.slice(0,16)+ext
      const matches=ctx.existingAssets.get(key(name))??[]
      const existing=matches[0]
      path=existing?.path??ctx.prefix+'assets/'+name
      const to=child(ctx.target.vault,path)
      if (existing) {
        if (matches.length!==1 || sha(libraries.asset(existing.id).data)!==hash) throw changed()
        dependencies.set(to,hash)
      } else {
        const dir=child(ctx.directory,'assets')
        if (stat(dir)) identity(dir)
        if (stat(to)) throw changed()
      }
      assets.set(path,{from,to,hash,copy:!existing})
      action=existing?'复用已核验副本':'复制附件'
    }
    row.assets.push({path:asset.path,target:path,status:action})
    copies.set(asset.id,{hash,target:path})
    return path
  }

  const {content}=normalize(note.text,item,ctx.sourceName,(_:unknown,url:string,wiki:boolean,_issues:unknown,embed:boolean)=>{
    if (/^(?:#|[a-z][\w+.-]*:|\/\/)/i.test(url.trim())) return url
    const {entry:referenced,issue}=ctx.find(entry.path,url,wiki)
    if (!referenced) {
      const ext=posix.extname(decodeURIComponent(url.split(/[?#]/)[0]))
      if (embed || ext && !/^\.md$/i.test(ext)) {
        if (!broken.has(url)) row.assets.push({path:url,status:'未定位或存在歧义'})
        broken.add(url)
      } else warnings.add(issue??'无法定位笔记链接 '+url)
      return url
    }
    let path:string
    if (referenced.kind==='asset') {
      path=locateAsset(referenced)
    } else {
      const selected=ctx.candidates.get(referenced.id)?.row
      if (selected?.target && selected.status!=='skipped') {
        path=selected.target
        if (selected.noteId!==entry.id) links.set(referenced.id,path)
      } else if (same) path=referenced.path
      else {
        warnings.add('链接的笔记未选入本批，需另行核对 '+referenced.path)
        return url
      }
    }
    return destination(url,path,ctx.prefix,wiki)
  })
  if (links.size) {
    warnings.add('请同时导入关联笔记。若其中一篇失败，链接可能暂时失效，重试未完成项即可。')
    row.links=[...links].map(([id,after])=>({path:entry.path,before:ctx.candidates.get(id)!.entry.path,after}))
    for (const {before,after} of row.links) warnings.add('本批关联 · '+before+' → '+after)
  }
  row.notes=[...warnings]
  if (broken.size) throw invalid('存在无法定位的附件，请修复原文后重新预览。')
  if (Buffer.byteLength(content)>2*1024*1024) throw invalid('规范化后的副本超过 2 MiB。')
  row.draft=content
  const snapshot={source:ctx.source,libraryId:ctx.libraryId,parent:ctx.parent,
    assets:[...copies.entries()],links:[...links.entries()]}
  const plan:Plan={body:content,assets:[...assets.values()],dependencies}
  return {plan,links,snapshot}
}

export function previewImport(libraries:Libraries,start:ManageStart):ManageRow[] {
  const ctx=prepare(libraries,start)
  const rows:ManageRow[]=[]
  const references=new Map<ManageRow,{snapshot:unknown,links:Map<string,string>}>()
  const hashes=new Map<string,string>()
  for (const candidate of ctx.candidates.values()) {
    const {row}=candidate
    rows.push(row)
    if (row.status!=='ready') continue
    try {
      const {snapshot,links,plan}=planFor(libraries,ctx,candidate)
      references.set(row,{snapshot,links})
      hashes.set(row.noteId,sha(plan.body))
    } catch (e) { row.status='blocked'; row.message=failed(e).message }
  }
  // A blocked destination also blocks all copies that link to it. Repeat
  // until stable so this holds for chains and cycles in any selection order.
  let blocked
  do {
    blocked=false
    for (const [row,{links}] of references) {
      if (row.status==='ready' && [...links.keys()].some(id=>ctx.candidates.get(id)!.row.status!=='ready')) {
        row.status='blocked'
        row.message='引用的目标笔记需要处理，请先解决相关问题。'
        blocked=true
      }
    }
  } while (blocked)
  for (const [row,{snapshot,links}] of references) {
    if (row.status!=='ready') continue
    const peers=[...links.keys()].map(noteId=>({noteId,sourceVersion:ctx.candidates.get(noteId)!.row.version!,
      targetVersion:hashes.get(noteId)!}))
    row.internal={snapshot,peers} satisfies ImportState
  }
  return rows
}

export function validateImportSelection(rows:ManageRow[],ids:string[]):void {
  const chosen=new Set(ids)
  const included=new Set(rows.filter(r=>r.status==='done' || chosen.has(r.id)).map(r=>r.noteId))
  for (const row of rows) {
    if (!chosen.has(row.id)) continue
    const state=row.internal as ImportState|undefined
    if (!state || state.peers.some(peer=>!included.has(peer.noteId)))
      throw invalid('请同时勾选关联笔记，避免副本中的链接失效。')
  }
}

export function applyImport(libraries:Libraries,start:ManageStart,row:ManageRow,rows?:ManageRow[]):ManageReceipt {
  let committed=false
  try {
    const {work}=libraries.mergeRoots(start.libraryId,true)
    const state=row.internal as ImportState|undefined
    if (!state) throw changed()
    const ctx=prepare(libraries,start)
    const candidate=ctx.candidates.get(row.noteId)
    if (!candidate || candidate.row.status!=='ready' || row.target!==candidate.row.target ||
        row.path!==candidate.entry.path) throw changed()
    // Rebuild from authorized entries. The draft, file paths and attachment
    // hashes are derived again, not taken from the browser or the receipt.
    const {plan,snapshot}=planFor(libraries,ctx,candidate)
    if (candidate.row.version!==row.version || plan.body!==row.draft ||
        !isDeepStrictEqual(state.snapshot,snapshot)) throw changed()
    for (const peer of state.peers) {
      const related=ctx.candidates.get(peer.noteId)
      if (!related || libraries.read(peer.noteId).version!==peer.sourceVersion) throw changed()
      plan.dependencies.set(child(ctx.vault,related.entry.path),peer.sourceVersion)
      // A peer may already have succeeded in a previous run. Never redirect
      // to an unrelated existing note just because it has the planned name.
      const sibling=rows?.find(r=>r.noteId===peer.noteId)
      if (rows && (!sibling || sibling.status==='uncertain')) throw changed()
      if (sibling?.status==='done' || related.row.status==='blocked') {
        const target=ctx.destinations.find(e=>e.kind==='note' &&
          e.path.normalize('NFC')===related.row.target.normalize('NFC'))
        if (!target || libraries.read(target.id).version!==peer.targetVersion) throw changed()
        if (sibling && (sibling.status!=='done' || sibling.receipt?.noteId!==target.id ||
            sibling.receipt.version!==peer.targetVersion || sibling.receipt.path!==target.path)) throw changed()
        plan.dependencies.set(child(ctx.target.vault,target.path),peer.targetVersion)
      }
    }
    const draft=join(work,randomUUID()+'.md')
    try {
      fs.writeFileSync(draft,plan.body,{flag:'wx',mode:0o600,flush:true})
      libraries.mergeRoots(ctx.source)
      libraries.mergeRoots(ctx.libraryId,true)
      if (identity(ctx.directory)!==ctx.parent) throw changed()
      publish(plan,draft,plan.body,child(ctx.target.vault,row.target),undefined,{quiet:true})
      committed=true
    } finally { fs.rmSync(draft,{force:true}) }
    const entries=libraries.entries(ctx.libraryId,ctx.folderId)
    const target=entries.find(e=>e.kind==='note' && e.path.normalize('NFC')===row.target.normalize('NFC'))
    if (!target) throw changed()
    const saved=libraries.read(target.id)
    if (saved.version!==sha(plan.body)) throw changed()
    return {noteId:saved.id,path:saved.path,version:saved.version,
      assets:[...new Set(candidate.row.assets.map(a=>a.target!))]}
  } catch (e) {
    if (committed) throw new AppError(409,'WRITE_INTERRUPTED','副本已创建，但无法核验结果，请先检查目标目录。')
    throw failed(e)
  }
}
