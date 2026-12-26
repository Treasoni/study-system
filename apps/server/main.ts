import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { startApp } from './app.ts'

const {values} = parseArgs({options: {
  mount: {type:'string', multiple:true},
  port: {type:'string'},
  data: {type:'string'}
}})
const port = Number(values.port ?? process.env.STUDY_PORT ?? 4381)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('端口无效。')
if (!existsSync(resolve(import.meta.dirname, '../web/dist/index.html'))) throw Error('请先运行 npm run app:build。')

let pending: {id:string, resolve:(path:string | null) => void} | undefined
function pickFolder(): Promise<string | null> {
  if (pending || !process.connected) return Promise.resolve(null)
  return new Promise(resolve => {
    pending = {id: randomUUID(), resolve}
    process.send!({type:'pick', id:pending.id})
  })
}

const desktop = !!process.send
const replies = new Map<string,(result:string|null)=>void>()
function credential(operation:'seal'|'open', value:string):Promise<string|null> {
  if (!process.connected || shuttingDown) return Promise.resolve(null)
  const id = randomUUID()
  return new Promise(resolve=>{
    const finish = (result:string|null) => {
      clearTimeout(timer)
      replies.delete(id)
      resolve(result)
    }
    const timer = setTimeout(()=>finish(null),15000)
    replies.set(id,finish)
    process.send!({type:'credential',id,operation,value})
  })
}
let shuttingDown = false
if (desktop) process.on('message',(msg:{type:string,id:string,result:string|null})=>{
  if (msg.type==='credentialReply') replies.get(msg.id)?.(msg.result)
})
const app = await startApp({
  port, dataDir: values.data ?? process.env.STUDY_DATA_DIR ?? resolve('study-data/visual-app'),
  mounts: values.mount, pickFolder: desktop ? pickFolder : undefined,
  credential: desktop ? credential : undefined
})
let launchFile: string | undefined
async function stop() {
  if (shuttingDown) return
  shuttingDown = true
  for (const resolve of replies.values()) resolve(null)
  pending?.resolve(null)
  if (process.connected) process.disconnect()
  await app.close()
  if (launchFile) {
    try { unlinkSync(launchFile); rmdirSync(resolve(launchFile, '..')) } catch { /* Already removed. */ }
  }
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
if (desktop) {
  process.on('disconnect', stop)
  process.on('message', (msg: {type:string, id:string, path:string|null}) => {
    if (msg.type === 'stop') void stop()
    if (msg.type === 'picked' && pending && msg.id === pending.id) {
      pending.resolve(msg.path)
      pending = undefined
    }
  })
  process.send!({type:'ready', origin:app.origin, launch:app.launch})
} else {
  // A private, one-use link keeps the bearer secret out of shell logs.
  const dir = mkdtempSync(join(tmpdir(), 'study-app-'))
  launchFile = join(dir, 'open.html')
  writeFileSync(launchFile, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">
    <title>Study System</title><a href="${app.origin}/#${app.launch}">打开 Study System</a>`,
    {flag:'wx', mode:0o600})
  console.log('请在 10 分钟内打开本机入口，再点击「打开 Study System」。\n' + pathToFileURL(launchFile).href)
}
