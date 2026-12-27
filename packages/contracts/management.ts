export type ManageMode = 'import'|'update'|'merge'|'index'
export type ManageSelection = {
  noteId:string
  name?:string
  reason?:string
  editId?:string
  editVersion?:number
  group?:string
  role?:'main'|'merge'|'keep'
}
export type ManageStart = {
  libraryId:string
  mode:ManageMode
  items:ManageSelection[]
  goal?:string
  sourceLibraryId?:string
  folderId?:string
  migrate?:boolean
  reduce?:boolean
  indexId?:string
}
export type ManageInput = ManageSelection & {path:string}
export type ManageReceipt = {
  noteId:string
  path:string
  version:string
  revisionId?:string
  assets?:string[]
}
export type ManageAsset = {path:string, target?:string, status:string}
export type ManageLink = {path:string, before:string, after:string}
export type ManageRow = {
  id:string
  noteId:string
  path:string
  target:string
  status:'ready'|'skipped'|'blocked'|'writing'|'done'|'failed'|'restored'|'uncertain'
  message:string
  attempts:number
  history?:{at:number,message:string}[]
  original?:string
  draft?:string
  version?:string
  assets:ManageAsset[]
  notes?:string[]
  sources?:{noteId:string,path:string,version:string,section:string,unique:string}[]
  conflicts?:string[]
  added?:string[]
  existing?:string[]
  broken?:string[]
  links?:ManageLink[]
  archives?:string[]
  receipt?:ManageReceipt
  // Only stored on the server. Never returned over HTTP.
  internal?:unknown
}
export type ManageStatus='preview'|'reviewed'|'running'|'paused'|'partial'|'completed'|'restoring'|'restored'
export type ManageSummary={
  id:string
  libraryId:string
  mode:ManageMode
  title:string
  status:ManageStatus
  version:number
  updatedAt:number
  total:number
  done:number
  message:string
}
export type ManageTask=ManageSummary & {
  start:ManageStart
  inputs:ManageInput[]
  rows:ManageRow[]
  restorePreview?:string[]
}
export type ManageAction={
  action:'review'|'start'|'pause'|'resume'|'retry'|'restorePreview'|'restore'|'delete'
  version:number
  ids?:string[]
  confirm?:boolean
}
