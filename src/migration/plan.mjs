import fs from 'node:fs'
import { basename, extname, join, posix } from 'node:path'
import { stateInfo, upgradeTodo } from './legacy.mjs'
import { validate } from '../quality/markdown.mjs'
import { absolute, child, digest, ensure, key, sha, stat } from './storage.mjs'
import { indexLinks, moc, normalize, properties } from './notes.mjs'

const legacyRoots = /^(?:workspace|\.learnings|learnings|notes|vault|output|assets|attachments|todo\.md)$/i
const excluded = /^(?:node_modules|__pycache__|study\.local\.json|credentials\.json|secrets?\.json|.*\.(?:key|pem|pfx|p12|env))$/i
export function inventory(source, type='auto') {
  ensure(source && stat(source)?.isDirectory(), '请用 --source 指定原始目录，不能是符号链接')
  source = absolute(source)
  ensure(['auto','vault','legacy-project'].includes(type),'未知来源类型')
  const names = fs.readdirSync(source)
  if (type==='auto') {
    const ws = join(source,'workspace')
    const old = stat(ws)?.isDirectory() && (names.some(n=>['.codex','.agent-sync','.learnings','.ai','AGENTS.md','study.local.json'].includes(n))
      || stat(join(ws,'workflow-runs'))?.isDirectory() || fs.readdirSync(ws).some(name=>{
        const topic = join(ws,name)
        return stat(topic)?.isDirectory() && (stat(join(topic,'todo.md'))?.isFile() ||
          stat(join(topic,'00_intent.md'))?.isFile() || (stat(join(topic,'output'))?.isDirectory() &&
          stat(join(topic,'output/final_note.md'))?.isFile()))
      }))
    type = old ? 'legacy-project' : 'vault'
  }
  const legacy = type==='legacy-project'
  const files = [], skipped = []
  function walk(folder) {
    for (const name of fs.readdirSync(join(source,folder)).sort()) {
      const from = posix.join(folder,name)
      const file = join(source,from)
      const info = stat(file)
      if ((!folder && legacy && !legacyRoots.test(name)) || excluded.test(name) ||
          (name.startsWith('.') && !(legacy && from==='.learnings')) || /[\\\x00-\x1f]/.test(name) ||
          (!info.isDirectory() && !info.isFile())) {
        skipped.push(from)
        continue
      }
      if (info.isDirectory()) { walk(from); continue }
      const workspace = legacy && /^workspace\//i.test(from)
      const learning = legacy && /^\.?learnings\//i.test(from)
      const run = legacy && (workspace || from==='todo.md') && /(^|\/)(todo\.md|[^/]+\.workflow\.md)$/i.test(from)
      const markdown = /\.md$/i.test(name)
      const item = {from,bytes:info.size,modified:info.mtime.toISOString(),hash:digest(file),risks:[]}
      if (workspace || learning || run) {
        item.archive = learning ? from.replace(/^\.?learnings\//i,'learnings/') :
          workspace ? from.replace(/^workspace\//i,'workspace/') : 'workspace/'+from
        if (run) {
          item.state = stateInfo(fs.readFileSync(file,'utf8'))
          if (!item.state) item.risks.push('运行状态待人工核对，保留原件，不推断阶段')
        }
        if (run || learning || (markdown && (!/^workspace\/(?:[^/]+\/)?output\//i.test(from) ||
            /^(?:learning_review|moc-report|quality_report|check_report)\.md$/i.test(name))) ||
            (!markdown && !/\.(?:png|jpe?g|webp|gif|svg|pdf|avif|bmp|mp[34]|m4a|webm|mov|wav|zip|docx?|xlsx?|pptx?|csv|txt)$/i.test(name))) {
          item.kind = 'archive'
        }
      }
      if (!item.kind && markdown) {
        item.kind = 'note'
        try {
          const text = new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file))
          const p = properties(text,from)
          item.title = p.title
          item.frontmatter = p.has
          item.headings = p.headingCount
          item.hasTags = Boolean(p.fields.tags || /(?:^|\s)#[\p{L}\p{N}_/-]+/u.test(p.body))
          item.hasWikiLinks = p.body.includes('[[')
          item.hasCallouts = /^>\s*\[!\w+/m.test(p.body)
          item.aliases = [p.fields.aliases??p.fields.alias??[]].flat().filter(s=>typeof s==='string')
          if (!p.body.trim()) throw Error('正文为空')
        } catch {
          item.kind = 'review'
          item.risks.push('编码、属性区或正文异常，原样隔离待复核')
        }
      }
      item.kind ??= 'asset'
      files.push(item)
    }
  }
  walk('')
  const titles = new Map()
  for (const item of files.filter(f=>f.title)) {
    const first = titles.get(key(item.title))
    if (first) {
      item.risks.push('标题重复 '+first.from)
      if (!first.risks.includes('标题重复')) first.risks.push('标题重复')
    } else titles.set(key(item.title),item)
  }
  return {source,type,files,skipped}
}

function safe(name) {
  const s = name.replace(/[\\/:*?"<>|#^[\]]/g,'-').replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'')
  return Array.from(s).slice(0,60).join('') || '未命名'
}
function destination(item,layout) {
  const {from,kind} = item
  if (kind==='review') return 'review/'+from
  if (layout==='preserve') return 'vault/'+from
  if (kind==='asset') {
    const ext = extname(from)
    return 'vault/90-Assets/'+safe(basename(from,ext))+ext
  }
  const label = from+' '+item.title
  const category = /归档|archive/i.test(label) ? '99-Archive' :
    /知识地图|索引|目录|\bmoc\b/i.test(label) ? '04-MOC' :
    /收件|待整理|inbox/i.test(label) ? '00-Inbox' :
    /实战|实践|实验|案例|practice/i.test(label) ? '02-Practice' :
    /项目|projects?/i.test(label) ? '03-Projects' : '01-Knowledge'
  return 'vault/'+category+'/'+safe(item.title)+'.md'
}

export function contentFor(item,plan,lookup) {
  if (item.kind==='moc') return {content:moc(plan.items),issues:[]}
  const text = fs.readFileSync(child(plan.source,item.from),'utf8')
  if (item.kind==='workflow') return {content:upgradeTodo(text,item.state),issues:[]}
  return normalize(text,item,basename(plan.source),lookup)
}

export async function buildPlan(scan, options) {
  const {layout,mapping} = options
  ensure(['standard','preserve'].includes(layout),'未知布局')
  ensure(mapping && typeof mapping==='object' && !Array.isArray(mapping),'映射必须是 JSON 对象')
  const mapped = new Set(Object.keys(mapping))
  const items = [], used = new Set()
  function add(item,to,fixed=false) {
    const ext = extname(to), base = to.slice(0,to.length-ext.length)
    for (let n=2;used.has(key(to));n++) {
      ensure(!fixed, '固定目标存在同名冲突 '+to)
      to = base+' ('+n+')'+ext
      if (n===2) item.risks.push('自动消歧同名文件')
    }
    used.add(key(to))
    items.push({...item,to,outputHash:item.hash})
  }
  for (const file of scan.files) {
    if (file.archive) add({...file,risks:[...file.risks],kind:'archive'},file.archive,true)
  }
  for (const file of scan.files) {
    if (file.kind==='archive') {
      if (file.state && /(^|\/)todo\.md$/i.test(file.from)) {
        const to = 'workspace/workflow-runs/imported-'+file.state.slug+'.workflow.md'
        const ambiguous = scan.files.some(f=>f!==file && f.state?.slug===file.state.slug)
        if (ambiguous || used.has(key(to))) {
          items.find(i=>i.from===file.from).risks.push('同项目已有运行，未建立额外运行')
        } else {
          const copy = {...file}
          if (file.state.old) copy.kind = 'workflow'
          add(copy,to,true)
        }
      }
      continue
    }
    const item = {...file,risks:[...file.risks]}
    if (item.kind==='note') {
      const raw = fs.readFileSync(child(scan.source,item.from),'utf8')
      const issues = await validate(raw.replace(/^\uFEFF?---\r?\n(?:[ \t]*\r?\n)*---(?:\r?\n|$)/,''))
      if (issues.some(f=>f.level==='error')) {
        item.kind = 'review'
        item.risks.push(...issues.map(f=>'L'+f.line+' '+f.reason))
      }
    }
    const custom = mapped.delete(file.from)
    let to = destination(item,layout)
    if (custom) {
      const dest = mapping[file.from]
      ensure(['asset','note'].includes(item.kind) && typeof dest==='string' &&
        dest.split('/').every(p=>p && !p.startsWith('.') && !/[\\\x00-\x1f:*?"<>|#^[\]]/.test(p)) &&
        key(extname(dest))===key(extname(file.from)), '映射路径或扩展名无效 '+file.from)
      to = 'vault/'+dest
    }
    add(item,to,custom || layout==='preserve')
  }
  ensure(items.length,'没有可迁移的文件')
  ensure(!mapped.size,'映射包含未找到的来源 '+[...mapped].join(', '))
  if (items.some(i=>i.kind==='note') && layout==='standard') add({kind:'moc',risks:[]},'vault/04-MOC/迁移索引.md')
  const plan = {version:1,...options,source:scan.source,type:scan.type,
    inventoryHash:sha(JSON.stringify(scan)),skipped:scan.skipped,items}
  const lookup = indexLinks(items,scan.type)
  for (const item of items) {
    for (let p=posix.dirname(item.to);p!=='.';p=posix.dirname(p))
      ensure(!used.has(key(p)),'目标文件和目录冲突 '+p)
    if (!['note','moc','workflow'].includes(item.kind)) continue
    const {content,issues} = contentFor(item,plan,lookup)
    item.outputHash = sha(content)
    if (item.kind==='workflow') continue
    item.risks.push(...issues)
    const findings = await validate(content)
    item.risks.push(...findings.map(f=>'L'+f.line+' '+f.reason))
    if (findings.some(f=>f.level==='error')) item.blocked = true
  }
  return plan
}
