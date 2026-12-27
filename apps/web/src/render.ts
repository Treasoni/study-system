import { api, type Entry } from '../../../packages/contracts/index.ts'
import { decodeTarget, noteParts, referenceParser, resolver } from '../../shared/references.ts'

const image = /\.(?:png|jpe?g|gif|webp|avif)$/i

// Reuse the library lookup tables while typing. Only the output of each render
// (including the list of diagrams) belongs to the current text revision.
export function markdownRenderer(path: string, entries: readonly Entry[]) {
  const md = referenceParser()
  const escape = md.utils.escapeHtml
  const resolve = resolver(path, entries)

  function reference(raw: string, wiki: boolean, embed: boolean, label: string) {
    const disabled = (title: string) =>
      '<a class="md-unresolved" aria-disabled="true" title="' + title + '">'
    let link
    try { link = decodeTarget(raw) }
    catch { return disabled('链接格式有误') }
    if (!link) return disabled('预览仅打开本库文件')
    const { name, anchor } = link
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
    const { properties, body } = noteParts(text)
    const meta = properties !== undefined
      ? '<details><summary>笔记属性</summary><pre>' + escape(properties) + '</pre></details>'
      : ''
    const diagrams: string[] = []
    return { html: meta + md.render(body, { diagrams }), diagrams }
  }
}
