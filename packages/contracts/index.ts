export const api = '/api/v1'
export const protocol = 1

export type Library = {
  id: string
  name: string
  kind: 'managed' | 'connected'
  sample?:boolean
  writable: boolean
}
export type Entry = {
  id: string
  libraryId: string
  path: string
  kind: 'folder' | 'note' | 'asset'
}
export type Note = Entry & {text: string, version: string}
export type Revision = {id: string, version: string, createdAt: number}
export type Recent = {libraryId:string, noteId:string|null}
export type Job = {
  id: string
  libraryId: string
  kind: 'demo'
  status: 'queued' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed'
  step: number
  total: number
  message: string
  version: number
  createdAt: number
  updatedAt: number
}
export type JobEvent = {seq: number, job: Job}
export type JobAction = 'pause' | 'resume' | 'cancel'
export type Capabilities = {
  protocol: number
  instance: string
  unavailableMounts?: number
  mounts: {id: string, name: string}[]
  desktop: boolean
}
export class AppError extends Error {
  readonly statusCode: number
  readonly code: string
  constructor(statusCode: number, code: string, message: string) {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}
