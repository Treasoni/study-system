import MarkdownIt from 'markdown-it'
import { AppError } from '../../packages/contracts/index.ts'
import type { EditAnalysis, EditBlock, EditMode, EditPlan, EditRange, EditUpdate, FormatOptions } from '../../packages/contracts/editing.ts'
import type { Source } from '../../packages/contracts/research.ts'

// The parser identifies block boundaries only. Re-rendering the note would
// lose the original spelling, whitespace, line endings and Obsidian syntax.
const md = new MarkdownIt({html:true,linkify:false})
const structure = new MarkdownIt({html:true,linkify:false}).disable('inline')
const invalid = (message:string) => new AppError(422,'INVALID_EDIT',message)
const newline = /\r\n?|\n/
const personal = /我|个人(?:笔记|备注|批注|经历|心得|记录|经验)|亲历|踩坑|排错经历|心得|随想|批注|疑问|待办|\b(?:my|TODO|FIXME)\b|(?:^|\s)I(?:\s|['’])/i
const personalHeading = /批注|个人(?:备注|经历|心得|经验|记录)|我的(?:理解|疑问|备注|经历|心得|记录|经验)|排错经历|随想|踩坑记录|^心得|^待办|\bmy (?:annotations|experience|thoughts)\b/i
const timeSensitive = /(?:旧版|最新|(?:目前|当前)(?:的)?(?:版本|推荐|支持|已|仅|默认|需要|要求|使用)|弃用|过时|已移除|不再支持|安装命令|第\s*[\d一二三四五六七八九十]+\s*版|\b20\d\d\b|\bv?\d+\.\d+|\b(?:npm|pip|brew|apt|yarn|pnpm)\s+(?:install|add|i)\b|\x60[^\x60\r\n]+\x60)/i
const reference = /\[|\]|https?:\/\/|(?:^|\s)www\.|\^[-\p{L}\p{N}_]+(?:\s|$)/iu
const special = /\\|[<>$]|%%|==|(?:^|\s)#[\p{L}\p{N}_/-]|(?:^|\s)---(?:\s|$)/u
const prose = (text:string) => text.replace(/\x60[^\x60\r\n]+\x60/g,' ')
const defaultFormat:FormatOptions = {headings:true,lists:true,tables:true,callouts:true}
const codeBlock = (type:string) => type==='code_block' || type==='fence'
const plain = (s:string) => typeof s==='string' && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uD800-\uDFFF]/u.test(s)

function fields(value:unknown,names:string[]) {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
      Object.keys(value).length!==names.length || names.some(k=>!Object.hasOwn(value,k)))
    throw invalid('编辑项与本次操作不匹配，请重新预览。')
}

function validate(text:string,range:EditRange,mode:EditMode) {
  fields(range,['from','to'])
  if (!['organize','update','beautify'].includes(mode)) throw invalid('请选择整理、更新或美化。')
  // CodeMirror offsets are UTF-16 code units. Do not split a surrogate pair
  // or let a selection own half of a Windows line break.
  const {from,to}=range
  if (typeof text!=='string' || !Number.isInteger(from) || !Number.isInteger(to) ||
      from<0 || to>text.length || from>=to || [from,to].some(i=>/[\uDC00-\uDFFF]/.test(text.charAt(i)) ||
        text[i-1]==='\r' && text[i]==='\n') || !text.slice(from,to).trim())
    throw invalid('请重新选择完整的文字，选区不能留空或截断字符。')
}

type Part = {from:number,to:number,line:number,type:string,locked?:string}
type Segment = {part:Part, block:EditBlock}
function scan(text:string) {
  const bom=text.startsWith('\uFEFF')?1:0
  const lines=text.slice(bom).split(newline)
  const start=[bom]
  for (const m of text.matchAll(/\r\n?|\n/g)) start.push(m.index+m[0].length)
  const parts:Part[]=[]
  function add(first:number,end:number,type:string,locked?:string) {
    while (first<end && !lines[first].trim()) first++
    while (first<end && !lines[end-1].trim()) end--
    if (first<end) parts.push({
      from:start[first],to:start[end-1]+lines[end-1].length,line:first+1,type,locked
    })
  }
  let offset=0
  const marker=lines[0].trimEnd()
  if (marker==='---' || marker==='+++') {
    offset++
    while (offset<lines.length) {
      const value=lines[offset++].trimEnd()
      if (value===marker || marker==='---' && value==='...') break
    }
    add(0,offset,'properties','笔记属性')
  }
  const tokens=structure.parse(text.slice(start[offset]??text.length),{})
  let cursor=offset
  let privateSection=0
  let comment=false,math=false
  for (const [i,token] of tokens.entries()) {
    if (token.level!==0 || !token.map) continue
    const first=offset+token.map[0],end=offset+token.map[1]
    if (first>cursor) add(cursor,first,'definition','引用定义')
    cursor=end
    const type=token.type
    let locked:string|undefined
    if (codeBlock(type)) locked='代码块'
    else if (type==='html_block') locked='HTML 或注释'
    else {
      // Comments and display math may span several Markdown paragraphs.
      const span=lines.slice(first,end).join('\n')
      const hidden=comment || math || span.includes('%%') || span.includes('$$')
      if ((span.match(/%%/g)?.length??0)%2) comment=!comment
      if ((span.match(/\$\$/g)?.length??0)%2) math=!math
      if (hidden) locked='注释或公式'
      else if (type==='heading_open') {
        const depth=Number(token.tag.slice(1))
        if (depth<=privateSection) privateSection=0
        if (!privateSection && personalHeading.test(tokens[i+1]?.content??'')) privateSection=depth
      }
    }
    add(first,end,type,locked??(privateSection?'个人记录章节':undefined))
  }
  if (cursor<lines.length) add(cursor,lines.length,'definition','引用定义')
  return parts
}

const tip = /^(?:提示|技巧|小贴士|注意|警告|提醒|说明|示例|例子)[：:]/
function lock(part:Part,body:string,mode:EditMode,partial:boolean) {
  if (part.locked) return part.locked
  if (partial && mode!=='update') return '选区只含部分段落'
  if (mode==='beautify') {
    if (part.type==='heading_open' && /^ {0,3}#{1,6}[ \t]/.test(body)) return
    if (part.type==='table_open' && !/\\|\x60|[<>]/.test(body) && !reference.test(body)) return
    if (part.type==='bullet_list_open' || part.type==='ordered_list_open') {
      // The padding after a list marker sets the column where a nested list
      // begins. Changing it can turn a sibling item into a child.
      const indent=body.match(/^ */)![0].length
      if (!body.split(newline).every(s=>!s.trim() || s.match(/^ */)![0].length===indent &&
          /^ {0,3}(?:[*+-]|\d{1,9}[.)]) {1,4}\S/.test(s))) return '保留复杂列表层级'
      return
    }
    if (part.type==='blockquote_open' && /^ {0,3}> *\[![\w-]+\]/.test(body) && !/[\x60~]|^ *> {4}/m.test(body)) return
    if (part.type==='paragraph_open' && tip.test(body) && !newline.test(body) &&
        !reference.test(body) && !special.test(body) && !/[\x60]/.test(body) && !personal.test(body)) return
    return '保留现有格式'
  }
  if (part.type==='heading_open') return '标题与锚点'
  if (part.type!=='paragraph_open') return '保留原结构'
  const outsideCode=prose(body)
  if (reference.test(outsideCode)) return '链接、引用或附件'
  if (special.test(outsideCode)) return '特殊标记'
  if (mode==='update') {
    if (personal.test(body)) return '个人批注或经历'
    if (outsideCode.includes('\x60') || body.includes('\x60\x60')) return '复杂行内代码'
  }
}

// A factual instruction often shares a paragraph with a first-person
// troubleshooting story. Protect the story from its first sentence onward,
// even when its following sentences no longer use a first-person pronoun.
function splitExperience(part:Part,text:string):Part[] {
  if (part.locked || part.type!=='paragraph_open') return [part]
  const body=text.slice(part.from,part.to)
  const privateAt=body.search(personal)
  if (privateAt<1) return [part]
  const outsideCode=prose(body)
  if (reference.test(outsideCode) || special.test(outsideCode) || /[*_~]/.test(outsideCode)) return [part]
  const intro=body.slice(0,privateAt)
  let index=0
  for (const match of intro.matchAll(/[。！？!?]|\.(?=\s)|\r\n?|\n/g)) index=match.index+match[0].length
  if (!index || (intro.slice(0,index).match(/\x60/g)?.length??0)%2) return [part]
  const to=part.from+intro.slice(0,index).trimEnd().length
  const from=part.from+index+(body.slice(index).match(/^\s*/)?.[0].length??0)
  if (to<=part.from || from>=part.to) return [part]
  const line=part.line+text.slice(part.from,from).split(newline).length-1
  return [{...part,to},{...part,from,line,locked:'个人批注或经历'}]
}

function segments(text:string,range:EditRange,mode:EditMode,parts:Part[]):Segment[] {
  const result:Segment[]=[]
  for (const part of mode==='update'?parts.flatMap(p=>splitExperience(p,text)):parts) {
    if (part.to<=range.from || part.from>=range.to) continue
    const from=Math.max(part.from,range.from),to=Math.min(part.to,range.to)
    const body=text.slice(part.from,part.to)
    const selected=text.slice(from,to)
    if (!selected.trim()) continue
    const line=part.line+text.slice(part.from,from).split(newline).length-1
    const locked=lock(part,body,mode,from!==part.from || to!==part.to)
    const block:EditBlock={id:result.length+1,from,to,line,text:selected}
    if (locked) block.locked=locked
    result.push({part,block})
  }
  return result
}

// Only suggest an order inside each run of unprotected paragraphs. A user
// can still move an entire paragraph past an anchor in the explicit order.
function priority(block:EditBlock) {
  const text=block.text.trimStart()
  if (/^(?:前提|前置|准备|开始前|首先|环境要求|先决条件|依赖|安装前|Prerequisites?\b)/i.test(text)) return 0
  if (/^(?:概念|原理|背景|定义|目标)/.test(text)) return 1
  if (/^(?:检查结果|验证|检查是否|测试结果|验收)/.test(text)) return 4
  if (/^(?:小结|总结|复习|结论|练习|最后|记住|下一步)/.test(text)) return 5
  if (personal.test(text) || /^(?:排错|排查|易错|常见问题|故障|注意)/.test(text)) return 3
  return 2
}
function suggestedOrder(blocks:EditBlock[]) {
  const ids:number[]=[]
  let run:EditBlock[]=[]
  function flush() {
    run.sort((a,b)=>priority(a)-priority(b))
    for (const block of run) ids.push(block.id)
    run=[]
  }
  for (const block of blocks) {
    if (block.locked) flush()
    else run.push(block)
  }
  flush()
  return ids
}

export function analyze(text:string,range:EditRange,mode:EditMode):EditAnalysis {
  validate(text,range,mode)
  const blocks=segments(text,range,mode,scan(text)).map(s=>s.block)
  const editable=blocks.filter(b=>!b.locked)
  const warnings:string[]=[]
  const checks=['仅处理所选范围，保留边界外原文。']
  if (!editable.length) warnings.push('所选内容均受保护或无需处理，请尝试选择其他段落。')
  if (blocks.some(b=>b.locked==='选区只含部分段落')) warnings.push('整理和美化需要完整段落，选区边缘的不完整段落会保留。')
  if (mode!=='beautify') {
    const stale=blocks.filter(b=>timeSensitive.test(b.text) && b.locked!=='笔记属性')
    if (stale.length) warnings.push('第 '+stale.slice(0,12).map(b=>b.line).join('、')+
      (stale.length>12?' 等 '+stale.length+' 处':' 行')+'涉及版本、日期或命令，可能已过时。'+
      (mode==='organize'?'整理会保留原文，请另行更新核实。':'请对照可靠来源核实。'))
  }
  const count=(matches:(b:EditBlock)=>boolean)=>blocks.filter(matches).length
  checks.push('锁定 '+(blocks.length-editable.length)+' 个区块，保留原有标题层级、链接目标和附件。',
    '含代码 '+count(b=>b.locked==='代码块' || b.text.includes('\x60'))+' 块，含批注或经历 '+count(b=>b.locked==='个人记录章节' || personal.test(b.text))+' 块。')
  let plan:EditPlan
  if (mode==='organize') {
    plan={order:suggestedOrder(blocks)}
    checks.push('每个可移动段落只出现一次，文字逐字保留。')
  } else if (mode==='beautify') {
    plan={format:{...defaultFormat}}
    checks.push('只调整标题、列表、表格和提示框的排版。')
  } else {
    plan={updates:editable.map(b=>({
      id:b.id,status:'uncertain',before:b.text,after:b.text,reason:'证据不足，暂时保留原文。',sourceIds:[],version:'',enabled:false
    }))}
    checks.push('逐段记录核查结论，仅应用勾选且有依据的替换。')
  }
  return {blocks,warnings,checks,plan}
}

function formatBlock(segment:Segment,options:FormatOptions,eol:string) {
  const {part,block:{text}}=segment
  if (options.headings && part.type==='heading_open')
    return text.replace(/^( {0,3}#{1,6})[ \t]+(?=\S)/,'$1 ')
  if (options.lists && (part.type==='bullet_list_open' || part.type==='ordered_list_open'))
    return text.replace(/^( {0,3}(?:[*+-]|\d{1,9}[.)])) {1,4}(?=\S)/gm,'$1 ')
  if (options.tables && part.type==='table_open') {
    let row=0
    return text.replace(/[^\r\n]+/g,line=>{
      const prefix=/^ */.exec(line)![0]
      const trim=(s:string)=>s.replace(/^[ \t]+|[ \t]+$/g,'')
      const cells=trim(line).replace(/^\||\|$/g,'').split('|').map(trim)
      if (row++===1) {
        for (const [i,cell] of cells.entries()) cells[i]=cell.replace(/^(:?)-{1,2}(:?)$/,'$1---$2')
      }
      return prefix+'| '+cells.join(' | ')+' |'
    })
  }
  if (options.callouts && part.type==='blockquote_open')
    return text.replace(/^( {0,3}>) *(?=\[![\w-]+\])/,'$1 ')
      .replace(/^( {0,3}> \[![\w-]+\][+-]?)([^\r\n]*)/,(_,mark,rest)=>mark+(rest.trim()?' '+rest.trimStart():rest))
  if (options.callouts && part.type==='paragraph_open') {
    const kind=/^(注意|警告|提醒)/.test(text)?'warning':/^(示例|例子)/.test(text)?'example':
      text.startsWith('说明')?'note':'tip'
    return '> [!'+kind+']'+eol+'> '+text
  }
  return text
}

function inlineCode(s:string) {
  const commands:string[]=[]
  if (s.includes('\x60\x60') || s.replace(/\x60([^\x60\r\n]+)\x60/g,(_,value)=>{
    commands.push(value)
    return ''
  }).includes('\x60')) throw invalid('请保留原有的行内代码标记。')
  return commands
}

// Reject a command that matches only the prefix of a different executable,
// option or package version, such as "tool 2.1" supported only by "tool 2.10".
function containsCommand(source:string,command:string) {
  const fragment=/[A-Za-z0-9_+/-]/
  for (let i=source.indexOf(command);i>=0;i=source.indexOf(command,i+1)) {
    const end=i+command.length
    if (fragment.test(source.charAt(i-1)) || fragment.test(source.charAt(end))) continue
    if (source[end]==='.' && fragment.test(source.charAt(end+1))) continue
    return true
  }
  return false
}

function checkChange(original:string,part:Part,block:EditBlock,after:string,evidence:string[]) {
  // Examine both boundaries of a clipped sentence. A command may begin
  // outside the selection, and markup can straddle the replacement.
  const before=original.slice(part.from,part.to)
  // Browser textareas normalize CRLF to LF. Keep the source's exact ending
  // at each original line break when a manual correction comes back.
  const endings=block.text.match(/\r\n?|\n/g)??[]
  let line=0
  after=after.replace(/\r\n?|\n/g,()=>endings[line++]??'\n')
  const candidate=original.slice(part.from,block.from)+after+original.slice(block.to,part.to)
  if (!after.trim() || !plain(after) || after===block.text || line!==endings.length)
    throw invalid('请填写实际替换内容，并保留原段落的换行。')
  const outsideCode=prose(candidate)
  if (reference.test(outsideCode) || special.test(outsideCode) ||
      /[\u202a-\u202e\u2066-\u2069\ufeff]/u.test(candidate))
    throw invalid('替换不能加入链接、附件或特殊标记。')
  const old=inlineCode(before),next=inlineCode(candidate)
  if (old.length!==next.length || next.some((code,i)=>
    code!==old[i] && (!code.trim() || !evidence.some(source=>containsCommand(source,code)))))
    throw invalid('请保留行内代码数量，修改后的命令必须逐字出现在所选原文中。')
  // Disallow changes to emphasis, line-break semantics and other Markdown
  // syntax, including a previously plain line that turned into a heading.
  const outline=(value:string)=>md.parse(value,{}).flatMap(t=>[
    t.type,...(t.children??[]).filter(c=>c.type!=='text').map(c=>c.type+c.markup)
  ]).join('|')
  if (outline(before)!==outline(candidate)) throw invalid('请只替换正文，保留段落格式。')
  return after
}

function replacements(text:string,segments:Segment[],updates:EditUpdate[]|undefined,sources:Source[]) {
  const blocks=new Map(segments.map(s=>[s.block.id,s]))
  if (!Array.isArray(updates) || updates.length!==blocks.size)
    throw invalid('请逐段核查，无法确定的内容标为待核实。')
  const chosen=new Map(sources.map(s=>[s.id,s.text]))
  const changes=new Map<number,string>()
  for (const item of updates) {
    fields(item,['id','status','before','after','reason','sourceIds','version','enabled'])
    const {id,status,before,after,reason,sourceIds,version,enabled}=item
    const segment=blocks.get(id)
    if (!segment || segment.block.text!==before) throw invalid('原句、选区或段落编号已变化，请重新核对。')
    blocks.delete(id)
    if ((status!=='change' && status!=='keep' && status!=='uncertain') || typeof enabled!=='boolean' ||
        typeof after!=='string' || !plain(reason) || !reason.trim() || reason.length>1000 ||
        !plain(version) || version.length>160) throw invalid('请核对结论、理由与适用版本。')
    if (!Array.isArray(sourceIds) || new Set(sourceIds).size!==sourceIds.length ||
        sourceIds.some(key=>!chosen.get(key)?.trim()) ||
        (status!=='uncertain' && (!sourceIds.length || !version.trim())))
      throw invalid('请为核实结果选择本次的原文依据，并写明适用版本或日期。')
    if (status!=='change') {
      if (after!==before || enabled) throw invalid('已保留和待核实的段落不能被替换。')
      continue
    }
    const replacement=checkChange(text,segment.part,segment.block,after,sourceIds.map(key=>chosen.get(key)!))
    if (enabled) changes.set(id,replacement)
  }
  return changes
}

export function applyPlan(text:string,range:EditRange,mode:EditMode,plan:EditPlan,sources:Source[]):string {
  validate(text,range,mode)
  const before=scan(text)
  const editable=segments(text,range,mode,before).filter(s=>!s.block.locked)
  const changes=new Map<number,string>()
  if (mode==='organize') {
    fields(plan,['order'])
    const {order}=plan
    if (!Array.isArray(order) || order.length!==editable.length || new Set(order).size!==order.length)
      throw invalid('每段原文必须保留且只出现一次。')
    const byId=new Map(editable.map(({block:b})=>[b.id,b.text]))
    for (const [i,key] of order.entries()) {
      const paragraph=byId.get(key)
      if (!paragraph) throw invalid('不能移动范围外的内容或受保护的段落。')
      changes.set(editable[i].block.id,paragraph)
    }
  } else if (mode==='update') {
    fields(plan,['updates'])
    for (const [id,after] of replacements(text,editable,plan.updates,sources)) changes.set(id,after)
  } else {
    fields(plan,['format'])
    fields(plan.format,Object.keys(defaultFormat))
    if (!plan.format || Object.values(plan.format).some(v=>typeof v!=='boolean'))
      throw invalid('请确认本次排版选项。')
    const eol=newline.exec(text)?.[0]??'\n'
    for (const segment of editable) {
      const {block}=segment
      const localEol=newline.exec(text.slice(block.to,block.to+2))?.[0]??eol
      changes.set(block.id,formatBlock(segment,plan.format,localEol))
    }
  }

  const chunks:string[]=[]
  let cursor=0
  for (const {block} of editable) {
    const revised=changes.get(block.id)
    if (revised===undefined || revised===block.text) continue
    chunks.push(text.slice(cursor,block.from),revised)
    cursor=block.to
  }
  if (!chunks.length) return text
  chunks.push(text.slice(cursor))
  const result=chunks.join('')
  // Adjacent lists, quotes and headings can merge when their neighbors
  // change. Decline the plan if even one unrelated block would be absorbed.
  const after=scan(result)
  const tips=new Set(editable.filter(s=>mode==='beautify' && plan.format?.callouts &&
    s.part.type==='paragraph_open').map(s=>s.part.from))
  if (before.length!==after.length || before.some((part,i)=>
    (tips.has(part.from)?'blockquote_open':part.type)!==after[i].type))
    throw invalid('调整会改变相邻段落的结构，请缩小范围后重试。')
  return result
}
