import { execFileSync, spawnSync } from 'node:child_process'
import { constants, copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

const verify = process.argv[2] === '--verify'
const live = process.argv[3] === '--live'
if (process.argv.length !== 2 + Number(verify) + Number(live))
  throw Error('请使用 npm run smoke 或 npm run verify [-- --live]')

function runWindow(program, profile, env) {
  mkdirSync(profile)
  const start = performance.now()
  const result = spawnSync(program, ['--study-smoke', '--user-data-dir=' + profile], {
    cwd: profile, env, encoding: 'utf8', timeout: 30000, windowsHide: true
  })
  if (result.error) throw result.error
  const success = result.stdout.split(/\r?\n/).find(line => line.startsWith('Study System smoke OK '))
  if (result.status !== 0 || !success) throw Error('试装包未能完成启动与测试库读取，请检查平台和构建结果')
  console.log(success, Math.round(performance.now() - start), 'ms')
}

const name = 'Study System Preview'
const target = [name, process.platform, process.arch].join('-')
const zip = join(import.meta.dirname, 'dist', target + '.zip')
const temp = mkdtempSync(join(tmpdir(), 'Study 试装-'))
try {
  const profile = join(temp, 'profile')
  const folder = join(temp, target)
  const mac = process.platform === 'darwin'
  const bundle = join(folder, name + '.app')
  const program = mac ? join(bundle, 'Contents/MacOS', name) : join(folder, name + '.exe')
  if (mac) {
    execFileSync('ditto', ['-x', '-k', zip, temp])
    execFileSync('codesign', ['--verify', '--deep', '--strict', bundle])
  } else {
    execFileSync('tar.exe', ['-xf', zip, '-C', temp])
  }
  // Isolate the packaged app from the build machine's tools and app settings.
  const env = { ...process.env, PATH: '' }
  for (const key of Object.keys(env)) {
    if (verify && /^STUDY_MODEL(?:_URL|_KEY)?$/.test(key)) continue
    if (/^(?:STUDY_|ELECTRON_RUN_AS_NODE$|NODE_OPTIONS$)/i.test(key)) delete env[key]
  }
  if (verify) {
    // Copy only the test driver from the checkout. All imports resolve inside a
    // fresh copy of the ZIP's resources, leaving the signed bundle unchanged.
    const resources = mac ? join(bundle, 'Contents/Resources/app') : join(folder, 'resources/app')
    const testRoot = join(temp, 'verify')
    const driver = 'apps/phase0/verify.mjs'
    cpSync(resources, testRoot, { recursive: true })
    copyFileSync(join(import.meta.dirname, '../..', driver), join(testRoot, driver), constants.COPYFILE_EXCL)
    execFileSync(program, [join(testRoot, driver), ...(live ? ['--live'] : [])], {
      cwd: testRoot, env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', windowsHide: true
    })
  } else runWindow(program, profile, env)
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
}
