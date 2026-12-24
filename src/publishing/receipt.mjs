import fs from 'node:fs'
import { dirname } from 'node:path'
import { load } from 'js-yaml'
import { absolute, child, digest, ensure, read, save, sha, stat } from '../migration/storage.mjs'

const receipt = root => child(root,'output/publication.json')

export function publicationContext(state,draft) {
  const text = fs.readFileSync(absolute(state),'utf8')
  const meta = load(text.split(/\r?\n---\r?\n/,1)[0])
  ensure(meta.workflow_id==='learning-note-flow' && meta.review_contract===1 &&
    meta.current_phase==='P6' && meta.current_status==='in_progress' &&
    /^> \[P6\] 🔲 进行中\r?$/m.test(text),'请先启动新版学习工作流 P6')
  const root = child(dirname(dirname(absolute(state))),meta.project_slug)
  ensure(child(root,'output/final_note.md')===draft,'只能发布当前运行的工作区成稿')
  const file = receipt(root)
  if (stat(file)) {
    const previous = read(file)
    ensure(previous.kind==='publication-v1' && previous.plan?.run===meta.run_id &&
      previous.plan?.draft===draft,'发布回执路径已占用')
  }
  return {file,run:meta.run_id,approval:meta.approved_publication}
}

// Bind the review code to the complete plan without duplicating note text.
export function reviewPlan(run,draft,text,target,original,{body,...refs}) {
  return {run,draft,draftHash:sha(text),target,original,outputHash:sha(body),...refs}
}
export const reviewCode = plan => sha(JSON.stringify(plan))

function verifyFiles(plan) {
  const check = (file,hash) => ensure(absolute(file)===file && digest(file)===hash,'发布文件已变化 '+file)
  check(plan.draft,plan.draftHash)
  check(plan.target,plan.outputHash)
  for (const asset of plan.assets) check(asset.to,asset.hash)
  for (const [file,hash] of plan.dependencies) check(file,hash)
}

export function recordPublication(context,plan) {
  verifyFiles(plan)
  save(context.file,{kind:'publication-v1',publishedAt:new Date().toISOString(),plan})
}

export function verifyPublication(root,meta,content) {
  const approval = meta.approved_publication
  ensure(meta.confirmed_phases?.split(',').includes('P6') && approval,
    'P6 尚未确认。发布前仅检查草稿请用 workflow:check -- <状态文件> P6 --draft')
  ensure(meta.published_draft===sha(content),'P6 成稿已变化，请复核并重新确认')
  if (approval==='workspace-only') return
  const file = receipt(root)
  ensure(stat(file)?.isFile(),'缺少发布回执，请用 note:publish --state 成功发布后再完成 P6')
  const {kind,plan} = read(file)
  ensure(kind==='publication-v1' && plan?.run===meta.run_id && plan.draft===child(root,'output/final_note.md') &&
    reviewCode(plan)===approval,'发布回执与用户确认的运行、草稿或目标不一致')
  verifyFiles(plan)
}
