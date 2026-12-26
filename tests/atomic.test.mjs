import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sha } from '../src/migration/storage.mjs'
import { publish } from '../src/publishing/atomic.mjs'

function fixture(t) {
  const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'单篇 发布 ')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const work=join(root,'草稿'), vault=join(root,'测试库')
  fs.mkdirSync(work)
  fs.mkdirSync(vault)
  const draft=join(work,'候选.md'), target=join(vault,'骑行.md'), image=join(vault,'路线.png')
  const before='# 骑行\r\n原稿与批注\r\n', text='# 骑行\n修改与批注\n'
  fs.writeFileSync(target,before)
  fs.writeFileSync(draft,text)
  fs.writeFileSync(image,'路线')
  const plan={body:text,assets:[],dependencies:[[image,sha('路线')]]}
  const commit=()=>publish(plan,draft,text,target,sha(before),{strict:true,quiet:true})
  return {work,vault,draft,target,image,plan,before,text,commit}
}

test('single-note commit retains the exact original and can restore it with a separate commit',t=>{
  const {work,draft,target,image,plan,before,text,commit}=fixture(t)
  const logs=t.mock.method(console,'log',()=>{})
  const {backup}=commit()
  assert.equal(backup,join(work,'.study-backups',sha(before)+'.md'))
  assert.equal(fs.readFileSync(backup,'utf8'),before)
  assert.equal(fs.readFileSync(target,'utf8'),text)
  assert.throws(commit,/原文已变化/)
  fs.copyFileSync(backup,draft)
  const restored=publish({...plan,body:before},draft,before,target,sha(text),{strict:true,quiet:true})
  assert.equal(fs.readFileSync(restored.backup,'utf8'),text)
  assert.equal(fs.readFileSync(target,'utf8'),before)
  assert.equal(fs.readFileSync(image,'utf8'),'路线')
  assert.equal(logs.mock.callCount(),0)
})

test('single-note commit stops on stale text, attachment or approval without touching the note',t=>{
  const {work,draft,target,image,plan,before,text,commit}=fixture(t)
  plan.body='另一篇草稿'
  assert.throws(commit,/原样写入/)
  plan.body=text
  plan.assets.push({copy:true})
  assert.throws(commit,/禁止复制附件/)
  plan.assets=[]
  fs.writeFileSync(draft,'另一份草稿')
  assert.throws(commit,/草稿变化/)
  fs.writeFileSync(draft,text)
  fs.writeFileSync(image,'替换的附件')
  assert.throws(commit,/引用已变化/)
  assert.equal(fs.readFileSync(target,'utf8'),before)
  fs.writeFileSync(image,'路线')
  fs.appendFileSync(target,'新增批注')
  assert.throws(commit,/原文已变化/)
  assert.equal(fs.readFileSync(target,'utf8'),before+'新增批注')
  assert.equal(fs.existsSync(join(work,'.study-backups')),false)
})

test('a damaged or hard-linked backup blocks replacement and staged output is removed',t=>{
  const {work,vault,target,before,commit}=fixture(t)
  const dir=join(work,'.study-backups')
  fs.mkdirSync(dir)
  const backup=join(dir,sha(before)+'.md')
  fs.writeFileSync(backup,'损坏')
  assert.throws(commit,/备份校验失败/)
  fs.writeFileSync(backup,before)
  fs.linkSync(backup,join(work,'别名.md'))
  assert.throws(commit,/硬链接/)
  assert.equal(fs.readFileSync(target,'utf8'),before)
  assert.equal(fs.readdirSync(vault).length,2)
})

test('single-note commit rechecks the original after writing the backup',t=>{
  const {work,target,before,commit}=fixture(t)
  const backup=join(work,'.study-backups',sha(before)+'.md')
  const write=fs.writeFileSync
  t.mock.method(fs,'writeFileSync',(file,...args)=>{
    write(file,...args)
    if (file===backup) write(target,'外部编辑')
  })
  assert.throws(commit,/原文已变化/)
  assert.equal(fs.readFileSync(backup,'utf8'),before)
  assert.equal(fs.readFileSync(target,'utf8'),'外部编辑')
})
