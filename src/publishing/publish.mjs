import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { validate } from '../quality/markdown.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
try {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{
    to:{type:'string'}, confirm:{type:'string'}, replace:{type:'string'}
  }})
  const target = values.to
  if (positionals.length!==1 || !target || !target.endsWith('.md') || resolve(positionals[0])===resolve(target))
    throw Error('用法：npm run note:publish -- <草稿.md> --to <另一目标.md> [--confirm 审阅码] [--replace 原文码]')
  const body = readFileSync(positionals[0],'utf8')
  const issues = await validate(body,dirname(target))
  for (const issue of issues) console.error(issue.level,issue.line,issue.reason,issue.fix)
  if (issues.some(issue=>issue.level==='error')) throw Error('草稿检查失败，禁止发布')
  const stat = lstatSync(target,{throwIfNoEntry:false})
  if (stat && !stat.isFile()) throw Error('拒绝覆盖目录或链接')
  const original = stat && hash(readFileSync(target))
  const review = hash(JSON.stringify([resolve(target),body,original]))
  if (!values.confirm) {
    if (stat) {
      const diff = spawnSync('git', ['diff','--no-index','--no-ext-diff','--no-textconv','--no-color',
        '--',resolve(target),resolve(positionals[0])], {stdio:['ignore','inherit','inherit']})
      if (diff.error || ![0,1].includes(diff.status)) throw Error('无法展示原文差异，请检查 Git 和文件路径')
      if (hash(readFileSync(target))!==original || readFileSync(positionals[0],'utf8')!==body)
        throw Error('审阅期间文件变化，请重新预览')
    }
    console.log('仅预览，尚未发布。确认草稿与目标后使用 --confirm '+review)
    if (original) console.log('另行确认覆盖原文后追加 --replace '+original)
  } else {
    if (values.confirm!==review || values.replace!==original) throw Error('缺少覆盖确认，或草稿、目标有变化，请重新审阅')
    if (!stat) writeFileSync(target,body,{flag:'wx'})
    else {
      const tmp = target+'.'+randomUUID()+'.tmp'
      writeFileSync(tmp,body,{flag:'wx',mode:stat.mode})
      try {
        if (!lstatSync(target).isFile() || hash(readFileSync(target))!==original) throw Error('原文已变化')
        renameSync(tmp,target)
      } finally { if (lstatSync(tmp,{throwIfNoEntry:false})) unlinkSync(tmp) }
    }
    console.log('已发布 '+target)
  }
} catch (e) { console.error(e.message);process.exitCode=1 }
