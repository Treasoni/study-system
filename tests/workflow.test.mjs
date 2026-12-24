import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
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
