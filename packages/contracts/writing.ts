import type { ModelKind, Source } from './research.ts'
import type { Overrides, PreferenceSnapshot } from './preferences.ts'

export type WritingStatus = 'draft'|'running'|'review'|'paused'|'blocked'|'ready'|'cancelled'
export type WritingStep = 'outline'|'chapter'|'review'|'done'
export type Outline = { titles:string[], sample:string }
export type Chapter = { title:string, text:string }
export type Quiz = { question:string, answer:string }
export type Evaluation = { summary:string, quiz:Quiz[] }
export type WritingSummary = {
  id:string, libraryId:string, title:string, goal:string, status:WritingStatus, step:WritingStep,
  version:number, updatedAt:number, message:string, chapterCount:number, total:number,
  calls:number, maxCalls:number, noteId?:string, retryCount?:number
}
export type Writing = WritingSummary & {
  researchId:string, researchVersion?:number, researchReviewedAt?:number, sources:Source[], selected:string[], reflection:string, overrides:Overrides,
  preferences:PreferenceSnapshot, reviewMode:'auto'|'manual', outline?:Outline, chapters:Chapter[],
  rewriting?:'ready'|'review', evaluation?:Evaluation, mastery:Record<string,'retry'|'done'>, markdown:string,
  model?:ModelKind, modelConfigId?:string, modelName?:string, tokens:number|null,
  errorCode?:string, rejected?:string, gaps:string[], duplicates:string[], checkedNotes:number,
  searchTruncated:boolean, checkLibrary:boolean, feedback:string, approved:number,
  delivery?:{path:string, version:string}, createdAt:number
}
export type WritingStart = {libraryId:string, researchId:string, researchVersion:number}
export type WritingAction = {
  version:number, action:'edit'|'start'|'approve'|'pause'|'resume'|'cancel'|'restore'|'copy'|'correct'|'revise'|'mastery'|'save',
  title?:string, goal?:string, reflection?:string, selected?:string[], overrides?:Overrides,
  checkLibrary?:boolean, feedback?:string, model?:ModelKind, modelConfigId?:string, shareWithModel?:boolean,
  maxCalls?:number, outline?:Outline, chapter?:Chapter, evaluation?:Evaluation, index?:number,
  mastery?:'retry'|'done', name?:string, folderId?:string, confirm?:boolean,
  refreshPreferences?:boolean, expectedPreferences?:PreferenceSnapshot['values']
}

export type LibraryRecords = {
  id:string, name:string, revokedAt:number|null, revision:string, rules:number, candidates:number, learning:boolean, muted:number,
  batches:number, edits:number, research:number, pending:number, drafts:number, unfinished:number, running:boolean
}
export type Cleanup = 'preferences'|'research'|'writing'|'edits'|'batches'

export function shortExcerpt(w:Pick<Writing,'model'>,sources:{text:string}[]) {
  return w.model==='local' && sources.length===1 && sources[0].text.length<=500
}

// Decode one complete object for both validation and manual recovery.
// Some models return literal line breaks inside JSON strings.
export function parseDraftJSON(raw:string):unknown {
  const text = raw.trim()
  const fenced = /^`{3}(?:json)?[ \t]*\r?\n([\s\S]*)\n`{3}$/i.exec(text)
  const normalized=(fenced?.[1] ?? text).replace(/"(?:[^"\\]|\\.)*"/g,s=>s.replace(/\r?\n|\r/g,'\\n'))
  return JSON.parse(normalized)
}

export function passageText(value:string) {
  return value.normalize('NFKC').toLowerCase().replace(/\[s\d+\]/g,'').replace(/[\s\p{P}\p{S}]/gu,'')
}

// Common facts can legitimately recur. Flag long shared phrases for review
// without modifying Markdown or blocking a valid attribution.
export function repeatedPassages(w:Pick<Writing,'outline'|'chapters'|'evaluation'>) {
  const seen=new Map<string,string>()
  const width=32
  function compare(label:string,body:string) {
    const text=passageText(body)
    // Point to the passage with the most shared text, even when the
    // opening sentence also repeats a shorter phrase from another chapter.
    const counts=new Map<string,number>()
    for (let i=0;i+width<=text.length;i++) {
      const span=text.slice(i,i+width)
      const previous=seen.get(span)
      if (previous && previous!==label) counts.set(previous,(counts.get(previous)??0)+1)
      seen.set(span,label)
    }
    return [...counts].sort((a,b)=>b[1]-a[1])[0]?.[0]
  }
  if (w.outline) compare('样稿',w.outline.sample)
  const chapters=w.chapters.map((chapter,i)=>compare('第 '+(i+1)+' 章',chapter.text))
  const summary=w.evaluation && compare('回顾',w.evaluation.summary)
  return {chapters,summary}
}
