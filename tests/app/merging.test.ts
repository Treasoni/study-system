import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import {
  applyMerge, applyReduction, hasArchive, previewMerge, previewRestore, restoreMerge, reviewMerge
} from '../../apps/server/merging.ts'
import type { ManageStart } from '../../packages/contracts/management.ts'
import { Libraries, librarySchema, permissionSchema } from '../../packages/storage/libraries.ts'

function fixture(t:TestContext) {
  const base=fs.mkdtempDisposableSync(join(tmpdir(),'study-merge-'))
  const db=new DatabaseSync(':memory:')
  t.after(()=>{db.close();base.remove()})
  db.exec(librarySchema+permissionSchema)
  const data=join(base.path,'应用')
  const vault=join(base.path,'笔记库')
  fs.mkdirSync(data)
  fs.mkdirSync(vault)
  const put=(name:string,text:string)=>{
    const dest=join(vault,name)
    fs.mkdirSync(dirname(dest),{recursive:true})
    fs.writeFileSync(dest,text)
  }
  const get=(name:string)=>fs.readFileSync(join(vault,name),'utf8')
  const snapshot=()=>fs.readdirSync(vault,{recursive:true,encoding:'utf8'}).sort()
    .map(name=>[name,fs.statSync(join(vault,name)).isFile()?fs.readFileSync(join(vault,name)):null])
  const lib=new Libraries(db,data)
  const libraryId=lib.connect('课程',vault,true).id
  const id=(name:string)=>lib.entries(libraryId).find(entry=>entry.path===name)!.id
  return {lib,libraryId,put,get,id,snapshot,vault}
}

// Same files, headings, anchors and six rendered references as the command
// line consolidation case in tests/workflow.test.mjs.
function docker(t:TestContext) {
  const data=fixture(t)
  const {put,id,libraryId}=data
  const main='Docker/Docker 安装.md',extra='Docker/安装补记.md'
  const verify='Docker/安装后验证.md',kept='Docker/启动失败排查.md'
  const diary='其他/学习记录.md'
  const log='---\nrelated: "[[安装后验证]]"\n---\n[[安装后验证]]，![[安装后验证#^ok]]\n'+
    '[步骤](../Docker/安装后验证.md#检查) 和 [[Docker/安装补记|补记]]\n'+
    '示例 \x60[[安装后验证]]\x60\n<!-- [[安装补记]] -->'
  put(main,'# 安装\n\n按步骤安装。\n')
  put(extra,'注意权限。\r\n')
  put(verify,'## 检查\n\n检查运行状态。 ^ok\n\n![[图.png]]')
  put(kept,'独立排查步骤')
  put('图.png','sample')
  put(diary,log)
  put('目录.md','- [[Docker/安装后验证#检查|跳到检查]]')
  const start:ManageStart={mode:'merge',libraryId,goal:'如何完成安装和验证？',reduce:true,items:[
    {noteId:id(main),role:'main'},{noteId:id(extra),role:'merge'},
    {noteId:id(verify),role:'merge'},{noteId:id(kept),role:'keep'}
  ]}
  return {...data,start,main,extra,verify,kept,diary,log}
}

test('four notes become two only after review, six repairs and two archives restore exact bytes',t=>{
  const {lib,start,vault,main,extra,verify,kept,diary,log,get,put,snapshot}=docker(t)
  const original=snapshot()
  const rows=previewMerge(lib,start)
  const row=rows.find(r=>r.status!=='skipped')!
  assert.equal(row.status,'ready',row.message)
  assert.equal(row.archives,undefined)
  assert.ok(!hasArchive(lib,start,rows))
  assert.equal(row.sources!.length,3)
  assert.throws(()=>applyReduction(lib,start,rows))
  reviewMerge(lib,start,rows)
  assert.deepEqual(row.archives,[extra,verify])
  assert.equal(row.links!.length,6)
  assert.equal(row.assets[0].path,'图.png')
  assert.deepEqual(snapshot(),original)
  // Simulate a restart after the second preview.
  const prepared=JSON.parse(JSON.stringify(rows)) as typeof rows
  assert.ok(!hasArchive(lib,start,prepared))
  applyReduction(lib,start,prepared)
  assert.ok(hasArchive(lib,start,prepared))
  assert.equal(prepared.find(r=>r.noteId===row.noteId)?.receipt?.path,main)
  assert.deepEqual(fs.readdirSync(join(vault,'Docker')).sort(),['Docker 安装.md','启动失败排查.md'].sort())
  assert.equal(get(main),row.draft)
  assert.match(get(main),/注意权限。/)
  assert.match(get(main),/检查运行状态。 \^ok/)
  assert.match(get(main),/!\[\[图.png\]\]/)
  assert.equal(get(kept),'独立排查步骤')
  const fixed=get(diary)
  assert.match(fixed,/related: "\[\[Docker\/Docker 安装#安装后验证\|安装后验证\]\]"/)
  assert.match(fixed,/!\[\[Docker\/Docker 安装#\^ok\]\]/)
  assert.ok(fixed.includes('../Docker/Docker%20'+encodeURIComponent('安装')+'.md#'+encodeURIComponent('安装后验证')))
  assert.ok(fixed.endsWith(log.slice(log.indexOf('示例'))))
  assert.equal(get('目录.md'),'- [[Docker/Docker 安装#安装后验证|跳到检查]]')
  assert.throws(()=>restoreMerge(lib,start,prepared))
  assert.equal(previewRestore(lib,start,prepared).length,5)
  put(diary,fixed+'人工修改')
  const modified=snapshot()
  assert.throws(()=>restoreMerge(lib,start,prepared),/后续改动/)
  assert.deepEqual(snapshot(),modified)
  put(diary,fixed)
  restoreMerge(lib,start,JSON.parse(JSON.stringify(prepared)))
  assert.deepEqual(snapshot(),original)
  assert.throws(()=>applyReduction(lib,start,prepared))
  assert.throws(()=>restoreMerge(lib,start,prepared))
})

test('changes to sources, affected files, new backlinks and attachments invalidate the reviewed plan',t=>{
  const {lib,start,extra,diary,put,get,snapshot,vault}=docker(t)
  const rows=previewMerge(lib,start)
  const source=get(extra)
  put(extra,'新的批注')
  assert.throws(()=>reviewMerge(lib,start,rows))
  put(extra,source)
  reviewMerge(lib,start,rows)
  for (const file of ['图.png',diary,extra,'新链接.md']) {
    const previous=fs.existsSync(join(vault,file))?get(file):null
    put(file,'新增 [[安装补记]]')
    const before=snapshot()
    assert.throws(()=>applyReduction(lib,start,rows))
    assert.deepEqual(snapshot(),before)
    if (previous===null) fs.unlinkSync(join(vault,file))
    else put(file,previous)
  }
  lib.setWritable(start.libraryId,false)
  assert.throws(()=>applyReduction(lib,start,rows),/只读/)
})

test('ordinary consolidation is a copy, retains conflicting evidence, deduplicates text and rebases attachment paths',t=>{
  const {lib,libraryId,put,get,id}=fixture(t)
  put('甲/原文.md','同一条说明。\n\n建议温度：32 °C\n\n甲的经历。')
  put('乙/原文.md','同一条说明。\r\n\r\n建议温度：42 °C\r\n\r\n乙的经历。\r\n\r\n![截图](图片.png)')
  put('甲/图片.png','甲图')
  put('乙/图片.png','乙图')
  const start:ManageStart={mode:'merge',libraryId,goal:'应当怎样设置温度？',items:[
    {noteId:id('甲/原文.md'),role:'main',name:'温度说明'},{noteId:id('乙/原文.md'),role:'merge'}
  ]}
  const originals=[get('甲/原文.md'),get('乙/原文.md')]
  const [row]=previewMerge(lib,start)
  assert.equal(row.status,'ready',row.message)
  assert.equal(row.target,'甲/温度说明.md')
  assert.equal(row.sources![1].path,'乙/原文.md')
  assert.equal(row.assets[0].path,'乙/图片.png')
  assert.equal(row.draft!.match(/同一条说明。/g)!.length,1)
  assert.match(row.conflicts!.join(''),/32 °C.*42 °C/)
  assert.match(row.draft!,/甲的经历。/)
  assert.match(row.draft!,/乙的经历。/)
  put('乙/原文.md','改过了')
  assert.throws(()=>applyMerge(lib,start,row),/变化/)
  put('乙/原文.md',originals[1])
  put('乙/图片.png','替换了乙图')
  assert.throws(()=>applyMerge(lib,start,row),/变化/)
  put('乙/图片.png','乙图')
  const saved=applyMerge(lib,start,JSON.parse(JSON.stringify(row)))
  assert.equal(saved.path,row.target)
  assert.equal(get(row.target),row.draft)
  assert.deepEqual([get('甲/原文.md'),get('乙/原文.md')],originals)
  assert.throws(()=>applyMerge(lib,start,row))
  assert.equal(previewMerge(lib,start)[0].status,'blocked')
})

test('two groups with cross-references share one review and one restore unit',t=>{
  const {lib,libraryId,put,get,snapshot,id}=fixture(t)
  put('甲.md','# 甲\n\n[[乙补]]')
  put('乙.md','# 乙\n\n[[甲补]]')
  put('甲补.md','甲组补充。')
  put('乙补.md','乙组补充。')
  put('自测.md','演示 \x60[[甲补]]\x60\n\n~~~\n[[乙补]]\n~~~')
  put('索引.md','[[甲补]] 和 [[乙补]]')
  const start:ManageStart={mode:'merge',libraryId,goal:'甲乙如何对比？',reduce:true,items:[
    {noteId:id('甲.md'),group:'甲',role:'main'},{noteId:id('甲补.md'),group:'甲',role:'merge'},
    {noteId:id('乙.md'),group:'乙',role:'main'},{noteId:id('乙补.md'),group:'乙',role:'merge'},
    {noteId:id('自测.md'),reason:'单独保留练习'}
  ]}
  const rows=previewMerge(lib,start)
  const before=snapshot()
  assert.equal(rows.length,3)
  assert.equal(rows[2].message,'单独保留练习')
  reviewMerge(lib,start,rows)
  assert.equal(rows[0].links!.length,2)
  assert.equal(rows[1].links!.length,2)
  assert.throws(()=>applyReduction(lib,start,[rows[0]]))
  assert.deepEqual(snapshot(),before)
  applyReduction(lib,start,rows)
  assert.match(get('乙.md'),/\[\[甲#甲补\|甲补\]\]/)
  assert.match(get('甲.md'),/\[\[乙#乙补\|乙补\]\]/)
  assert.equal(previewRestore(lib,start,rows).length,5)
  assert.throws(()=>restoreMerge(lib,start,[rows[1]]))
  restoreMerge(lib,start,rows)
  assert.deepEqual(snapshot(),before)
})

test('interrupted archiving leaves a recoverable set and protects modified backups',t=>{
  const {lib,start,extra,vault,snapshot}=docker(t)
  const rows=previewMerge(lib,start)
  reviewMerge(lib,start,rows)
  const before=snapshot()
  const remove=fs.unlinkSync
  const fault=t.mock.method(fs,'unlinkSync',(file:fs.PathLike)=>{
    if (file===join(fs.realpathSync(vault),extra)) throw Error('模拟磁盘写入失败')
    remove(file)
  })
  try {assert.throws(()=>applyReduction(lib,start,rows),/库外已保留原件/)}
  finally {fault.mock.restore()}
  assert.ok(hasArchive(lib,start,rows))
  const pending=JSON.parse(JSON.stringify(rows)) as typeof rows
  assert.ok(previewRestore(lib,start,pending).length)
  const failed=snapshot()
  const backup=join(lib.mergeRoots(start.libraryId).work,'merge-'+rows[0].id,'originals',extra)
  const prior=fs.readFileSync(backup)
  fs.writeFileSync(backup,'已损坏')
  assert.throws(()=>restoreMerge(lib,start,pending))
  assert.deepEqual(snapshot(),failed)
  fs.writeFileSync(backup,prior)
  restoreMerge(lib,start,pending)
  assert.deepEqual(snapshot(),before)
})

test('do not rewrite files with external hardlink aliases, or accept foreign or repeated source IDs',t=>{
  const {lib,start,diary,vault,snapshot}=docker(t)
  const original=snapshot()
  assert.throws(()=>previewMerge(lib,{...start,items:[...start.items,start.items[0]]}),/重复/)
  const unrelated=lib.create('其他库')
  const other=lib.createNote(unrelated.id,'外部')
  assert.throws(()=>previewMerge(lib,{...start,items:[...start.items,{noteId:other.id,role:'merge'}]}),/跨库/)
  fs.linkSync(join(vault,diary),join(dirname(vault),'outside.md'))
  const rows=previewMerge(lib,start)
  assert.throws(()=>reviewMerge(lib,start,rows),/异常/)
  assert.deepEqual(snapshot(),original)
})

test('combining sources never silently swallows another note or retargets its reference image',t=>{
  const {lib,libraryId,put,id}=fixture(t)
  put('甲.md','~~~shell\nls')
  put('乙.md','乙的独有说明。')
  const start:ManageStart={mode:'merge',libraryId,goal:'核对两组证据',items:[
    {noteId:id('甲.md'),role:'main'},{noteId:id('乙.md'),role:'merge'}
  ]}
  assert.match(previewMerge(lib,start)[0].message,/代码围栏/)
  put('甲.md','![图][abc]\n\n[abc]: a.png')
  put('乙.md','![图][abc]\n\n[abc]: b.png')
  put('a.png','甲')
  put('b.png','乙')
  const [row]=previewMerge(lib,start)
  assert.equal(row.status,'blocked')
  assert.match(row.message,/引用定义/)
  assert.throws(()=>applyMerge(lib,start,row))
  put('乙.md','![图][xyz]\n\n[xyz]: b.png')
  assert.equal(previewMerge(lib,start)[0].status,'ready')
})
