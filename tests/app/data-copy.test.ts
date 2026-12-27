import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { backupData, restoreData, verifyBackup } from '../../apps/desktop/data-copy.mjs'
import { openDatabase } from '../../apps/server/database.ts'
import { Libraries } from '../../packages/storage/libraries.ts'

function fixture(t:TestContext) {
  const temp=fs.mkdtempDisposableSync(join(tmpdir(),'Study 备份-'))
  t.after(()=>temp.remove())
  const root=fs.realpathSync(temp.path)
  const data=join(root,'原工作区')
  const vault=join(root,'外接库')
  const output=join(root,'恢复')
  const backup=join(root,'备份')
  const {db,dataDir}=openDatabase(data)
  const libs=new Libraries(db,dataDir)
  fs.mkdirSync(vault)
  fs.writeFileSync(join(vault,'不复制.md'),'外接')
  const external=libs.connect('外接',vault,true)
  const {id}=libs.create('自建')
  const old=libs.createNote(id,'笔记',undefined,'原文\r\n')
  const note=libs.save(old.id,old.version,'新文 ![[图片.png]]')
  const picture=join('libraries',id,'notes','图片.png')
  const bytes=Buffer.from([0,34,75,235,255])
  fs.writeFileSync(join(data,picture),bytes)
  db.exec("INSERT INTO device_sessions VALUES ('session','digest','phone',0,1)")
  db.close()
  return {data,output,backup,external,note,picture,bytes,vault}
}

test('offline copy restores managed notes, attachments and history, without sessions or external grants',t=>{
  const {data,backup,output,picture,bytes,note,external,vault}=fixture(t)
  const summary=backupData(data,backup)
  assert.equal(summary.managed,1)
  assert.equal(summary.external,1)
  assert.deepEqual(verifyBackup(backup),summary)
  assert.ok(!fs.readdirSync(backup,{recursive:true,encoding:'utf8'}).some(path=>path.endsWith('不复制.md')))
  fs.writeFileSync(join(data,picture),'保留后续改动')
  assert.deepEqual(restoreData(backup,output),summary)
  assert.deepEqual(verifyBackup(backup),summary)
  assert.equal(fs.readFileSync(join(data,picture),'utf8'),'保留后续改动')
  const {db,dataDir}=openDatabase(output)
  try {
    const libs=new Libraries(db,dataDir)
    assert.deepEqual(libs.read(note.id),note)
    assert.equal(libs.revision(note.id,libs.history(note.id)[0].id).text,'原文\r\n')
    assert.deepEqual(fs.readFileSync(join(output,picture)),bytes)
    assert.equal(db.prepare('SELECT count(*) n FROM device_sessions').get()!.n,0)
    assert.throws(()=>libs.entries(external.id))
    assert.equal(libs.connect('重新授权',vault).writable,false)
  } finally {db.close()}
})

test('copy rejects an active service, overlap, existing destinations, links, altered copies and future schemas',t=>{
  const {data,backup,output,picture}=fixture(t)
  const {db}=openDatabase(data)
  try { assert.throws(()=>backupData(data,backup)) } finally {db.close()}
  assert.throws(()=>backupData(data,join(data,'内嵌')))
  const link=join(data,'libraries','外部链接')
  fs.linkSync(join(data,picture),link)
  assert.throws(()=>backupData(data,backup))
  fs.unlinkSync(link)
  backupData(data,backup)
  assert.throws(()=>backupData(data,backup))
  assert.throws(()=>restoreData(backup,data))
  fs.appendFileSync(join(backup,picture),'被修改')
  assert.throws(()=>verifyBackup(backup))
  assert.throws(()=>restoreData(backup,output))
  const future=new DatabaseSync(join(data,'app.sqlite'))
  try {future.exec('PRAGMA user_version=777')} finally {future.close()}
  assert.throws(()=>backupData(data,output))
  assert.equal(fs.existsSync(output),false)
})
