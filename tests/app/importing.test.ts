import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join,dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test,{type TestContext} from 'node:test'
import { applyImport,previewImport,validateImportSelection } from '../../apps/server/importing.ts'
import { AppError } from '../../packages/contracts/index.ts'
import type { ManageStart } from '../../packages/contracts/management.ts'
import { Libraries,librarySchema,permissionSchema } from '../../packages/storage/libraries.ts'

function fixture(t:TestContext,files:Record<string,string>) {
  const base=fs.mkdtempDisposableSync(join(tmpdir(),'study-import-'))
  const source=join(base.path,'旧资料')
  const destination=join(base.path,'新笔记')
  const db=new DatabaseSync(':memory:')
  t.after(()=>{db.close();base.remove()})
  db.exec(librarySchema+permissionSchema)
  for (const [name,text] of Object.entries(files)) {
    const path=join(source,name)
    fs.mkdirSync(dirname(path),{recursive:true})
    fs.writeFileSync(path,text)
  }
  fs.mkdirSync(join(destination,'课程'),{recursive:true})
  const libraries=new Libraries(db,base.path+'/应用')
  const from=libraries.connect('旧资料',source)
  const to=libraries.connect('新笔记',destination,true)
  const folder=libraries.entries(to.id).find(e=>e.kind==='folder')!
  const entries=libraries.entries(from.id)
  const noteId=(path:string)=>entries.find(e=>e.path.normalize('NFC')===path)!.id
  const start:ManageStart={mode:'import',libraryId:to.id,sourceLibraryId:from.id,
    folderId:folder.id,items:entries.filter(e=>e.kind==='note').map(e=>({noteId:e.id}))}
  const preview=()=>previewImport(libraries,start)
  return {source,destination,libraries,start,preview,noteId,from,to}
}

test('preview normalizes independent copies, excludes skipped text, blocks duplicate targets and missing attachments',t=>{
  const files={'A/导论.md':'---\ncustom: 7 # 保留\n---\n第一份。\n','B/导论.md':'第二份。\n',
    'C.md':'不应出现在结果里','D.md':'![[丢失.png]]','E.md':'---\ninvalid: [\n---\n正文'}
  const {libraries,start,source,destination,preview,noteId}=fixture(t,files)
  start.items.find(i=>i.noteId===noteId('C.md'))!.reason='单独保留'
  const before=preview()
  assert.ok(before.filter(r=>r.path.endsWith('导论.md')).every(r=>r.status==='blocked' && /重名/.test(r.message)))
  start.items.find(i=>i.noteId===noteId('B/导论.md'))!.name='第二讲.md'
  const rows=preview()
  assert.deepEqual(rows.map(r=>r.status),['ready','ready','skipped','blocked','blocked'])
  assert.equal(rows[2].message,'单独保留')
  assert.equal(rows[3].assets[0].path,'丢失.png')
  assert.doesNotMatch(JSON.stringify(rows),/不应出现在结果里|private\/|\/Users\//)
  assert.deepEqual(fs.readdirSync(join(destination,'课程')),[])
  const a=applyImport(libraries,start,JSON.parse(JSON.stringify(rows[0])))
  const b=applyImport(libraries,start,rows[1])
  assert.notEqual(a.noteId,b.noteId)
  assert.equal(b.path,'课程/第二讲.md')
  const body=libraries.read(a.noteId).text
  assert.match(body,/custom: 7 # 保留/)
  assert.match(body,/source_note_path: A\/导论.md/)
  assert.match(body,/# 导论\n\n第一份。/)
  assert.throws(()=>applyImport(libraries,start,rows[0]),AppError)
  assert.throws(()=>applyImport(libraries,start,rows[2]),AppError)
  assert.deepEqual(fs.readdirSync(join(destination,'课程')).sort(),['导论.md','第二讲.md'].sort())
  for (const [path,text] of Object.entries(files)) assert.equal(fs.readFileSync(join(source,path),'utf8'),text)
})

test('legacy migration preserves PDF pages, aliases and code, copies only referenced files within each project',t=>{
  const a='workspace/光学/output/final_note.md'
  const b='workspace/光学/chapters/第一章.md'
  const raw=['# 光学','![[讲义.pdf#page=8|图例]]','[题目](../图%20一.png "标题")',
    '![图][A]','','[A]: ../图%20一.png','','~~~','![[示例.png]]','~~~','<!-- ![[私有图.png]] -->'].join('\r\n')
  const {source,destination,libraries,preview,start}=fixture(t,{
    [a]:raw,[b]:'内部草稿','workspace/光学/讲义.pdf':'%PDF-A','workspace/光学/图 一.png':'photo',
    'workspace/光学/私有图.png':'private','workspace/光学/写作记录.md':'研究',
    'workspace/次课/讲义.pdf':'%PDF-B','workspace/workflow-runs/课.workflow.md':'运行',
    'output/learning_review.md':'报告','todo.md':'任务','notes/入门.md':'# 入门\n','vault/动手.md':'# 动手\n'
  })
  start.migrate=true
  const rows=preview()
  const row=rows.find(r=>r.path===a)!
  assert.equal(row.status,'ready',row.message)
  assert.deepEqual(rows.filter(r=>r.status==='ready').map(r=>r.path).sort(),[a,'notes/入门.md','vault/动手.md'].sort())
  assert.ok(rows.filter(r=>r.status==='skipped').every(r=>!r.original && !r.draft))
  assert.equal(row.assets.length,2)
  assert.match(row.draft!,/\.pdf#page=8\|图例\]\]/)
  assert.match(row.draft!,/~~~text\r?\n!\[\[示例\.png\]\]/)
  assert.match(row.draft!,/<!-- !\[\[私有图.png\]\] -->/)
  assert.deepEqual(fs.readdirSync(join(destination,'课程')),[])
  const receipt=applyImport(libraries,start,row)
  assert.equal(receipt.assets?.length,2)
  assert.equal(libraries.read(receipt.noteId).text,row.draft)
  const copied=receipt.assets!.map(name=>fs.readFileSync(join(destination,name),'utf8'))
  assert.deepEqual(copied.sort(),['%PDF-A','photo'])
  assert.equal(fs.readFileSync(join(source,a),'utf8'),raw)
  assert.equal(fs.readFileSync(join(source,b),'utf8'),'内部草稿')
})

test('cross-library links follow the explicitly renamed copy and two notes share only the same verified image',t=>{
  const {libraries,start,preview,destination}=fixture(t,{
    'A.md':'好文 [[B#例子|读物]]\n\n![图](图.png)','B.md':'## 例子\n\n![[图.png]]','图.png':'image'
  })
  start.items[1].name='第二篇'
  const [a,b]=preview()
  assert.match(a.draft!,/\[\[课程\/第二篇#例子\|读物\]\]/)
  const left=applyImport(libraries,start,a)
  const right=applyImport(libraries,start,b)
  assert.deepEqual(left.assets,right.assets)
  assert.equal(fs.readdirSync(join(destination,'课程/assets')).length,1)
  const links=libraries.editAssets(left.noteId,libraries.read(left.noteId).text)
  assert.ok(links.some(l=>l.id===right.noteId && l.status==='verified'))
  assert.ok(links.some(l=>l.kind==='asset' && l.status==='verified'))
})

test('late source, attachment, permission or target changes never overwrite the selected destination',t=>{
  const {source,destination,libraries,start,preview,to}=fixture(t,{'A.md':'![[图.png]]','图.png':'before'})
  const [a]=preview()
  const target=join(destination,a.target)
  fs.writeFileSync(join(source,'图.png'),'updated')
  assert.throws(()=>applyImport(libraries,start,a),AppError)
  fs.writeFileSync(join(source,'图.png'),'before')
  fs.writeFileSync(join(source,'A.md'),'![[图.png]]\n新增批注')
  assert.throws(()=>applyImport(libraries,start,a),AppError)
  fs.writeFileSync(join(source,'A.md'),'![[图.png]]')
  libraries.setWritable(to.id,false)
  assert.throws(()=>applyImport(libraries,start,a),AppError)
  libraries.setWritable(to.id,true)
  assert.equal(fs.existsSync(target),false)
  fs.writeFileSync(target,'外部修改')
  assert.throws(()=>applyImport(libraries,start,a),AppError)
  assert.equal(fs.readFileSync(target,'utf8'),'外部修改')
  assert.deepEqual(fs.readdirSync(join(destination,'课程')),['A.md'])
  fs.unlinkSync(target)
  assert.equal(applyImport(libraries,start,a).path,a.target)
})

test('same-library import retains local attachments and guards selected IDs, output names and library boundaries',t=>{
  const {libraries,start,preview,from,to}=fixture(t,{'A.md':'![[图.png]]','图.png':'test'})
  const bad=[{...start,folderId:start.items[0].noteId},{...start,sourceLibraryId:to.id},{...start,items:[...start.items,...start.items]}]
  for (const inputs of bad) assert.throws(()=>previewImport(libraries,inputs),AppError)
  start.items[0].name='../outside'
  assert.equal(preview()[0].status,'blocked')
  delete start.items[0].name
  start.libraryId=from.id
  delete start.folderId
  libraries.setWritable(from.id,true)
  const [a]=preview()
  assert.equal(a.target,'A 副本.md')
  assert.deepEqual(applyImport(libraries,start,a).assets,['图.png'])
  assert.equal(libraries.entries(from.id).filter(e=>e.kind==='asset').length,1)
})

test('cyclic references require closed selections and never accept an unrelated note with the planned name',t=>{
  const {libraries,start,preview,destination}=fixture(t,{'A.md':'[[B]]','B.md':'[[A]]'})
  const rows=preview()
  const [a,b]=rows
  assert.equal(a.links![0].after,'课程/B.md')
  assert.throws(()=>validateImportSelection(rows,[a.id]),AppError)
  validateImportSelection(rows,[a.id,b.id])
  const receipt=applyImport(libraries,start,a)
  a.status='done'
  a.receipt=receipt
  validateImportSelection(rows,[b.id])
  fs.writeFileSync(join(destination,a.target),'外部修改')
  assert.throws(()=>applyImport(libraries,start,b),AppError)
  assert.equal(fs.existsSync(join(destination,b.target)),false)
  fs.writeFileSync(join(destination,a.target),a.draft!)
  assert.equal(applyImport(libraries,start,b).path,b.target)
})

test('dependency failures reach earlier links in a chain but do not prevent independent copies',t=>{
  const {libraries,start,preview}=fixture(t,{'A.md':'[[B]]','B.md':'[[C]]','C.md':'![[缺.png]]','D.md':'独立'})
  const rows=preview()
  assert.deepEqual(rows.map(r=>r.status),['blocked','blocked','blocked','ready'])
  validateImportSelection(rows,[rows[3].id])
  assert.equal(applyImport(libraries,start,rows[3]).path,rows[3].target)
})

test('a late attachment failure rolls back staged copies and a retry keeps unrelated files intact',t=>{
  const {source,destination,libraries,start,preview}=fixture(t,{
    'A.md':'![[插图.png]]\n\n![[结论.png]]','插图.png':'first','结论.png':'second'
  })
  const [row]=preview()
  const link=fs.linkSync
  let injected=false
  t.mock.method(fs,'linkSync',(from:fs.PathLike,to:fs.PathLike)=>{
    link(from,to)
    if (String(to).endsWith('.png') && !injected) {
      injected=true
      fs.writeFileSync(join(source,'结论.png'),'late change')
    }
  })
  assert.throws(()=>applyImport(libraries,start,row),AppError)
  assert.equal(injected,true)
  assert.deepEqual(fs.readdirSync(join(destination,'课程')),[])
  fs.writeFileSync(join(source,'结论.png'),'second')
  assert.equal(applyImport(libraries,start,row).assets?.length,2)
})

test('replaced destination folder or attachment symlink blocks the import without leaving the approved folder',t=>{
  const {source,destination,libraries,start,preview}=fixture(t,{'A.md':'![[图.png]]','图.png':'contents'})
  const [row]=preview()
  const folder=join(destination,'课程')
  fs.symlinkSync(source,join(folder,'assets'),process.platform==='win32'?'junction':'dir')
  assert.throws(()=>applyImport(libraries,start,row),AppError)
  assert.deepEqual(fs.readdirSync(source).sort(),['A.md','图.png'])
  fs.renameSync(folder,join(destination,'旧课程'))
  fs.mkdirSync(folder)
  assert.throws(()=>applyImport(libraries,start,row),AppError)
  assert.deepEqual(fs.readdirSync(folder),[])
})

test('unresolved extensionless embeds are blocked, while literal examples and sibling links stay inert',t=>{
  const {preview}=fixture(t,{'A.md':'![图](lost)','B.md':'<!-- ![[lost]] -->\n\n~~~\n![示例](lost)\n~~~',
    'C.md':'相关知识 [[以后补齐]]'})
  const rows=preview()
  assert.deepEqual(rows.map(r=>r.status),['blocked','ready','ready'])
  assert.equal(rows[0].assets[0].path,'lost')
  assert.equal(rows[1].assets.length,0)
  assert.match(rows[2].notes![0],/以后补齐/)
})

test('either linked note can be written first and reused after deserializing the approved preview',t=>{
  const {libraries,start,preview}=fixture(t,{
    'A.md':'[[B|第二节]]\n![[图.png]]','B.md':'[第一节](A.md)\n![[图.png]]','图.png':'shared'
  })
  start.items[0].name='课程一'
  start.items[1].name='课程二'
  const rows:ReturnType<typeof preview>=JSON.parse(JSON.stringify(preview()))
  validateImportSelection(rows,rows.map(r=>r.id))
  const b=applyImport(libraries,start,rows[1])
  const a=applyImport(libraries,start,rows[0])
  for (const [item,other] of [[a,b],[b,a]]) {
    const refs=libraries.editAssets(item.noteId,libraries.read(item.noteId).text)
    assert.equal(refs.length,2)
    assert.ok(refs.every(r=>r.status==='verified'))
    assert.ok(refs.some(r=>r.id===other.noteId))
  }
})

test('same-library imports protect short links in other folders and offer explicit names',t=>{
  const {libraries,start,preview,from,noteId}=fixture(t,{
    '原文/甲.md':'继续看 [[乙]]','附录/乙.md':'继续看 [[甲]]'
  })
  start.libraryId=from.id
  libraries.setWritable(from.id,true)
  delete start.folderId
  start.items=[{noteId:noteId('原文/甲.md')},{noteId:noteId('附录/乙.md'),name:'乙'}]
  const blocked=preview()
  assert.equal(blocked[1].status,'blocked')
  assert.match(blocked[1].message,/短双链.*另设副本名称/)
  start.items[1].name='乙（导入）'
  const [a,b]=preview()
  assert.equal(a.target,'甲 副本.md')
  const right=applyImport(libraries,start,b)
  const left=applyImport(libraries,start,a)
  const references=libraries.editAssets(left.noteId,libraries.read(left.noteId).text)
  assert.equal(references[0].id,right.noteId)
})

test('resuming linked imports verifies each completed receipt and rejects a removed destination',t=>{
  const {libraries,start,preview,destination}=fixture(t,{'A.md':'[[B]]','B.md':'正文'})
  const rows=preview()
  const [a,b]=rows
  b.receipt=applyImport(libraries,start,b,rows)
  b.status='done'
  const originalId=b.receipt.noteId
  b.receipt.noteId=a.noteId
  assert.throws(()=>applyImport(libraries,start,a,rows),AppError)
  b.receipt.noteId=originalId
  const target=join(destination,b.target)
  fs.renameSync(target,target+'.moved')
  assert.throws(()=>applyImport(libraries,start,a,rows),AppError)
  assert.ok(!fs.existsSync(join(destination,a.target)))
  fs.renameSync(target+'.moved',target)
  assert.equal(applyImport(libraries,start,a,rows).path,a.target)
})
