// Local development build for the Mac running this script. No release credentials.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { packager } from '@electron/packager'

assert.equal(process.platform, 'darwin', '请在 Mac 上构建并运行桌面自检。')
const root = resolve(import.meta.dirname, '../..')
const out = join(import.meta.dirname, 'dist')
const app = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8'))
const name = app.productName
const electronVersion = app.devDependencies.electron
const readBuildFile = file => JSON.parse(readFileSync(join(import.meta.dirname, file), 'utf8'))
const checksums = readBuildFile('node_modules/electron/checksums.json')
assert.equal(electronVersion, readBuildFile('package.json').devDependencies.electron)
assert(checksums['electron-v' + electronVersion + '-darwin-' + process.arch + '.zip'])
assert.equal(name, 'Study System')

const sources = [
  'LICENSE', 'apps/desktop/main.mjs', 'apps/desktop/remote.mjs',
  'apps/desktop/connect.html', 'apps/desktop/connect.cjs', 'apps/worker/worker.ts',
  'apps/server/main.ts', 'apps/server/access.ts', 'apps/server/owner.ts', 'packages/contracts/session.ts', 'packages/contracts/activity.ts', 'apps/server/database.ts', 'apps/server/app.ts',
  'apps/server/connections.ts', 'apps/server/materials.ts', 'apps/server/pdf-worker.ts',
  'apps/server/providers.ts', 'apps/server/transport.ts', 'apps/server/research-api.ts',
  'apps/server/research.ts', 'packages/contracts/research.ts',
  'apps/server/preferences.ts', 'apps/server/composition.ts', 'apps/server/writing.ts',
  'packages/contracts/preferences.ts', 'packages/contracts/writing.ts',
  'apps/server/editing.ts', 'apps/server/edit-advice.ts', 'apps/server/edit-engine.ts',
  'apps/shared/references.ts', 'packages/contracts/editing.ts',
  'apps/server/jobs.ts', 'packages/contracts/index.ts', 'packages/storage/libraries.ts',
  'apps/server/management.ts', 'apps/server/catalog.ts', 'apps/server/importing.ts', 'apps/server/merging.ts',
  'packages/contracts/management.ts', 'packages/storage/merging.ts',
  'src/markdown/references.mjs', 'src/knowledge/links.mjs', 'src/knowledge/archive.mjs',
  'src/migration/notes.mjs', 'src/migration/storage.mjs', 'src/publishing/atomic.mjs'
]

function copy(file, target) {
  const input = join(root, file)
  assert(lstatSync(input).isFile() && realpathSync(input) === input, '文件路径异常 ' + file)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(input, target)
}

function serverDependencies(stage, dir) {
  // Resolve production dependencies from the lock in a clean workspace. Never
  // copy the development node_modules or follow the server workspace link.
  const deps = join(stage, 'deps')
  for (const file of ['package.json', 'package-lock.json', 'web/package.json', 'desktop/package.json', 'server/package.json'])
    copy('apps/' + file, join(deps, file))
  execFileSync('npm', ['ci', '--offline', '--ignore-scripts', '--omit=dev', '--no-bin-links',
    '--no-fund', '--no-audit', '--workspace', '@study-system/server'], { cwd: deps, stdio: 'inherit' })
  const modules = join(deps, 'node_modules')
  const link = join(modules, '@study-system/server')
  assert(lstatSync(link).isSymbolicLink() && realpathSync(link) === join(deps, 'server'))
  unlinkSync(link)
  rmSync(join(modules, '.package-lock.json'), { force: true })
  for (const item of readdirSync(modules, { recursive: true, withFileTypes: true }))
    assert(!item.isSymbolicLink(), '运行依赖包含额外的符号链接。')
  assert(existsSync(join(modules, 'fastify/package.json')))
  assert(!existsSync(join(deps, 'server/node_modules')), '请复核新增的嵌套运行依赖。')
  renameSync(modules, join(dir, 'node_modules'))
}

async function bundleWeb(dir) {
  // Use only this build's emitted files. Ignore local .env, public and old dist files.
  const vite = createRequire(join(root, 'apps/package.json')).resolve('vite')
  const { build } = await import(pathToFileURL(vite).href)
  const result = await build({
    root: join(root, 'apps/web'), configFile: false, envFile: false, publicDir: false,
    logLevel: 'error', build: { write: false }
  })
  const web = join(dir, 'apps/web/dist')
  mkdirSync(join(web, 'assets'), { recursive: true })
  for (const item of result.output) {
    assert(/^(?:index\.html|assets\/[\w.-]+-[\w-]{8}\.(?:js|css))$/.test(item.fileName), '网页产物不在清单中。')
    writeFileSync(join(web, item.fileName), item.type === 'chunk' ? item.code : item.source, { flag: 'wx' })
  }
  assert(existsSync(join(web, 'index.html')))
}

function smoke(bundle, stage) {
  const profile = mkdtempSync(join(stage, '独立测试-'))
  const env = { ...process.env, PATH: '' }
  for (const key of Object.keys(env)) {
    if (/^(?:STUDY_|ELECTRON_|NODE_)/i.test(key)) delete env[key]
  }
  const result = spawnSync(join(bundle, 'Contents/MacOS', name), ['--study-smoke', '--user-data-dir=' + profile], {
    env, cwd: profile, encoding: 'utf8', timeout: 35000
  })
  if (result.error) throw result.error
  assert(result.status === 0 && result.stdout.includes('Study System desktop smoke OK') &&
    existsSync(join(profile, 'data/app.sqlite')), '打包后的应用未通过独立启动测试。')
}

mkdirSync(out, { recursive: true })
assert.equal(realpathSync(out), out)
const stage = mkdtempSync(join(out, 'phase1-'))
const dir = join(stage, 'app')
try {
  for (const file of sources) copy(file, join(dir, file))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'study-system', productName: name, version: app.version, license: 'MIT',
    type: 'module', main: 'apps/desktop/main.mjs'
  }, null, 2) + '\n')
  serverDependencies(stage, dir)
  await bundleWeb(dir)
  // Keep TypeScript outside ASAR so the forked Node runtime loads it directly.
  const [output] = await packager({
    dir, out: join(stage, 'build'), tmpdir: stage, name, appBundleId: 'org.study-system.desktop',
    platform: process.platform, arch: process.arch, electronVersion, download: { checksums },
    asar: false, prune: false
  })
  const bundle = join(output, name + '.app')
  const resources = join(bundle, 'Contents/Resources/app')
  for (const file of [...sources, 'package.json', 'node_modules/fastify/package.json',
    'node_modules/unpdf/dist/licenses/LICENSE_PDFJS', 'apps/web/dist/index.html'])
    assert(readFileSync(join(dir, file)).equals(readFileSync(join(resources, file))), '打包内容不一致 ' + file)
  execFileSync('codesign', ['--deep', '--force', '--sign', '-', bundle])
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle])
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
