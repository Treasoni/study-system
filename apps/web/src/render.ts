import MarkdownIt from 'markdown-it'
import { api, type Entry } from '../../../packages/contracts/index.ts'

const key = (s: string) => s.normalize('NFC').toLowerCase()
const image = /\.(?:png|jpe?g|gif|webp|avif)$/i
const unsafe = /[\x00-\x1f\x7f\\:]|^\/\//

// Resolve against the server's file list only. A duplicate key is deliberately
// distinct from a missing key, so a fallback can never pick an arbitrary file.
type Index = Map<string, Entry | null>
function add(index: Index, path: string, entry: Entry) {
  const k = key(path)
  index.set(k, index.has(k) ? null : entry)
}

function within(base: string[], name: string) {
  const parts = [...base]
  for (const piece of name.split('/')) {
    if (piece === '..') {
      if (!parts.pop()) return
    } else if (piece !== '.' && piece) {
      if (piece.startsWith('.')) return
      parts.push(piece)
    }
  }
  return parts.join('/')
}

function resolver(path: string, entries: readonly Entry[]) {
  const paths: Index = new Map()
  const names: Index = new Map()
  const current = entries.filter(e => e.kind === 'note' && e.path === path)
  const folder = path.split('/').slice(0, -1)
  if (current.length === 1) {
    for (const entry of entries) {
      if (entry.kind === 'folder' || entry.libraryId !== current[0].libraryId) continue
      add(paths, entry.path, entry)
      add(names, entry.path.split('/').at(-1)!, entry)
    }
  }
  return (name: string, wiki: boolean) => {
    if (!name) return paths.get(key(path))
    const root = name.startsWith('/')
    const fullWikiPath = wiki && name.includes('/') && !name.startsWith('.')
    const short = wiki && !name.includes('/')
    for (const candidate of wiki && !/\.md$/i.test(name) ? [name, name + '.md'] : [name]) {
      const bases = root ? [[]] : fullWikiPath ? [[], folder] : [folder]
      for (const base of bases) {
        const k = within(base, candidate)
        if (k && paths.has(key(k))) return paths.get(key(k))
      }
      if (short && names.has(key(candidate))) return names.get(key(candidate))
    }
  }
}

// Reuse the library lookup tables while typing. Only the output of each render
// (including the list of diagrams) belongs to the current text revision.
export function markdownRenderer(path: string, entries: readonly Entry[]) {
  const md = new MarkdownIt({ html: false, linkify: false })
  const escape = md.utils.escapeHtml
  const resolve = resolver(path, entries)

  function reference(raw: string, wiki: boolean, embed: boolean, label: string) {
    const disabled = (title: string) =>
      '<a class="md-unresolved" aria-disabled="true" title="' + title + '">'
    let name: string, anchor: string
    try {
      const [file, hash] = raw.trim().split('#', 2)
      name = decodeURIComponent(file.split('?')[0]).trim()
      anchor = decodeURIComponent(hash || '')
    } catch {
      return disabled('链接格式有误')
    }
    if (unsafe.test(name) || (!name && !anchor)) return disabled('预览仅打开本库文件')
    const entry = resolve(name, wiki)
    if (entry === null) return disabled('存在同名文件，请写出完整路径')
    if (!entry) return disabled('在当前知识库中找不到此文件')
    if (entry.kind === 'note') {
      return '<a href="#" data-note="' + escape(entry.id) + '" data-anchor="' + escape(anchor) + '">'
    }
    const src = api + '/assets/' + encodeURIComponent(entry.id)
    if (embed && image.test(entry.path)) {
      const width = wiki && /^[1-9]\d{0,3}$/.test(label) ? ' width="' + label + '"' : ''
      const alt = width ? entry.path.split('/').at(-1)! : label
      return '<img loading="lazy" src="' + src + '" alt="' + escape(alt) + '"' + width + '>'
    }
    const filename = escape(entry.path.split('/').at(-1)!)
    return '<a download="' + filename + '" href="' + src + '" title="下载附件">'
  }

  // Parse links inline instead of rewriting the source. Fences, code spans
  // and escaped brackets remain literal, including when they contain [[...]].
  md.inline.ruler.before('link', 'wiki', (state, silent) => {
    if (state.linkLevel || !['[', '!'].includes(state.src[state.pos])) return false
    const match = /^!?\[\[([^\[\]\n]+)\]\]/.exec(state.src.slice(state.pos, state.posMax))
    if (!match) return false
    if (!silent) {
      const token = state.push('wiki', '', 0)
      token.content = match[1]
      token.markup = match[0][0]
    }
    state.pos += match[0].length
    return true
  })
  const rules = md.renderer.rules
  rules.wiki = (tokens, i) => {
    const [raw, alias] = tokens[i].content.split(/\\?\|/, 2)
    const label = alias || raw.replace(/\.md(?=#|$)/i, '')
    const tag = reference(raw, true, tokens[i].markup === '!', label)
    return tag.startsWith('<img') ? tag : tag + escape(label) + '</a>'
  }
  rules.link_open = (tokens, i) => reference(String(tokens[i].attrGet('href') || ''), false, false, '')
  rules.image = (tokens, i, options, env, renderer) => {
    const token = tokens[i]
    const label = renderer.renderInlineAsText(token.children || [], options, env) || '附件'
    const tag = reference(String(token.attrGet('src') || ''), false, true, label)
    return tag.startsWith('<img') ? tag : tag + escape(label) + '</a>'
  }
  const fence = rules.fence
  rules.fence = (tokens, i, options, env, renderer) => {
    const token = tokens[i]
    if (token.info.trim().toLowerCase() !== 'mermaid') return fence(tokens, i, options, env, renderer)
    const index = (env!.diagrams as string[]).push(token.content) - 1
    return '<figure data-diagram="' + index + '"><figcaption>正在绘制图表…</figcaption><pre hidden><code>' +
      escape(token.content) + '</code></pre></figure>'
  }
  return (text: string) => {
    // YAML properties stay visible on demand, never interpreted as HTML or links.
    const properties = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
    const meta = properties
      ? '<details><summary>笔记属性</summary><pre>' + escape(properties[1]) + '</pre></details>'
      : ''
    const diagrams: string[] = []
    return { html: meta + md.render(text.slice(properties?.[0].length ?? 0), { diagrams }), diagrams }
  }
}
