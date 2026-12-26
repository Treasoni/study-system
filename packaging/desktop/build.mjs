import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { packager } from '@electron/packager'

const root = resolve(import.meta.dirname, '../..')
const out = join(import.meta.dirname, 'dist')
const [platform = process.platform, arch = process.arch] = process.argv.slice(2)
assert(['win32-x64', 'darwin-arm64', 'darwin-x64'].includes(platform + '-' + arch),
  '请选择 darwin arm64、darwin x64 或 win32 x64')
if (platform === 'darwin') assert.equal(process.platform, 'darwin', 'macOS 包须在 Mac 上构建并本地签名')
const name = 'Study System Preview'
const pkg = JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'), 'utf8'))
const checksums = JSON.parse(readFileSync(join(import.meta.dirname, 'node_modules/electron/checksums.json'), 'utf8'))
const electronVersion = pkg.devDependencies.electron
assert(checksums['electron-v' + electronVersion + '-' + platform + '-' + arch + '.zip'], '缺少目标平台的发行校验值')

// Only reviewed program files. Never stage a copy of the checkout or a local data directory.
const files = [
  'apps/phase0/server.mjs', 'apps/phase0/sample.mjs', 'apps/phase0/model.mjs', 'apps/phase0/library.mjs',
  'apps/phase0/web/index.html', 'apps/phase0/web/app.js', 'apps/phase0/web/style.css', 'apps/phase0/web/route.svg',
  'src/migration/storage.mjs', 'src/publishing/atomic.mjs', 'packaging/desktop/main.mjs', 'LICENSE'
]
mkdirSync(out, { recursive: true })
const stage = mkdtempSync(join(out, 'stage-'))
const dir = join(stage, 'app')
try {
  for (const file of files) {
    const input = join(root, file)
    assert(lstatSync(input).isFile() && realpathSync(input) === input, '无法打包非普通文件 ' + file)
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    copyFileSync(input, join(dir, file))
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'study-system-preview', productName: name, version: pkg.version,
    main: 'packaging/desktop/main.mjs', license: 'MIT'
  }, null, 2) + '\n')
  const [output] = await packager({
    dir, out, tmpdir: stage, platform, arch, name, appBundleId: 'org.study-system.preview',
    electronVersion, download: { checksums }, asar: false, prune: false, overwrite: true
  })
  const mac = platform === 'darwin'
  const bundle = join(output, name + '.app')
  const resources = mac ? join(bundle, 'Contents/Resources/app') : join(output, 'resources/app')
  for (const file of [...files, 'package.json']) {
    assert(readFileSync(join(dir, file)).equals(readFileSync(join(resources, file))), '打包内容不一致 ' + file)
  }
  if (mac) {
    // Local ad-hoc identity only. Never select a developer certificate implicitly.
    execFileSync('codesign', ['--deep', '--force', '--sign', '-', bundle])
    execFileSync('codesign', ['--verify', '--deep', '--strict', bundle])
  } else {
    assert.equal(readFileSync(join(output, name + '.exe')).toString('ascii', 0, 2), 'MZ')
  }
  const zip = output + '.zip'
  if (process.platform === 'darwin') {
    execFileSync('ditto', ['-c', '-k', '--keepParent', '--norsrc', output, zip])
  } else if (process.platform === 'win32') {
    execFileSync('tar.exe', ['-a', '-cf', zip, '-C', out, basename(output)])
  } else {
    execFileSync('zip', ['-qr', zip, basename(output)], { cwd: out })
  }
  console.log(basename(zip), statSync(zip).size, 'bytes')
} finally {
  rmSync(stage, { recursive: true, force: true })
}
