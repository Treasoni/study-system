import { useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent } from 'react'
import { EditorState } from '@codemirror/state'
import { Decoration, EditorView, keymap, MatchDecorator, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { markdown, markdownKeymap } from '@codemirror/lang-markdown'
import { tags } from '@lezer/highlight'
import DOMPurify from 'dompurify'
import type { EditRange } from '../../../packages/contracts/editing.ts'
import type { Entry } from '../../../packages/contracts/index.ts'
import { markdownRenderer } from './render.ts'
import './markdown.css'

const syntax = HighlightStyle.define([
  { tag: tags.heading1, class: 'md-h1' },
  { tag: tags.heading2, class: 'md-h2' },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], class: 'md-h3' },
  { tag: [tags.link, tags.url], class: 'md-link' },
  { tag: tags.monospace, class: 'md-code' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: [tags.processingInstruction, tags.meta], color: '#778580' }
])
const wiki = new MatchDecorator({
  regexp: /!?\[\[[^\[\]\n]+\]\]/g, decoration: Decoration.mark({ class: 'md-link' })
})
const wikiHighlight = ViewPlugin.fromClass(class {
  decorations
  constructor(view: EditorView) { this.decorations = wiki.createDeco(view) }
  update(update: ViewUpdate) { this.decorations = wiki.updateDeco(update, this.decorations) }
}, { decorations: plugin => plugin.decorations })

type EditorProps = { value: string, onChange: (text: string) => void, onSelection?:(range?:EditRange)=>void, readOnly?: boolean }

export function Editor({ value, onChange, onSelection, readOnly = false }: EditorProps) {
  const container = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const change = useRef(onChange)
  const selection = useRef(onSelection)
  useLayoutEffect(()=>{selection.current=onSelection},[onSelection])
  const previous = useRef(value)
  useLayoutEffect(() => { change.current = onChange }, [onChange])
  useLayoutEffect(() => {
    if (view.current && previous.current === value) return
    previous.current = value
    // Keep CRLF notes in their original format. On external reload discard
    // undo history so an old version cannot reappear on the next undo.
    const newline = value.match(/\r\n?|\n/)?.[0] ?? '\n'
    const state = EditorState.create({
      doc: value,
      extensions: [
        history(), keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
        markdown({ addKeymap: false }), syntaxHighlighting(syntax), wikiHighlight,
        EditorView.lineWrapping, EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 编辑器', spellcheck: 'false' }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) {
            const doc = update.state.doc
            previous.current = doc.sliceString(0, doc.length, newline)
            change.current(previous.current)
          }
          if (!selection.current || !(update.selectionSet || update.docChanged)) return
          const {from,to}=update.state.selection.main
          if (from===to) return selection.current(undefined)
          // CodeMirror counts CRLF as one character. The service verifies
          // UTF-16 offsets in the exact original, including mixed endings.
          const source=previous.current
          function offset(pos:number) {
            for (let i=source.indexOf('\r\n');i!==-1 && i<pos;i=source.indexOf('\r\n',i+2)) pos++
            return pos
          }
          selection.current({from:offset(from),to:offset(to)})
        })
      ]
    })
    if (view.current) view.current.setState(state)
    else view.current = new EditorView({ parent: container.current!, state })
  }, [value, readOnly])
  useLayoutEffect(() => () => {
    view.current?.destroy()
    view.current = null
  }, [readOnly])
  return <div className="md-editor" ref={container} />
}

type PreviewProps = {
  text: string
  path: string
  entries: readonly Entry[]
  onOpen: (id: string) => void
}

export function Preview({ text, path, entries, onOpen }: PreviewProps) {
  const root = useRef<HTMLElement>(null)
  const render = useMemo(() => markdownRenderer(path, entries), [path, entries])
  const { markup, diagrams } = useMemo(() => {
    const { html, diagrams } = render(text)
    return {
      markup: { __html: DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, ADD_ATTR: ['download'] }) },
      diagrams
    }
  }, [text, render])
  useLayoutEffect(() => { root.current!.scrollTop = 0 }, [path])
  useEffect(() => {
    if (!diagrams.length) return
    const figures = root.current!.querySelectorAll<HTMLElement>('figure[data-diagram]')
    const urls: string[] = []
    let cancelled = false
    async function draw() {
      let engine: import('mermaid').Mermaid | undefined
      for (const figure of figures) {
        if (cancelled) return
        try {
          const source = diagrams[Number(figure.dataset.diagram)]
          if (!engine) {
            const { createMermaid } = await import('mermaid')
            if (cancelled) return
            engine = createMermaid()
            engine.initialize({
              startOnLoad: false, securityLevel: 'strict', theme: 'base',
              themeVariables: {
                primaryColor: '#eaf5ef', primaryTextColor: '#163b32',
                primaryBorderColor: '#5b9584', lineColor: '#5b9584'
              },
              flowchart: { useMaxWidth: false, minNodeWidth: 24, rankSpacing: 26, padding: 9 }
            })
          }
          const { svg } = await engine.render('study-chart', source)
          if (cancelled) return
          // Display the result as an image, never as a live SVG in the document.
          const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
          urls.push(url)
          const picture = new Image()
          picture.src = url
          picture.alt = 'Mermaid 图表'
          figure.replaceChildren(picture)
        } catch {
          if (cancelled) return
          const caption = document.createElement('figcaption')
          const code = document.createElement('pre')
          caption.textContent = '图表暂时无法显示，请核对源码'
          code.textContent = diagrams[Number(figure.dataset.diagram)]
          figure.replaceChildren(caption, code)
        }
      }
    }
    const timer = window.setTimeout(draw, 220)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [diagrams])

  function navigate(event: MouseEvent<HTMLElement>) {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-note]')
    if (!link) return
    event.preventDefault()
    const note = entries.find(item => item.kind === 'note' && item.id === link.dataset.note)
    if (!note) return
    if (note.path !== path) return onOpen(note.id)
    const anchor = link.dataset.anchor
    if (!anchor) root.current!.scrollTop = 0
    else {
      const headings = root.current!.querySelectorAll('h1,h2,h3,h4,h5,h6')
      const match = Array.from(headings).find(h => h.textContent?.trim() === anchor)
      match?.scrollIntoView({ block: 'nearest' })
    }
  }
  return <article className="md-preview" ref={root} aria-label="笔记预览" onClick={navigate}>
    {text.trim()
      ? <div className="md-paper" dangerouslySetInnerHTML={markup} />
      : <p className="md-empty">在编辑器中写下内容，即可在这里预览。</p>}
  </article>
}
