import { createHash } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import { AppError } from '../../packages/contracts/index.ts'
import type { Entry } from '../../packages/contracts/index.ts'
import type { Excerpt, Material, Scope } from '../../packages/contracts/research.ts'
import type { Libraries } from '../../packages/storage/libraries.ts'

type Result = { excerpts: Excerpt[], gaps: string[] }
type Pages = { pages: string[], total: number, gaps: string[] }
const invalid = (message: string) => new AppError(422, 'INVALID_MATERIAL', message)
const invalidScope = () => new AppError(422, 'INVALID_SCOPE', '请明确选择本库的笔记、目录或整个知识库。')
const bytesLimit = 3 * 1024 * 1024
const chunkLimit = 1500

function plainText(bytes: Buffer) {
  const text = bytes.toString('utf8')
  if (!Buffer.from(text).equals(bytes) || /[\x00-\x08\x0b\x0e-\x1f]/.test(text)) {
    throw invalid('只支持 UTF-8 纯文本或 Markdown。')
  }
  if (!text.trim()) throw invalid('材料为空，请提供有正文的文件。')
  return text
}

export function validateMaterial(input: unknown): Material {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 3)
    throw invalid('请粘贴文字或上传 Markdown、TXT、PDF 文件。')
  const item = input as Record<string,unknown>
  if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 160 ||
      /[\x00-\x1f/\\]/.test(item.name) || Buffer.from(item.name).toString() !== item.name)
    throw invalid('请使用不含路径的材料名称。')
  const name = item.name.trim()
  if (item.kind === 'text' && typeof item.text === 'string') {
    if (item.text.length > 100000) throw new AppError(413, 'TOO_LARGE', '粘贴文字最多 10 万个字符。')
    if (plainText(Buffer.from(item.text)) !== item.text) throw invalid('粘贴文字含无效字符。')
    return {kind:'text', name, text:item.text}
  }
  if (item.kind !== 'file' || typeof item.base64 !== 'string' || !/\.(?:md|txt|pdf)$/i.test(name))
    throw invalid('文件只支持 .md、.txt 和 .pdf。')
  if (item.base64.length > 4 * Math.ceil(bytesLimit / 3))
    throw new AppError(413, 'TOO_LARGE', '每份文件最多 3 MiB，请分段提供。')
  const data = Buffer.from(item.base64, 'base64')
  if (!data.length || data.toString('base64') !== item.base64) throw invalid('文件内容为空或编码不正确。')
  const pdf = data.subarray(0,5).equals(Buffer.from('%PDF-'))
  if (pdf !== /\.pdf$/i.test(name)) throw invalid('文件类型与扩展名不符。')
  if (!pdf) plainText(data)
  return {kind:'file', name, base64:item.base64}
}

export function validateScope(input: unknown): Scope {
  if (!input || typeof input !== 'object') throw invalidScope()
  const data = input as Record<string,unknown>
  const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
  const count = Object.keys(data).length
  if (count === 1 && data.kind === 'library') return {kind:'library'}
  if (count === 2 && data.kind === 'folder' && validId(data.id)) return {kind:'folder', id:data.id}
  if (count === 2 && data.kind === 'notes' && Array.isArray(data.ids) &&
      data.ids.length >= 1 && data.ids.length <= 10 && data.ids.every(validId)) {
    return {kind:'notes', ids:[...new Set(data.ids)]}
  }
  throw invalidScope()
}

async function readPdf(data: Buffer, signal: AbortSignal): Promise<Pages> {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./pdf-worker.ts',import.meta.url), {
    workerData:Uint8Array.from(data), execArgv:[], env:{}, stdout:true, stderr:true,
    resourceLimits:{maxOldGenerationSizeMb:128, maxYoungGenerationSizeMb:24}
  })
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)])
  try {
    return await new Promise<Pages>((resolve,reject)=>{
      const fail = () => reject(invalid('PDF 解析失败，请缩小文件或粘贴正文。'))
      const stop = () => reject(signal.aborted ? signal.reason : new AppError(408,'PDF_TIMEOUT','PDF 解析超时，请分段提供。'))
      deadline.addEventListener('abort', stop, {once:true})
      worker.once('message',data=>{
        worker.removeListener('exit',fail)
        resolve(data)
      })
      worker.once('error',fail)
      worker.once('exit',fail)
      worker.once('exit',()=>deadline.removeEventListener('abort',stop))
    })
  } finally {await worker.terminate()}
}

// Match the CLI's normalized overlapping Chinese bigrams. Expansion is explicit:
// searching "心跳 保活" recalls either word without inventing implicit synonyms.
export function termsFor(goal: string) {
  const terms = new Set<string>()
  for (const word of goal.normalize('NFKC').toLowerCase().match(/[\u3400-\u9fff]+|[a-z0-9_]+/g) ?? []) {
    if (word.length === 1 || /^[a-z0-9_]/.test(word)) terms.add(word)
    else for (let i=0;i+1<word.length && terms.size<80;i++) terms.add(word.slice(i,i+2))
    if (terms.size >= 80) break
  }
  return [...terms]
}

export function score(text: string, terms: string[]) {
  const content = text.normalize('NFKC').toLowerCase()
  return terms.reduce((n,term)=>n+Number(content.includes(term)),0)
}

type Ranked = {match:number, excerpt:Excerpt}
function keep(top:Ranked[], row:Ranked, limit:number) {
  if (top.length === limit && top[limit-1].match >= row.match) return
  top.push(row)
  top.sort((a,b)=>b.match-a.match)
  if (top.length > limit) top.pop()
}

// Keep excerpts inside their section/page and carry the original line number.
// Long paragraphs are split rather than losing a matching passage near the end.
function collect(top:Ranked[], source:Omit<Excerpt,'text'|'location'>, content:string, terms:string[],
    limit:number, required:boolean, prefix='') {
  const lines = content.replace(/^\uFEFF/,'').split(/\r\n?|\n/)
  const markdown = source.noteId || /\.md$/i.test(source.title)
  const front = markdown && lines[0] === '---' ? lines.indexOf('---',1) : -1
  const titleMatch = score(source.title.split('/').pop()!.replace(/\.\w+$/,''), terms)
  let start = 0, last = 0, body = '', heading = '', headingMatch = 0, headingLine = 0
  const emit = ()=>{
    const text = body.trim()
    body = ''
    if (!text) return
    const match = titleMatch + 2*headingMatch + 3*score(text,terms)
    if (!required && !match) return
    const position = start === last ? `第 ${start} 行` : `第 ${start}–${last} 行`
    const location = [prefix,heading,position].filter(Boolean).join(' · ')
    keep(top,{match,excerpt:{ ...source, text, location }},limit)
  }
  for (let i=front+1;i<lines.length;i++) {
    let line = lines[i]
    if (!line.trim()) {emit(); continue}
    const section = /^ {0,3}#{1,6}\s+(.+)/.exec(line)
    if (section) {
      emit()
      heading = section[1].trim().slice(0,100)
      headingMatch = score(heading,terms)
      headingLine = i+1
      continue
    }
    if (body && body.length + 1 + line.length > chunkLimit) emit()
    while (line.length > chunkLimit) {
      const end = /[\uD800-\uDBFF]/.test(line[chunkLimit-1]) ? chunkLimit-1 : chunkLimit
      start = last = i+1
      body = line.slice(0,end)
      emit()
      line = line.slice(end)
    }
    if (!body) start = i+1
    last = i+1
    body += (body ? '\n' : '') + line
  }
  emit()
  // Heading-only notes can be found by title; ordinary matches should quote
  // the supporting paragraph, not spend a source slot on the heading.
  if (!top.length && headingLine && (required || headingMatch || titleMatch)) {
    body = lines[headingLine-1].slice(0,chunkLimit)
    start = last = headingLine
    emit()
  }
}

export async function extractMaterial(input:Material,goal:string,signal:AbortSignal,readingOrder=false): Promise<Result> {
  signal.throwIfAborted()
  const material = validateMaterial(input)
  const data = material.kind==='file' ? Buffer.from(material.base64,'base64') : Buffer.from(material.text)
  const source = {title:material.name, version:createHash('sha256').update(data).digest('hex')}
  // Equal scores retain document order when the user just wants to take notes.
  const terms = readingOrder ? [] : termsFor(goal)
  const limit = readingOrder ? 80 : 5
  const top:Ranked[] = []
  let gaps:string[] = []
  if (material.kind==='file' && /\.pdf$/i.test(material.name)) {
    const {pages,total,gaps:missing} = await readPdf(data,signal)
    gaps = missing.map(reason=>material.name+' · '+reason)
    pages.forEach((text,i)=>collect(top,source,text,terms,limit+1,true,`第 ${i+1} 页（共 ${total} 页）`))
  } else collect(top,source,plainText(data),terms,limit+1,true)
  if (top.length>limit) {
    top.pop()
    gaps.push(readingOrder ? '已按原文顺序列出前 80 个片段，后续内容尚未覆盖。可以分段导入。'
      : '仅列出相关度最高的 5 个片段，未覆盖全文。')
  }
  if (!top.length && !gaps.length) gaps.push(material.name+' 中未找到可引用的正文。')
  return {excerpts:top.map(row=>row.excerpt), gaps}
}

export async function localEvidence(libraries:Libraries,libraryId:string,input:Scope,
    goal:string,signal:AbortSignal): Promise<Result> {
  signal.throwIfAborted()
  const scope = validateScope(input)
  const required = scope.kind === 'notes'
  // Validate the entire ID set before the first body read. A failed scope must
  // never fall back to the whole library, even if all selected files vanished.
  const files:Entry[] = required
    ? scope.ids.map(id=>{
        const item = libraries.scopedEntry(libraryId,id)
        if (item.kind !== 'note') throw invalidScope()
        return item
      })
    : libraries.entries(libraryId,scope.kind==='folder'?scope.id:undefined).filter(e=>e.kind==='note')
  const terms = termsFor(goal)
  const selected:Ranked[] = [], more:Ranked[] = [], gaps:string[] = []
  let bytes = 0
  for (let i=0;i<files.length;i++) {
    if (i%8 === 0) await setImmediate()
    signal.throwIfAborted()
    if (!required && (i >= 2000 || bytes >= 64*1024*1024)) {
      gaps.push('本次检索达到 2000 篇或 64 MiB 上限，请缩小到具体目录。')
      break
    }
    const entry = files[i]
    try {
      const note = libraries.read(entry.id)
      bytes += Buffer.byteLength(note.text)
      const rows:Ranked[] = []
      collect(rows,{title:entry.path,version:note.version,noteId:note.id},note.text,terms,5,required)
      const [best,...rest] = rows
      if (best) keep(selected,best,10)
      else if (required) gaps.push(entry.path+' 中未找到可引用的正文。')
      for (const row of rest) keep(more,row,10)
    } catch (error) {
      if (!(error instanceof AppError) || ![413,422].includes(error.statusCode)) throw error
      if (gaps.length < 10) gaps.push(entry.path+' 无法读取。'+error.message)
    }
  }
  if (!selected.length && !gaps.length) gaps.push('在授权范围内未找到匹配的笔记，请调整问题或选择具体文件。')
  return {excerpts:[...selected,...more].slice(0,10).map(row=>row.excerpt),gaps}
}
