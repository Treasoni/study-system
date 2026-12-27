// Run from the reviewed desktop snapshot. Never install a candidate over a user's copy.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { name, packageApp, smoke, version } from './package-app.mjs'

const { values: {platform, out} } = parseArgs({ options: {platform:{type:'string'},out:{type:'string'}} })
assert(platform === 'darwin' || platform === 'win32', '传入 --platform darwin 或 --platform win32。')
assert(out && isAbsolute(out), '请用 --out 指定独立的绝对路径。')
assert(/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
mkdirSync(out, {recursive:true})
assert(lstatSync(out).isDirectory() && !readdirSync(out).length, '目标必须是空目录。')
const arch = platform === 'darwin' ? process.arch : 'x64'
const stage = mkdtempSync(join(realpathSync(tmpdir()), 'study-build-'))
const prefix = 'Study-System-' + version + '-' + platform + '-' + arch

function createDiskImage(bundle) {
  const source = join(stage, 'disk')
  const image = join(stage, prefix + '.dmg')
  mkdirSync(source)
  renameSync(bundle, join(source, basename(bundle)))
  symlinkSync('/Applications', join(source, 'Applications'))
  execFileSync('hdiutil', ['create', '-quiet', '-format', 'UDZO', '-fs', 'HFS+', '-volname', name,
    '-srcfolder', source, image])
  execFileSync('hdiutil', ['verify', '-quiet', image])
  // Keep the mount outside the recursive staging cleanup. Copy the installed
  // app back from the read-only image, just as a Finder drag would do.
  const mount = mkdtempSync(join(realpathSync(tmpdir()), 'study-dmg-'))
  const installed = join(stage, '试用目录', basename(bundle))
  mkdirSync(join(stage, '试用目录'))
  let attached = false
  try {
    execFileSync('hdiutil', ['attach', '-quiet', '-readonly', '-nobrowse', '-mountpoint', mount, image])
    attached = true
    execFileSync('ditto', [join(mount, basename(bundle)), installed])
  } finally {
    if (attached) execFileSync('hdiutil', ['detach', '-quiet', mount])
    if (existsSync(mount)) rmdirSync(mount)
  }
  execFileSync('codesign', ['--verify', '--deep', '--strict', installed])
  copyFileSync(smoke(installed, stage), join(stage, 'study-acceptance.json'))
  console.log('DMG 回读、临时安装、签名完整性和启动自检通过。仅使用本地临时签名。')
  return image
}

function nsisCommand() {
  if (process.platform !== 'win32') return 'makensis'
  const directory = process.env['ProgramFiles(x86)']
  const path = directory && join(directory, 'NSIS', 'makensis.exe')
  return path && existsSync(path) ? path : 'makensis.exe'
}

function createWindowsInstaller(bundle) {
  const payload = join(stage, 'payload')
  renameSync(bundle, payload)
  const files = [], directories = []
  const entries = readdirSync(payload, {recursive:true, withFileTypes:true})
  for (const entry of entries) {
    const path = relative(payload, join(entry.parentPath,entry.name))
    assert(entry.isDirectory() || entry.isFile())
    assert(!/[$"*!?<>|\x00-\x1f]/.test(path), '安装文件名含有脚本保留字符。')
    if (entry.isFile()) files.push(path)
    else directories.push(path)
  }
  // Version folders permit rollback without touching older installations.
  // Generate exact uninstall instructions instead of wildcard deletion.
  const digest = createHash('sha256')
  const removal = []
  for (const path of files.sort()) {
    const contents = readFileSync(join(payload, path))
    digest.update(path.split(sep).join('/')).update('\0').update(createHash('sha256').update(contents).digest())
    removal.push('Delete "$INSTDIR\\' + path.split(sep).join('\\') + '"')
  }
  for (const path of directories.sort().reverse())
    removal.push('RMDir "$INSTDIR\\' + path.split(sep).join('\\') + '"')
  writeFileSync(join(stage, 'remove.nsh'), '\ufeff' + removal.join('\n') + '\n')
  const build = version + '-' + digest.digest('hex').slice(0, 12)
  copyFileSync(join(import.meta.dirname, 'StudySystem.nsi'), join(stage, 'StudySystem.nsi'))
  const flag = process.platform === 'win32' ? '/' : '-'
  const compiler = nsisCommand()
  assert(/^v?3\./.test(execFileSync(compiler, [flag+'VERSION'], {encoding:'utf8'}).trim()), '需要 NSIS 3。')
  execFileSync(compiler, [flag+'V2',flag+'WX',flag+'INPUTCHARSET','UTF8',flag+'DBuild='+build,
    flag+'DVersion='+version,'StudySystem.nsi'], {cwd:stage,stdio:'inherit'})
  const installer = join(stage, prefix + '.exe')
  renameSync(join(stage,'StudySystem.exe'), installer)
  assert.equal(readFileSync(installer).toString('ascii',0,2),'MZ')
  let installed
  if (process.platform === 'win32') {
    // Exercise the actual installer under a disposable profile without adding
    // shortcuts, writing HKCU or changing any installed version.
    const temp = join(stage, '临时安装')
    mkdirSync(temp)
    execFileSync(installer, ['/S','/VERIFY'], {
      env:{...process.env, TEMP:temp, TMP:temp}, cwd:temp, timeout:120000
    })
    installed = join(temp, 'StudySystem-'+build)
  } else {
    installed = join(stage, 'extracted')
    execFileSync('7zz', ['x', '-o'+installed, installer], {cwd:stage, timeout:120000})
  }
  for (const path of files)
    assert(readFileSync(join(payload,path)).equals(readFileSync(join(installed,path))), '安装文件核验失败 '+path)
  assert(lstatSync(join(installed,'Uninstall.exe')).isFile())
  if (process.platform === 'win32') {
    copyFileSync(smoke(installed, stage), join(stage, 'study-acceptance.json'))
    console.log('Windows 临时安装、逐文件回读和启动自检通过。安装程序未签名。')
  } else {
    console.log('已交叉构建、解包及逐文件回读 Windows x64 未签名安装程序。未验证 Windows 原生安装与启动。')
  }
  return installer
}

try {
  const { bundle } = await packageApp(stage, platform, arch)
  const result = platform === 'darwin' ? createDiskImage(bundle) : createWindowsInstaller(bundle)
  copyFileSync(result, join(out, basename(result)), constants.COPYFILE_EXCL)
  if (process.platform === platform) {
    copyFileSync(join(stage,'study-acceptance.json'), join(out,'study-acceptance.json'), constants.COPYFILE_EXCL)
  }
  console.log(basename(result), statSync(result).size, 'bytes')
} finally {
  rmSync(stage, {recursive:true, force:true, maxRetries:4})
}
