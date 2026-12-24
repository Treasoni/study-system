import { python } from '../runtime.mjs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, realpathSync, lstatSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { load } from 'js-yaml'
import { gate as migrationGate } from '../migration/workflow.mjs'
import { validate } from '../quality/markdown.mjs'

const files = {
  'learning-note-flow': [
    ['00_intent.md'], ['01_explore_result.md'], ['02_deep_research.md'],
    ['03_outline.md'], ['chapters/confirmed.md'], ['output/final_note.md'],
    ['output/final_note.md'], ['output/moc-report.md']
  ],
  'legacy-note-import-flow': [
    ['00_import_intent.md'], ['01_inventory.md', 'inventory.csv'], ['02_migration_plan.md'],
    ['03_batch_log.md'], ['updates/update_report.md'], ['04_import_report.md']
  ],
  'batch-note-update-flow': [
    ['00_batch_update_intent.md'], ['01_update_inventory.md', 'update_inventory.csv'],
    ['02_batch_update_plan.md'], ['shared_research/source_bank.md'],
    ['03_batch_update_log.md'], ['04_batch_update_report.md']
  ]
}

function requireValue(ok, message) {
  if (!ok) throw new Error(message)
}

function requireSections(text, names, file) {
  const sections = text.split(/^##[ \t]+(.+?)[ \t]*\r?$/gm)
  for (const name of names) {
    const i = sections.findIndex((value, index) => index % 2 === 1 && value === name)
    requireValue(i > 0 && /[\p{L}\p{N}]/u.test(sections[i + 1]?.replace(/\{[^}]*\}/g, '') ?? ''),
      file + ' 缺少有效内容：## ' + name)
  }
}

function chapterTitles(outline) {
  const count = Number(outline.match(/^>\s*章节数[：:]\s*(\d+)\s*$/m)?.[1])
  const titles = [...outline.matchAll(/^### 第[一二三四五六七八九十百零〇\d]+章[：:]\s*(.+)$/gm)]
    .map(m => m[1].trim())
  requireValue(count > 0 && count === titles.length && new Set(titles).size === count,
    '03_outline.md 章节数与不重复的章节标题不符')
  return titles
}

async function check(state, phase, action) {
  const text = readFileSync(state, 'utf8')
  const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  requireValue(header, '缺少状态文件 YAML')
  const meta = load(header[1])
  if (meta.workflow_version == null || Number(meta.workflow_version) === 1) return 'legacy'
  requireValue(Number(meta.workflow_version) === 2, '未知工作流版本')
  const flow = meta.workflow_id
  const spec = files[flow]
  requireValue(Array.isArray(spec), '未知工作流 ' + flow)
  const current = phase || (meta.current_phase === 'done' ? 'P' + (spec.length - 1) : meta.current_phase)
  const end = Number(current?.slice(1))
  requireValue(/^P\d+$/.test(current) && spec[end], '阶段参数无效')
  if (action) requireValue(current === meta.current_phase, '当前阶段不匹配')
  const slug = meta.project_slug
  requireValue(typeof slug === 'string' && /^[\p{L}\p{N}_-]+$/u.test(slug), '请先渲染有效的 project_slug')
  const workspace = realpathSync(dirname(dirname(resolve(state))))
  const root = join(workspace, slug)
  requireValue(realpathSync(root) === root, '项目目录不得指向工作区外部')
  const snapshot = createHash('sha256')
  snapshot.update(JSON.stringify([flow, slug, current, meta.mode]))
  const read = file => {
    const path = join(root, file)
    requireValue(realpathSync(path) === path && lstatSync(path).isFile(), '需要普通文件 ' + file)
    const body = readFileSync(path, 'utf8')
    requireValue(body.trim(), '空文件 ' + file)
    snapshot.update(JSON.stringify([file, body]))
    return body
  }
  async function quality(file, content) {
    const issues = (await validate(content, dirname(join(root,file)))).filter(f=>f.level==='error')
    requireValue(!issues.length, file+' '+issues.map(f=>'L'+f.line+' '+f.reason).join(', '))
  }
  const consolidating = flow==='legacy-note-import-flow' && meta.mode==='consolidate'
  const migrating = flow==='legacy-note-import-flow' && meta.mode==='migrate'
  if (flow==='legacy-note-import-flow') requireValue(['standard','normalize','consolidate','migrate'].includes(meta.mode), '无效的导入模式')
  const learning = flow === 'learning-note-flow'
  const free = learning && meta.mode === 'freeform'
  if (learning) requireValue(free || meta.mode === 'outline', '无效的写作模式')
  const statuses = [...text.replace(/\r\n/g,'\n').matchAll(/^> \[(P\d+)\] (.+)$/gm)]
  requireValue(statuses.length === spec.length && statuses.every((m, i) => m[1] === 'P' + i),
    '阶段标记缺失、重复或顺序错误')
  let titles, approvalHash
  const resuming = action==='resume'
  if (resuming) requireValue(meta.current_status==='blocked' && statuses[end][2].startsWith('🔲'), '只能恢复当前阻塞阶段')
  // Incomplete current artifacts are expected on resume. Recheck every prerequisite.
  for (let i = 0; i <= (resuming ? end-1 : end); i++) {
    const status = statuses[i][2]
    const skipped = status.startsWith('⏭')
    if (skipped) {
      requireValue((free && [3, 4].includes(i)) || (learning && i === 7) ||
        (flow === 'legacy-note-import-flow' && i === 4) ||
        (flow === 'batch-note-update-flow' && i === 3), '禁止跳过 P' + i)
      continue
    }
    if (i < end) requireValue(status.startsWith('✅') && meta.confirmed_phases.split(',').includes('P' + i),
      '未完成或未确认的前置阶段 P' + i)
    requireValue(!(free && [3, 4].includes(i)), '随性模式请显式 skip P' + i)
    const [file] = spec[i]
    const [content] = spec[i].map(read)
    if (learning && i === 5) {
      await quality(file, content)
      if (meta.learning_review === true) {
        const report = 'output/learning_review.md'
        requireSections(read(report), ['核心问题回顾','知识缺口'], report)
      }
    }
    if (!learning) {
      if (migrating && i===2) {
        const hash = await migrationGate(state, read, end>=3, resuming && end===3)
        if (end>2) requireValue(meta.approved_plan===hash, '迁移计划已改变，请重新规划')
        if (end===2 && action==='confirm') approvalHash = hash
      }
      if (migrating && i===3) continue
      if (consolidating && i===2) {
        const manifest = read('consolidation/groups.json')
        const evidence = read('consolidation/groups.md')
        const groups = JSON.parse(manifest).groups
        requireValue(Array.isArray(groups) && groups.length && groups.every(g=>
          /^[a-f0-9]{16}$/.test(g.id) && evidence.includes(g.id) && content.includes(g.id)),
          '迁移计划或证据未覆盖所有分组编号')
        const planHash = createHash('sha256').update(JSON.stringify([content,manifest,evidence])).digest('hex')
        if (i<end) requireValue(meta.approved_plan===planHash, '整合计划已改变，请重新规划')
        if (i===end && action==='confirm') approvalHash = planHash
      }
      if (consolidating && i===3) {
        const result = spawnSync(python(),['-B', join(import.meta.dirname,'../knowledge/consolidate.py'),
          'check','--workspace',workspace,'--project',slug,'--final'], { encoding:'utf8',maxBuffer:16*1024*1024 })
        requireValue(result.status===0, result.stderr || result.stdout || '知识整合检查失败')
        for (const group of JSON.parse(result.stdout).groups) {
          const prefix = 'consolidation/'+group.id+'/'
          requireValue(content.includes(group.id), '批次日志遗漏 '+group.id)
          for (const name of ['sources.json','changes.diff','approval.json']) read(prefix+name)
          const draft = prefix+'merge_draft.md'
          await quality(draft,read(draft))
        }
        continue
      }
      const batch = flow === 'batch-note-update-flow'
      if ((!batch && i === 3) || (batch && i === 4)) {
        const drafts = [...content.matchAll(/^- 草稿[：:] *(.+\.md)\s*$/gm)].map(m => m[1].trim())
        requireValue(drafts.length || content.includes('无待处理笔记'), file+' 需列出草稿路径或说明无待处理笔记')
        for (const path of drafts) {
          requireValue(!path.includes('\\') && !path.split('/').includes('..') && (batch ? /^updates\/[^/]+\/updated_note\.md$/ : /^normalized\/.+\.md$/).test(path), '草稿目录不匹配')
          await quality(path, read(path))
          if (batch) read(dirname(path)+'/update_report.md')
        }
      }
      continue
    }
    if (i === 0) requireSections(content, ['核心问题','已有基础','重点深度','排除内容','期望篇幅','验收要求'], file)
    if (i === 0) read('overlap_intent.md')
    if (i === 1) requireSections(content, ['候选来源','方向选择'], file)
    if (i === 2) requireSections(content, ['来源清单','结论与来源','覆盖与缺口'], file)
    if (i === (free ? 2 : 3)) {
      read('overlap_outline.md')
      const sample = read('writing_sample.md')
      const size = [...sample.replace(/\s/gu, '')].length
      requireValue(size >= 300 && size <= 500, 'writing_sample.md 需 300–500 个非空白字符，当前 ' + size)
      const sampleHash = createHash('sha256').update(sample).digest('hex')
      if (i < end) requireValue(meta.approved_sample === sampleHash, '已确认样稿被修改，请恢复样稿或重新规划运行')
      if (i === end && action === 'confirm') approvalHash = sampleHash
    }
    if (i === 3) titles = chapterTitles(content)
    if (i === 4) {
      const approved = [...content.matchAll(/^- \[[xX]\] (.+\.md)\s*$/gm)].map(m => m[1])
      const chapters = readdirSync(join(root,'chapters')).filter(f => /^\d+_.*\.md$/.test(f))
      requireValue(approved.length === titles.length && chapters.length === titles.length, '章节文件、清单与大纲数量不一致')
      titles.forEach((title, index) => {
        const name = approved[index]
        requireValue(chapters.includes(name) && Number(name.split('_')[0]) === index + 1 &&
          name.slice(name.indexOf('_') + 1, -3) === title, '缺失或未确认的章节 ' + title)
        read('chapters/' + name)
      })
    }
  }
  const digest = snapshot.digest('hex')
  if (action === 'complete') requireValue(meta.confirmed_snapshot === digest, '产物或模式在确认后有变动，请重新展示并 confirm')
  return approvalHash ? approvalHash + ' ' + digest : digest
}

const [state, phase, action] = process.argv.slice(2)
try {
  requireValue(state, '用法：npm run workflow:check -- <state.workflow.md> [P0…P7]')
  const result = await check(state, phase, action)
  if (action) console.log(result)
  else console.log(result === 'legacy' ? '旧运行沿用原状态机校验' : '阶段产物校验通过')
} catch (err) {
  console.error('workflow:check:', err.message)
  process.exitCode = 1
}
