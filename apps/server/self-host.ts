import { existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { startApp } from './app.ts'
import { searchEndpoint } from './transport.ts'

// The desktop launcher never enters server mode, even with these variables set.
const origin = process.env.STUDY_PUBLIC_ORIGIN
const ownerFile = process.env.STUDY_OWNER_FILE
const port = Number(process.env.STUDY_PORT || 4382)
const dataDir = process.env.STUDY_DATA_DIR || resolve('study-data/server')
const bind = process.env.STUDY_BIND || '127.0.0.1'
const search = process.env.STUDY_SEARXNG_URL
const mount = process.env.STUDY_MOUNT
if (!origin || !ownerFile || !isAbsolute(ownerFile))
  throw Error('请设置 STUDY_PUBLIC_ORIGIN 和 STUDY_OWNER_FILE 密码文件绝对路径。')
if (!Number.isInteger(port) || port < 1 || port > 65535 || !['127.0.0.1','0.0.0.0'].includes(bind))
  throw Error('请检查服务监听地址和端口。')
if (mount && !isAbsolute(mount)) throw Error('请设置知识库挂载的绝对路径。')
if (search && search + '/search' !== searchEndpoint) throw Error('可选搜索只接受部署配置中的 SearXNG 服务地址。')
if (!existsSync(resolve(import.meta.dirname,'../web/dist/index.html'))) throw Error('请先运行 npm run app:build。')

try {
  const service = await startApp({
    port, bind:bind==='0.0.0.0'?bind:'127.0.0.1', dataDir, mounts:mount?[mount]:[],
    server:{origin,ownerFile}, sharedSearch:!!search
  })
  let closing = false
  async function stop() {
    if (closing) return
    closing = true
    await service.close()
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  console.log('Study System 已启动，请从配置的公开地址登录。')
} catch {
  console.error('服务启动失败。请核对公开地址、密码文件、端口及持久卷的读写权限，确认没有其他实例占用该数据目录。')
  process.exitCode = 1
}
