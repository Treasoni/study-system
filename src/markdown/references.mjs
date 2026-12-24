import MarkdownIt from 'markdown-it'

const parser = new MarkdownIt()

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
  let hidden = false
  const visible = lines.map((line,i)=>{
    if (skip.has(i)) return ''
    let result = '', start = 0
    while (start<line.length) {
      if (hidden) {
        const end = line.indexOf('-->',start)
        if (end<0) break
        result += ' '.repeat(end+3-start)
        hidden = false
        start = end+3
      } else {
        const part = /<!--|(`+).*?\1/g
        part.lastIndex = start
        const hit = part.exec(line)
        if (!hit) return result+line.slice(start)
        result += line.slice(start,hit.index)+' '.repeat(hit[0].length)
        hidden = hit[0]==='<!--'
        start = part.lastIndex
      }
    }
    return result
  })
  const ids = new Set()
  for (const line of visible) {
    for (const m of line.matchAll(/!?\[([^\]]+)\]\[([^\]]*)\]/g)) ids.add((m[2]||m[1]).toLowerCase())
  }
  return prefix+lines.map((line,i)=>{
    if (skip.has(i)) return line
    return line.replace(/(`+).*?\1|(?<!\\)\[\[([^\[\]\n]+)\]\]|(?<!\\)(\[[^\]\n]*\]\(\s*|^\s{0,3}\[(?!\^)[^\]\n]+\]:\s+)(<[^>\n]+>|[^()<>"'\n]+?(?=\s*\))|(?:[^\s()]+|\([^()\s]*\))+)/g,
      (whole,code,wiki,prefix,url,at)=>{
        if (code || !visible[i].slice(at,at+whole.length).trim()) return whole
        const meta = {wiki:Boolean(wiki),embed:line[at-1]==='!',line:i+offset}
        if (prefix?.trimEnd().endsWith(':')) {
          const id = prefix.trim().slice(1,-2).toLowerCase()
          if (!ids.has(id)) return whole
        }
        if (wiki) {
          const name = wiki.split(/\\?\|/)[0]
          return '[['+rewrite(name,meta)+wiki.slice(name.length)+']]'
        }
        return prefix+(url.startsWith('<') ? '<'+rewrite(url.slice(1,-1),meta)+'>' : rewrite(url,meta))
      })
  }).join('\n')
}
