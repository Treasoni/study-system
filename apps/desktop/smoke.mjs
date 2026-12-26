import electron from 'electron'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (!existsSync(join(import.meta.dirname, '../web/dist/index.html'))) throw Error('请先运行 npm run app:build。')
const profile = mkdtempSync(join(tmpdir(), 'Study 桌面测试-'))
try {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(?:STUDY_|ELECTRON_|NODE_)/i.test(key)) delete env[key]
  }
  const result = spawnSync(electron, [import.meta.dirname, '--study-smoke', '--user-data-dir=' + profile], {
    cwd: profile, env, encoding: 'utf8', windowsHide: true, timeout: 35000
  })
  if (result.error) throw result.error
  if (result.status !== 0 || !result.stdout.includes('Study System desktop smoke OK') ||
      !existsSync(join(profile, 'data/app.sqlite'))) throw Error('桌面自检失败，请检查 Electron 和应用构建结果。')
  console.log('Study System desktop smoke OK', process.platform, process.arch)
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 4 })
}
