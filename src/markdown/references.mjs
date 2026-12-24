import MarkdownIt from 'markdown-it'

const parser = new MarkdownIt().disable('strip_references')

export function maskComments(lines,skip,first=0) {
  // Mask comments without changing offsets. Keep code intact while parsing
  // references so that a definition inside a fenced example stays inert.
  let closing
  return lines.map((line,i)=>{
    if (i<first || skip.has(i)) return line
    let result = '', start = 0
    while (start<line.length) {
      if (closing) {
        const end = line.indexOf(closing,start)
        if (end<0) return result+' '.repeat(line.length-start)
        result += ' '.repeat(end+closing.length-start)
        start = end+closing.length
        closing = undefined
      } else {
        const part = /<!--|(?<!\\)%%|(`+).*?\1/g
        part.lastIndex = start
        const hit = part.exec(line)
        if (!hit) return result+line.slice(start)
        result += line.slice(start,hit.index)+(hit[1] ? hit[0] : ' '.repeat(hit[0].length))
        if (!hit[1]) closing = hit[0]==='<!--' ? '-->' : '%%'
        start = part.lastIndex
      }
    }
    return result
  })
}

// Change local destinations only. Keep labels, anchors, titles and example code.
export function rewriteReferences(body, rewrite, {tokens,addLanguage=false}={}) {
  // Exclude frontmatter, code and HTML comments from publication dependencies.
  const front = !tokens && body.match(/^\uFEFF?---\r?\n[\s\S]*?^---(?:\r?\n|$)/m)
  const prefix = front && front.index===0 ? front[0] : ''
  body = body.slice(prefix.length)
  tokens ??= parser.parse(body,{})
  const offset = prefix.split('\n').length
  const lines = body.split('\n')
  const skip = new Set()
  for (const token of tokens) {
    if (!['code_block','fence'].includes(token.type)) continue
    const [start,end] = token.map
    for (let i=start;i<end;i++) skip.add(i)
    if (addLanguage && token.type==='fence' && !token.info.trim()) {
      const first = lines[start]
      lines[start] = first.replace(token.markup,token.markup+'text')
    }
  }
  const visible = maskComments(lines,skip)
  // markdown-it resolves full, collapsed and shortcut references. Only rewrite
  // the first definition for each label actually used by a visible link/image.
  const labels = new Map()
  const blocks = parser.parse(visible.join('\n'),{})
  for (const block of blocks) {
    for (const token of block.children??[]) {
      const label = token.meta?.label
      if (label) labels.set(label,token.type==='image' || labels.get(label)===true)
    }
  }
  const definitions = new Map()
  for (const block of blocks) {
    if (block.type!=='reference_definition') continue
    const label = block.meta.label
    if (!labels.has(label) || label.startsWith('^')) continue
    const [first,end] = block.map
    let row = first
    while (row<end && !visible[row].includes(']:')) row++
    if (row===end) continue
    let start = visible[row].indexOf(']:')+2
    if (!visible[row].slice(start).trim() && row+1<end) {
      row++
      start = visible[row].match(/^(?:[ \t]*>)*[ \t]*/)[0].length
    }
    const value = visible[row].slice(start).trimStart()
    start = visible[row].length-value.length
    const dest = parser.helpers.parseLinkDestination(value,0,value.length)
    if (dest.ok && !skip.has(row)) {
      definitions.set(row,{start,value:value.slice(0,dest.pos),embed:labels.get(label)})
      labels.delete(label)
    }
  }
  return prefix+lines.map((line,i)=>{
    if (skip.has(i)) return line
    const definition = definitions.get(i)
    if (definition) {
      const {start,value,embed} = definition
      const angle = value.startsWith('<') ? 1 : 0
      const end = start+value.length-angle
      return line.slice(0,start+angle)+rewrite(line.slice(start+angle,end),{wiki:false,embed,line:i+offset})+line.slice(end)
    }
    return line.replace(/(`+).*?\1|(?<!\\)\[\[([^\[\]\n]+)\]\]|(?<!\\)(\[[^\]\n]*\]\(\s*)(<[^>\n]+>|[^()<>"'\n]+?(?=\s*\))|(?:[^\s()]+|\([^()\s]*\))+)/g,
      (whole,code,wiki,prefix,url,at)=>{
        if (code || visible[i][at]!=='[') return whole
        const meta = {wiki:Boolean(wiki),embed:line[at-1]==='!',line:i+offset}
        if (wiki) {
          const name = wiki.split(/\\?\|/)[0]
          return '[['+rewrite(name,meta)+wiki.slice(name.length)+']]'
        }
        return prefix+(url.startsWith('<') ? '<'+rewrite(url.slice(1,-1),meta)+'>' : rewrite(url,meta))
      })
  }).join('\n')
}
