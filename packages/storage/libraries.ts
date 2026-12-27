import fs from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { dirname, extname, isAbsolute, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { AppError, type Library, type Entry, type Note, type Revision } from '../contracts/index.ts'
import type { EditAsset } from '../contracts/editing.ts'
import { localTargets, resolver } from '../../apps/shared/references.ts'
import { absolute, child, key, portableName, requireLinks, sha, within } from '../../src/migration/storage.mjs'
import { publish } from '../../src/publishing/atomic.mjs'

export const librarySchema = `
  CREATE TABLE libraries (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, writable INTEGER NOT NULL,
    root TEXT NOT NULL UNIQUE, identity TEXT NOT NULL UNIQUE
  );
  CREATE TABLE entries (
    id TEXT PRIMARY KEY, libraryId TEXT NOT NULL REFERENCES libraries(id),
    path TEXT NOT NULL, kind TEXT NOT NULL, UNIQUE(libraryId, path)
  );
  CREATE TABLE revisions (
    id TEXT PRIMARY KEY, noteId TEXT NOT NULL REFERENCES entries(id), version TEXT NOT NULL,
    createdAt INTEGER NOT NULL, saved INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX revisions_by_note ON revisions(noteId, createdAt DESC);
`

export const permissionSchema = 'ALTER TABLE libraries ADD COLUMN revokedAt INTEGER;'

type EditSources = readonly { noteId?: string, version?: string }[]
type StoredLibrary = Omit<Library, 'writable'> & { writable: number, root: string, identity: string }
const mimeTypes: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.pdf': 'application/pdf'
}
const noteLimit = 2 * 1024 * 1024
const assetLimit = 24 * 1024 * 1024
const exclusive = { flag: 'wx', flush: true, mode: 0o600 }
const forbidden = () => new AppError(403, 'PATH_DENIED', '文件位置或权限已变化，请检查知识库目录。')
const missing = () => new AppError(404, 'NOT_FOUND', '找不到这项内容，请刷新文件列表。')
const conflict = () => new AppError(412, 'VERSION_CONFLICT', '磁盘上的原文已变化，请保留草稿并重新核对。')
const assetsChanged = () => new AppError(409, 'ASSETS_CHANGED', '链接目标或附件已变化，请重新预览并核对。')
const duplicate = () => new AppError(409, 'ALREADY_EXISTS', '已有同名文件或文件夹，请换一个名称。')

function validName(name: string) {
  return portableName(name) && !name.startsWith('.') && Buffer.byteLength(name) <= 255 &&
    Buffer.from(name).toString('utf8') === name
}

function label(input: string) {
  const name = typeof input === 'string' ? input.trim().normalize('NFC') : ''
  if (!validName(name) || name.length > 120) throw new AppError(422, 'INVALID_NAME', '请输入不含路径和特殊字符的名称。')
  return name
}

function checkText(text: string) {
  if (typeof text !== 'string' || text.includes('\0') || Buffer.from(text).toString('utf8') !== text)
    throw new AppError(422, 'INVALID_TEXT', '笔记必须是 UTF-8 文本。')
  if (Buffer.byteLength(text) > noteLimit) throw new AppError(413, 'TOO_LARGE', '笔记不能超过 2 MiB。')
}

function directoryId(path: string) {
  const info = fs.lstatSync(path, { bigint: true })
  if (!info.isDirectory() || absolute(path) !== path) throw forbidden()
  return [info.dev, info.ino, info.birthtimeNs].join(':')
}

// Never turn a path from the client into an absolute path. Even a previously
// issued entry ID has to pass the parent and leaf checks again on each use.
function resolveEntry(root: string, path: string) {
  if (!path.split('/').every(validName)) throw forbidden()
  try {
    const file = child(root, path)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!stat) throw missing()
    if (absolute(file) !== file) throw forbidden()
    return { file, stat }
  } catch (error) {
    if (error instanceof AppError) throw error
    throw forbidden()
  }
}

function readBytes(file: string, limit: number) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants
  try {
    const info = fs.lstatSync(file, { bigint: true })
    if (!info.isFile() || info.nlink !== 1n || absolute(file) !== file) throw forbidden()
    const fd = fs.openSync(file, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0))
    try {
      const stat = fs.fstatSync(fd, { bigint: true })
      if (stat.dev !== info.dev || stat.ino !== info.ino || stat.nlink !== 1n) throw forbidden()
      if (stat.size > limit) throw new AppError(413, 'TOO_LARGE', '文件太大，暂时无法打开。')
      // Bound allocation even if another program grows the file while we read it.
      const data = Buffer.alloc(Number(stat.size))
      let offset = 0
      while (offset < data.length) {
        const n = fs.readSync(fd, data, offset, data.length - offset, offset)
        if (!n) throw conflict()
        offset += n
      }
      const after = fs.lstatSync(file, { bigint: true })
      if (after.dev !== stat.dev || after.ino !== stat.ino || after.nlink !== 1n ||
          after.ctimeNs !== stat.ctimeNs || after.size !== stat.size) throw conflict()
      return data
    } finally { fs.closeSync(fd) }
  } catch (error) {
    if (error instanceof AppError) throw error
    throw forbidden()
  }
}

function readText(file: string) {
  const bytes = readBytes(file, noteLimit)
  const text = bytes.toString('utf8')
  if (!Buffer.from(text).equals(bytes)) throw new AppError(422, 'INVALID_TEXT', '请先将笔记转换为 UTF-8 编码。')
  checkText(text)
  return text
}

export class Libraries {
  private db: DatabaseSync
  private base: string
  private baseId: string

  private serverMounts?: string[]

  constructor(db: DatabaseSync, dataDir: string, serverMounts?: string[]) {
    this.serverMounts = serverMounts
    this.db = db
    const data = absolute(dataDir)
    this.base = child(data, 'libraries')
    fs.mkdirSync(this.base, { recursive: true, mode: 0o700 })
    this.baseId = directoryId(this.base)
  }

  list(): Library[] {
    return this.db.prepare('SELECT id, name, kind, writable FROM libraries WHERE revokedAt IS NULL ORDER BY rowid').all()
      .map(row => ({ id: String(row.id), name: String(row.name), kind: row.kind as Library['kind'], writable: !!row.writable }))
  }

  private register(rawName: string, external: string | null, writable: boolean): Library {
    const name = label(rawName)
    if (this.list().some(lib => key(lib.name) === key(name)))
      throw new AppError(409, 'DUPLICATE_LIBRARY', '已有同名知识库，请换一个名称。')
    const id = randomUUID()
    const kind = external === null ? 'managed' : 'connected'
    try {
      if (directoryId(this.base) !== this.baseId) throw forbidden()
      const home = child(this.base, id)
      let root: string, identity: string
      if (external !== null) {
        if (!isAbsolute(external)) throw forbidden()
        root = absolute(external)
        if (dirname(root) === root || within(root, dirname(this.base)) || within(dirname(this.base), root)) throw forbidden()
        identity = directoryId(root)
        for (const row of this.db.prepare('SELECT root, identity FROM libraries WHERE revokedAt IS NULL').all()) {
          if (row.identity === identity || within(String(row.root), root) || within(root, String(row.root)))
            throw new AppError(409, 'OVERLAPPING_LIBRARY', '目录与已有知识库重叠，请选择独立目录。')
        }
        fs.accessSync(root, fs.constants.R_OK)
        if (writable) requireLinks(root)
        fs.mkdirSync(home, { mode: 0o700 })
      } else {
        fs.mkdirSync(home, { mode: 0o700 })
        root = join(home, 'notes')
        fs.mkdirSync(root, { mode: 0o700 })
        identity = directoryId(root)
      }
      fs.mkdirSync(join(home, 'work'), { mode: 0o700 })
      if (directoryId(root) !== identity) throw forbidden()
      this.db.prepare('INSERT INTO libraries (id, name, kind, writable, root, identity) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, name, kind, Number(writable), root, identity)
      return { id, name, kind, writable }
    } catch (error) {
      if (error instanceof AppError) throw error
      throw new AppError(403, 'LIBRARY_UNAVAILABLE', '目录不可用，请检查权限或尝试只读连接。')
    }
  }

  create(name: string) { return this.register(name, null, true) }
  connect(name: string, root: string, writable = false) {
    if (typeof root !== 'string' || typeof writable !== 'boolean') throw forbidden()
    return this.register(name, root, writable)
  }

  private active(id: string) {
    const lib = this.db.prepare('SELECT * FROM libraries WHERE id = ? AND revokedAt IS NULL').get(id) as StoredLibrary | undefined
    if (!lib) throw missing()
    return lib
  }

  private connected(id: string) {
    const lib = this.active(id)
    if (lib.kind !== 'connected') throw new AppError(403, 'MANAGED_LIBRARY', '仅外接知识库可更改授权或断开连接。')
    return lib
  }

  setWritable(id: string, writable: boolean): Library {
    if (typeof writable !== 'boolean') throw new AppError(422, 'INVALID_PERMISSION', '请选择是否允许写入。')
    const lib = this.connected(id)
    if (writable) {
      this.library(id)
      try {
        fs.accessSync(this.work(id), fs.constants.W_OK)
        requireLinks(lib.root)
      } catch {
        throw new AppError(403, 'WRITE_UNAVAILABLE', '无法安全写入，请检查文件夹和备份目录的权限。')
      }
      this.library(id)
    }
    this.db.prepare('UPDATE libraries SET writable = ? WHERE id = ?').run(Number(writable), id)
    return { id, name: lib.name, kind: lib.kind, writable }
  }

  disconnect(id: string): void {
    // Revocation must work even when the old root is missing. Release both
    // unique keys without deleting file IDs, revision records or backups.
    this.connected(id)
    const retired = 'revoked:' + id
    this.db.prepare('UPDATE libraries SET revokedAt = ?, writable = 0, root = ?, identity = ? WHERE id = ?')
      .run(Date.now(), retired, retired, id)
  }

  private library(id: string, write = false) {
    const lib = this.active(id)
    if (this.serverMounts && lib.kind==='connected') {
      const permitted = this.serverMounts.some(path=>{
        try { return isAbsolute(path) && absolute(path)===lib.root } catch { return false }
      })
      if (!permitted) throw new AppError(403,'MOUNT_MISSING','服务器未挂载此目录。请恢复原挂载，重启服务后刷新文件列表。')
    }
    if (write && !lib.writable) throw new AppError(403, 'READ_ONLY', '这个知识库以只读方式连接。')
    try {
      if (directoryId(lib.root) !== lib.identity || directoryId(this.base) !== this.baseId) throw forbidden()
    } catch {
      if (this.serverMounts) throw new AppError(403,'MOUNT_CHANGED',
        '挂载已断开或目录已更换。请挂回原目录，再刷新文件列表。若已换卷，请核对后单独连接新库。')
      throw forbidden()
    }
    if (this.serverMounts) {
      try { fs.accessSync(lib.root, fs.constants.R_OK | fs.constants.X_OK) }
      catch { throw new AppError(403,'MOUNT_DENIED','无法读取挂载目录。请恢复读取和访问权限后刷新文件列表。') }
      if (write) {
        try { fs.accessSync(lib.root,fs.constants.W_OK) }
        catch { throw new AppError(403,'WRITE_UNAVAILABLE','挂载目录当前不可写。请检查卷的读写模式和目录权限，恢复后重试。') }
      }
    }
    return lib
  }

  // Internal use only. Recheck the grant and directory identities before
  // every batch operation. Absolute paths must stay out of API responses.
  mergeRoots(libraryId: string, write = false) {
    const lib = this.library(libraryId, write)
    return {vault: lib.root, work: this.work(libraryId)}
  }

  private entry(id: string, kind: Entry['kind']) {
    const item = this.db.prepare(`SELECT e.* FROM entries e JOIN libraries l ON l.id = e.libraryId
      WHERE e.id = ? AND e.kind = ? AND l.revokedAt IS NULL`).get(id, kind) as Entry | undefined
    if (!item) throw missing()
    return item
  }

  // A research scope is identified by an opaque ID, never a client-supplied path.
  scopedEntry(libraryId: string, id: string): Entry {
    const item = this.db.prepare(`SELECT e.* FROM entries e JOIN libraries l ON e.libraryId=l.id
      WHERE e.libraryId=? AND e.id=? AND l.revokedAt IS NULL`).get(libraryId, id) as Entry | undefined
    if (!item) throw forbidden()
    return item
  }

  entries(libraryId: string, folderId?: string): Entry[] {
    const lib = this.library(libraryId)
    let root = lib.root, prefix = ''
    if (folderId !== undefined) {
      const folder = this.scopedEntry(libraryId, folderId)
      if (folder.kind !== 'folder') throw forbidden()
      const {file, stat} = resolveEntry(lib.root, folder.path)
      if (!stat.isDirectory()) throw forbidden()
      root = file
      prefix = folder.path + '/'
    }
    const records = this.db.prepare(`SELECT * FROM entries WHERE libraryId=?
      AND substr(path,1,length(?))=?`).all(libraryId, prefix, prefix) as Entry[]
    const prior = new Map(records.map(row => [row.path, row]))
    const results: Entry[] = []
    const insert = this.db.prepare('INSERT INTO entries VALUES (?, ?, ?, ?)')
    const walk = (directory: string, prefix: string, depth: number) => {
      const names = fs.readdirSync(directory).filter(validName).sort()
      for (const name of names) {
        if (depth > 64 || results.length >= 50000)
          throw new AppError(413, 'LIBRARY_TOO_LARGE', '目录过深或条目过多，请连接较小的子目录。')
        const path = prefix + name
        const file = join(directory, name)
        const stat = fs.lstatSync(file, { throwIfNoEntry: false })
        if (!stat || stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))) continue
        const ext = extname(name).toLowerCase()
        const kind = stat.isDirectory() ? 'folder' : ext === '.md' ? 'note' : mimeTypes[ext] ? 'asset' : null
        if (!kind || absolute(file) !== file) continue
        let item = prior.get(path)
        if (item?.kind !== kind) {
          if (item) continue
          item = { id: randomUUID(), libraryId, path, kind }
          insert.run(item.id, libraryId, path, kind)
        }
        results.push(item)
        if (kind === 'folder') walk(file, path + '/', depth + 1)
      }
    }
    this.db.exec('SAVEPOINT scan_entries')
    try {
      walk(root, prefix, 0)
      this.library(libraryId)
      this.db.exec('RELEASE scan_entries')
      return results
    } catch (error) {
      this.db.exec('ROLLBACK TO scan_entries; RELEASE scan_entries')
      if (error instanceof AppError) throw error
      throw forbidden()
    }
  }

  read(id: string): Note {
    const item = this.entry(id, 'note')
    const lib = this.library(item.libraryId)
    const text = readText(resolveEntry(lib.root, item.path).file)
    return { ...item, text, version: sha(text) }
  }

  asset(id: string) {
    const item = this.entry(id, 'asset')
    const lib = this.library(item.libraryId)
    const mime = mimeTypes[extname(item.path).toLowerCase()]
    if (!mime) throw forbidden()
    return { mime, name: item.path.split('/').at(-1)!, data: readBytes(resolveEntry(lib.root, item.path).file, assetLimit) }
  }

  // Resolve every destination from this library's authorized entries. Only
  // the public snapshot travels to the client. The publisher receives paths
  // derived here, never a path, file ID or hash supplied by a request.
  private inspectEdit(item: Entry, text: string, copyPath?: string) {
    checkText(text)
    const lib = this.library(item.libraryId)
    const references = localTargets(text)
    const assets: EditAsset[] = []
    const dependencies = new Map<string, string>()
    if (!references.length) return { assets, dependencies }
    const entries = this.entries(item.libraryId)
    if (!entries.some(e => e.id === item.id)) throw conflict()
    const resolve = resolver(item.path, entries)
    // A new sibling can shadow a previously unique short wikilink. Verify
    // how the preview would resolve after adding that filename, too.
    const copy = copyPath ? resolver(copyPath, [...entries, { ...item, id: '', path: copyPath }]) : undefined
    for (const { name, target, wiki } of references) {
      const entry = resolve(name, wiki)
      if (copy && copy(name, wiki) !== entry)
        throw new AppError(409, 'ASSETS_CHANGED', '这个名称会改变原有链接的目标，请换一个副本名称。')
      if (!entry || entry.kind === 'folder') {
        const ext = extname(name).toLowerCase()
        const kind = ext && ext !== '.md' ? 'asset' : 'note'
        const status = entry === null ? 'ambiguous' : kind === 'asset' && !mimeTypes[ext] ? 'unsupported' : 'missing'
        assets.push({ target, kind, status })
        continue
      }
      if (entry.id === item.id) continue // The note itself has a separate version guard.
      const { id, kind, path } = entry
      const { file } = resolveEntry(lib.root, path)
      let version = dependencies.get(file)
      if (!version) {
        try {
          version = sha(readBytes(file, kind === 'note' ? noteLimit : assetLimit))
        } catch (error) {
          if (!(error instanceof AppError && error.code === 'TOO_LARGE')) throw error
          assets.push({ target, id, kind, path, status: 'unsupported' })
          continue
        }
        dependencies.set(file, version)
      }
      assets.push({ target, id, kind, path, version, status: 'verified' })
    }
    // Moving intact paragraphs is allowed. Retain duplicates so that dropping
    // one of two identical images is not mistaken for a harmless reorder.
    assets.sort((a, b) => a.target < b.target ? -1 : a.target > b.target ? 1 :
      (a.id ?? a.status).localeCompare(b.id ?? b.status))
    return { assets, dependencies }
  }

  editAssets(noteId: string, text: string): EditAsset[] {
    return this.inspectEdit(this.entry(noteId, 'note'), text).assets
  }

  private editDependencies(item: Entry, text: string, expected: EditAsset[], sources: EditSources = [], copyPath?: string) {
    const { assets, dependencies } = this.inspectEdit(item, text, copyPath)
    if (!isDeepStrictEqual(assets, expected)) throw assetsChanged()
    // A source can support a claim without appearing as a Markdown link.
    // Bind it to the same final on-disk checks as embedded files, including
    // when the source is the original note or several excerpts share a file.
    const lib = this.library(item.libraryId)
    for (const source of sources) {
      if (source.noteId === undefined) continue
      const entry = this.scopedEntry(lib.id, source.noteId)
      if (entry.kind !== 'note') throw forbidden()
      const { file } = resolveEntry(lib.root, entry.path)
      const version = dependencies.get(file) ?? sha(readBytes(file, noteLimit))
      if (version !== source.version)
        throw new AppError(409, 'SOURCE_CHANGED', '引用的依据已经变化，请重新研究并选择最新证据。')
      dependencies.set(file, version)
    }
    return dependencies
  }

  private work(id: string) {
    try {
      const work = child(this.base, id + '/work')
      directoryId(work)
      return work
    } catch { throw forbidden() }
  }

  createNote(libraryId: string, name: string, folderId?: string, text?: string): Note {
    return this.createFile(libraryId, name, folderId, text)
  }

  copyEdit(noteId: string, name: string, text: string, assets: EditAsset[], sources: EditSources = []): Note {
    const item = this.entry(noteId, 'note')
    const parent = item.path.split('/').slice(0, -1).join('/')
    let folderId: string | undefined
    if (parent) {
      const folder = this.db.prepare("SELECT id FROM entries WHERE libraryId=? AND path=? AND kind='folder'")
        .get(item.libraryId, parent)
      if (!folder) throw missing()
      folderId = String(folder.id)
    }
    return this.createFile(item.libraryId, name, folderId, text, { item, assets, sources })
  }

  private createFile(libraryId: string, name: string, folderId?: string, text?: string,
      edit?: { item: Entry, assets: EditAsset[], sources: EditSources }): Note {
    const lib = this.library(libraryId, true)
    const title = label(name)
    const fileName = title + '.md'
    if (!validName(fileName)) throw new AppError(422, 'INVALID_NAME', '文件名过长。')
    const body = text ?? '# ' + title + '\n\n'
    checkText(body)
    let directory = lib.root, prefix = ''
    if (folderId !== undefined) {
      const folder = this.entry(folderId, 'folder')
      if (folder.libraryId !== libraryId) throw forbidden()
      const { file, stat } = resolveEntry(lib.root, folder.path)
      if (!stat.isDirectory()) throw forbidden()
      directory = file
      prefix = folder.path + '/'
    }
    const file = join(directory, fileName)
    const directoryIdentity = directoryId(directory)
    // The original may have been removed while the preview was open. Even
    // in that case a copy must never recreate the original's path or ID.
    if (edit && key(edit.item.path) === key(prefix + fileName)) throw duplicate()
    if (fs.readdirSync(directory).some(name => key(name) === key(fileName))) throw duplicate()
    const dependencies = edit ? this.editDependencies(edit.item, body, edit.assets, edit.sources, prefix + fileName) : []
    const draft = join(this.work(libraryId), randomUUID() + '.md')
    try {
      fs.writeFileSync(draft, body, exclusive)
      this.library(libraryId, true)
      if (directoryId(directory) !== directoryIdentity) throw forbidden()
      publish({ body, assets: [], dependencies }, draft, body, file, undefined, { quiet: true })
      if (directoryId(directory) !== directoryIdentity) throw forbidden()
      // macOS may report a decomposed filename. Never case-fold the parent
      // path here: two case-sensitive folders can contain the very same name.
      const actual = fs.readdirSync(directory).find(s => s.normalize('NFC') === fileName)
      if (!actual) throw missing()
      const path = prefix + actual
      this.db.prepare("INSERT OR IGNORE INTO entries VALUES (?, ?, ?, 'note')").run(randomUUID(), libraryId, path)
      const entry = this.db.prepare("SELECT id FROM entries WHERE libraryId = ? AND path = ? AND kind = 'note'").get(libraryId, path)
      if (!entry) throw conflict()
      const note = this.read(String(entry.id))
      if (note.version !== sha(body)) throw conflict()
      return note
    } catch (error) {
      if (error instanceof AppError) throw error
      if (fs.existsSync(file)) throw duplicate()
      throw new AppError(409, 'CREATE_FAILED', '创建失败，请检查文件夹权限和磁盘空间。')
    } finally { fs.rmSync(draft, { force: true }) }
  }

  save(id: string, version: string, text: string): Note {
    return this.replace(id, version, text).note
  }

  saveEdit(id: string, version: string, text: string, assets: EditAsset[], sources: EditSources = []): { note: Note, revisionId: string } {
    if (!Array.isArray(assets)) throw assetsChanged()
    const { note, revisionId } = this.replace(id, version, text, assets, sources)
    if (!revisionId) throw new AppError(422, 'NO_CHANGE', '草稿与原文相同，无需写回。')
    return { note, revisionId }
  }

  private replace(id: string, version: string, text: string, assets?: EditAsset[], sources?: EditSources) {
    checkText(text)
    const item = this.entry(id, 'note')
    const lib = this.library(item.libraryId, true)
    const file = this.saveTarget(lib.root, item.path)
    const currentText = readText(file)
    if (sha(currentText) !== version) throw conflict()
    if (currentText === text) return { note: { ...item, version, text } }
    const dependencies = assets ? this.editDependencies(item, text, assets, sources) : []
    const draft = join(this.work(lib.id), randomUUID() + '.md')
    const revisionId = randomUUID()
    try {
      fs.accessSync(file, fs.constants.W_OK)
      fs.writeFileSync(draft, text, exclusive)
      // Persist the backup reference before the rename. On interruption we can
      // still offer the original, never infer success or retry a write.
      this.db.prepare('INSERT INTO revisions (id, noteId, version, createdAt) VALUES (?, ?, ?, ?)')
        .run(revisionId, id, version, Date.now())
      this.library(lib.id, true)
      publish({ body: text, assets: [], dependencies }, draft, text, file, version, { strict: true, quiet: true })
      const current = this.read(id)
      if (current.version !== sha(text)) throw conflict()
      this.db.prepare('UPDATE revisions SET saved = 1 WHERE id = ?').run(revisionId)
      return { note: current, revisionId }
    } catch (error) {
      if (error instanceof AppError) throw error
      this.library(item.libraryId, true)
      if (sha(readText(this.saveTarget(lib.root, item.path))) !== version) throw conflict()
      this.db.prepare('DELETE FROM revisions WHERE id = ?').run(revisionId)
      throw new AppError(409, 'SAVE_FAILED', '无法核验备份或写入结果，请检查权限和原文件。')
    } finally { fs.rmSync(draft, { force: true }) }
  }

  private saveTarget(root: string, path: string) {
    try { return resolveEntry(root, path).file }
    catch (error) {
      // A deleted or renamed file cannot be recreated by a stale editor.
      if (error instanceof AppError && error.statusCode === 404) throw conflict()
      throw error
    }
  }

  history(id: string): Revision[] {
    const item = this.entry(id, 'note')
    this.library(item.libraryId)
    const rows = this.db.prepare('SELECT id, version, createdAt, saved FROM revisions WHERE noteId = ? ORDER BY createdAt DESC, rowid DESC')
      .all(id) as (Revision & { saved: number })[]
    return rows.filter(row => {
      if (row.saved) return true
      try { this.revision(id, row.id); return true } catch { return false }
    }).map(({ id, version, createdAt }) => ({ id, version, createdAt }))
  }

  revision(id: string, revisionId: string) {
    const item = this.entry(id, 'note')
    const lib = this.library(item.libraryId)
    const row = this.db.prepare('SELECT version FROM revisions WHERE noteId = ? AND id = ?').get(id, revisionId)
    if (!row) throw missing()
    try {
      const file = child(this.work(lib.id), '.study-backups/' + row.version + '.md')
      const text = readText(file)
      if (sha(text) === row.version) return { text }
    } catch { /* Treat a missing file and an invalid digest as a damaged backup. */ }
    throw new AppError(409, 'INVALID_BACKUP', '历史版本缺失或已改变，请检查备份。')
  }
}
