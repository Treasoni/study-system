import MarkdownIt from 'markdown-it'
import type { Entry } from '../../packages/contracts/index.ts'

const key = (s: string) => s.normalize('NFC').toLowerCase()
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

export function resolver(path: string, entries: readonly Entry[]) {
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

export function referenceParser() {
  const md = new MarkdownIt({ html: false, linkify: false })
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
  return md
}

// Remove an optional BOM before parsing so that a code fence on the first
// line stays a fence. An empty property block ends at the very next marker.
export function noteParts(text: string) {
  const body = text.replace(/^\uFEFF/, '')
  const start = /^(---|\+\+\+)[ \t]*(?:\r\n?|\n)/.exec(body)
  if (!start) return { body }
  const rest = body.slice(start[0].length)
  const close = start[1] === '---' ? /^(?:---|\.\.\.)[ \t]*(?:\r\n?|\n|$)/m : /^\+\+\+[ \t]*(?:\r\n?|\n|$)/m
  const end = close.exec(rest)
  if (!end) return { body }
  const properties = rest.slice(0, end.index).replace(/(?:\r\n?|\n)$/, '')
  return { properties, body: rest.slice(end.index + end[0].length) }
}

export function decodeTarget(raw: string) {
  const [file, hash] = raw.trim().split('#', 2)
  const name = decodeURIComponent(file.split('?')[0]).trim()
  const anchor = decodeURIComponent(hash || '')
  if (!unsafe.test(name) && (name || anchor)) return { name, anchor }
}

// Use the same inline parser as the preview. No renderer or network fetch is
// involved, including for reference-style images, tables and fenced diagrams.
export function localTargets(text: string) {
  const { body } = noteParts(text)
  const refs: { name: string, target: string, wiki: boolean }[] = []
  for (const block of referenceParser().parse(body, {})) {
    for (const token of block.children ?? []) {
      const wiki = token.type === 'wiki'
      const raw = wiki ? token.content.split(/\\?\|/, 1)[0]
        : token.type === 'link_open' ? token.attrGet('href')
        : token.type === 'image' ? token.attrGet('src') : null
      if (!raw) continue
      try {
        const link = decodeTarget(String(raw))
        if (link?.name) refs.push({ name: link.name, target: link.name + (link.anchor ? '#' + link.anchor : ''), wiki })
      } catch { /* Invalid encodings are inert in the preview. */ }
    }
  }
  return refs
}
