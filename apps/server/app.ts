import Fastify from 'fastify'
import type { FastifyRequest } from 'fastify'
import { lstatSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { api, AppError } from '../../packages/contracts/index.ts'
import type { Activity } from '../../packages/contracts/activity.ts'
import type { JobAction } from '../../packages/contracts/index.ts'
import { Libraries } from '../../packages/storage/libraries.ts'
import { body, checkKey, field, hash, invalid, registerAccess, type MountOptions } from './access.ts'
import { openDatabase } from './database.ts'
import { registerPreferences } from './preferences.ts'
import { registerManagement } from './management.ts'
import { registerEditing } from './editing.ts'
import { registerWriting } from './writing.ts'
import { Jobs } from './jobs.ts'
import { registerResearch, type ResearchOptions } from './research-api.ts'

type Options = MountOptions & ResearchOptions & {dataDir: string, bind?: '127.0.0.1'|'0.0.0.0', port?: number, stepMs?: number}
type Item = {Params: {id: string}}
const mime = new Map([['.js','text/javascript'], ['.css','text/css'], ['.html','text/html'], ['.svg','image/svg+xml']])
const conflict = () => new AppError(409, 'KEY_CONFLICT', '请求编号已用于其他操作。')

export async function startApp(options: Options) {
  const app = Fastify({bodyLimit: 6 * 1024 * 1024, requestTimeout: 15_000, forceCloseConnections: true})
  const {db, dataDir, instance} = openDatabase(options.dataDir)
  const jobs = new Jobs(db, options.stepMs)
  const streams = new Set<() => void>()
  app.addHook('preClose', async () => { for (const stop of streams) stop() })
  app.addHook('onClose', async () => {
    jobs.close()
    db.close()
  })
  try {
    const libraries = new Libraries(db, dataDir, options.server ? (options.mounts ?? []) : undefined)
    const {launch, resolveMount, authenticated} = registerAccess(app, instance, options, db)
    const {tasks:research,profiles,tools} = registerResearch(app,db,libraries,options)
    const preferences = registerPreferences(app,db,libraries)
    const writing = registerWriting(app,db,libraries,preferences,research,profiles,tools)
    const editing=registerEditing(app,db,libraries,preferences,research,profiles,tools)
    registerManagement(app,db,libraries,editing)
    app.setErrorHandler((error, _req, res) => {
      if (error instanceof AppError) {
        return res.code(error.statusCode).send({code: error.code, message: error.message})
      }
      if (error instanceof Error && 'statusCode' in error && Number(error.statusCode) < 500)
        return res.code(400).send({code: 'BAD_REQUEST', message: '请求格式或大小不受支持。'})
      return res.code(500).send({code: 'INTERNAL', message: '操作没有完成，请核对目录权限、磁盘空间和文件状态。'})
    })

    const web = resolve(import.meta.dirname, '../web/dist')
    app.get('/', (_req, res) => res.type('text/html; charset=utf-8').send(readFileSync(join(web, 'index.html'))))
    app.get<{Params:{name:string}}>('/assets/:name', (req, res) => {
      const name = req.params.name
      const type = mime.get(extname(name))
      const file = join(web, 'assets', name)
      if (!type || !/^[\w.-]+$/.test(name) || !lstatSync(file, {throwIfNoEntry:false})?.isFile())
        return res.code(404).send()
      return res.type(type).send(readFileSync(file))
    })

    function requestKey(req: FastifyRequest, job = false) {
      const key = field(req.headers['idempotency-key'])
      checkKey(db,key,job?'job_requests':'requests')
      return key
    }
    // No note content in the request ledger. Replays reauthorize the resource.
    function once<T extends {id: string}>(req: FastifyRequest, run: () => T, lookup: (id:string) => T) {
      const key = requestKey(req)
      const fingerprint = hash(JSON.stringify([req.method, req.url, req.headers['if-match'], req.body]))
      const prior = db.prepare('SELECT * FROM requests WHERE key=?').get(key)
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw conflict()
        return lookup(String(prior.resource))
      }
      const result = run()
      db.prepare('INSERT INTO requests VALUES (?,?,?)').run(key, fingerprint, result.id)
      return result
    }
    function listLibraries() {
      const samples=new Set(db.prepare('SELECT libraryId FROM writing_examples').all().map(row=>row.libraryId))
      return libraries.list().map(lib=>samples.has(lib.id)?{...lib,sample:true}:lib)
    }
    function library(id: string) {
      const selected = listLibraries().find(item => item.id === id)
      if (!selected) throw new AppError(404, 'NOT_FOUND', '找不到这个知识库。')
      return selected
    }

    app.get(api + '/libraries', listLibraries)
    // Poll only summaries. Review and approval always use the original versioned APIs.
    app.get<Item>(api + '/libraries/:id/activity', req => {
      const id = req.params.id
      libraries.mergeRoots(id)
      return db.prepare(`SELECT kind,summary FROM (
        SELECT 'writing' kind, summary FROM writing WHERE libraryId=?
        UNION ALL SELECT 'research', summary FROM research WHERE libraryId=?
        UNION ALL SELECT 'editing', summary FROM edits WHERE libraryId=?
        UNION ALL SELECT 'management', m.summary FROM management m JOIN libraries l ON l.id=m.sourceId
          WHERE m.libraryId=? AND l.revokedAt IS NULL
      ) ORDER BY json_extract(summary,'$.updatedAt') DESC, json_extract(summary,'$.id') LIMIT 60`)
        .all(id,id,id,id).map(row=>({kind:row.kind,item:JSON.parse(String(row.summary))} as Activity))
    })
    app.get(api + '/recent', () => db.prepare(`SELECT libraryId, noteId FROM last_opened r
      JOIN libraries l ON l.id=r.libraryId WHERE l.revokedAt IS NULL ORDER BY r.rowid DESC`).all())
    app.post(api + '/recent', req => {
      const data = body(req, ['libraryId'], ['noteId'])
      const id = library(field(data.libraryId)).id
      if (data.noteId !== undefined && !db.prepare(
        "SELECT 1 FROM entries WHERE libraryId=? AND id=? AND kind='note'"
      ).get(id, field(data.noteId))) throw invalid()
      const noteId = typeof data.noteId === 'string' ? data.noteId : null
      db.prepare('INSERT OR REPLACE INTO last_opened VALUES (?, ?)').run(id, noteId)
      return {ok:true}
    })
    app.post<Item>(api + '/libraries/:id/access', req => {
      const {id} = req.params
      const {access,revision} = body(req, ['access'], ['revision'])
      return once<{id:string}>(req, () => {
        if (access === 'write' || access === 'read') return libraries.setWritable(id, access === 'write')
        if (access !== 'disconnect') throw invalid()
        if (jobs.list(id).some(j => ['paused','queued','running'].includes(j.status)) ||
            research.list(id).some(item=>item.status==='running') || writing.list(id).some(item=>item.status==='running'))
          throw new AppError(409, 'LIVE_JOBS', '还有未结束的任务，请先等待完成或取消任务。')
        const impact=writing.impact(id)
        if (impact.running) throw new AppError(409, 'LIVE_JOBS', '笔记工作台仍在生成建议，请先等待或停止。')
        if ((revision!==undefined || impact.batches || impact.edits || impact.pending || impact.drafts || impact.rules || impact.candidates || impact.learning || impact.muted) && revision!==impact.revision)
          throw new AppError(409,'STALE_RECORDS','断开前请重新查看待续任务和本库写法。')
        libraries.disconnect(id)
        return {id}
      }, () => access === 'disconnect' ? {id} : library(id))
    })
    app.post(api + '/libraries', (req, res) => {
      const data = body(req, ['name', 'kind'], ['mountId', 'writable', 'sample'])
      const result = once(req, () => {
        const name = field(data.name)
        if (data.kind === 'managed' && data.mountId === undefined && data.writable === undefined) {
          if (data.sample === undefined) return libraries.create(name)
          if (data.sample !== true) throw invalid()
          const lib=libraries.create(name)
          db.prepare('INSERT INTO writing_examples VALUES (?)').run(lib.id)
          return {...lib,sample:true}
        }
        if (data.sample!==undefined || data.kind !== 'connected' || data.writable !== undefined && typeof data.writable !== 'boolean') throw invalid()
        return libraries.connect(name, resolveMount(field(data.mountId)), data.writable === true)
      }, library)
      return res.code(201).send(result)
    })
    app.get<Item>(api + '/libraries/:id/notes', req => libraries.entries(req.params.id))
    app.post<Item>(api + '/libraries/:id/notes', (req, res) => {
      const data = body(req, ['name'], ['folderId', 'text'])
      if (data.text !== undefined && typeof data.text !== 'string') throw invalid()
      const result = once(req, () => libraries.createNote(req.params.id, field(data.name),
        data.folderId === undefined ? undefined : field(data.folderId), data.text as string | undefined),
        id => libraries.read(id))
      return res.code(201).send(result)
    })
    app.get<Item>(api + '/notes/:id', (req, res) => {
      const note = libraries.read(req.params.id)
      res.header('ETag', '"' + note.version + '"')
      return note
    })
    app.put<Item>(api + '/notes/:id', (req, res) => {
      const {text} = body(req, ['text'])
      const version = req.headers['if-match']?.match(/^"([a-f0-9]{64})"$/)?.[1]
      if (!version) throw new AppError(428, 'MISSING_VERSION', '请先重新读取原文版本。')
      if (typeof text !== 'string') throw invalid()
      const saved = once(req, () => libraries.save(req.params.id, version, text), id => libraries.read(id))
      res.header('ETag', '"' + saved.version + '"')
      return saved
    })
    app.get<Item>(api + '/notes/:id/history', req => libraries.history(req.params.id))
    app.get<{Params:{id:string, rev:string}}>(api + '/notes/:id/history/:rev', req =>
      libraries.revision(req.params.id, req.params.rev))
    app.get<Item>(api + '/assets/:id', (req, res) => {
      const {mime, name, data} = libraries.asset(req.params.id)
      const disposition = ['image/png','image/jpeg','image/gif','image/webp','image/avif'].includes(mime)
        ? 'inline' : 'attachment'
      const encoded = encodeURIComponent(name).replace(/['()*]/g, ch => '%' + ch.charCodeAt(0).toString(16))
      res.header('Content-Disposition', disposition + "; filename*=UTF-8''" + encoded)
      return res.type(mime).send(data)
    })

    app.get<{Querystring:{libraryId:string}}>(api + '/jobs', req => jobs.list(library(field(req.query.libraryId)).id))
    app.post(api + '/jobs', (req, res) => {
      const data = body(req, ['kind', 'libraryId'])
      if (data.kind !== 'demo') throw invalid()
      return res.code(202).send(jobs.create(library(field(data.libraryId)).id, requestKey(req, true)))
    })
    function authorizedJob(id:string) {
      const job = jobs.get(id)
      library(job.libraryId)
      return job
    }
    app.get<Item>(api + '/jobs/:id', req => authorizedJob(req.params.id))
    app.post<Item>(api + '/jobs/:id/actions', req => {
      authorizedJob(req.params.id)
      const {action, version} = body(req, ['action', 'version'])
      if (!['pause','resume','cancel'].includes(field(action)) || !Number.isSafeInteger(version)) throw invalid()
      return jobs.action(req.params.id, action as JobAction, Number(version), requestKey(req, true))
    })
    app.get<Item & {Querystring:{after?:string}}>(api + '/jobs/:id/events', (req, res) => {
      const id = req.params.id
      let cursor = Number(req.headers['last-event-id'] ?? req.query.after ?? 0)
      if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > authorizedJob(id).version) throw invalid()
      res.hijack()
      const out = res.raw
      out.writeHead(200, {'Content-Type':'text/event-stream', 'Cache-Control':'no-store', 'X-Accel-Buffering':'no'})
      out.write(': connected\n\n')
      let ticks = 0
      const timer = setInterval(send, 350)
      function end() {
        clearInterval(timer)
        streams.delete(end)
        out.end()
      }
      function send() {
        if (out.destroyed || !authenticated(req)) return end()
        if (out.writableNeedDrain) return
        try {
          const state = authorizedJob(id)
          for (const event of jobs.events(id, cursor)) {
            cursor = event.seq
            out.write('id: ' + cursor + '\ndata: ' + JSON.stringify(event) + '\n\n')
          }
          if (['completed','cancelled','failed'].includes(state.status)) return end()
          if (++ticks % 40 === 0) out.write(': alive\n\n')
        } catch { end() }
      }
      streams.add(end)
      out.once('close', end)
      send()
    })

    const origin = await app.listen({port: options.port ?? 0, host: options.server && options.bind ? options.bind : '127.0.0.1'})
    jobs.start()
    return {origin, launch, close: () => app.close()}
  } catch (error) {
    await app.close()
    throw error
  }
}
