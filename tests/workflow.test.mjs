import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { load } from 'js-yaml'
import { tmpdir } from 'node:os'

function runFixture(t, flow = 'learning-note-flow') {
  const base = mkdtempSync(join(tmpdir(), 'workflow gates '))
  t.after(() => rmSync(base, { recursive:true, force:true }))
  const state = join(base, 'workflow-runs/test.workflow.md')
  const topic = 'C/C++ & "引用" {date}'
  const create = () => spawnSync(process.execPath,['src/workflow/create.mjs',flow,topic,'lesson','test'],
    {env:{...process.env,WORKSPACE_PATH:base},encoding:'utf8'})
  const result = create()
  assert.equal(result.status,0,result.stderr)
  assert.equal(result.stdout.trim(),state)
  const original = readFileSync(state,'utf8')
  assert.equal(load(original.split('\n---\n')[0]).topic,topic)
  assert.notEqual(create().status,0)
  assert.equal(readFileSync(state,'utf8'),original)
  function save(name, body = '测试内容') {
    const file = join(base,'lesson',name)
    mkdirSync(dirname(file),{recursive:true})
    writeFileSync(file,body)
    return file
  }
  function run(action,n,reason = '',failure = null) {
    const res = spawnSync('bash',['.ai/scripts/todo-state.sh', state, action, 'P'+n, reason, '用户选择模式'],{encoding:'utf8'})
    if (failure) {
      assert.notEqual(res.status,0)
      assert.match(res.stderr,failure)
    } else assert.equal(res.status,0,res.stderr)
  }
  const start = n => run('start',n)
  function approve(n) {
    run('confirm',n,'用户确认本阶段')
    run('complete',n)
  }
  function step(n, ...files) {
    start(n)
    files.forEach(file => save(file))
    approve(n)
  }
  return {save,run,start,step,approve,state}
}

for (const free of [false,true]) test('v2 '+(free ? 'brief freeform' : 'detailed outline')+' validates evidence at confirmation and completion',t=>{
  const {run,start,save,approve,state} = runFixture(t)
  start(0)
  run('complete',0,'',/confirmation/)
  save('00_intent.md','## 核心问题\n问题')
  run('confirm',0,'ok',/已有基础/)
  const section = names => names.map(name => '## '+name+'\n对应的内容\n').join('\n')
  save('00_intent.md',section(['核心问题','已有基础','重点深度','排除内容','期望篇幅','验收要求'])+(free?'简明':'详细'))
  run('confirm',0,'ok',/overlap_intent/)
  save('overlap_intent.md')
  approve(0)
  start(1)
  run('confirm',1,'ok',/01_explore_result/)
  save('01_explore_result.md',section(['候选来源','方向选择']))
  approve(1)
  start(2)
  const evidence = save('02_deep_research.md',section(['来源清单','结论与来源','覆盖与缺口']))
  if (free) run('mode',2,'freeform')
  else {
    approve(2)
    start(3)
    save('03_outline.md','> 章节数：2\n### 第一章：概念\n### 第二章：实践\n')
  }
  save('overlap_outline.md')
  const n = free ? 2 : 3
  for (const length of [299,501]) {
    save('writing_sample.md','例'.repeat(length))
    run('confirm',n,'ok',/300–500/)
  }
  save('writing_sample.md','例'.repeat(300))
  run('confirm',n,'用户认可样稿')
  save('writing_sample.md','新'.repeat(500))
  run('complete',n,'',/重新展示/)
  approve(n)
  if (free) {
    for (const i of [3,4]) { start(i);run('skip',i,'随性模式') }
  } else {
    start(4)
    save('chapters/confirmed.md','- [x] 01_概念.md\n- [x] 02_实践.md')
    save('chapters/01_概念.md')
    run('confirm',4,'ok',/章节/)
    save('chapters/02_实践.md')
    approve(4)
  }
  start(5)
  save('output/final_note.md','# 最终内容\n实例')
  run('confirm',5,'ok',/learning_review/)
  save('output/learning_review.md',section(['核心问题回顾','知识缺口']))
  approve(5)
  start(6)
  unlinkSync(evidence)
  run('confirm',6,'ok',/02_deep_research/)
  save('02_deep_research.md',section(['来源清单','结论与来源','覆盖与缺口']))
  approve(6)
  start(7)
  run('skip',7,'无需 MOC')
  assert.match(readFileSync(state,'utf8'),/current_status: complete/)
})

for (const legacy of [true,false]) test('v2 inventory and optional phase '+(legacy?'import':'update'), t => {
  const {step,run,start,approve,save} = runFixture(t,legacy?'legacy-note-import-flow':'batch-note-update-flow')
  step(0,legacy?'00_import_intent.md':'00_batch_update_intent.md')
  start(1)
  save(legacy?'01_inventory.md':'01_update_inventory.md')
  run('confirm',1,'ok',/csv/)
  save(legacy?'inventory.csv':'update_inventory.csv','file,action\nnote.md,skip')
  approve(1)
  step(2,legacy?'02_migration_plan.md':'02_batch_update_plan.md')
  const drafts = () => {
    const phase = legacy ? 3 : 4
    start(phase)
    const name = legacy ? 'normalized/demo.md' : 'updates/demo/updated_note.md'
    save(legacy?'03_batch_log.md':'03_batch_update_log.md','- 草稿：'+name)
    save(name,'```js\n')
    run('confirm',phase,'ok',/代码块未闭合/)
    save(name,'# 修订稿\n已检查')
    if (!legacy) {
      run('confirm',phase,'ok',/update_report/)
      save('updates/demo/update_report.md')
    }
    approve(phase)
  }
  if (legacy) drafts()
  start(legacy?4:3)
  run('skip',legacy?4:3,'没有待更新内容')
  if (!legacy) drafts()
  step(5,legacy?'04_import_report.md':'04_batch_update_report.md')
})

test('consolidation checks the approved plan, per-group decisions and source changes',t=>{
  const {save,run,start,approve,state,step} = runFixture(t,'legacy-note-import-flow')
  const workspace = dirname(dirname(state))
  const cmd = (...args) => JSON.parse(execFileSync('python3',['-B','src/knowledge/consolidate.py',
    ...args,'--project','lesson','--workspace',workspace],{encoding:'utf8'}))
  start(0)
  run('mode',0,'consolidate')
  save('00_import_intent.md','仅整合两个文件，保留全部原文')
  approve(0)
  step(1,'01_inventory.md','inventory.csv')
  start(2)
  const a=save('input/心跳.md','发送包'), b=save('input/保活.md','观察回复')
  const id = cmd('group','--files',a,b).groups[0].id
  const plan = save('02_migration_plan.md',id)
  approve(2)
  start(3)
  const folder = cmd('group','--prepare',id).review
  save('03_batch_log.md',id)
  run('confirm',3,'ok',/尚未确认/)
  const file = join(folder,'sources.json')
  const data = JSON.parse(readFileSync(file,'utf8'))
  data.conflicts='无冲突'
  for(const source of data.sources) Object.assign(source,{action:'merge',unique:'保留在第一节'})
  writeFileSync(file,JSON.stringify(data))
  writeFileSync(join(folder,'merge_draft.md'),'# 心跳\n发送包并观察回复')
  cmd('check','--group',id,'--diff')
  cmd('check','--group',id,'--approve','--reason','测试确认')
  writeFileSync(plan,id+' 变化')
  run('confirm',3,'ok',/计划已改变/)
  writeFileSync(plan,id)
  approve(3)
  start(4)
  run('skip',4,'无需更新')
  start(5)
  save('04_import_report.md')
  writeFileSync(a,'另一人改动')
  run('confirm',5,'ok',/原文有变化/)
  writeFileSync(a,'发送包')
  approve(5)
})

for (const topic of ['concept','practice','brief']) test('learning acceptance example '+topic,t=>{
  const {save,run,start,approve} = runFixture(t)
  const file = name => readFileSync(join('examples/learning',topic,name+'.md'),'utf8')
  const note = file('final_note'), review = file('learning_review')
  const sample = note.split('\n## ')[0].split('\n').slice(1).join('\n').trim()
  const question = note.split('\n')[0].slice(2)
  const section = entries => Object.entries(entries).map(([k,v])=>'## '+k+'\n'+v).join('\n\n')
  start(0)
  save('00_intent.md',section({'核心问题':question,'已有基础':'Markdown 与日常检索','重点深度':topic,
    '排除内容':'数据库实现原理','期望篇幅':topic==='brief'?'约 300 字':'约 500 字，代码另计','验收要求':review.split('## ')[1]}))
  save('overlap_intent.md','仅使用示例')
  approve(0)
  start(1)
  save('01_explore_result.md',section({'候选来源':'本地检索源码与实验','方向选择':question}))
  approve(1)
  start(2)
  run('mode',2,'freeform')
  save('02_deep_research.md',section({'来源清单':'src/knowledge/index.py','结论与来源':'search 使用命中词比例','覆盖与缺口':'未评价实际召回率'}))
  save('overlap_outline.md','保留概念、实验和简明判断三个不同问题')
  save('writing_sample.md',sample)
  approve(2)
  for (const i of [3,4]) {start(i);run('skip',i,'随性示例')}
  start(5)
  save('output/final_note.md',note)
  save('output/learning_review.md',review)
  assert.ok(!note.includes('## 核心问题回顾'))
  if (topic==='practice') {
    const code = note.split('```python\n')[1].split('```')[0]
    const expected = note.split('```text\n')[1].split('```')[0]
    assert.equal(execFileSync('python3',['-B','-c',code],{encoding:'utf8'}),expected)
  }
  run('confirm',5,'测试夹具确认')
  save('output/learning_review.md',review+'记录更正')
  run('complete',5,'',/重新展示/)
  approve(5)
})

test('migration binds inventory and P2 approval to one run, rechecks the live copy before advancing',t=>{
  const {save,run,start,approve,state} = runFixture(t,'legacy-note-import-flow')
  const workspace = dirname(dirname(state))
  const source = join(workspace,'input')
  mkdirSync(source)
  writeFileSync(join(source,'a.md'),'# 案例\n实际内容')
  writeFileSync(join(source,'b.md'),'# 细节\n补充说明')
  function migrate(...args) {
    const failure = args[0] instanceof RegExp && args.shift()
    const res = spawnSync(process.execPath,['src/migration/cli.mjs',...args,'--runs-dir',join(workspace,'records')],
      {encoding:'utf8'})
    if (failure) {
      assert.notEqual(res.status,0)
      assert.match(res.stderr,failure)
    } else {
      assert.equal(res.status,0,res.stderr)
      return JSON.parse(res.stdout)
    }
  }
  start(0)
  run('mode',0,'migrate')
  save('00_import_intent.md','迁移指定目录并保护原件')
  approve(0)
  start(1)
  const scope = ['--source',source,'--state',state]
  migrate('scan',...scope)
  approve(1)
  start(2)
  const p = migrate('plan',...scope)
  const apply = ['apply','--run',p.run,'--confirm',p.confirm,'--batch-size','1']
  migrate(/P3/,...apply)
  approve(2)
  start(3)
  const plan = join(workspace,'lesson/02_migration_plan.md')
  const approved = readFileSync(plan,'utf8')
  save('02_migration_plan.md',approved+'\n改目录')
  migrate(/已改变/,...apply)
  save('02_migration_plan.md',approved)
  migrate(...apply)
  run('confirm',3,'用户确认',/尚未验证/)
  migrate('resume','--run',p.run)
  run('confirm',3,'用户确认')
  const draft = join(p.target,'vault/02-Practice/案例.md')
  const content = readFileSync(draft,'utf8')
  writeFileSync(draft,'未批准')
  run('complete',3,'',/被修改/)
  writeFileSync(draft,content)
  run('complete',3)
  start(4)
  run('skip',4,'无需更新')
  start(5)
  save('04_import_report.md','工作区交付，不发布')
  run('confirm',5,'用户确认')
  const rollback = ['rollback','--run',p.run]
  migrate(...rollback,'--confirm',migrate(...rollback).rollbackConfirm)
  run('complete',5,'',/已回滚/)
})
