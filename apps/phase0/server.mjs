import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openLibrary } from './library.mjs'
import { provider } from './model.mjs'

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/route.svg', ['route.svg', 'image/svg+xml']]
])
const commands = new Set(['generate', 'cancel', 'approve', 'preview-restore', 'restore'])

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

async function version(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return
  let text = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    text += chunk
    if (text.length > 1024) return
  }
  try {
    const obj = JSON.parse(text)
    if (Number.isSafeInteger(obj.version) && Object.keys(obj).length === 1) return obj.version
  } catch { /* A malformed request never reaches a file operation. */ }
}

export async function startServer({
  dataDir, port = 0, host = '127.0.0.1', token, model = provider()
}) {
  if (!['127.0.0.1', '0.0.0.0'].includes(host) || !Number.isInteger(port) || port < 0 || port > 65535)
    throw Error('监听地址或端口无效。')
  if (!token && host === '127.0.0.1') token = randomBytes(32).toString('hex')
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token ?? ''))
    throw Error('请设置至少 32 位随机访问码 STUDY_TOKEN（字母、数字、下划线或连字符）。')
  const auth = Buffer.from('Bearer ' + token)
  const library = openLibrary(dataDir, model)
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
    try {
      if (req.method === 'GET' && files.has(req.url)) {
        const [name, type] = files.get(req.url)
        res.setHeader('Content-Type', type + '; charset=utf-8')
        return res.end(readFileSync(new URL('./web/' + name, import.meta.url)))
      }
      if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true })
      if (!req.url.startsWith('/api/')) return send(res, 404, { error: '页面不存在。' })
      const credentials = Buffer.from(req.headers.authorization || '')
      if (credentials.length !== auth.length || !timingSafeEqual(credentials, auth))
        return send(res, 401, { error: '请使用当前服务的访问码。' })
      if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
        return send(res, 403, { error: '只接受当前服务页面的操作。' })
      if (req.method === 'GET' && req.url === '/api/state') return send(res, 200, library.state())
      const cmd = req.url.slice(5)
      if (req.method !== 'POST' || !commands.has(cmd)) return send(res, 404, { error: '未知操作。' })
      const expected = await version(req)
      if (expected === undefined) return send(res, 400, { error: '仅接受当前任务版本。' })
      return send(res, 200, library.action(cmd, expected))
    } catch (err) {
      if (err.statusCode === 409) return send(res, 409, { error: err.message })
      send(res, 500, { error: '无法核对测试库文件或备份，请检查后重试。' })
    }
  })
  try {
    await new Promise((ok, fail) => server.once('error', fail).listen(port, host, ok))
  } catch (error) {
    library.close()
    throw error
  }
  const origin = 'http://127.0.0.1:' + server.address().port
  return {
    url: origin + '/#token=' + token,
    close: async () => {
      await new Promise(done => { server.close(done); server.closeAllConnections() })
      library.close()
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { STUDY_TOKEN, STUDY_PORT } = process.env
  const app = await startServer({
    dataDir: process.env.STUDY_DATA_DIR || resolve('.tmp/phase0'),
    port: Number(STUDY_PORT || 4380), host: process.env.STUDY_HOST || '127.0.0.1', token: STUDY_TOKEN
  })
  // Do not write session credentials to stdout, including when piped to a log.
  if (STUDY_TOKEN) {
    console.log('测试服务已启动，请使用部署时设置的访问码。')
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'study-launch-'))
    const file = join(dir, 'open.html')
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(file, '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">' +
      '<title>Study System</title><a href="' + app.url + '">打开示例知识库</a>',
      { mode: 0o600, flag: 'wx' })
    console.log('请在本机浏览器打开临时入口文件\n' + pathToFileURL(file).href)
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
}
