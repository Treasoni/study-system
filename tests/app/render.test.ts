import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markdownRenderer } from '../../apps/web/src/render.ts'
import type { Entry } from '../../packages/contracts/index.ts'

const path = '学习/网络/第一课.md'
const files: Entry[] = [
  { id: 'page', libraryId: 'work', path, kind: 'note' },
  { id: 'next', libraryId: 'work', path: '学习/网络/第二课.md', kind: 'note' },
  { id: 'elsewhere', libraryId: 'work', path: '编程/第二课.md', kind: 'note' },
  { id: 'a', libraryId: 'work', path: '项目/入口.md', kind: 'note' },
  { id: 'b', libraryId: 'work', path: '阅读/入口.md', kind: 'note' },
  { id: 'pic', libraryId: 'work', path: '学习/素材/示意 图.png', kind: 'asset' },
  { id: 'paper', libraryId: 'work', path: '手册.pdf', kind: 'asset' },
  { id: 'foreign', libraryId: 'other', path: '私有.md', kind: 'note' }
]
const render = markdownRenderer(path, files)

test('wiki paths and Markdown paths resolve locally, including Chinese aliases and headings', () => {
  const { html } = render('[[第二课#概念|下一课]] [[编程/第二课]] [[#这一节]] [笔记](../../项目/入口.md)')
  assert.match(html, /data-note="next" data-anchor="概念">下一课</)
  assert.match(html, /data-note="elsewhere"/)
  assert.match(html, /data-note="page" data-anchor="这一节"/)
  assert.match(html, /data-note="a"/)
})

test('ambiguous, foreign and escaping references are not guessed', () => {
  const { html } = render('[[入口]] [[私有]] [越界](../../../项目/入口.md) [[不存在]]')
  assert.match(html, /同名文件/)
  assert.equal(html.match(/aria-disabled/g)?.length, 4)
  assert.doesNotMatch(html, /data-note|href=|src=/)
  const other: Entry = { id: 'duplicate', path, kind: 'note', libraryId: 'other' }
  assert.doesNotMatch(markdownRenderer(path, [...files, other])('[[第二课]]').html, /data-note/)
})

test('images and downloads use the server entry IDs, even with spaces or a reference definition', () => {
  const { html } = render('![[示意 图.png|180]] ![图](../素材/示意%20图.png) [材料][ref]\n\n[ref]: ../../手册.pdf')
  assert.equal(html.match(/src="\/api\/v1\/assets\/pic"/g)?.length, 2)
  assert.match(html, /width="180"/)
  assert.match(html, /download="手册.pdf" href="\/api\/v1\/assets\/paper"/)
  assert.doesNotMatch(html, /\.\.\//)
})

test('properties, escaped brackets, code and Mermaid are inert during Markdown rendering', () => {
  const { html, diagrams } = render([
    '---', 'title: "[[第二课]]"', '---', '# 摘要', '',
    '\\[[第二课]] `[[第二课]]`', '',
    '```js', 'const s = "<script>[[第二课]]</script>"', '```', '',
    '```mermaid', 'flowchart LR', '  A[提问] --> B[验证]', '```'
  ].join('\r\n'))
  assert.match(html, /<summary>笔记属性<\/summary>/)
  assert.match(html, /<h1>摘要<\/h1>/)
  assert.doesNotMatch(html, /data-note|<script>/)
  assert.match(html, /class="language-js"/)
  assert.match(html, /figure data-diagram="0"/)
  assert.deepEqual(diagrams, ['flowchart LR\n  A[提问] --> B[验证]\n'])
})

test('Markdown source cannot supply a URL, script or active HTML to the preview', () => {
  const { html } = render([
    '<script>alert(1)</script><img src=x onerror=bad()>',
    '![网络](https://example.org/1.png) ![协议](//example.org/img.jpg)',
    '[链接](https://example.org/) <https://example.org>',
    '![[https://example.org/1.png]] [[私有|<img src=x>]]',
    '![内联](data:image/png;base64,AA==) [测试](javascript:alert(1))',
    '[[第二课|</a><svg onload=bad()>]]', '```mermaid', '</pre><script>alert(1)</script>', '```'
  ].join('\n'))
  assert.doesNotMatch(html, /<(?:script|svg|img)\b|href="(?!#")|<[^>]+\ssrc=/i)
  assert.match(html, /&lt;script&gt;/)
})
