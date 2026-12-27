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
