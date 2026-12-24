import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { validate } from '../src/quality/markdown.mjs'

test('valid Obsidian Markdown respects escaped pipes, inline code and diagrams',async()=>{
  const text = ['---','title: 测试','---','# 标题','> [!note] 提醒','> **内容**','','A | B','---|---','1 | [[笔记\\|标题]]',
    '', '正文 `[[` [^a] 和 $x$','[^a]: 文献','','$$','x+1','$$','```mermaid','graph TD','A-->B','```','```text','[[ [[ $','```'].join('\n')
  assert.deepEqual(await validate(text),[])
  assert.deepEqual(await validate('A | B\n---|---\n1 | [[README\\|说明]]\n\n[列表 [x]](example.md)', '.'),[])
})

test('diagnostics point to malformed constructs and separate warnings from errors',async()=>{
  const text=['---','tags: [','---','# A','### B','[!tip] wrong','[[a','[^abc]','$$','',
    'a|b','---|---','1|2|3','','```mermaid','not a diagram','```','```js','42'].join('\n')
  const issues = await validate(text)
  for (const rule of ['yaml','heading','callout','wikilink','footnote','math','table','mermaid','fence'])
    assert.ok(issues.some(f=>f.rule===rule && f.line && f.fix),rule)
  assert.equal(issues.find(f=>f.rule==='heading').level,'warning')
  assert.equal(issues.find(f=>f.rule==='table').line,13)
  assert.equal((await validate('[[missing]]','/nonexistent'))[0].level,'warning')
})

test('publication is preview-only until confirmed and refuses changed drafts or originals',t=>{
  const root = mkdtempSync(join(tmpdir(),'drafts '))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const draft = join(root,'draft.md'), target = join(root,'target.md')
  const run = (...args) => spawnSync('node',['src/publishing/publish.mjs',draft,'--to',target,...args],{encoding:'utf8'})
  writeFileSync(draft,'```js\n')
  assert.notEqual(run().status,0)
  writeFileSync(draft,'# one')
  const report = spawnSync('node',['src/quality/check.mjs',draft,'--json','--preview-vault',join(root,'missing')],{encoding:'utf8'})
  assert.match(JSON.parse(report.stdout).rendering,/未完成真实渲染验证/)
  const token = () => run().stdout.match(/--confirm (\w+)/)[1]
  const approval = token()
  assert.ok(!existsSync(target))
  writeFileSync(draft,'# two')
  assert.notEqual(run('--confirm',approval).status,0)
  assert.equal(run('--confirm',token()).status,0)
  assert.equal(readFileSync(target,'utf8'),'# two')
  writeFileSync(draft,'# three')
  assert.match(run().stdout,/-# two[\s\S]*\+# three/)
  const old = token()
  assert.notEqual(run('--confirm',old).status,0)
  const replace = run().stdout.match(/--replace (\w+)/)[1]
  writeFileSync(target,'private change')
  assert.notEqual(run('--confirm',old,'--replace',replace).status,0)
  assert.equal(readFileSync(target,'utf8'),'private change')
  assert.equal(run('--confirm',token(),'--replace',run().stdout.match(/--replace (\w+)/)[1]).status,0)
  assert.equal(readFileSync(target,'utf8'),'# three')
})

test('preview with a simulated CLI cleans the scratch file even when opening fails',t=>{
  const root = mkdtempSync(join(tmpdir(),'test vault '))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const vault = join(root,'scratch')
  mkdirSync(join(vault,'.obsidian'),{recursive:true})
  const draft=join(root,'draft.md')
  const shot=join(root,'view.png')
  writeFileSync(draft,'# Demo')
  const invoke=()=>spawnSync(process.execPath,['src/quality/check.mjs',draft,'--json',
    '--preview-vault',vault,'--screenshot',shot],{encoding:'utf8',env:{...process.env,PATH:root+':'+process.env.PATH}})
  const fake=join(root,'obsidian')
  writeFileSync(fake,`#!/bin/sh
cd "$(dirname "$0")/scratch" || exit 1
case "$2" in
  vault) pwd ;;
  open) test ! -f ../fail || exit 1 ;;
  file) printf 'path %s\\n' study-preview-*.md ;;
  dev:dom) echo 1 ;;
  dev:screenshot) printf '\\211PNG\\r\\n\\032\\n' > "\${3#path=}" ;;
esac
`,{mode:0o755})
  writeFileSync(join(root,'fail'),'test')
  assert.match(JSON.parse(invoke().stdout).rendering,/未完成真实渲染验证/)
  assert.deepEqual(readdirSync(vault),['.obsidian'])
  rmSync(join(root,'fail'))
  assert.match(JSON.parse(invoke().stdout).rendering,/已打开阅读视图/)
  assert.deepEqual(readdirSync(vault),['.obsidian'])
  assert.ok(existsSync(shot))
})
