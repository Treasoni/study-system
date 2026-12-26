import { app, BrowserWindow, dialog, session } from 'electron'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startServer } from '../../apps/phase0/server.mjs'

const smoke = process.argv.includes('--study-smoke')
let service
let window
let closing = false

async function stop(code) {
  if (closing) return
  closing = true
  try {
    await service?.close()
    app.exit(code)
  } catch {
    app.exit(1)
  }
}

async function open() {
  await app.whenReady()
  if (smoke && realpathSync(app.getPath('userData')) !== realpathSync(app.commandLine.getSwitchValue('user-data-dir')))
    throw Error('缺少独立测试目录')
  const dataDir = join(app.getPath('userData'), 'phase0')
  service = await startServer({ dataDir, port: 0 })
  const url = new URL(service.url)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port) throw Error('非本机服务')
  const local = session.fromPartition('study-preview', { cache: false })
  local.setPermissionCheckHandler(() => false)
  local.setPermissionRequestHandler((_contents, _permission, decide) => decide(false))
  local.on('will-download', event => event.preventDefault())
  local.webRequest.onBeforeRequest((request, decide) => {
    const target = new URL(request.url)
    decide({ cancel: target.protocol !== 'http:' || target.origin !== url.origin })
  })
  // Test the renderer's own authenticated request, independent of the main process probe.
  const loaded = smoke && new Promise(resolve => {
    local.webRequest.onCompleted(request => {
      if (new URL(request.url).pathname === '/api/state') resolve(request.statusCode === 200)
    })
  })
  window = new BrowserWindow({
    width: 1220, height: 840, minWidth: 680, minHeight: 540,
    show: false, autoHideMenuBar: true,
    webPreferences: { session: local, contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: false }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-redirect', event => event.preventDefault())
  await window.loadURL(url.href)
  if (!smoke) return window.show()
  if (!await Promise.race([loaded, delay(10000, false)])) throw Error('页面未能读取测试库')
  const token = new URLSearchParams(url.hash.slice(1)).get('token')
  const response = await fetch(new URL('/api/state', url), {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error'
  })
  const state = await response.json()
  if (!response.ok || typeof state.note !== 'string' || !state.note || !state.status) throw Error('桌面测试库未就绪')
  console.log('Study System smoke OK', process.platform, process.arch, process.versions.node)
  await stop(0)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => stop(0))
  app.on('before-quit', event => {
    event.preventDefault()
    void stop(0)
  })
  open().catch(() => {
    // Exception messages from navigation may contain the session fragment.
    if (!smoke) dialog.showErrorBox('Study System', '启动失败。请检查测试库写入权限和本机服务后重试。')
    void stop(1)
  })
}
