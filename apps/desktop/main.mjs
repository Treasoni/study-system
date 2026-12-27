import { app, BrowserWindow, dialog, Menu, session, safeStorage } from 'electron'
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chooseCopy, finishCopy, interruptedRestore } from './data-menu.mjs'
import { journey } from './journey.mjs'
import { protocol } from '../../packages/contracts/index.ts'
import { allowedDownload, allowedRequest, ConnectionError, negotiate } from './remote.mjs'

const smoke = process.argv.includes('--study-smoke')
let win
let server
let remoteWindow
let picker
let quitAfterRemote = false
let closing = false
let copyOnExit

function stop(code) {
  if (closing) return
  closing = true
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return app.exit(code)
  // Wait for the API to close active streams, the worker and SQLite.
  const timer = setTimeout(() => server.kill('SIGKILL'), 8000)
  server.once('exit', status => {
    clearTimeout(timer)
    if (copyOnExit) {
      if (status!==0 || code!==0) dialog.showErrorBox('已取消数据操作','本机服务未正常退出。请先检查并重启工作区。')
      else if (!finishCopy(copyOnExit)) return app.exit(1)
    }
    app.exit(status === 0 ? code : 1)
  })
  if (server.connected) server.send({ type: 'stop' })
}

async function pick(id) {
  let path = null
  if (!smoke && win?.isVisible() && !closing) {
    const selection = await dialog.showOpenDialog(win, {
      title: '选择现有知识库', buttonLabel: '选择目录', properties: ['openDirectory', 'dontAddToRecent']
    }).catch(() => null)
    if (selection && !selection.canceled) path = selection.filePaths[0] ?? null
  }
  if (server.connected && !closing) server.send({ type: 'picked', id, path })
}

// Only the forked server has this private IPC channel. No renderer bridge.
async function credential({id, operation, value}) {
  let result = null
  try {
    if (!smoke && ['darwin', 'win32'].includes(process.platform) &&
        typeof value === 'string' && value.length < 32768 && await safeStorage.isAsyncEncryptionAvailable()) {
      if (operation === 'seal') result = (await safeStorage.encryptStringAsync(value)).toString('base64')
      if (operation === 'open') result = (await safeStorage.decryptStringAsync(Buffer.from(value, 'base64'))).result
    }
  } catch { /* Locked or unavailable system credential store. */ }
  if (server.connected && !closing) server.send({type:'credentialReply', id, result})
}

function startServer() {
  const entry = join(import.meta.dirname, '../server/main.ts')
  server = fork(entry, [], {
    env: {
      ...process.env, ELECTRON_RUN_AS_NODE: '1', STUDY_PORT: '0',
      STUDY_DATA_DIR: join(app.getPath('userData'), 'data')
    },
    execArgv: [], stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true
  })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(reject, 15000)
    server.on('error', reject)
    server.on('exit', () => {
      clearTimeout(timer)
      reject()
      if (closing) return
      if (win?.isVisible()) {
        dialog.showErrorBox('本机服务已停止', '请先复制尚未保存的内容，再重新打开 Study System。')
      }
    })
    server.on('message', message => {
      if (message.type === 'pick') void pick(message.id)
      if (message.type === 'credential') void credential(message)
      if (message.type === 'ready') {
        clearTimeout(timer)
        resolve(message)
      }
    })
  })
}

const readySessions = new WeakSet()
function workspaceSession(origin, remote) {
  // A non-persistent partition stays available when switching windows. It is
  // never shared across hosts, changed server instances, or the local service.
  const store = session.fromPartition(remote?.partition ?? 'study', { cache: false })
  if (readySessions.has(store)) return store
  readySessions.add(store)
  store.setPermissionCheckHandler(() => false)
  store.setPermissionRequestHandler((_contents, _permission, decide) => decide(false))
  store.webRequest.onBeforeRequest((request, decide) => {
    decide({ cancel: (!remote && !server.connected) || !allowedRequest(origin, request) })
  })
  if (remote) store.webRequest.onBeforeSendHeaders((request, decide) => {
    const headers = request.requestHeaders
    for (const [name, value] of [['X-Study-Client', String(protocol)], ['X-Study-Instance', remote.instance]]) {
      const key = Object.keys(headers).find(k => k.toLowerCase() === name.toLowerCase())
      if (key && headers[key] !== value) return decide({ cancel: true })
      if (!key) headers[name] = value
    }
    decide({ requestHeaders: headers })
  })
  if (remote) store.webRequest.onHeadersReceived((request, decide) => {
    if (request.resourceType !== 'mainFrame') return decide({})
    const type = Object.entries(request.responseHeaders ?? {}).find(([key]) => key.toLowerCase() === 'content-type')
    decide({ cancel: request.statusCode !== 200 || !/^text\/html(?:;|$)/i.test(type?.[1]?.[0] ?? '') })
  })
  store.on('will-download', (event, item) => {
    if (!allowedDownload(origin, item.getInitiatorOrigin(), item.getURL())) event.preventDefault()
  })
  return store
}

function secureWindow(options, store, preload) {
  const view = new BrowserWindow({
    ...options, show: false,
    webPreferences: {
      session: store, preload, sandbox: true, contextIsolation: true, nodeIntegration: false,
      devTools: false, webviewTag: false, navigateOnDragDrop: false
    }
  })
  const contents = view.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  for (const event of ['will-frame-navigate', 'will-navigate', 'will-redirect', 'will-attach-webview', 'page-title-updated'])
    contents.on(event, e => e.preventDefault())
  contents.on('login', (event, _details, _info, callback) => { event.preventDefault(); callback() })
  return view
}

function workspace(origin, remote) {
  const window = secureWindow({
    width: 1320, height: 880, minWidth: 760, minHeight: 540, backgroundColor: '#ffffff',
    title: remote ? 'Study System · 服务器 ' + origin : 'Study System · 本机'
  }, workspaceSession(origin, remote))
  window.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning', message: '放弃尚未保存的修改？',
      buttons: ['继续编辑', '放弃修改'], defaultId: 0, cancelId: 0
    })
    // Electron only overrides the renderer's beforeunload veto on preventDefault.
    if (choice === 1) event.preventDefault()
    else { quitAfterRemote = false; copyOnExit = undefined }
  })
  return window
}

function focus(view) {
  if (smoke || !view || view.isDestroyed()) return
  if (view.isMinimized()) view.restore()
  view.show()
  view.focus()
}

function copyWorkspace(restore) {
  if (smoke || closing || copyOnExit || picker || remoteWindow || !server?.connected) return
  try {
    copyOnExit = chooseCopy(win, join(app.getPath('userData'),'data'),restore)
    if (copyOnExit) win.close()
  } catch {
    copyOnExit = undefined
    dialog.showErrorBox('未更改数据','请使用本机工作区以外的位置。恢复时请选择自己创建的完整备份并检查版本。')
  }
}

function updateMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: '工作区', submenu: [
      { id: 'local', label: '回到本机', accelerator: 'CmdOrCtrl+1', click: () => focus(picker ?? win) },
      { id: 'remote', label: remoteWindow ? '回到服务器' : '连接自部署服务器…', accelerator: 'CmdOrCtrl+2',
        click: () => openServer().catch(() => {
          if (!closing) dialog.showErrorBox('Study System', '无法打开连接窗口。请检查桌面安装文件。')
        }) },
      { type: 'separator' },
      { label:'备份本机工作区…',enabled:!remoteWindow,click:()=>copyWorkspace(false) },
      { label:'恢复本机备份…',enabled:!remoteWindow,click:()=>copyWorkspace(true) },
      { type: 'separator' }, { role: 'close', label: '关闭窗口' },
      ...(process.platform === 'darwin' ? [] : [{ role: 'quit', label: '退出' }])
    ] },
    { role: 'editMenu', label: '编辑' },
    { role: 'windowMenu', label: '窗口' }
  ]))
}

async function openServer() {
  if (picker || remoteWindow) return focus(picker ?? remoteWindow)
  const panel = picker = secureWindow({
    parent: win, modal: true, title: '连接自部署服务器', width: 510, height: 365,
    useContentSize: true, resizable: false, minimizable: false, maximizable: false
  }, session.fromPartition('study-address', { cache: false }), join(import.meta.dirname, 'connect.cjs'))
  panel.setMenu(null)
  let pending
  panel.on('closed', () => {
    pending?.abort()
    picker = undefined
  })
  // Only the packaged form receives a preload. No workbench renderer can
  // request an address change, access the local worker, or read its launch URL.
  panel.webContents.ipc.on('study:connect', async (event, address) => {
    if (pending || event.senderFrame !== panel.webContents.mainFrame) return
    const controller = pending = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)
    let candidate
    try {
      const probe = session.fromPartition('study-handshake', { cache: false })
      const remote = await negotiate(address, probe.fetch.bind(probe), controller.signal)
      controller.signal.throwIfAborted()
      candidate = workspace(remote.origin, remote)
      controller.signal.addEventListener('abort', () => {
        if (!candidate.isDestroyed()) candidate.destroy()
      }, { once: true })
      await candidate.loadURL(remote.origin + '/')
      controller.signal.throwIfAborted()
      remoteWindow = candidate
      candidate.on('closed', () => {
        remoteWindow = undefined
        updateMenu()
        focus(win)
        if (quitAfterRemote) {
          quitAfterRemote = false
          app.quit()
        }
      })
      pending = undefined
      panel.destroy()
      updateMenu()
      focus(candidate)
    } catch (error) {
      controller.abort()
      if (!panel.isDestroyed()) panel.webContents.send('study:connection-error',
        error instanceof ConnectionError ? error.message : '无法打开服务器工作区。请稍后再试，本机任务仍会继续。')
    } finally {
      clearTimeout(timeout)
      pending = undefined
    }
  })
  try {
    await panel.loadFile(join(import.meta.dirname, 'connect.html'))
    focus(panel)
  } catch (error) {
    if (!panel.isDestroyed()) panel.destroy()
    throw error
  }
}

// Use the actual cookies and protocol checks of the sandboxed window, with
// only fixed test data passed to a renderer in a new --study-smoke profile.
function windowClient(contents) {
  return (path,data) => contents.executeJavaScript(`(async (path, data) => {
    const response = await fetch('/api/v1' + path, data ? {
      method:'POST', headers:{'Content-Type':'application/json', 'X-Study-Client':'1',
        'Idempotency-Key':crypto.randomUUID()}, body:JSON.stringify(data)
    } : {})
    if (!response.ok) throw Error('验收请求失败 ' + response.status)
    return response.json()
  })(${JSON.stringify(path)},${JSON.stringify(data)})`)
}

async function secondDevice(origin, password) {
  const headers = { origin, 'X-Study-Client':String(protocol), 'Content-Type':'application/json' }
  const response = await fetch(origin+'/api/v1/sessions', {
    method:'POST',headers,body:JSON.stringify({password,device:'手机会话模拟'})
  })
  if (!response.ok) throw Error('第二台设备登录失败')
  const cookie = response.headers.get('set-cookie').split(';')[0]
  await response.json()
  return async (path,data) => {
    const result = await fetch(origin+'/api/v1'+path, {
      method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{...headers,cookie,'Idempotency-Key':crypto.randomUUID()}
    })
    if (!result.ok) throw Error('第二台设备操作失败')
    return result.json()
  }
}

// Exercise a disposable second service and both sandboxed windows. Neither
// service needs access to the network, an external model, or a real vault.
async function checkServerSwitch(localOrigin) {
  const { startApp } = await import('../server/app.ts')
  const dir = mkdtempSync(join(app.getPath('userData'), 'server-test-'))
  const ownerFile = join(dir, 'owner')
  const password = randomBytes(24).toString('hex')
  writeFileSync(ownerFile, password, { mode: 0o600, flag: 'wx' })
  const service = await startApp({
    dataDir: join(dir, 'data'), server: { origin: 'http://127.0.0.1:0', ownerFile }
  })
  try {
    const checkMenu = label => {
      const menu = Menu.getApplicationMenu()
      const local = menu.getMenuItemById('local')
      const remote = menu.getMenuItemById('remote')
      if (!local?.visible || !local.enabled || !remote?.visible || !remote.enabled || remote.label !== label)
        throw Error('工作区菜单不完整')
    }
    checkMenu('连接自部署服务器…')
    const local = win.webContents
    const localId = await local.executeJavaScript("window.smokeNote.id")
    await openServer()
    const enter = origin => picker.webContents.executeJavaScript(
      "document.querySelector('input').value = " + JSON.stringify(origin) + ";document.querySelector('form').requestSubmit()")
    const rejectAddress = async (origin, reason) => {
      await enter(origin)
      for (let i = 0; i < 80; i++) {
        const error = await picker.webContents.executeJavaScript("document.querySelector('#status.error')?.innerText")
        if (error?.includes(reason)) return
        await delay(50)
      }
      throw Error('地址或协议不兼容提示缺失')
    }
    await rejectAddress(localOrigin, '部署模式')
    // Exercise an older desktop probing a newer service. Only change the
    // throwaway probe session and remove the hook before the real login.
    const probe = session.fromPartition('study-handshake')
    probe.webRequest.onBeforeSendHeaders((request, decide) => {
      const headers = request.requestHeaders
      const key = Object.keys(headers).find(name => name.toLowerCase() === 'x-study-client')
      headers[key ?? 'X-Study-Client'] = String(protocol + 1)
      decide({ requestHeaders: headers })
    })
    try { await rejectAddress(service.origin, '协议不兼容') }
    finally { probe.webRequest.onBeforeSendHeaders(null) }
    await enter(service.origin)
    for (let i = 0; !remoteWindow && i < 150; i++) await delay(50)
    checkMenu('回到服务器')
    const remote = remoteWindow?.webContents
    if (!remote || remote.session === local.session || remote.getURL() !== service.origin + '/')
      throw Error('服务器窗口隔离失败')
    const waitFor = async selector => {
      for (let i = 0; i < 100; i++) {
        if (await remote.executeJavaScript("!!document.querySelector(" + JSON.stringify(selector) + ")")) return
        await delay(50)
      }
      throw Error('桌面登录界面未就绪')
    }
    await waitFor('.owner-login input[name=password]')
    const anonymous = await remote.executeJavaScript(`(async () => {
      const status = await fetch('/api/v1/handshake').then(r => r.json())
      return status.mode === 'server' && !status.authenticated && document.body.innerText.includes(location.host)
    })()`)
    if (!anonymous) throw Error('服务器登录前身份异常')
    await remote.executeJavaScript(`{
      const field = document.querySelector('.owner-login input[name=password]')
      field.value = ${JSON.stringify(password)}
      field.form.requestSubmit()
    }`)
    await waitFor('.server-bar')
    const ok = await remote.executeJavaScript(`(async () => {
      if (typeof require !== 'undefined' || typeof process !== 'undefined' || window.draftForSmoke) return false
      const api = '/api/v1/'
      const post = (name, data) => fetch(api + name, {
        method: 'POST', headers: {'Content-Type':'application/json', 'X-Study-Client':'1', 'Idempotency-Key':crypto.randomUUID()},
        body: JSON.stringify(data)
      })
      if (!(await fetch(api+'handshake').then(r => r.json())).authenticated) return false
      if ((await fetch(api+'libraries').then(r=>r.json())).length !== 0) return false
      const library = await post('libraries', {kind:'managed',name:'服务器自检'}).then(r => r.json())
      const path = 'libraries/' + library.id + '/preferences'
      const before = await fetch(api+path).then(r=>r.json())
      if (before.rules.length || (await fetch(api+'notes/'+${JSON.stringify(localId)}+'/history')).status !== 404) return false
      return (await post(path, { revision: before.revision,
        operation: { action: 'save', scope: 'instance', choices: { opening: 'summary' } } })).ok
    })()`)
    if (!ok) throw Error('服务器登录或资源隔离失败')
    const remoteChecks = await journey(await secondDevice(service.origin,password),windowClient(remote))
    if (remoteChecks.length !== 9) throw Error('服务器接续验收未完成')
    remoteWindow.close()
    for (let i = 0; remoteWindow && i < 60; i++) await delay(50)
    checkMenu('连接自部署服务器…')
    if (remoteWindow || !await local.executeJavaScript(`(async () => {
      const libs = await fetch('/api/v1/libraries').then(r=>r.json())
      const prefs = await fetch('/api/v1/libraries/'+libs[0].id+'/preferences').then(r=>r.json())
      const history = await fetch('/api/v1/notes/'+window.smokeNote.id+'/history').then(r=>r.json())
      return window.draftForSmoke === '本机未保存的编辑' && libs.length === 1 && libs[0].name === '桌面自检' &&
        prefs.effective.values.opening === 'theory' && history.some(row => row.id === window.smokeNote.revision)
    })()`)) throw Error('本机工作区没有保留')
  } finally {
    await service.close()
  }
}

async function open() {
  await app.whenReady()
  if (smoke && (realpathSync(app.getPath('userData')) !== realpathSync(app.commandLine.getSwitchValue('user-data-dir'))
    || existsSync(join(app.getPath('userData'), 'data'))))
    throw Error('缺少独立测试目录')
  if (!smoke && interruptedRestore(app.getPath('userData'))) return stop(1)
  const { origin, launch } = await startServer()
  const url = new URL(origin)
  if (url.origin !== origin || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      !/^[a-f0-9]{64}$/.test(launch)) throw Error('启动入口无效')
  win = workspace(origin)
  win.on('close', event => {
    if (!remoteWindow) return
    event.preventDefault()
    win.hide()
    focus(remoteWindow)
  })
  win.on('closed', () => { win = undefined })
  updateMenu()
  await win.loadURL(origin + '/#' + launch)
  if (!smoke) return win.show()
  for (let i = 0; i < 100; i++) {
    const ready = await win.webContents.executeJavaScript(
      "typeof require === 'undefined' && typeof process === 'undefined' && document.body.innerText.includes('新建知识库')"
    )
    if (ready) {
      // In the isolated smoke profile verify that the packaged runtime can
      // also fork its worker without a system Node installation.
      const id = await win.webContents.executeJavaScript(`(async () => {
        const post = async (path, data) => {
          const response = await fetch('/api/v1/' + path, {
            method: 'POST', body: JSON.stringify(data),
            headers: {'Content-Type': 'application/json', 'X-Study-Client': '1', 'Idempotency-Key': crypto.randomUUID()}
          })
          if (!response.ok) throw Error('无法创建测试资源')
          return response.json()
        }
        const library = await post('libraries', {kind:'managed',name:'桌面自检'})
        const study = await post('research', {
          libraryId:library.id, mode:'selected', goal:'课堂笔记中的观测周期',
          materials:[{kind:'text',name:'课堂笔记',text:'观测周期是十二小时。'}],
          maxCalls:1, timeoutMs:5000, allowWeb:false, shareWithModel:false
        })
        for (let step=0; step<60; step++) {
          const record = await fetch('/api/v1/research/'+study.id).then(r=>r.json())
          if (record.status==='completed' && record.sourceCount===1 && record.usage.calls===0) {
            const draft=await post('writing',{libraryId:library.id,researchId:record.id,researchVersion:record.version})
            const saved=await post('writing/'+draft.id+'/actions',{action:'save',version:draft.version,confirm:true,name:'观测摘录'})
            const note=await fetch('/api/v1/notes/'+saved.noteId).then(r=>r.json())
            const md=await fetch('/api/v1/writing/'+draft.id+'/markdown?version='+saved.version).then(r=>r.text())
            if (md!==note.text || !md.includes('课堂笔记 · 第 1 行') || draft.calls) throw Error('离线摘录校验失败')
            break
          }
          if (record.status!=='running' || step===59) throw Error('指定资料取证失败')
          await new Promise(resolve=>setTimeout(resolve,100))
        }
        const raw='#   本机改稿自检\\r\\n\\r\\n提示：先核对原文。\\r\\n'
        const target=await post('libraries/'+library.id+'/notes',{name:'改稿样例',text:raw})
        const edit=await post('edits',{mode:'beautify',noteId:target.id,noteVersion:target.version,range:{from:0,to:raw.length}})
        const preview=await fetch('/api/v1/edits/'+edit.id+'/markdown?version='+edit.version).then(r=>r.text())
        if(preview===raw || preview!==edit.draft || edit.calls) throw Error('改稿预览自检失败')
        const actions='edits/'+edit.id+'/actions'
        const written=await post(actions,{action:'save',version:edit.version,confirm:true})
        const original=await post(actions,{action:'restore',version:written.version,confirm:true})
        const reread=await fetch('/api/v1/notes/'+target.id).then(r=>r.json())
        if(!written.receipt.revisionId || original.status!=='restored' || reread.text!==raw)
          throw Error('改稿备份或恢复失败')
        const indexPage=await post('libraries/'+library.id+'/notes',{name:'目录',text:'# 目录\\n'})
        const scope={libraryId:library.id,mode:'index',indexId:indexPage.id,items:[{noteId:target.id}]}
        const batch=await post('management',scope)
        if(batch.rows[0].added.length!==1) throw Error('目录预览失败')
        const step='management/'+batch.id
        let applying=await post(step+'/actions',{action:'start',version:batch.version,ids:[batch.rows[0].id],confirm:true})
        for(let n=0;applying.status==='running'&&n<50;n++){
          await new Promise(resolve=>setTimeout(resolve,100))
          applying=await fetch('/api/v1/'+step).then(r=>r.json())
        }
        if(applying.status!=='completed'||!applying.rows[0].receipt?.revisionId||
          (await post('management',scope)).rows[0].status!=='skipped') throw Error('目录更新回执或去重检查失败')
        const copied=await post('management',{mode:'import',libraryId:library.id,items:[{noteId:target.id}]})
        if(copied.rows[0].status!=='ready'||!copied.rows[0].draft) throw Error('导入预览失败')
        const settings = 'libraries/'+library.id+'/preferences'
        const { revision } = await fetch('/api/v1/'+settings).then(r=>r.json())
        await post(settings, {revision, operation: { action: 'save', scope: 'instance', choices: { opening: 'theory' } } })
        window.smokeNote = { id: target.id, revision: written.receipt.revisionId }
        window.draftForSmoke = '本机未保存的编辑'
        return (await post('jobs', {kind:'demo',libraryId:library.id})).id
      })()`)
      if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('无效的任务编号')
      for (let n = 0; n < 80; n++) {
        const state = await win.webContents.executeJavaScript(
          "fetch('/api/v1/jobs/" + id + "').then(response=>response.json()).then(job=>job.status)"
        )
        if (state === 'completed') break
        if (state === 'failed' || n === 79) throw Error('示例任务未完成')
        await delay(200)
      }
      await checkServerSwitch(origin)
      const operations = await journey(windowClient(win.webContents))
      if (operations.length !== 9) throw Error('本机操作验收未完成')
      writeFileSync(join(app.getPath('userData'),'study-acceptance.json'),JSON.stringify({
        platform:process.platform,arch:process.arch,version:app.getVersion(),packaged:app.isPackaged,
        surface:'electron-api',operations,secondDevice:'simulated',remoteResume:true
      })+'\n',{flag:'wx',mode:0o600})
      console.log('Study System desktop smoke OK')
      return stop(0)
    }
    await delay(100)
  }
  throw Error('工作台未就绪')
}

app.enableSandbox()
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => focus(picker ?? remoteWindow ?? win))
  app.on('before-quit', event => {
    if (!remoteWindow) return
    event.preventDefault()
    quitAfterRemote = true
    focus(remoteWindow)
    remoteWindow.close()
  })
  app.on('window-all-closed', () => stop(0))
  // will-quit runs after the user has had a chance to cancel a dirty close.
  app.on('will-quit', event => {
    event.preventDefault()
    stop(0)
  })
  open().catch(() => {
    // Never print navigation errors. They may contain the one-use launch URL.
    if (!smoke && !closing) dialog.showErrorBox('Study System', '启动失败。请检查网页构建结果和本机数据目录权限。')
    stop(1)
  })
}
