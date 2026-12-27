import type { ModelKind, Source } from './research.ts'
import type { Choices, Overrides, PreferenceSnapshot } from './preferences.ts'

export type EditMode = 'organize' | 'update' | 'beautify'
export type EditRange = {from:number, to:number}
export type EditAsset = {
  target:string, kind:'note'|'asset', status:'verified'|'missing'|'ambiguous'|'unsupported',
  id?:string, version?:string, path?:string
}
export type EditBlock = EditRange & {id:number, line:number, text:string, locked?:string}
export type EditUpdate = {
  id:number, status:'change'|'keep'|'uncertain', before:string, after:string, reason:string,
  sourceIds:string[], version:string, enabled:boolean
}
export type FormatOptions = {headings:boolean, lists:boolean, tables:boolean, callouts:boolean}
export type EditPlan = {order?:number[], updates?:EditUpdate[], format?:FormatOptions}
export type EditAnalysis = {blocks:EditBlock[], warnings:string[], checks:string[], plan:EditPlan}
export type EditStatus = 'preview'|'running'|'blocked'|'saved'|'restored'|'cancelled'
export type EditSummary = {
  id:string, libraryId:string, noteId:string, path:string, mode:EditMode, status:EditStatus,
  message:string, version:number, updatedAt:number, calls:number
}
export type EditTask = EditSummary & EditAnalysis & {
  original:string, draft:string, noteVersion:string, range:EditRange, instruction:string,
  assets:EditAsset[], sources:Source[], preferences:PreferenceSnapshot, overrides:Overrides,
  researchId?:string, researchVersion?:number, model?:ModelKind, modelName?:string,
  tokens?:number, errorCode?:string, advice?:string,
  receipt?:{noteId:string, path:string, version:string, revisionId?:string, restoredVersion?:string}
}
export type EditStart = {
  noteId:string, noteVersion:string, mode:EditMode, range:EditRange, instruction?:string
}
export type EditAction = {
  action:'revise'|'evidence'|'generate'|'stop'|'cancel'|'save'|'copy'|'restore'|'delete',
  version:number, plan?:EditPlan, instruction?:string, overrides?:Overrides,
  researchId?:string, researchVersion?:number, sourceIds?:string[], model?:ModelKind, modelConfigId?:string,
  shareWithModel?:boolean, expectedPreferences?:Choices, confirm?:boolean, name?:string
}
