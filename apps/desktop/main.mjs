import { app, BrowserWindow, dialog, session, safeStorage } from 'electron'
import { fork } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const smoke = process.argv.includes('--study-smoke')
let win
let server
let closing = false

function stop(code) {
  if (closing) return
  closing = true
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return app.exit(code)
  // Wait for the API to close active streams, the worker and SQLite.
  const timer = setTimeout(() => server.kill('SIGKILL'), 8000)
  server.once('exit', status => {
    clearTimeout(timer)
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

function localSession(origin) {
  const local = session.fromPartition('study', { cache: false })
  local.setPermissionCheckHandler(() => false)
  local.setPermissionRequestHandler((_contents, _permission, decide) => decide(false))
  local.webRequest.onBeforeRequest((request, decide) => {
    const url = new URL(request.url)
    const diagram = request.resourceType === 'image' && url.protocol === 'blob:'
    decide({ cancel: !server.connected || url.origin !== origin || (!diagram && url.protocol !== 'http:') })
  })
  local.on('will-download', (event, item) => {
    const url = new URL(item.getURL())
    if (item.getInitiatorOrigin() !== origin || url.origin !== origin || !/^\/api\/v1\/(?:assets\/[\w-]+|(?:writing|edits)\/[\w-]+\/markdown)$/.test(url.pathname))
      event.preventDefault()
  })
  return local
}

async function open() {
  await app.whenReady()
  if (smoke && (realpathSync(app.getPath('userData')) !== realpathSync(app.commandLine.getSwitchValue('user-data-dir'))
    || existsSync(join(app.getPath('userData'), 'data'))))
    throw Error('缺少独立测试目录')
  const { origin, launch } = await startServer()
  const url = new URL(origin)
  if (url.origin !== origin || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      !/^[a-f0-9]{64}$/.test(launch)) throw Error('启动入口无效')
  win = new BrowserWindow({
    width: 1320, height: 880, minWidth: 760, minHeight: 540,
    title: 'Study System', backgroundColor: '#ffffff', show: false, autoHideMenuBar: true,
    webPreferences: {
      session: localSession(origin), sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false
    }
  })
  win.on('closed', () => { win = undefined })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('will-redirect', event => event.preventDefault())
  win.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', message: '放弃尚未保存的修改？',
      buttons: ['继续编辑', '放弃修改'], defaultId: 0, cancelId: 0
    })
    // Electron only overrides the renderer's beforeunload veto on preventDefault.
    if (choice === 1) event.preventDefault()
  })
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
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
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
