import fs from 'node:fs'
import { posix as path } from 'node:path'
import { AppError } from '../contracts/index.ts'
import type { ManageRow } from '../contracts/management.ts'
import type { Libraries } from './libraries.ts'
import { linkPlan } from '../../src/knowledge/links.mjs'
import { apply, recover } from '../../src/knowledge/archive.mjs'
import { child, json, portableName, read, sha, stat, within } from '../../src/migration/storage.mjs'

type Route = { target:string, section:string, anchors:Record<string,string> }
type Repair = { from:string, line:number, original:string, result:string }
type Change = { name:string, kind:string, before:string, after:string|null, body:string|null }
type Planned = { changes:Change[], changedLinks:Repair[], dependencies:[string,string][] }
export type Reduction = {
  archiveId:string
  review:string
  restore?:string
}

const stale=()=>new AppError(409,'STALE_MERGE','原文、相关链接或附件已变化，请重新生成整合稿并核对。')
const unsafe=()=>new AppError(409,'MERGE_DENIED','文件类型、目录或权限异常。请检查知识库与库外备份。')
const interrupted=()=>new AppError(409,'MERGE_INTERRUPTED','整合未完成。库外已保留原件，请先预览恢复，勿重复写入。')

// A whole-vault link check reads more than the selected sources. Apply the
// app's grant boundaries to every candidate before the CLI planner loads it.
function scan(vault:string, routes:Map<string,Route>, drafts:Map<string,string>):Planned {
  let count=0,bytes=0
  const inspect=(name:string)=>{
    const parts=name.split('/')
    if (++count>50000 || parts.length>65 || !parts.every(portableName)) throw unsafe()
    const info=fs.lstatSync(child(vault,name))
    if (!info.isFile() || info.nlink!==1) throw unsafe()
    if (/\.(?:md|markdown|canvas|base)$/i.test(name)) {
      bytes+=info.size
      if (info.size>2*1024*1024 || bytes>128*1024*1024)
        throw new AppError(413,'MERGE_LIMIT','相关笔记过大，无法完成全库链接检查。')
    }
  }
  try {
    return linkPlan(vault,routes,drafts,inspect) as Planned
  } catch (e) {
    if (e instanceof AppError) throw e
    // Never expose absolute paths from fs errors or the CLI.
    const message=e instanceof Error && !('code' in e) && !e.message.includes(vault) ?
      e.message.slice(0,300) : '无法读取全部引用，请检查文件权限与目录。'
    throw new AppError(409,'MERGE_LINKS',message)
  }
}

function context(libraries:Libraries,lib:string,id:string,write:boolean) {
  const {vault,work}=libraries.mergeRoots(lib,write)
  if (!/^[0-9a-f-]{36}$/.test(id) || within(vault,work) || within(work,vault)) throw unsafe()
  return {vault,scope:lib,state:id,root:child(work,'merge-'+id)}
}

export function hasReduction(libraries:Libraries,lib:string,id:string) {
  return !!stat(context(libraries,lib,id,false).root)
}

function affected(links:Repair[],target:string) {
  return links.filter(({result,from})=>{
    const file=result.split(/[?#]/)[0]
    if (file===target.replace(/\.md$/i,'')) return true
    try {return decodeURIComponent(file)===path.relative(path.dirname(from),target)}
    catch {return false}
  }).map(({from,line,original,result})=>({path:from+' · 第 '+line+' 行',before:original,after:result}))
}

// All groups share a single archive. A backlink in one group can point at a
// source in another, so none may be applied or restored independently.
export function planReduction(libraries:Libraries,lib:string,rows:ManageRow[],drafts:Map<string,string>,
    routes:Map<string,Route>,confirmed?:Reduction) {
  const id=rows[0].id
  const {vault,scope,state,root}=context(libraries,lib,id,!!confirmed)
  if (stat(root)) throw interrupted()
  const {changes,changedLinks,dependencies}=scan(vault,routes,drafts)
  const versions=new Map(rows.flatMap(row=>row.sources!).map(source=>[source.path,source.version]))
  const bodies=new Map<string,string>()
  const records=changes.map(({name,before,after,kind,body})=>{
    if (routes.has(name) && versions.get(name)!==before) throw stale()
    if (body!==null) {
      if (Buffer.byteLength(body)>2*1024*1024) throw new AppError(413,'TOO_LARGE','整合稿或修复后的笔记超过 2 MiB。')
      bodies.set(name,body)
    }
    const file=fs.lstatSync(child(vault,name))
    if (!file.isFile() || file.nlink!==1) throw unsafe()
    return {name,before,after,kind,mode:file.mode & 0o777}
  })
  const plan={state,vault,scope,changes:records,changedLinks,dependencies}
  const review:string=sha(json(plan))
  if (!confirmed) {
    for (const row of rows) {
      row.draft=bodies.get(row.path)!
      row.links=affected(changedLinks,row.path)
      row.archives=row.sources!.filter(source=>source.path!==row.path).map(s=>s.path)
    }
    return {archiveId:id,review}
  }
  if (review!==confirmed.review || id!==confirmed.archiveId ||
    rows.some(row=>row.draft!==bodies.get(row.path))) throw stale()
  libraries.mergeRoots(lib,true)
  try {
    apply(root,plan,bodies,review,()=>{
      libraries.mergeRoots(lib,true)
      const written=new Map([...drafts.keys()].map(name=>[name,bodies.get(name)!]))
      if (scan(vault,routes,written).changedLinks.length) throw stale()
    })
  } catch {
    if (stat(root)) throw interrupted()
    throw new AppError(409,'MERGE_BACKUP','无法核验完整备份。原库未改动，请检查文件变化、权限和空间。')
  }
  for (const row of rows) {
    const note=libraries.read(row.noteId)
    if (note.version!==sha(row.draft)) throw interrupted()
    row.receipt={noteId:note.id,path:note.path,version:note.version}
  }
  return confirmed
}

export function recoverReduction(libraries:Libraries,lib:string,approval:Reduction,write:boolean):string[] {
  const ctx=context(libraries,lib,approval.archiveId,write)
  try {
    if (write && !approval.restore)
      throw new AppError(409,'NO_RESTORE','请先预览本次恢复范围。')
    const file=child(ctx.root,'receipt.json')
    const info=stat(file)
    if (!info?.isFile() || info.nlink!==1) throw unsafe()
    const record=read(file)
    // Bind the disk receipt to the review stored independently in SQLite.
    if (record.review!==approval.review || sha(json(record.plan))!==approval.review) throw unsafe()
    for (const {name} of record.plan.changes) {
      const file=stat(child(ctx.vault,name))
      const backup=stat(child(ctx.root,'originals/'+name))
      if (file && (!file.isFile() || file.nlink!==1) || !backup?.isFile() || backup.nlink!==1) throw unsafe()
    }
    const result=recover(ctx.root,ctx,'restore',write?approval.restore:undefined)
    if (!write) approval.restore=result.confirm
    const names=result.restore??result.restored
    if (!Array.isArray(names)) throw unsafe()
    return names
  } catch(e) {
    if (e instanceof AppError) throw e
    if (e instanceof Error && e.message.startsWith('保留后续改动'))
      throw new AppError(409,'MERGE_CHANGED',e.message.slice(0,300))
    throw new AppError(409,'RESTORE_DENIED','库外备份不可用、恢复范围变化或已恢复。请检查原件和归档后再试。')
  }
}
