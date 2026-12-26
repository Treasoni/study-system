import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { absolute, child, digest, ensure, sha, stat } from '../../src/migration/storage.mjs'
import { publish } from '../../src/publishing/atomic.mjs'
import { claim, note, source } from './sample.mjs'
import { suggest } from './model.mjs'

const original = '骑行练习/平均速度.md'
const picture = '骑行练习/路线.svg'
const signature = 'study-system/phase0/v1'
const exclusive = { flag: 'wx', mode: 0o600, flush: true }

function regular(root, name) {
  const file = child(root, name)
  const info = stat(file)
  ensure(info?.isFile() && info.nlink === 1 && absolute(file) === file, '测试库文件缺失或路径异常。')
  return file
}

function initialize(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const base = absolute(dataDir)
  const root = child(base, 'study-phase0')
  if (!stat(root)) {
    // Publish a complete fixture in one rename. Never seed missing files in an existing library.
    const temp = fs.mkdtempSync(join(base, '.init-'))
    fs.mkdirSync(join(temp, '骑行练习'))
    fs.mkdirSync(join(temp, 'work'))
    fs.writeFileSync(join(temp, 'marker'), signature, exclusive)
    fs.writeFileSync(join(temp, original), note, exclusive)
    fs.writeFileSync(join(temp, picture), fs.readFileSync(new URL('./web/route.svg', import.meta.url)), exclusive)
    fs.renameSync(temp, root)
  }
  ensure(fs.readFileSync(regular(root, 'marker'), 'utf8') === signature, '需要专用测试库。')
  for (const name of ['tasks.sqlite', 'tasks.sqlite-journal', 'tasks.sqlite-wal', 'tasks.sqlite-shm']) {
    if (stat(child(root, name))) regular(root, name)
  }
  return root
}

function readNote(path) {
  ensure(stat(path).size <= 65536, '测试笔记超过大小限制。')
  const data = fs.readFileSync(path)
  const body = data.toString('utf8')
  ensure(data.equals(Buffer.from(body)), '测试笔记须为 UTF-8 文本。')
  return body
}

function replaceLine(text, before, after) {
  const lines = text.split('\n')
  ensure(lines.filter(line => line === before).length === 1, '示例段落有变化，已停止改稿。')
  lines[lines.indexOf(before)] = after
  return lines.join('\n')
}

function reject(message) {
  throw Object.assign(Error(message), { statusCode: 409 })
}

// One exercise, one writer. The journal survives process exit independently of the Markdown file.
export function openLibrary(dataDir, model) {
  const root = initialize(dataDir)
  const db = new DatabaseSync(child(root, 'tasks.sqlite'))
  let job, active, closed = false
  const target = () => regular(root, original)
  const asset = () => regular(root, picture)
  const backup = hash => regular(root, 'work/.study-backups/' + hash + '.md')
  const currentText = () => readNote(target())

  function update(status, message, changes = {}) {
    const next = { ...job, ...changes, status, message, version: job.version + 1 }
    db.prepare('UPDATE job SET state = ? WHERE id = 1').run(JSON.stringify(next))
    job = next
  }

  function unchanged() {
    return digest(target()) === job.base && digest(asset()) === job.asset
  }

  function recover() {
    if (job.status === 'generating') {
      update('interrupted', '上一次生成中断，原文未改动。请重新核查。')
    } else if (job.status === 'committing') {
      // File rename and SQLite commit cannot be atomic together. Never replay a write
      // or issue a success receipt based only on a matching target.
      if (unchanged()) {
        update(job.operation === 'apply' ? 'review' : 'restore_review', '写入中断，原文未变。请再次核对并确认。')
      } else {
        update('conflict', '写入中断且文件已变化。请人工核对笔记和备份，系统不会重复写入。', { preview: null })
      }
    }
  }

  try {
    db.exec(`PRAGMA locking_mode = EXCLUSIVE;
      PRAGMA synchronous = FULL;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS job (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (version INTEGER PRIMARY KEY, data TEXT NOT NULL);
      COMMIT;`)
    db.prepare('INSERT OR IGNORE INTO job VALUES (1, ?)').run(JSON.stringify({
      status: 'ready', version: 1, preview: null, receipt: null, message: ''
    }))
    job = JSON.parse(db.prepare('SELECT state FROM job WHERE id = 1').get().state)
    currentText()
    asset()
    recover()
  } catch (error) {
    db.close()
    throw error
  }

  function conflict(message) {
    update('conflict', message, { preview: null })
  }

  function state() {
    if (['review', 'restore_review'].includes(job.status) &&
        (!unchanged() || job.sourceHash !== sha(JSON.stringify(source))))
      conflict('笔记、材料或附件已经变化，旧预览失效。已保留最新内容。')
    if (job.status === 'applied' && (digest(target()) !== job.receipt.digest || digest(asset()) !== job.asset))
      conflict('写入后笔记或附件有新改动，已停止自动恢复。请人工核对备份。')
    const { version, status, message, preview, receipt } = job
    return { version, status, message, preview, receipt, source, note: currentText(), model: model.name }
  }

  function generate() {
    const text = currentText()
    if (text.split('\n').filter(line => line === claim).length !== 1)
      reject('找不到唯一的原始练习段落。请保留现有文件，改用新的测试库。')
    const controller = new AbortController()
    active = controller
    update('generating', '正在对照练习材料核查计算。', {
      base: sha(text), asset: digest(asset()), sourceHash: sha(JSON.stringify(source)),
      receipt: null, preview: null
    })
    // Only the fixed exercise and reference go to the provider, never local edits.
    suggest(model, controller.signal).then(preview => {
      if (closed || active !== controller) return
      if (!unchanged()) return conflict('核查期间笔记或附件已被修改，请重新核查。')
      const body = replaceLine(text, preview.before, preview.after)
      update('review', '已找到一处可以修改的内容。', { preview, expected: sha(body) })
    }, error => {
      if (!closed && active === controller) update('interrupted', error.message)
    }).catch(() => {
      if (!closed && active === controller) conflict('无法核对测试库文件，请检查文件后重试。')
    }).finally(() => { if (active === controller) active = null })
  }

  function previewRestore() {
    const { receipt, preview } = job
    if (digest(target()) !== receipt.digest || digest(asset()) !== job.asset)
      reject('写入后笔记或附件发生变化，已停止恢复。')
    const saved = readNote(backup(receipt.original))
    if (sha(saved) !== receipt.original ||
        replaceLine(currentText(), preview.after, preview.before) !== saved)
      reject('备份与原文不符，已停止恢复。')
    update('restore_review', '请确认是否恢复修改前的原稿。', {
      base: receipt.digest, expected: receipt.original,
      preview: { ...preview, before: preview.after, after: preview.before }
    })
  }

  function commit(operation) {
    const { base, preview, expected, asset: assetHash } = job
    if (!unchanged()) reject('预览已过期，请重新核对。')
    const text = replaceLine(currentText(), preview.before, preview.after)
    if (sha(text) !== expected) reject('预览内容已变化，请重新核对。')
    const dependencies = [[asset(), assetHash]]
    if (operation === 'restore') dependencies.push([backup(expected), expected])
    update('committing', '正在备份和写回。', { operation })
    try {
      const draft = child(root, 'work/' + job.version + '.md')
      fs.writeFileSync(draft, text, exclusive)
      const { backup: saved } = publish({ body: text, assets: [], dependencies },
        draft, text, target(), base, { strict: true, quiet: true })
      ensure(digest(target()) === expected && digest(saved) === base && digest(asset()) === assetHash,
        '无法核实写入结果。')
      const receipt = { operation, time: new Date().toISOString(), digest: expected, original: base }
      db.exec('BEGIN')
      db.prepare('INSERT INTO receipts VALUES (?, ?)').run(job.version, JSON.stringify(receipt))
      if (operation === 'apply')
        update('applied', '修改已保存，原稿已备份。', { receipt })
      else update('restored', '已恢复原稿，附件保持不变。', { receipt, preview: null })
      db.exec('COMMIT')
    } catch {
      if (db.isTransaction) db.exec('ROLLBACK')
      job = JSON.parse(db.prepare('SELECT state FROM job WHERE id = 1').get().state)
      conflict('未能核实备份或写入结果。请检查测试库，系统不会自动重试。')
      reject(job.message)
    }
  }

  function action(command, version) {
    const snapshot = state()
    if (snapshot.version !== version) reject('任务进度已经变化，请核对最新内容。')
    const status = snapshot.status
    if (command === 'generate' && ['ready', 'restored', 'interrupted', 'conflict'].includes(status)) {
      generate()
    } else if (command === 'cancel' && ['generating', 'review', 'restore_review'].includes(status)) {
      active?.abort()
      active = null
      if (status === 'restore_review') {
        const { before, after } = job.preview
        update('applied', '已取消恢复。', { preview: { ...job.preview, before: after, after: before } })
      } else update('ready', '已取消，原文未改动。', { preview: null })
    } else if (command === 'approve' && status === 'review') commit('apply')
    else if (command === 'preview-restore' && status === 'applied') previewRestore()
    else if (command === 'restore' && status === 'restore_review') commit('restore')
    else reject('当前步骤不允许此操作，请刷新后重试。')
    return state()
  }
  return { state, action, close() { closed = true; active?.abort(); db.close() } }
}
