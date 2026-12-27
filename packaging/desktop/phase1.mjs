// Local development build for the Mac running this script. No release credentials.
import assert from 'node:assert/strict'
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync
} from 'node:fs'
import { basename, join } from 'node:path'
import { name, packageApp, smoke } from './package-app.mjs'

assert.equal(process.platform, 'darwin', '请在 Mac 上构建并运行桌面自检。')
const out = join(import.meta.dirname, 'dist')
mkdirSync(out, { recursive: true })
assert.equal(realpathSync(out), out)
const stage = mkdtempSync(join(out, 'phase1-'))
try {
  const {output, bundle} = await packageApp(stage, process.platform, process.arch)
  smoke(bundle, stage)

  // Replace only a known development build, after the new app passed smoke.
  const target = join(out, basename(output))
  const previous = join(stage, 'previous')
  if (existsSync(target)) {
    assert.equal(realpathSync(target), target)
    assert.deepEqual(readdirSync(target).sort(), readdirSync(output).sort(), '输出目录有其他文件，已停止。')
    const metadata = join(target, name + '.app/Contents/Resources/app/package.json')
    assert.equal(JSON.parse(readFileSync(metadata, 'utf8')).name, 'study-system')
    renameSync(target, previous)
  }
  try { renameSync(output, target) } catch (error) {
    if (existsSync(previous)) renameSync(previous, target)
    throw error
  }
  console.log('Study System desktop smoke OK', join(target, name + '.app'))
} finally {
  rmSync(stage, { recursive: true, force: true, maxRetries: 4 })
}
