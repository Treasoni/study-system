import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { librarySchema, permissionSchema } from '../../packages/storage/libraries.ts'
import { deviceSchema } from './owner.ts'
import { jobSchema } from './jobs.ts'
import { connectionSchema } from './connections.ts'
import { preferenceSchema } from './preferences.ts'
import { managementSchema } from './management.ts'
import { editingSchema } from './editing.ts'
import { writingSchema } from './writing.ts'
import { researchSchema } from './research.ts'

// Append migrations, never edit an already shipped revision.
const migrations = [
  `CREATE TABLE instance (id TEXT PRIMARY KEY);
   CREATE TABLE requests (
     key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, resource TEXT NOT NULL
   );`,
  librarySchema,
  jobSchema,
  permissionSchema,
  `CREATE TABLE last_opened (
    libraryId TEXT PRIMARY KEY REFERENCES libraries(id), noteId TEXT REFERENCES entries(id)
  );`,
  connectionSchema,
  researchSchema,
  writingSchema + preferenceSchema,
  editingSchema,
  managementSchema,
  deviceSchema
]

export function openDatabase(directory: string) {
  const dir = resolve(directory)
  mkdirSync(dir, {recursive: true, mode: 0o700})
  if (lstatSync(dir).isSymbolicLink()) throw Error('数据目录不能是符号链接。')
  const dataDir = realpathSync(dir)
  const file = join(dataDir, 'app.sqlite')
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const entry = lstatSync(file + suffix, {throwIfNoEntry: false})
    if (entry && (!entry.isFile() || entry.nlink !== 1)) throw Error('数据库路径异常。')
  }
  const db = new DatabaseSync(file)
  try {
    // Keep the exclusive lock for the lifetime of this single-instance scheduler.
    db.exec('PRAGMA foreign_keys=ON; PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE')
    const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
    if (version < 0 || version > migrations.length) throw Error('数据库版本不兼容，请检查应用版本。')
    for (let i = version; i < migrations.length; i++) {
      db.exec(migrations[i])
      if (i === 0) db.prepare('INSERT INTO instance VALUES (?)').run(randomUUID())
      db.exec('PRAGMA user_version=' + (i + 1))
    }
    const instance = db.prepare('SELECT id FROM instance').get()?.id
    if (typeof instance !== 'string') throw Error('缺少实例信息。')
    db.exec('COMMIT')
    return {db, dataDir, instance}
  } catch (error) {
    db.close()
    if ((error as {errcode?: number}).errcode === 5) throw Error('这个数据目录已经打开，请先关闭原服务。')
    throw error
  }
}
