import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { Libraries, librarySchema, permissionSchema } from '../../packages/storage/libraries.ts'

function fixture(t: TestContext, migrate = false) {
  const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'study 库 ')))
  const data = join(base, '应用')
  const external = join(base, '学习笔记')
  const folder = join(external, '实验')
  fs.mkdirSync(data)
  fs.mkdirSync(folder, { recursive: true })
  const file = join(data, 'app.sqlite')
  let db = new DatabaseSync(file)
  db.exec(librarySchema)
  if (migrate) {
    const stat = fs.lstatSync(external, { bigint: true })
    const identity = [stat.dev, stat.ino, stat.birthtimeNs].join(':')
    db.prepare('INSERT INTO libraries VALUES (?, ?, ?, ?, ?, ?)').run('lib', '课程', 'connected', 0, external, identity)
    db.prepare('INSERT INTO entries VALUES (?, ?, ?, ?)').run('note', 'lib', '课件.md', 'note')
    fs.writeFileSync(join(external, '课件.md'), '保留原文')
  }
  db.exec(permissionSchema)
  t.after(() => {
    db.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  function reopen() {
    db.close()
    db = new DatabaseSync(file)
    return new Libraries(db, data)
  }
  return { base, data, external, folder, reopen, store: new Libraries(db, data) }
}

test('identical names in two libraries stay isolated, including versions and history after restart', t => {
  const { store, reopen } = fixture(t)
  const home = store.create('日常')
  const lab = store.create('实验')
  const first = store.createNote(home.id, '观察')
  const second = store.createNote(lab.id, '观察')
  assert.notEqual(first.id, second.id)
  assert.equal(first.text, '# 观察\n\n')
  assert.throws(() => store.createNote(lab.id, '观察'), { statusCode: 409 })
  const edit = store.save(first.id, first.version, '修订')
  const [revision] = store.history(first.id)
  const restarted = reopen()
  assert.deepEqual(restarted.list(), [home, lab])
  assert.deepEqual(restarted.read(first.id), edit)
  assert.deepEqual(restarted.read(second.id), second)
  assert.deepEqual(restarted.history(second.id), [])
  assert.throws(() => restarted.revision(second.id, revision.id), { statusCode: 404 })
  assert.deepEqual(restarted.history(first.id), [revision])
  const original = restarted.revision(first.id, revision.id)
  assert.equal(original.text, first.text)
  assert.deepEqual(restarted.save(first.id, edit.version, original.text), first)
  assert.equal(restarted.history(first.id).length, 2)
})

test('connected library opens and saves UTF-8/BOM, CRLF, frontmatter, graph, code, wiki links and attachments', t => {
  const { store, external, folder, reopen } = fixture(t)
  const image = Buffer.from([0, 127, 255, 10])
  fs.writeFileSync(join(folder, '结构图.png'), image)
  const lib = store.connect('课程', external, true)
  const tree = store.entries(lib.id)
  const asset = tree.find(file => file.kind === 'asset')!
  assert.deepEqual(store.asset(asset.id), { mime: 'image/png', name: '结构图.png', data: image })
  assert.throws(() => store.read(asset.id), { statusCode: 404 })
  const dir = tree.find(file => file.kind === 'folder')!
  const body = [
    '\ufeff---', 'tags: [计算机]', '---', '# 练习', '[[数组|相关知识]]', '![[结构图.png]]',
    '~~~mermaid', 'graph LR', ' A-->B', '~~~', '~~~js', 'let x = 1', '~~~', ''
  ].join('\r\n')
  const note = store.createNote(lib.id, '实验记录', dir.id, body)
  const path = join(folder, '实验记录.md')
  assert.equal(fs.readFileSync(path, 'utf8'), body)
  assert.equal(note.path, '实验/实验记录.md')
  const updated = store.save(note.id, note.version, body + '\r\n补充\r\n')
  assert.deepEqual(store.save(note.id, updated.version, updated.text), updated)
  assert.equal(store.history(note.id).length, 1)
  assert.deepEqual(fs.readFileSync(path), Buffer.from(updated.text))
  const restarted = reopen()
  assert.deepEqual(restarted.read(note.id), updated)
  assert.equal(restarted.revision(note.id, restarted.history(note.id)[0].id).text, body)
  assert.deepEqual(restarted.asset(asset.id).data, image)
})

test('write conflicts leave external edits intact, including edits that arrive during backup', t => {
  const { store, external } = fixture(t)
  const lib = store.connect('外接', external, true)
  const note = store.createNote(lib.id, '文件')
  const file = join(external, note.path)
  fs.writeFileSync(file, '外部批注')
  assert.throws(() => store.save(note.id, note.version, '写回'), { statusCode: 412 })
  assert.equal(fs.readFileSync(file, 'utf8'), '外部批注')
  assert.deepEqual(store.history(note.id), [])
  const updated = store.read(note.id)
  const write = fs.writeFileSync
  t.mock.method(fs, 'writeFileSync', (path: string, data: Buffer, options: fs.WriteFileOptions) => {
    write(path, data, options)
    if (path.endsWith(updated.version + '.md')) write(file, '二次批注')
  })
  assert.throws(() => store.save(note.id, updated.version, '写回'), { statusCode: 412 })
  assert.equal(fs.readFileSync(file, 'utf8'), '二次批注')
  fs.renameSync(file, file + '.bak')
  assert.throws(() => store.save(note.id, updated.version, '写回'), { statusCode: 412 })
  assert.equal(fs.existsSync(file), false)
})

test('invalid UTF-8, binary data, oversized files and invalid draft names never reach the editor', t => {
  const { store, external } = fixture(t)
  fs.writeFileSync(join(external, '无效.md'), Buffer.from([0xff, 0xfe]))
  fs.writeFileSync(join(external, '二进制.md'), Buffer.from([1, 0, 2]))
  fs.writeFileSync(join(external, '过大.md'), Buffer.alloc(2 * 1024 * 1024 + 1))
  const lib = store.connect('外接', external, true)
  for (const entry of store.entries(lib.id).filter(e => e.kind === 'note')) {
    assert.throws(() => store.read(entry.id), { statusCode: entry.path === '过大.md' ? 413 : 422 })
  }
  assert.throws(() => store.createNote(lib.id, '\ud800'), { statusCode: 422 })
  assert.throws(() => store.createNote(lib.id, '错误', undefined, '\0'), { statusCode: 422 })
  assert.equal(fs.existsSync(join(external, '错误.md')), false)
})

test('interrupting a save after rename preserves the original with no automatic replay', t => {
  const { store, reopen, external } = fixture(t)
  const lib = store.connect('外接', external, true)
  const note = store.createNote(lib.id, '学习')
  const target = join(external, note.path)
  const rename = fs.renameSync
  const mock = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    rename(from, to)
    if (to === target) throw new Error('simulated interruption')
  })
  assert.throws(() => store.save(note.id, note.version, '新内容'))
  mock.mock.restore()
  fs.appendFileSync(target, '外部编辑')
  const restarted = reopen()
  assert.equal(restarted.read(note.id).text, '新内容外部编辑')
  assert.equal(restarted.revision(note.id, restarted.history(note.id)[0].id).text, note.text)
})

test('tampered backup is neither served nor reused for a subsequent write', t => {
  const { store, data } = fixture(t)
  const lib = store.create('资料')
  const note = store.createNote(lib.id, '测试')
  const edit = store.save(note.id, note.version, '修改')
  const revision = store.history(note.id)[0]
  const path = join(data, 'libraries', lib.id, 'work', '.study-backups', note.version + '.md')
  store.save(note.id, edit.version, note.text)
  fs.writeFileSync(path, '变更')
  assert.throws(() => store.revision(note.id, revision.id), { code: 'INVALID_BACKUP' })
  assert.throws(() => store.save(note.id, note.version, '再次修改'), { code: 'SAVE_FAILED' })
  assert.deepEqual(store.read(note.id), note)
})

test('read-only connections do not create hidden files and cannot be reopened through an overlapping root', t => {
  const { store, base, data, external, folder } = fixture(t)
  fs.writeFileSync(join(external, '原始.md'), '原文')
  const before = fs.readdirSync(external)
  const lib = store.connect('资料', external)
  const note = store.read(store.entries(lib.id).find(e => e.kind === 'note')!.id)
  assert.throws(() => store.createNote(lib.id, '新建'), { statusCode: 403 })
  assert.throws(() => store.save(note.id, note.version, '修改'), { statusCode: 403 })
  assert.deepEqual(fs.readdirSync(external), before)
  assert.equal(store.read(note.id).text, '原文')
  assert.throws(() => store.connect('别名', folder, true), { statusCode: 409 })
  assert.throws(() => store.connect('别名', external, true), { statusCode: 409 })
  assert.throws(() => store.connect('内部', data, true), { statusCode: 403 })
  assert.throws(() => store.connect('上级', base, true), { statusCode: 403 })
})

test('permission migration keeps existing identifiers and preserves read-only access', t => {
  const { store, reopen } = fixture(t, true)
  const lib = { id: 'lib', name: '课程', kind: 'connected', writable: false }
  assert.deepEqual(store.list(), [lib])
  assert.equal(store.read('note').text, '保留原文')
  assert.throws(() => store.createNote(lib.id, '未授权'), { code: 'READ_ONLY' })
  assert.deepEqual(reopen().list(), [lib])
})

test('write permission must pass a filesystem probe, persists and can be revoked on an open note', t => {
  const { store, external, reopen } = fixture(t)
  const managed = store.create('我的笔记')
  assert.throws(() => store.setWritable(managed.id, false), { statusCode: 403 })
  assert.throws(() => store.disconnect(managed.id), { statusCode: 403 })
  const lib = store.connect('外接', external)
  const mock = t.mock.method(fs, 'linkSync', () => { throw new Error('unsupported') })
  assert.throws(() => store.setWritable(lib.id, true), { code: 'WRITE_UNAVAILABLE' })
  mock.mock.restore()
  assert.deepEqual(store.list(), [managed, lib])
  assert.deepEqual(fs.readdirSync(external), ['实验'])
  const writable = store.setWritable(lib.id, true)
  assert.deepEqual(writable, { ...lib, writable: true })
  const note = store.createNote(lib.id, '实验记录')
  const restarted = reopen()
  assert.deepEqual(restarted.list(), [managed, writable])
  assert.deepEqual(restarted.setWritable(lib.id, false), lib)
  assert.throws(() => restarted.save(note.id, note.version, '修改'), { code: 'READ_ONLY' })
  assert.deepEqual(restarted.read(note.id), note)
})

test('disconnect retires all old IDs permanently, retains files and backups and permits reconnect', t => {
  const { store, external, reopen, data } = fixture(t)
  fs.writeFileSync(join(external, '图.jpg'), '图片')
  const lib = store.connect('外接', external, true)
  const entries = store.entries(lib.id)
  const folder = entries.find(item => item.kind === 'folder')!
  const asset = entries.find(item => item.kind === 'asset')!
  const note = store.createNote(lib.id, '笔记', folder.id)
  const saved = store.save(note.id, note.version, '新内容')
  const revision = store.history(note.id)[0]
  const backup = join(data, 'libraries', lib.id, 'work', '.study-backups', note.version + '.md')
  store.disconnect(lib.id)
  assert.deepEqual(store.list(), [])
  assert.equal(fs.readFileSync(join(external, saved.path), 'utf8'), saved.text)
  assert.equal(fs.readFileSync(join(external, asset.path), 'utf8'), '图片')
  assert.equal(fs.readFileSync(backup, 'utf8'), note.text)
  const restarted = reopen()
  const fresh = restarted.connect(lib.name, external, true)
  assert.notEqual(fresh.id, lib.id)
  const freshNote = restarted.entries(fresh.id).find(item => item.kind === 'note')!
  assert.notEqual(freshNote.id, note.id)
  assert.equal(restarted.read(freshNote.id).text, saved.text)
  assert.deepEqual(restarted.history(freshNote.id), [])
  assert.throws(() => restarted.revision(freshNote.id, revision.id), { statusCode: 404 })
  for (const access of [
    () => restarted.createNote(fresh.id, '测试', folder.id),
    () => restarted.entries(lib.id),
    () => restarted.read(note.id),
    () => restarted.save(note.id, saved.version, '过期写入'),
    () => restarted.asset(asset.id),
    () => restarted.history(note.id),
    () => restarted.revision(note.id, revision.id),
    () => restarted.setWritable(lib.id, true)
  ]) assert.throws(access, { statusCode: 404 })
  assert.equal(restarted.read(freshNote.id).text, saved.text)
})

test('replaced or missing roots cannot be authorized for writing but can always be disconnected', t => {
  const { store, external, base } = fixture(t)
  const lib = store.connect('课程', external)
  fs.renameSync(external, join(base, '旧目录'))
  fs.mkdirSync(external)
  assert.throws(() => store.setWritable(lib.id, true), { statusCode: 403 })
  assert.deepEqual(fs.readdirSync(external), [])
  fs.rmdirSync(external)
  store.disconnect(lib.id)
  assert.deepEqual(store.list(), [])
})

test('hidden files, hardlinks, special names and cross-library folders are rejected', t => {
  const { store, external, base } = fixture(t)
  fs.mkdirSync(join(external, '.obsidian'))
  fs.writeFileSync(join(external, '.obsidian', 'private.md'), 'private')
  fs.writeFileSync(join(external, '.private.md'), 'private')
  fs.writeFileSync(join(external, 'config.json'), '{}')
  fs.writeFileSync(join(base, '外部.md'), 'private')
  fs.linkSync(join(base, '外部.md'), join(external, '别名.md'))
  const lib = store.connect('外接', external, true)
  const other = store.create('独立')
  const entries = store.entries(lib.id)
  assert.deepEqual(entries.map(e => e.path), ['实验'])
  assert.throws(() => store.createNote(other.id, '越界', entries[0].id), { statusCode: 403 })
  assert.throws(() => store.createNote(lib.id, '笔记', '../'), { statusCode: 404 })
  for (const bad of ['../越界', '..\\escape', '/etc/file', 'NUL', '.hidden', 'a:b', '一/二', ' '])
    assert.throws(() => store.createNote(lib.id, bad), { statusCode: 422 })
  const safe = store.createNote(lib.id, 'Safe')
  assert.throws(() => store.createNote(lib.id, 'safe'), { statusCode: 409 })
  fs.linkSync(join(external, safe.path), join(base, '新别名.md'))
  assert.throws(() => store.read(safe.id), { statusCode: 403 })
  assert.throws(() => store.save(safe.id, safe.version, '覆盖'), { statusCode: 403 })
  assert.equal(fs.readFileSync(join(base, '新别名.md'), 'utf8'), safe.text)
})

test('swapped folder symlinks and replaced library roots invalidate issued IDs', t => {
  const { store, external, base, folder } = fixture(t)
  const lib = store.connect('外接', external, true)
  const dir = store.entries(lib.id)[0]
  const note = store.createNote(lib.id, '测试', dir.id)
  const outside = join(base, '未授权')
  fs.mkdirSync(outside)
  fs.writeFileSync(join(outside, '测试.md'), '未授权')
  fs.renameSync(folder, join(base, '原目录'))
  fs.symlinkSync(outside, folder, 'junction')
  assert.deepEqual(store.entries(lib.id), [])
  assert.throws(() => store.read(note.id), { statusCode: 403 })
  assert.throws(() => store.createNote(lib.id, '新建', dir.id), { statusCode: 403 })
  assert.throws(() => store.connect('链接', folder, true))
  fs.renameSync(external, join(base, '旧库'))
  fs.mkdirSync(external)
  assert.throws(() => store.entries(lib.id), { statusCode: 403 })
  assert.throws(() => store.createNote(lib.id, '新建'), { statusCode: 403 })
  assert.deepEqual(fs.readdirSync(external), [])
})
