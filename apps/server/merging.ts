import { randomUUID } from 'node:crypto'
import { posix as path } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import MarkdownIt from 'markdown-it'
import { AppError, type Entry, type Note } from '../../packages/contracts/index.ts'
import type { EditAsset } from '../../packages/contracts/editing.ts'
import type { ManageReceipt, ManageRow, ManageSelection, ManageStart } from '../../packages/contracts/management.ts'
import type { Libraries } from '../../packages/storage/libraries.ts'
import { hasReduction, planReduction, recoverReduction, type Reduction } from '../../packages/storage/merging.ts'
import { key, portableName } from '../../src/migration/storage.mjs'
import { rewriteReferences } from '../../src/markdown/references.mjs'
import { decodeTarget, localTargets, noteParts, resolver } from '../shared/references.ts'

type Route = {target:string, section:string, anchors:Record<string,string>}
type Approval = {
  name:string, assets:EditAsset[], raw:string, routes:[string,Route][]
  reduction?:Reduction
}
const parser=new MarkdownIt({html:true})
const invalid=(message:string)=>new AppError(422,'INVALID_MERGE',message)
const stale=()=>new AppError(409,'STALE_MERGE','来源、附件或比较内容已变化，请重新生成整合稿。')
const stem=(name:string)=>path.basename(name).replace(/\.md$/i,'')
const label=(text:string)=>text.replace(/[\r\n`*_[\]<>~#|\\^]/g,' ').replace(/\s+/g,' ').trim()
const limit=2*1024*1024

// Rebase only parsed links. An attachment reached via a relative path or a
// same-name local file must still resolve to the source's exact library ID.
function relocate(body:string,note:Note,main:Note,entries:Entry[],reduce:boolean) {
  const resolve=resolver(note.path,entries)
  const fromMain=resolver(main.path,entries)
  return rewriteReferences(body,(raw:string,{wiki}:{wiki:boolean})=>{
    if (/^(?:\/\/|[a-z][\w+.-]*:)/i.test(raw)) return raw
    let link
    try {link=decodeTarget(raw)} catch {throw invalid('请先修复链接编码。')}
    if (!link) return raw
    const source=resolve(link.name,wiki)
    if (!source) throw invalid('缺少或无法唯一定位引用，请先检查「'+note.path+'」中的 '+raw.slice(0,100))
    if (link.name && fromMain(link.name,wiki)?.id===source.id) return raw
    if (!link.name && reduce && main.id===note.id) return raw
    const suffix=raw.slice(raw.split(/[?#]/,1)[0].length)
    if (wiki) {
      if (/[#?[\]|^\\]/.test(source.path)) throw invalid('请先核对包含特殊字符的双链。')
      return '/'+source.path.replace(/\.md$/i,'')+suffix
    }
    const name=path.relative(path.dirname(main.path),source.path)
    return name.split('/').map(s=>encodeURIComponent(s).replaceAll('(','%28').replaceAll(')','%29')).join('/')+suffix
  },{preserveWikiLabels:true})
}

type Fact={source:string,text:string}
function comparable(text:string) {
  // Surface clues for a human to check. Never settle a conflict by counting
  // sources, choosing a recent date or removing one version.
  const line=text.trim().replace(/^[*+-]\s+/,'').replace(/\s+/g,'')
  const subject=line.match(/^([^：:=]{2,32})[：:=]\S+/)
  if (subject) return subject[1]
  return line.replace(/`[^`]+`|\d+(?:\.\d+)*/g,'…')
    .replace(/(?:不可|可以|允许|禁止|不能|需要|必须|无需|不要|建议|推荐|不|未)/g,'')
}

// Keep nontrivial Markdown blocks intact. Only exact, single-line, plain
// paragraphs shared by different sources can be represented by a reference.
function compose(notes:Note[],entries:Entry[],goal:string,reduce:boolean) {
  const main=notes[0]
  const sources:NonNullable<ManageRow['sources']>=[]
  const routes:[string,Route][]=[]
  const occurrences=new Map<string,string>()
  const facts=new Map<string,Fact>()
  const conflicts=new Set<string>()
  const sections=new Set<string>()
  const parts:string[]=[]
  const targets:ReturnType<typeof localTargets>=[]
  const question=label(goal)
  if (!question) throw invalid('填写要通过本组笔记回答的问题。')
  if (!reduce) parts.push('# '+question)
  for (const note of notes) {
    const primary=reduce && note.id===main.id
    const {properties,body}=noteParts(note.text)
    const rebased=relocate(body,note,main,entries,reduce)
    for (const target of localTargets(rebased)) targets.push(target)
    const tokens=parser.parse(rebased,{})
    const lines=rebased.split('\n')
    const suffix=label(stem(note.path))||'原文'
    let section=primary?'':suffix
    const headings=tokens.flatMap((token,i)=>token.type==='heading_open'?[tokens[i+1].content]:[])
    if (!primary) {
      let counter=1
      while (sections.has(key(section)) || headings.slice(1).some(h=>key(h)===key(section)))
        section=suffix+' '+(++counter)
      sections.add(key(section))
    }
    for (const title of headings) sections.add(key(title))
    const anchors:Record<string,string>=Object.create(null)
    let title='',duplicate=0
    const excerpts:string[]=[]
    for (const [index,token] of tokens.entries()) {
      if (!token.map || token.level!==0) continue
      const [first,end]=token.map
      if (token.type==='fence') {
        const closing=lines[end-1]?.trim()??''
        if (end-first<2 || !closing.startsWith(token.markup) || closing.split(token.markup[0]).join(''))
          throw invalid('请先闭合「'+note.path+'」中的代码围栏，防止后文变成代码。')
      }
      if (token.type==='html_block' && token.content.trimStart().startsWith('<!--') && !token.content.includes('-->'))
        throw invalid('请先闭合「'+note.path+'」中的注释。')
      if (token.type==='heading_open' && index===0 && !primary) {
        const heading=tokens[index+1].content
        // Preserve headings with markup and links verbatim. A plain title
        // becomes a source section with a redirect for old heading links.
        if (heading && !/[\[\]<>`*_^#\\|~]/.test(heading)) {
          title=heading.trim()
          if (title!==section) anchors[title]=section
          for (let i=first;i<end;i++) lines[i]=''
        }
      }
      if (token.type!=='paragraph_open') continue
      const text=tokens[index+1].content.trim()
      if (!text) continue
      const plain=end===first+1 && /^[\p{L}\p{N} 。，！、,.；：？!?()（）:=-]+$/u.test(text)
      const previous=plain?occurrences.get(text):undefined
      if (previous && previous!==note.path) {
        duplicate++
        lines[first]='> 此段与「'+label(previous)+'」相同，见该来源。'
        continue
      }
      if (plain) occurrences.set(text,note.path)
      if (excerpts.length<3) excerpts.push(text.slice(0,80))
      const subject=comparable(text)
      const fact=facts.get(subject)
      if (subject.length>1 && fact && fact.source!==note.path && fact.text!==text && conflicts.size<40)
        conflicts.add('「'+fact.source+'」'+fact.text.slice(0,130)+' ↔ 「'+note.path+'」'+text.slice(0,130))
      if (!fact) facts.set(subject,{source:note.path,text})
    }
    const prefix=primary?note.text.slice(0,note.text.length-body.length):''
    const content=lines.join('\n')
    if (primary) {
      parts.push(prefix+content,'> 整合问题　'+question)
    } else {
      let heading='## '+section+'\n\n> 来源　'+label(note.path)
      if (title && title!==section) heading+='　原题「'+title+'」'
      if (properties) {
        const width=(properties.match(/~+/g)??[]).reduce((n,s)=>Math.max(n,s.length+1),3)
        const fence='~'.repeat(width)
        heading+='\n\n'+fence+'yaml\n'+properties+'\n'+fence
      }
      parts.push(heading,content)
    }
    routes.push([note.path,{target:main.path,section,anchors}])
    sources.push({noteId:note.id,path:note.path,version:note.version,section:section||'主笔记原位',
      unique:(excerpts.join(' · ')||'原结构与非重复内容按原顺序保留')+(duplicate?'。标出相同段落 '+duplicate+' 处':'')})
  }
  const draft=parts.join('\n\n')
  if (Buffer.byteLength(draft)>limit) throw invalid('本组整合稿超过 2 MiB，请缩小每组范围。')
  // Reference definitions are document-wide. Combining two otherwise
  // valid notes can redirect the second image to the first note's file.
  if (!isDeepStrictEqual(localTargets(draft),targets))
    throw invalid('整合后链接或附件指向发生变化，请检查各篇是否重复使用了同名引用定义。')
  return {draft,sources,routes,conflicts:[...conflicts]}
}

function checkMain(start:ManageStart,group:ManageSelection[]) {
  const mains=group.filter(item=>item.role==='main')
  if (group.length<2 || mains.length>1 || start.reduce && mains.length!==1)
    throw invalid('每组应有一篇主笔记和至少一篇合并来源。')
  const main=mains[0]??group[0]
  if (start.reduce && group.some(item=>item!==main && item.role!=='merge'))
    throw invalid('减少篇数前请逐项确认要合并归档的笔记。')
  return main
}

export function previewMerge(libraries:Libraries,start:ManageStart):ManageRow[] {
  if (start.mode!=='merge' || !start.goal?.trim() || start.folderId || start.sourceLibraryId &&
      start.sourceLibraryId!==start.libraryId) throw invalid('请填写本次整合问题，来源与主笔记需在同一个库中。')
  const groups=new Map<string,ManageSelection[]>()
  const entries=libraries.entries(start.libraryId)
  const paths=new Map(entries.filter(e=>e.kind==='note').map(e=>[e.id,e.path]))
  const names=new Set(entries.map(entry=>key(entry.path)))
  const rows:ManageRow[]=[]
  const selected=new Set<string>()
  for (const item of start.items) {
    const name=paths.get(item.noteId)
    if (!name || selected.has(item.noteId)) throw invalid('来源缺失、跨库或重复选择，请检查原始清单。')
    selected.add(item.noteId)
    if (item.role==='keep' || item.reason?.trim()) {
      rows.push({id:randomUUID(),noteId:item.noteId,path:name,target:name,status:'skipped',assets:[],attempts:0,
        message:item.reason?.trim()||'独立保留，不合并、不归档。'})
      continue
    }
    const group=item.group?.trim()||'整合'
    if (!groups.has(group)) groups.set(group,[])
    groups.get(group)!.push(item)
  }
  for (const [group,items] of groups) {
    const first=checkMain(start,items)
    const source=paths.get(first.noteId)!
    const row:ManageRow={id:randomUUID(),noteId:first.noteId,path:source,target:source,status:'ready',
      message:'请逐项核对独有内容和可能的分歧。',attempts:0,assets:[],notes:['分组　'+group,'整合问题　'+start.goal]}
    rows.push(row)
    try {
      const name=(first.name?.trim().replace(/\.md$/i,'')||stem(source).slice(0,60)+' · 整合').normalize('NFC')
      if (!start.reduce) {
        if (name.length>120 || name.startsWith('.') || name!==name.trim() || !portableName(name) ||
            Buffer.byteLength(name+'.md')>255) throw invalid('请为整合稿指定有效的文件名。')
        row.target=path.join(path.dirname(source),name+'.md')
      }
      let size=0
      const notes=[first,...items.filter(item=>item!==first)].map(item=>{
        const note=libraries.read(item.noteId)
        size+=Buffer.byteLength(note.text)
        if (size>2*limit) throw invalid('合并来源过大，请缩小本组范围。')
        return note
      })
      const {draft,sources,routes,conflicts}=compose(notes,entries,start.goal,!!start.reduce)
      row.draft=draft
      row.original=notes[0].text
      row.version=notes[0].version
      row.sources=sources
      row.conflicts=conflicts
      row.notes!.push('按原文段落对照。数字、命令和措辞差异仅作线索，语义需逐项核对。')
      const assets=libraries.editAssets(first.noteId,draft)
      row.assets=assets.filter(a=>a.kind==='asset').map(a=>({path:a.path??a.target,status:a.status}))
      if (assets.some(a=>a.status!=='verified')) throw invalid('请先核对无法定位的附件、链接或同名来源。')
      if (!start.reduce && names.has(key(row.target))) throw invalid('已有同名目标，请更换整合稿名称。')
      names.add(key(row.target))
      row.internal={name,assets,raw:draft,routes} satisfies Approval
    } catch (e) {
      row.status='blocked'
      row.message=e instanceof AppError?e.message:'无法检查原文中的链接，请先核对笔记格式和目标。'
    }
  }
  return rows.sort((a,b)=>Number(a.status==='skipped')-Number(b.status==='skipped'))
}

function recheck(libraries:Libraries,start:ManageStart,row:ManageRow):Approval {
  const approval=row.internal as Approval
  if (!approval || !row.sources?.length || row.status==='blocked' || row.status==='skipped') throw stale()
  for (const source of row.sources) {
    const entry=libraries.scopedEntry(start.libraryId,source.noteId)
    if (entry.kind!=='note' || entry.path!==source.path || libraries.read(entry.id).version!==source.version) throw stale()
  }
  if (!isDeepStrictEqual(libraries.editAssets(row.noteId,approval.raw),approval.assets)) throw stale()
  return approval
}

export function applyMerge(libraries:Libraries,start:ManageStart,row:ManageRow):ManageReceipt {
  if (start.mode!=='merge' || start.reduce) throw invalid('减少篇数需要单独审阅和确认。')
  const a=recheck(libraries,start,row)
  if (row.draft!==a.raw || row.target!==path.join(path.dirname(row.path),a.name+'.md')) throw stale()
  const note=libraries.copyEdit(row.noteId,a.name,a.raw,a.assets,row.sources)
  return {noteId:note.id,path:note.path,version:note.version}
}

function groups(start:ManageStart,rows:ManageRow[]) {
  const active=rows.filter(row=>row.status!=='skipped')
  if (start.mode!=='merge' || !start.reduce || !active.length) throw invalid('请先明确选择减少篇数。')
  const expected=start.items.filter(i=>!i.reason?.trim() && i.role!=='keep').map(i=>i.noteId).sort()
  const chosen=active.flatMap(row=>row.sources?.map(s=>s.noteId)??[]).sort()
  if (!isDeepStrictEqual(expected,chosen)) throw stale()
  return active
}

function reduction(libraries:Libraries,start:ManageStart,rows:ManageRow[],write:boolean) {
  const active=groups(start,rows)
  const plans=active.map(row=>recheck(libraries,start,row))
  if (!write && active.some((row,i)=>row.draft!==plans[i].raw)) throw stale()
  const confirmed=plans[0].reduction
  if (write && (!confirmed || plans.some(p=>p.reduction?.review!==confirmed.review))) throw stale()
  const drafts=new Map(active.map((row,i)=>[row.path,plans[i].raw]))
  const routes=new Map(plans.flatMap(plan=>plan.routes))
  const review=planReduction(libraries,start.libraryId,active,drafts,routes,write?confirmed:undefined)
  if (!write) for (const plan of plans) plan.reduction=review
}

export function reviewMerge(libraries:Libraries,start:ManageStart,rows:ManageRow[]) {
  reduction(libraries,start,rows,false)
}
export function applyReduction(libraries:Libraries,start:ManageStart,rows:ManageRow[]) {
  reduction(libraries,start,rows,true)
}
function recovery(start:ManageStart,rows:ManageRow[]) {
  const approved=(groups(start,rows)[0].internal as Approval)?.reduction
  if (!approved) throw invalid('本次任务没有待恢复的归档。')
  return approved
}
export function hasArchive(libraries:Libraries,start:ManageStart,rows:ManageRow[]):boolean {
  if (start.mode!=='merge' || !start.reduce) return false
  const approval=rows.find(row=>row.status!=='skipped')?.internal as Approval|undefined
  return !!approval?.reduction && hasReduction(libraries,start.libraryId,approval.reduction.archiveId)
}
export function previewRestore(libraries:Libraries,start:ManageStart,rows:ManageRow[]) {
  return recoverReduction(libraries,start.libraryId,recovery(start,rows),false)
}
export function restoreMerge(libraries:Libraries,start:ManageStart,rows:ManageRow[]) {
  recoverReduction(libraries,start.libraryId,recovery(start,rows),true)
  for (const row of groups(start,rows)) {
    const note=libraries.read(row.noteId)
    if (note.version!==row.version) throw stale()
    row.receipt={noteId:note.id,path:note.path,version:note.version}
  }
}
