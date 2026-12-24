import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { python } from '../runtime.mjs'
import { ensure, key, portableName } from '../migration/storage.mjs'

export function inventoryIds(csv) {
  const result = spawnSync(python(),['-B',join(import.meta.dirname,'inventory.py')],
    {input:csv,encoding:'utf8',maxBuffer:16*1024*1024})
  ensure(result.status===0,result.stderr || '无法解析清单')
  const ids = JSON.parse(result.stdout)
  ensure(ids.length && ids.every(id=>portableName(id) && /^[\p{L}\p{N}_.-]+$/u.test(id)) &&
    new Set(ids.map(key)).size===ids.length,'清单 ID 缺失、重复或不可用')
  return new Set(ids)
}

// The approved manifest names every source, including intentionally unwritten
// items. Only an explicit merge can assign multiple sources to one draft.
export function batchPlan(text,ids,batch) {
  const {items} = JSON.parse(text)
  ensure(Array.isArray(items),'batch_plan.json 需要 items 数组')
  const actions = batch ? ['update','skip','flag-only','needs-review'] : ['normalize','update','merge','split','skip']
  const owners = new Map()
  for (const item of items) {
    const {id,action} = item
    ensure(ids.delete(id) && actions.includes(action),'计划 ID 重复、未知或动作无效 '+id)
    const update = action==='update'
    const noDraft = ['skip','flag-only','needs-review'].includes(action)
    const standard = update ? 'updates/'+id+'/updated_note.md' : 'normalized/'+id+'.md'
    item.drafts ??= noDraft ? [] : [standard]
    const {drafts} = item
    ensure(Array.isArray(drafts) && (action==='split' ? drafts.length>=2 : drafts.length===(noDraft?0:1)),
      '计划草稿数量不符 '+id)
    if (noDraft) ensure(typeof item.reason==='string' && item.reason.trim(),'计划缺少处置原因 '+id)
    for (const path of drafts) {
      ensure(typeof path==='string' && (update ? path===standard :
        /^normalized\/.+\.md$/.test(path) && path.split('/').every(portableName)),'计划草稿路径不匹配 '+id)
      const owner = owners.get(key(path))
      ensure(!owner || (action==='merge' && owner.action==='merge' && owner.path===path),
        '重复使用草稿 '+path)
      owners.set(key(path),{action,path})
    }
  }
  ensure(!ids.size,'计划遗漏清单 ID '+[...ids].join(', '))
  return items
}

export function checkLog(items,log,drafts) {
  const expected = new Set(items.flatMap(i=>i.drafts))
  for (const path of drafts) ensure(expected.delete(path),'重复或未计划的草稿 '+path)
  ensure(!expected.size,'批次日志遗漏草稿 '+[...expected].join(', '))
  const dispositions = new Map(items.filter(i=>!i.drafts.length).map(i=>[i.id,i.action]))
  for (const [,id,action,reason] of log.matchAll(/^- 处置[：:][ \t]*(\S+)[ \t]+(\S+)[ \t]+(.+)$/gm)) {
    ensure(dispositions.get(id)===action && reason.trim(),'未计划或重复的处置 '+id)
    dispositions.delete(id)
  }
  ensure(!dispositions.size,'遗漏处置记录 '+[...dispositions.keys()].join(', '))
}
