import { claim, source, quote } from './sample.mjs'

const demo = '两段路程相同，用时却不同。全程骑了 12 千米，用时 50 分钟，平均速度是每小时 14.4 千米。'
const reason = '两段分别用了 30 分钟和 20 分钟。直接取两个速度的平均值，相当于假定两段用时相同。'

// Configuration belongs to the operator. Never accept provider URLs or keys from a request.
export function provider(env = process.env) {
  const { STUDY_MODEL_URL: url, STUDY_MODEL: name, STUDY_MODEL_KEY: key } = env
  if (!url && !name && !key) return { name: null }
  if (!url || !name?.trim()) throw Error('请同时配置 STUDY_MODEL_URL 和 STUDY_MODEL')
  const endpoint = new URL(url)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      !(endpoint.protocol === 'https:' || (local && endpoint.protocol === 'http:')))
    throw Error('模型接口须为 HTTPS 或本机回环地址，请单独配置凭据')
  return { name, endpoint, key }
}

async function completion(config, signal) {
  const headers = { 'Content-Type': 'application/json' }
  if (config.key) headers.Authorization = 'Bearer ' + config.key
  const response = await fetch(config.endpoint, {
    method: 'POST', headers, redirect: 'error', signal,
    body: JSON.stringify({
      model: config.name, temperature: 0, max_tokens: 240, stream: false,
      messages: [
        { role: 'system', content: '你是物理课笔记编辑。只输出一句可直接替换原文的中文陈述句，不输出说明、标题、引号或 Markdown。' },
        { role: 'user', content: '原文：' + claim + '\n依据：' + source.text +
          '\n根据依据，改写原文。直接写总路程、总时间和平均速度的正确计算结果。务必使用阿拉伯数字，单位用中文。' }
      ]
    })
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('模型服务返回 HTTP ' + response.status + '，请检查模型、凭据与配额。')
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 65536) throw Error('模型回复过长，未创建预览。')
    chunks.push(chunk)
  }
  const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const line = result?.choices?.[0]?.message?.content
  if (typeof line !== 'string' || result.choices[0].finish_reason === 'length')
    throw Error('模型未返回完整的改稿。')
  const tokens = result.usage?.total_tokens
  return { line: line.trim(), tokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null }
}

// The check is specific to the public exercise. The model never supplies a path,
// citation, write instruction or the rest of the note.
export async function suggest(config, cancel) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(90000)])
  let answer = { line: demo, tokens: null }
  if (config.name) {
    try {
      answer = await completion(config, signal)
    } catch (error) {
      if (signal.aborted) throw Error('模型请求超时或已取消。')
      if (error.message.startsWith('模型')) throw error
      throw Error('未能取得模型结果，请检查服务地址、连接与响应格式。')
    }
  }
  const { line: after, tokens } = answer
  if (after.length > 220 || /[\p{C}\p{Zl}\p{Zp}<>#\[\]!`*_\\|{}]/u.test(after) ||
      /(?:https?:|www\.)/i.test(after) || !/速度/.test(after) ||
      !/(?:^|\D)14\.4(?![\d.])/.test(after) || !/千米|公里|km/i.test(after) ||
      /(?:^|\D)15(?!\d)/.test(after) || !source.text.includes(quote))
    throw Error('模型改稿未通过示例的数值或格式检查。原文未变，可重新核查。')
  return { before: claim, after, reason, quote, model: config.name, tokens }
}
