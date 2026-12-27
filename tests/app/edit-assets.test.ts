import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import test, { type TestContext } from 'node:test'
import { Libraries, librarySchema, permissionSchema } from '../../packages/storage/libraries.ts'

const text = '\uFEFF# 课程\r\n\r\n个人批注\r\n\r\n![[图 一.png|320]]\r\n\r\n[[原理#段落|延伸]]\r\n'
const draft = text.replace('课程', '学习记录')

function fixture(t: TestContext) {
  const base = fs.mkdtempDisposableSync(join(tmpdir(), 'study-edit-'))
  const data = join(base.path, '应用')
  const root = join(base.path, '笔记')
  const folder = join(root, '练习')
  const file = join(folder, '课程.md')
  const asset = join(root, '图 一.png')
  const linked = join(folder, '原理.md')
  fs.mkdirSync(data)
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(asset, Buffer.from([1, 2, 3]))
  fs.writeFileSync(linked, '# 段落')
  fs.writeFileSync(file, text)
  const db = new DatabaseSync(':memory:')
  db.exec(librarySchema)
  db.exec(permissionSchema)
  t.after(() => { db.close(); base.remove() })
  const store = new Libraries(db, data)
  const lib = store.connect('学习', root, true)
  const note = store.read(store.entries(lib.id).find(entry => entry.path === '练习/课程.md')!.id)
  const assets = store.editAssets(note.id, text)
  const backup = join(data, 'libraries', lib.id, 'work', '.study-backups', note.version + '.md')
  return { store, lib, note, assets, asset, linked, file, folder, root, backup, outside: base.path }
}

test('the edit snapshot follows preview link resolution and ignores escaped examples, code and URLs', t => {
  const { store, note, folder, root, outside } = fixture(t)
  fs.writeFileSync(join(root, '课件.pdf'), '课程')
  for (const dir of ['A', 'B']) {
    fs.mkdirSync(join(root, dir))
    fs.writeFileSync(join(root, dir, '入口.md'), dir)
  }
  fs.writeFileSync(join(outside, '外部.md'), '不会读到这段文字')
  fs.linkSync(join(outside, '外部.md'), join(folder, '硬链接.md'))
  fs.symlinkSync(outside, join(folder, '越界'), 'junction')
  const assets = store.editAssets(note.id, [
    '---', 'title: "[[属性]]"', '---', '# 概念', '',
    '[[原理#段落|下一课]] ![[图 一.png|180]] ![同图](../图%20一.png) [材料][ref]',
    '[[入口]] [[丢失]] [不支持](../附件.zip) [越界](../../外部.md) [[硬链接]] [[越界/外部]]',
    '[[#概念]] [锚点](#概念) [[课程]] [网络](https://example.org/) ![[https://example.org/image.png]]',
    '\\[[字面内容]] ' + '\x60[[代码]]\x60', '',
    '~~~mermaid', 'A[[图表]]', '~~~', '', '[ref]: ../课件.pdf'
  ].join('\r\n'))
  const status = Object.fromEntries(assets.map(a => [a.target, a.status]))
  assert.deepEqual(status, {
    '原理#段落': 'verified', '图 一.png': 'verified', '../图 一.png': 'verified', '../课件.pdf': 'verified',
    '入口': 'ambiguous', '丢失': 'missing', '../附件.zip': 'unsupported', '../../外部.md': 'missing',
    '硬链接': 'missing', '越界/外部': 'missing'
  })
  const verified = assets.filter(a => a.status === 'verified')
  assert.equal(verified.filter(a => a.kind === 'asset').length, 3)
  assert.equal(new Set(verified.map(a => a.id)).size, 3)
  assert.ok(verified.every(a => a.path && a.version?.length === 64))
  assert.ok(!JSON.stringify(assets).includes(outside))
  assert.deepEqual(store.editAssets(note.id, '\uFEFF~~~\n[[代码]]\n~~~'), [])
  for (const header of ['---\n---', '---\nlink: [[属性]]\n...', '+++\nlink = "[[属性]]"\n+++']) {
    const items = store.editAssets(note.id, header + '\n[[原理]]\n\n---\n')
    assert.deepEqual(items.map(a => a.target), ['原理'])
  }
})

test('reordering references preserves their versions, history and byte-exact restoration', t => {
  const { store, note, assets, asset, file, backup } = fixture(t)
  const moved = '# 新标题\r\n\r\n[[原理#段落|延伸]]\r\n\r\n个人批注\r\n\r\n![[图 一.png|320]]\r\n'
  assert.deepEqual(store.editAssets(note.id, moved), assets)
  assert.throws(() => store.saveEdit(note.id, note.version, text, assets), { code: 'NO_CHANGE' })
  const saved = store.saveEdit(note.id, note.version, moved, assets)
  assert.equal(store.history(note.id)[0].id, saved.revisionId)
  assert.equal(store.revision(note.id, saved.revisionId).text, text)
  assert.deepEqual(fs.readFileSync(backup), Buffer.from(text))
  assert.equal(fs.readFileSync(file, 'utf8'), moved)
  const restored = store.saveEdit(note.id, saved.note.version, store.revision(note.id, saved.revisionId).text, assets)
  assert.equal(store.revision(note.id, restored.revisionId).text, moved)
  assert.deepEqual(fs.readFileSync(file), Buffer.from(text))
  assert.deepEqual(fs.readFileSync(asset), Buffer.from([1, 2, 3]))
})

test('changed targets, newly ambiguous names and dropped duplicate images invalidate approval', t => {
  const { store, note, assets, asset, linked, root } = fixture(t)
  const guard = { code: 'ASSETS_CHANGED' }
  assert.throws(() => store.saveEdit(note.id, note.version, draft, []), guard)
  const twice = store.editAssets(note.id, text + '\r\n![[图 一.png]]')
  assert.throws(() => store.saveEdit(note.id, note.version, draft, twice), guard)
  fs.appendFileSync(linked, '变更')
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), guard)
  fs.writeFileSync(linked, '# 段落')
  fs.mkdirSync(join(root, '其他'))
  const other = join(root, '其他', '图 一.png')
  fs.copyFileSync(asset, other)
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), guard)
  fs.unlinkSync(other)
  fs.writeFileSync(asset, Buffer.from([3, 2, 1]))
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), guard)
  assert.throws(() => store.copyEdit(note.id, '副本', draft, assets), guard)
  assert.deepEqual(store.history(note.id), [])
  assert.deepEqual(store.read(note.id), note)
})

test('after an external annotation the draft can only be saved as a new sibling without shadowing links', t => {
  const { store, note, assets, folder, root, file } = fixture(t)
  fs.appendFileSync(file, '新增批注')
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), { statusCode: 412 })
  assert.deepEqual(store.history(note.id), [])
  const copy = store.copyEdit(note.id, '副本', draft, assets)
  assert.equal(copy.path, '练习/副本.md')
  assert.deepEqual(store.editAssets(copy.id, copy.text), assets)
  assert.throws(() => store.copyEdit(note.id, '副本', draft, assets), { code: 'ALREADY_EXISTS' })
  assert.throws(() => store.copyEdit(note.id, '../副本', draft, assets), { code: 'INVALID_NAME' })
  fs.writeFileSync(join(root, '全库唯一.md'), '原文')
  const link = '[[全库唯一]]'
  assert.throws(() => store.copyEdit(note.id, '全库唯一', link, store.editAssets(note.id, link)), { code: 'ASSETS_CHANGED' })
  assert.ok(!fs.existsSync(join(folder, '全库唯一.md')))
  assert.equal(fs.readFileSync(file, 'utf8'), text + '新增批注')
  fs.renameSync(file, join(folder, '已移动.md'))
  assert.throws(() => store.copyEdit(note.id, '课程', '草稿', []), { code: 'ALREADY_EXISTS' })
  assert.equal(fs.existsSync(file), false)
})

test('dependencies are checked again between backup and the atomic rename', t => {
  const { store, note, assets, asset, file, backup } = fixture(t)
  const write = fs.writeFileSync
  t.mock.method(fs, 'writeFileSync', (path: string, data: Buffer, options: fs.WriteFileOptions) => {
    write(path, data, options)
    if (path.endsWith(note.version + '.md')) write(asset, '外部更换截图')
  })
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), { code: 'SAVE_FAILED' })
  assert.equal(fs.readFileSync(backup, 'utf8'), text)
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  assert.equal(fs.readFileSync(asset, 'utf8'), '外部更换截图')
  assert.deepEqual(store.history(note.id), [])
})

test('a changed attachment during staging also prevents publication of a sibling copy', t => {
  const { store, note, assets, folder, file, linked } = fixture(t)
  const write = fs.writeFileSync
  t.mock.method(fs, 'writeFileSync', (path: string, data: Buffer, options: fs.WriteFileOptions) => {
    write(path, data, options)
    if (path.includes('.study-publish-')) write(linked, '原理已更新')
  })
  assert.throws(() => store.copyEdit(note.id, '副本', draft, assets), { code: 'CREATE_FAILED' })
  assert.equal(fs.existsSync(join(folder, '副本.md')), false)
  assert.equal(fs.readFileSync(linked, 'utf8'), '原理已更新')
  assert.equal(fs.readFileSync(file, 'utf8'), text)
})

test('a failed or altered backup prevents replacement and is not a successful receipt', t => {
  const { store, note, assets, file, backup } = fixture(t)
  const write = fs.writeFileSync
  const failed = t.mock.method(fs, 'writeFileSync', (path: string, data: Buffer, options: fs.WriteFileOptions) => {
    if (path.endsWith(note.version + '.md')) throw Error('disk full')
    write(path, data, options)
  })
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), { code: 'SAVE_FAILED' })
  failed.mock.restore()
  fs.writeFileSync(backup, '损坏的历史文件')
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), { code: 'SAVE_FAILED' })
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  assert.deepEqual(store.history(note.id), [])
})

test('read-only and disconnected libraries cannot reuse prior edit approvals or reference data', t => {
  const { store, lib, note, assets } = fixture(t)
  store.setWritable(lib.id, false)
  assert.deepEqual(store.editAssets(note.id, text), assets)
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), { code: 'READ_ONLY' })
  assert.throws(() => store.copyEdit(note.id, '副本', draft, assets), { code: 'READ_ONLY' })
  store.disconnect(lib.id)
  assert.throws(() => store.editAssets(note.id, text), { statusCode: 404 })
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets), { statusCode: 404 })
  assert.throws(() => store.copyEdit(note.id, '副本', draft, assets), { statusCode: 404 })
})

test('an unlinked research source changing during backup blocks a write even without any Markdown links', t => {
  const { store, lib, note, file } = fixture(t)
  const target = store.createNote(lib.id, '未链接的草稿', undefined, '旧步骤')
  const sources = [{ noteId: note.id, version: note.version }]
  const write = fs.writeFileSync
  t.mock.method(fs, 'writeFileSync', (path: string, data: Buffer, options: fs.WriteFileOptions) => {
    write(path, data, options)
    if (path.endsWith(target.version + '.md')) write(file, '备份期间更改依据')
  })
  assert.throws(() => store.saveEdit(target.id, target.version, '新步骤', [], sources), { code: 'SAVE_FAILED' })
  assert.equal(store.read(note.id).text, '备份期间更改依据')
  assert.deepEqual(store.read(target.id), target)
  assert.deepEqual(store.history(target.id), [])
})

test('sibling copies recheck research sources as well as attachments before creating the destination', t => {
  const { store, lib, note, assets, file, folder, root } = fixture(t)
  const evidence = store.createNote(lib.id, '发布说明', undefined, '版本一')
  const sources = [{ noteId: evidence.id, version: evidence.version }]
  const write = fs.writeFileSync
  t.mock.method(fs, 'writeFileSync', (path: string, data: Buffer, options: fs.WriteFileOptions) => {
    write(path, data, options)
    if (path.includes('.study-publish-')) write(join(root, evidence.path), '版本二')
  })
  assert.throws(() => store.copyEdit(note.id, '副本', draft, assets, sources), { code: 'CREATE_FAILED' })
  assert.equal(store.read(evidence.id).text, '版本二')
  assert.equal(fs.existsSync(join(folder, '副本.md')), false)
  assert.equal(fs.readFileSync(file, 'utf8'), text)
  assert.throws(() => store.copyEdit(note.id, '副本', draft, assets, sources), { code: 'SOURCE_CHANGED' })
})

test('all selected sources must match the same library and version, including the edited note itself', t => {
  const { store, note, assets } = fixture(t)
  const local = assets.find(entry => entry.kind === 'note')!
  const source = { noteId: local.id, version: local.version }
  const self = { noteId: note.id, version: note.version }
  const other = store.createNote(store.create('其他库').id, '原理', undefined, '# 段落')
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets, [
    { noteId: other.id, version: other.version }
  ]), { code: 'PATH_DENIED' })
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets, [
    source, { noteId: source.noteId, version: 'obsolete' }
  ]), { code: 'SOURCE_CHANGED' })
  assert.throws(() => store.saveEdit(note.id, note.version, draft, assets, [
    { noteId: self.noteId }
  ]), { code: 'SOURCE_CHANGED' })
  const sources = [source, self, source, { version: 'external' }]
  const copy = store.copyEdit(note.id, '引用自原文', draft, assets, sources)
  assert.equal(copy.text, draft)
  const saved = store.saveEdit(note.id, note.version, draft, assets, sources)
  assert.deepEqual(store.read(note.id), saved.note)
  const restored = store.saveEdit(note.id, saved.note.version, store.revision(note.id, saved.revisionId).text, assets)
  assert.deepEqual(restored.note, note)
})
