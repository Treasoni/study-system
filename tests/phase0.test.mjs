import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { openLibrary } from '../apps/phase0/library.mjs'
import { provider, suggest } from '../apps/phase0/model.mjs'
import { note, quote } from '../apps/phase0/sample.mjs'
import { sha } from '../src/migration/storage.mjs'

function fixture(t, model = { name: null }) {
  const dir = fs.mkdtempSync(join(tmpdir(), '学习 验收-'))
  const root = join(dir, 'study-phase0')
  let lib = openLibrary(dir, model)
  const state = () => lib.state()
  const action = (name, version = state().version) => lib.action(name, version)
  t.after(() => {
    lib.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return {
    dir, root, file: join(root, '骑行练习', '平均速度.md'), image: join(root, '骑行练习', '路线.svg'),
    state, action,
    async review() {
      action('generate')
      await tick()
      assert.equal(state().status, 'review')
      return state()
    },
    restart(whileOffline) {
      lib.close()
      whileOffline?.()
      lib = openLibrary(dir, model)
    }
  }
}

test('demo uses one writer, explicit approval and reversible receipts across restarts', async t => {
  const f = fixture(t)
  assert.throws(() => openLibrary(f.dir, { name: null }), /locked|busy/i)
  assert.throws(() => f.action('approve'), /不允许/)
  const draft = await f.review()
  assert.equal(draft.note, note)
  assert.equal(draft.preview.model, null)
  assert.equal(draft.preview.quote, quote)
  f.restart()
  assert.deepEqual(f.state(), draft)
  const saved = f.action('approve')
  assert.equal(saved.receipt.digest, sha(saved.note))
  assert.equal(saved.receipt.original, sha(note))
  assert.throws(() => f.action('approve', draft.version), /变化/)
  assert.throws(() => f.action('restore'), /不允许/)
  f.restart()
  assert.deepEqual(f.state(), saved)
  f.action('preview-restore')
  assert.deepEqual(f.action('cancel').preview, saved.preview)
  assert.equal(f.state().note, saved.note)
  f.action('preview-restore')
  const restored = f.action('restore')
  assert.equal(restored.receipt.digest, sha(note))
  assert.equal(restored.note, note)
})

test('cancelling generation or review invalidates the old approval and preserves the fixture', async t => {
  const f = fixture(t)
  f.action('generate')
  f.action('cancel')
  await tick()
  assert.equal(f.state().status, 'ready')
  const draft = await f.review()
  f.action('cancel')
  assert.throws(() => f.action('approve', draft.version), /变化/)
  assert.equal(f.state().note, note)
  assert.deepEqual(fs.readdirSync(join(f.root, 'work')), [])
})

test('stale approvals never overwrite outside annotations or replaced attachments', async t => {
  const f = fixture(t)
  const draft = await f.review()
  fs.appendFileSync(f.file, '\n我的批注。')
  assert.throws(() => f.action('approve', draft.version), /变化/)
  assert.equal(f.state().status, 'conflict')
  const next = await f.review()
  fs.appendFileSync(f.image, '\n')
  assert.throws(() => f.action('approve', next.version), /变化/)
  assert.equal(f.state().note, note + '\n我的批注。')
})

test('a damaged backup or a subsequent annotation blocks restore', async t => {
  const f = fixture(t)
  await f.review()
  const saved = f.action('approve')
  const path = join(f.root, 'work', '.study-backups', sha(note) + '.md')
  fs.writeFileSync(path, '损坏')
  assert.throws(() => f.action('preview-restore'), /不符/)
  fs.writeFileSync(path, note)
  const preview = f.action('preview-restore')
  fs.appendFileSync(f.file, '附注')
  assert.throws(() => f.action('restore', preview.version), /变化/)
  assert.equal(f.state().note, saved.note + '附注')
})

test('a partial generation is not silently retried on startup', async t => {
  const f = fixture(t)
  f.action('generate')
  f.restart()
  await tick()
  assert.equal(f.state().status, 'interrupted')
  assert.equal(f.state().note, note)
})

test('a lost receipt never turns an uncertain file change into success', async t => {
  const f = fixture(t)
  const draft = await f.review()
  f.restart(() => {
    const db = new DatabaseSync(join(f.root, 'tasks.sqlite'))
    const job = JSON.parse(db.prepare('SELECT state FROM job').get().state)
    db.prepare('UPDATE job SET state=?').run(JSON.stringify({ ...job, status: 'committing', operation: 'apply' }))
    db.close()
    fs.writeFileSync(f.file, note.replace(draft.preview.before, draft.preview.after))
  })
  assert.equal(f.state().status, 'conflict')
  assert.equal(f.state().receipt, null)
  assert.throws(() => f.action('approve'), /不允许/)
})

test('a configured model cannot silently fall back to a demo or receive local annotations', async t => {
  const model = provider({ STUDY_MODEL_URL: 'http://127.0.0.1:1234/v1/chat/completions', STUDY_MODEL: 'test' })
  const f = fixture(t, model)
  fs.appendFileSync(f.file, '私有批注')
  const replies = ['恶意链接 [14.4 千米速度](file:///tmp)', '平均速度为每小时 14.4 千米。']
  let sent
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    sent = options.body
    return Response.json({ choices: [{ message: { content: replies.shift() } }], usage: { total_tokens: 88 } })
  })
  f.action('generate')
  await tick()
  assert.equal(f.state().status, 'interrupted')
  assert.doesNotMatch(sent, /私有批注/)
  const result = await f.review()
  assert.equal(result.preview.model, 'test')
  assert.equal(result.preview.tokens, 88)
  assert.match(f.action('approve').note, /私有批注/)
})

test('reject incomplete configuration, non-local plaintext, redirects and oversized responses', async t => {
  assert.throws(() => provider({ STUDY_MODEL: 'test' }))
  assert.throws(() => provider({ STUDY_MODEL_URL: 'http://example.org', STUDY_MODEL: 'test' }))
  const model = provider({ STUDY_MODEL_URL: 'https://example.org', STUDY_MODEL: 'test' })
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init.redirect, 'error')
    return new Response('x'.repeat(65537))
  })
  await assert.rejects(suggest(model, new AbortController().signal), /过长/)
})
