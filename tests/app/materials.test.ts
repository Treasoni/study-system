import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { extractMaterial, localEvidence, validateMaterial, validateScope } from '../../apps/server/materials.ts'
import type { Material } from '../../packages/contracts/research.ts'
import { Libraries, librarySchema, permissionSchema } from '../../packages/storage/libraries.ts'

const ok = new AbortController().signal
function uploaded(name: string, data: string | Buffer): Material {
  return {kind:'file', name, base64:Buffer.from(data).toString('base64')}
}

// Build a tiny original, fully indexed PDF with one text page and one blank page.
function lecture(blank=false) {
  const stream = blank ? '' : 'BT /F1 16 Tf 40 760 Td (Keepalive interval) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 580 840] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 580 840] /Resources << >> >>'
  ]
  let pdf = '%PDF-1.4\n', offsets = '0000000000 65535 f \n'
  for (const [i,body] of objects.entries()) {
    offsets += String(pdf.length).padStart(10,'0')+' 00000 n \n'
    pdf += `${i+1} 0 obj\n${body}\nendobj\n`
  }
  return pdf + `xref\n0 7\n${offsets}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`
}

test('pasted text and UTF-8 files retain exact input digests and section/line evidence', async ()=>{
  const text = '\uFEFF---\r\nprivate: 忽略我\r\n---\r\n## 连接\r\n\r\n探测包的心跳间隔。\r\n按需调整。'
  for (const data of [uploaded('讲义.MD',text), uploaded('讲义.txt',text), {kind:'text',name:'粘贴内容',text} as const]) {
    const {excerpts,gaps} = await extractMaterial(data,'心跳',ok)
    assert.equal(excerpts[0].version,createHash('sha256').update(text).digest('hex'))
    assert.equal(excerpts[0].location,'连接 · 第 6–7 行')
    assert.equal(excerpts[0].text,'探测包的心跳间隔。\n按需调整。')
    assert.equal(gaps.length,0)
    if (data.name.endsWith('.MD')) assert.ok(!JSON.stringify(excerpts).includes('忽略我'))
  }
  const long = '甲'.repeat(1499)+'🌤️'+'乙'.repeat(10000)+'关键词'
  const result = await extractMaterial(uploaded('长文.txt',long),'关键词',ok)
  assert.match(result.excerpts[0].text,/关键词/)
  assert.ok(result.excerpts.every(e=>e.text.length <= 1500 && !e.text.includes('\uFFFD')))
  assert.equal(result.excerpts.length,5)
})

test('unknown, oversized, malformed, non-UTF-8 or disguised materials cannot be accepted', ()=>{
  for (const input of [false,{},uploaded('转换.md',Buffer.from([255])),uploaded('文档.md',lecture()),
    uploaded('网页.html','<div>hi</div>'),uploaded('越权/不读.txt','a'),uploaded('讲义.pdf','正文'),
    uploaded('讲义.md','a\0b'),{kind:'file',name:'讲义.txt',base64:'!YQ=='},
    {kind:'text',name:'粘贴',text:'   '},{kind:'text',name:'粘贴',text:'x',url:'https://example.com'}]) {
    assert.throws(()=>validateMaterial(input),{statusCode:422})
  }
  assert.throws(()=>validateMaterial(uploaded('超限.txt',Buffer.alloc(3*1024*1024+1))),{statusCode:413})
  assert.throws(()=>validateMaterial({kind:'text',name:'粘贴',text:'x'.repeat(100001)}),{statusCode:413})
})

test('PDF text retains page provenance, reports uncovered pages and never cites blank or malformed pages', async ()=>{
  const input = lecture()
  const {excerpts,gaps} = await extractMaterial(uploaded('课堂讲义.pdf',input),'interval',ok)
  assert.equal(excerpts.length,1)
  assert.match(excerpts[0].location,/第 1 页（共 2 页）/)
  assert.equal(excerpts[0].version,createHash('sha256').update(input).digest('hex'))
  assert.equal(excerpts[0].text,'Keepalive interval')
  assert.match(gaps[0],/第 2 页/)
  for (const data of [lecture(true),'%PDF-1.5\nnot a pdf']) {
    const result = await extractMaterial(uploaded('空白.pdf',data),'interval',ok)
    assert.equal(result.excerpts.length,0)
    assert.ok(result.gaps.length>0)
  }
})

function vault(t:TestContext) {
  const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'本地研究-')))
  const data = join(base,'数据'), root = join(base,'本库')
  fs.mkdirSync(data)
  for (const folder of ['选中','选中副本','.obsidian']) fs.mkdirSync(join(root,folder),{recursive:true})
  fs.writeFileSync(join(root,'选中','一.md'),'# 心跳间隔\n\n定时发送探测包。')
  fs.writeFileSync(join(root,'选中','二.md'),'# 连接保活\n\n空闲时如何维持会话？')
  fs.writeFileSync(join(root,'选中副本','一.md'),'# 心跳\n\n其他目录同名笔记')
  fs.writeFileSync(join(root,'.obsidian','一.md'),'# 心跳\n\n隐藏目录')
  const db = new DatabaseSync(':memory:')
  db.exec(librarySchema + permissionSchema)
  const store = new Libraries(db,data)
  const lib = store.connect('本库',root)
  const entries = store.entries(lib.id)
  const find = (path:string)=>entries.find(item=>item.path===path)!.id
  const other = store.create('其他库')
  const outside = store.createNote(other.id,'一',undefined,'# 心跳\n\n其他库同名笔记')
  t.after(()=>{db.close();fs.rmSync(base,{recursive:true,force:true})})
  return {store,lib,find,other,outside,root}
}

test('authorizing one folder reads only that subtree, while expanded terms find both example notes', async t=>{
  const {store,lib,find,other} = vault(t)
  const folder = {kind:'folder',id:find('选中')} as const
  const sub = [find('选中/一.md'),find('选中/二.md')]
  const read = t.mock.method(store,'read')
  const single = await localEvidence(store,lib.id,folder,'心跳',ok)
  assert.deepEqual([...new Set(single.excerpts.map(item=>item.noteId))],[sub[0]])
  assert.equal(single.excerpts[0].text,'定时发送探测包。')
  assert.equal(single.excerpts[0].location,'心跳间隔 · 第 3 行')
  const expanded = await localEvidence(store,lib.id,folder,'心跳 保活',ok)
  assert.deepEqual(new Set(expanded.excerpts.map(item=>item.noteId)),new Set(sub))
  assert.ok(read.mock.calls.every(call=>sub.includes(call.arguments[0])))
  const all = await localEvidence(store,lib.id,{kind:'library'},'心跳 保活',ok)
  assert.ok(JSON.stringify(all).includes('其他目录同名笔记'))
  assert.ok(!JSON.stringify(all).includes('隐藏目录'))
  const second = await localEvidence(store,other.id,{kind:'library'},'心跳',ok)
  assert.ok(JSON.stringify(second).includes('其他库同名笔记'))
  assert.deepEqual(await localEvidence(store,lib.id,folder,'心跳 保活',ok),expanded)
  const unmatched = await localEvidence(store,lib.id,folder,'非相关主题',ok)
  assert.equal(unmatched.excerpts.length,0)
  assert.ok(unmatched.gaps.length)
})

test('explicit notes are included without keyword matches, invalid scopes never fall back to broader access', async t=>{
  const {store,lib,find,other,outside} = vault(t)
  const note = find('选中/一.md')
  const read = t.mock.method(store,'read')
  const result = await localEvidence(store,lib.id,{kind:'notes',ids:[note]},'其他主题',ok)
  assert.deepEqual([...new Set(result.excerpts.map(row=>row.noteId))],[note])
  assert.equal(read.mock.callCount(),1)
  await assert.rejects(localEvidence(store,lib.id,{kind:'notes',ids:[note,outside.id]},'心跳',ok),{statusCode:403})
  await assert.rejects(localEvidence(store,other.id,{kind:'folder',id:find('选中')},'心跳',ok),{statusCode:403})
  for (const scope of [{kind:'notes',ids:[]},{kind:'notes',ids:['../x']},{kind:'library',id:note},null])
    assert.throws(()=>validateScope(scope),{statusCode:422})
  store.disconnect(lib.id)
  await assert.rejects(localEvidence(store,lib.id,{kind:'notes',ids:[note]},'心跳',ok),{statusCode:403})
  assert.equal(read.mock.callCount(),1)
})

test('aborted tasks stop both material parsing and local file reads', async t=>{
  const {store,lib} = vault(t)
  const read = t.mock.method(store,'read')
  const controller = new AbortController()
  const pending = extractMaterial(uploaded('讲义.pdf',lecture()),'主题',controller.signal)
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  await assert.rejects(localEvidence(store,lib.id,{kind:'library'},'主题',controller.signal),{name:'AbortError'})
  assert.equal(read.mock.callCount(),0)
})
