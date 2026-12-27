import {randomUUID} from 'node:crypto'
import {posix} from 'node:path'
import type {Entry} from '../../packages/contracts/index.ts'
import {AppError} from '../../packages/contracts/index.ts'
import type {ManageInput,ManageRow,ManageStart} from '../../packages/contracts/management.ts'
import type {Libraries} from '../../packages/storage/libraries.ts'
import {maskComments} from '../../src/markdown/references.mjs'
import {localTargets,noteParts,referenceParser,resolver} from '../shared/references.ts'

// Ignore examples and commented-out destinations. The same name resolver
// powers the reader, including the ambiguous short-name case.
function destinations(body:string,resolve:ReturnType<typeof resolver>) {
  const text=noteParts(body).body
  const skip=new Set<number>()
  for (const token of referenceParser().parse(text,{})) {
    if (token.map && ['fence','code_block'].includes(token.type))
      for (let n=token.map[0];n<token.map[1];n++) skip.add(n)
  }
  const visible=maskComments(text.split(/\r\n?|\n/),skip).join('\n')
  const ids=new Set<string>(),broken=new Set<string>()
  for (const ref of localTargets(visible)) {
    const entry=resolve(ref.name,ref.wiki)
    if (entry?.kind==='note') ids.add(entry.id)
    else if (!entry || entry.kind==='folder') broken.add(ref.target)
  }
  return {ids,broken:[...broken]}
}

function link(from:string,to:string) {
  const path=posix.relative(posix.dirname(from),to).split('/').map(piece=>
    encodeURIComponent(piece).replaceAll('(','%28').replaceAll(')','%29')).join('/')
  const title=posix.basename(to).replace(/\.md$/i,'').replace(/[\\[\]*_\x60<>~!&]/g,'\\$&')
  return '- ['+title+']('+path+')'
}

export function previewCatalog(libraries:Libraries,start:ManageStart,inputs:ManageInput[],entries:Entry[]):ManageRow {
  const page=libraries.read(start.indexId!)
  if (page.libraryId!==start.libraryId) throw new AppError(403,'WRONG_LIBRARY','目录页必须位于当前库。')
  const resolve=resolver(page.path,entries)
  const {ids,broken}=destinations(page.text,resolve)
  const selected=inputs.filter(i=>!i.reason && i.noteId!==page.id)
  const added=selected.filter(i=>!ids.has(i.noteId))
  const existing=selected.filter(i=>ids.has(i.noteId)).map(i=>i.path)
  const eol=page.text.match(/\r\n?|\n/)?.[0]??'\n'
  const gap=!page.text?'':page.text.endsWith(eol+eol)?'':page.text.endsWith(eol)?eol:eol+eol
  const draft=added.length?page.text+gap+added.map(i=>link(page.path,i.path)).join(eol)+eol:page.text
  const check=destinations(draft,resolve)
  const valid=selected.every(i=>check.ids.has(i.noteId))
  const assets=libraries.editAssets(page.id,draft)
  return {
    id:randomUUID(),noteId:page.id,path:page.path,target:page.path,version:page.version,
    original:page.text,draft,added:added.map(i=>i.path),existing,broken,
    attempts:0,status:!valid?'blocked':added.length?'ready':'skipped',
    message:!valid?'链接预览未指向选定的笔记。请检查文件名、重名和未闭合的代码块。':
      added.length?'将追加 '+added.length+' 个链接，保留已有目录和失效链接。':'没有需要追加的链接。',
    assets:assets.filter(a=>a.kind==='asset').map(a=>({path:a.target,status:a.status==='verified'?'已定位':'需核对'})),
    internal:assets
  }
}

export function saveCatalog(libraries:Libraries,start:ManageStart,row:ManageRow) {
  const page=libraries.read(row.noteId)
  if (start.indexId!==page.id || start.libraryId!==page.libraryId || row.version!==page.version)
    throw new AppError(409,'INDEX_CHANGED','目录页已变化，请重新预览。')
  const resolve=resolver(page.path,libraries.entries(start.libraryId))
  const {ids}=destinations(row.draft!,resolve)
  if (start.items.some(i=>!i.reason && i.noteId!==page.id && !ids.has(i.noteId)))
    throw new AppError(409,'INDEX_CHANGED','收录的笔记已移动或链接失效，请重新预览。')
  const {note,revisionId}=libraries.saveEdit(page.id,page.version,row.draft!,row.internal as ReturnType<Libraries['editAssets']>)
  return {noteId:note.id,path:note.path,version:note.version,revisionId}
}
