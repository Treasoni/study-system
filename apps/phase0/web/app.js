'use strict'

const $ = selector => document.querySelector(selector)
const storageKey = 'study-phase0-access'
let token = new URLSearchParams(location.hash.slice(1)).get('token')
if (location.hash) history.replaceState(null, '', location.pathname)
try { token ||= sessionStorage.getItem(storageKey) } catch { /* Session storage may be disabled. */ }
let state, poll, busy = false

// The sample supports headings, text and a single bundled image. Never interpret
// markup, URLs or file paths supplied by the notebook or by the model.
function textNode(tag, value) {
  const node = document.createElement(tag)
  node.textContent = value
  return node
}

function change(type, label, line) {
  const p = document.createElement('p')
  p.className = 'diff ' + type
  p.append(textNode('strong', label), textNode('span', line))
  return p
}

function renderNote({ note, preview, status }) {
  const review = status === 'review'
  const undo = status === 'restore_review'
  $('#caption').textContent = review ? '修改预览 · 1 处' : undo ? '恢复预览 · 1 处' : '示例笔记'
  $('#view').hidden = review || undo
  $('#raw').textContent = note
  const body = $('#note')
  body.replaceChildren()
  for (const line of note.split(/\r?\n/)) {
    if (!line.trim()) continue
    if ((review || undo) && line === preview.before) {
      body.append(change('old', undo ? '当前' : '原文', line),
        change('new', undo ? '恢复后' : '建议', preview.after))
    } else if (line === '![骑行路线](路线.svg)') {
      const image = new Image(840, 224)
      image.src = '/route.svg'
      image.alt = '从家经过中点，沿直路骑到图书馆，两段路程相等。'
      body.append(image)
    } else if (line.startsWith('# ')) body.append(textNode('h1', line.slice(2)))
    else if (line.startsWith('## ')) body.append(textNode('h2', line.slice(3)))
    else body.append(textNode('p', line))
  }
  showRaw(false)
}

function showRaw(raw) {
  $('#raw').hidden = !raw
  $('#note').hidden = raw
  $('#view span').textContent = raw ? '阅读笔记' : '查看 Markdown'
  $('#view use').setAttribute('href', raw ? '#book' : '#code')
}

function renderSource({ source, preview, status }) {
  $('#source-title').textContent = $('#material-title').textContent = source.title
  $('#section').textContent = $('#material-section').textContent = source.section
  const body = $('#source-text')
  body.textContent = source.text
  const showQuote = status === 'review' || status === 'applied'
  $('#evidence').hidden = !showQuote
  if (!showQuote) return
  $('#quote').textContent = preview.quote
  const start = source.text.indexOf(preview.quote)
  if (start !== -1) {
    body.replaceChildren(source.text.slice(0, start), textNode('mark', preview.quote),
      source.text.slice(start + preview.quote.length))
  }
}

const steps = {
  ready: ['核查助手', '核查笔记', 'generate'],
  generating: ['正在核查', '取消核查', 'cancel'],
  review: ['核对修改', '确认覆盖并保存', 'approve', '取消修改'],
  applied: ['修改已保存', '预览恢复', 'preview-restore'],
  restore_review: ['核对恢复内容', '确认恢复原稿', 'restore', '取消恢复'],
  restored: ['原稿已恢复', '重新核查', 'generate'],
  interrupted: ['核查中断', '重新核查', 'generate'],
  conflict: ['需要重新核对', '重新核查', 'generate']
}

function render(data) {
  const { status, preview, message, receipt } = data
  const [title, label, action, cancel] = steps[status]
  // A saved preview can outlive the provider configuration that produced it.
  const model = preview ? preview.model : data.model
  const generating = status === 'generating'
  const issue = status === 'conflict' || status === 'interrupted'
  const checking = action === 'generate'
  if (state?.note !== data.note || state?.status !== status || state?.version !== data.version) {
    renderNote(data)
    renderSource(data)
  }
  state = data
  $('#title').textContent = title
  const symbol = generating ? 'spinner' : receipt ? 'undo' : 'shine'
  $('#status-icon use').setAttribute('href', '#' + symbol)
  $('#status-icon').classList.toggle('busy', generating)
  $('#mode').textContent = model ? '模型模式' : '离线演示'
  $('#mode').classList.toggle('live', Boolean(model))
  $('#model').hidden = !model
  $('#model').textContent = model || ''
  const summary = {
    ready: '对照练习材料，检查这篇笔记的计算方法和结果。你可以先看建议，再决定是否保存。',
    review: preview?.reason,
    applied: '原稿已备份。你可以随时对照这次修改，恢复到保存前的版本。',
    restore_review: '将用备份替换当前的计算段落。请对照两版文字，确认要恢复的内容。',
    restored: '笔记已恢复到修改前的版本，附图保持不变。',
    generating: message
  }
  $('#summary').textContent = issue ? message : summary[status]
  const feedback = message && !issue && /取消|中断/.test(message)
  $('#feedback').hidden = !feedback
  $('#feedback').textContent = feedback ? message : ''
  $('#receipt').hidden = !receipt
  $('#receipt').open = false
  if (receipt) {
    const operation = receipt.operation === 'apply' ? '保存' : '恢复'
    $('#record').textContent = operation + '于 ' + new Date(receipt.time).toLocaleString('zh-CN')
    $('#digest').textContent = receipt.digest
  }
  $('#primary span').textContent = label
  $('#primary use').setAttribute('href', '#' + (checking ? 'arrow' : generating ? 'close' :
    action === 'preview-restore' ? 'undo' : 'check'))
  $('#cancel').hidden = !cancel
  $('#cancel').textContent = cancel || ''
  $('#tip').textContent = checking && model
    ? '只发送示例计算句和核查材料给已配置的模型。'
    : model ? '只处理示例笔记，不访问个人知识库。'
      : '使用预设建议，不调用 AI。只处理示例笔记。'
  $('#login').hidden = true
  $('main').hidden = false
}

function signIn(message) {
  token = ''
  state = undefined
  try { sessionStorage.removeItem(storageKey) } catch { /* No stored token. */ }
  $('#material').close()
  $('main').hidden = $('#notice').hidden = $('#loading').hidden = true
  $('#login').hidden = false
  $('#login-error').textContent = message
  $('#access').focus()
}

async function request(action) {
  const headers = { Authorization: 'Bearer ' + token }
  // Keep same-origin POSTs attributable to this page, without sending any query or fragment.
  const options = {
    headers, mode: 'same-origin', referrer: location.origin + '/', referrerPolicy: 'same-origin',
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000)
  }
  if (action) {
    options.method = 'POST'
    headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify({ version: state.version })
  }
  const response = await fetch('/api/' + (action || 'state'), options)
  if (response.status === 401) {
    signIn('访问码无效或已过期，请重新输入。')
    return
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data || !Object.hasOwn(steps, data.status)) {
    const error = Error(data?.error || (response.status === 404
      ? '找不到示例服务，请检查访问地址。' : '无法读取任务状态，请重新连接。'))
    error.public = true
    throw error
  }
  return data
}

function alertUser(text) {
  $('#notice').hidden = false
  $('#error').textContent = text
  $('#notice').scrollIntoView({ block: 'nearest' })
}

async function sync(action) {
  if (busy) return
  clearTimeout(poll)
  busy = true
  $('#notice').hidden = true
  $('#primary').disabled = $('#cancel').disabled = $('#refresh').disabled = $('#login button').disabled = true
  let fresh = false
  try {
    let data, warning
    try {
      data = await request(action)
    } catch (error) {
      if (!action) throw error
      // Re-read the server's version after a failed or uncertain write. Never replay it.
      warning = error.public ? error.message : '连接中断，已重新读取任务。请核对最新结果。'
      data = await request()
    }
    if (!data) return
    try { sessionStorage.setItem(storageKey, token) } catch { /* Keep the token in memory. */ }
    const previous = state?.status
    render(data)
    fresh = true
    if (warning) alertUser(warning)
    else if (previous !== data.status && ['review', 'restore_review'].includes(data.status)) {
      $('.diff')?.scrollIntoView({ block: 'nearest' })
    }
    if (data.status === 'generating') poll = setTimeout(() => sync(), 1000)
  } catch (error) {
    alertUser(error.public ? error.message : '暂时无法连接服务。请重新连接，核对最新状态后再操作。')
  } finally {
    busy = false
    $('#loading').hidden = true
    $('#refresh').disabled = $('#login button').disabled = false
    $('#primary').disabled = $('#cancel').disabled = !fresh
  }
}

$('#view').onclick = () => showRaw($('#raw').hidden)
$('#help-button').onclick = () => $('#guide').showModal()
$('#reference').onclick = () => $('#material').showModal()
$('#primary').onclick = () => sync(steps[state.status][2])
$('#cancel').onclick = () => sync('cancel')
$('#refresh').onclick = () => sync()
$('#login').onsubmit = event => {
  event.preventDefault()
  token = $('#access').value.trim()
  $('#access').value = ''
  $('#login-error').textContent = ''
  if (token) sync()
  else signIn('请输入访问码。')
}

if (token) sync()
else signIn('')
