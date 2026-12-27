// Build once from the reviewed allowlist. Both tests use the deployable Compose files.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import {
  constants, copyFileSync, createReadStream, createWriteStream, lstatSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, realpathSync, rmSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { parseArgs } from 'node:util'
import { createGzip } from 'node:zlib'
import { journey } from '../../apps/desktop/journey.mjs'
import { docker, smoke, stage } from './smoke.mjs'

const {values:{out,search}} = parseArgs({options:{out:{type:'string'}, search:{type:'boolean', default:false}}})
if (!out || !isAbsolute(out)) throw Error('请用 --out 指定空目录的绝对路径，可加 --search 复测内网搜索。')

function destination(path) {
  const target = resolve(path)
  if (dirname(target) === target) throw Error('不能将候选文件写到根目录。')
  const info = lstatSync(target, {throwIfNoEntry:false})
  if (!info) mkdirSync(target, {mode:0o700, recursive:true})
  if ((info && !info.isDirectory()) || readdirSync(target).length)
    throw Error('交付目录必须为空，且不能是符号链接。')
  return realpathSync(target)
}

const output = destination(out)
const temp = mkdtempSync(join(tmpdir(), 'study-candidate-'))
const context = join(temp, 'context')
const config = join(context, 'packaging/server')
const directory = join(temp, 'bundle')
const suffix = randomBytes(12).toString('hex')
const tag = 'study-system:rc-' + suffix
const expected = ['write','continue','organize','update','beautify','import','batch','merge','index']

function inspect() {
  const details = docker(['image', 'inspect', '--format', '{{.Id}} {{.Os}} {{.Architecture}}', tag], temp)
  const [imageId, os, arch] = details.split(' ')
  assert.match(imageId, /^sha256:[a-f0-9]{64}$/)
  assert(os === 'linux' && ['arm64','amd64'].includes(arch), '仅支持 Linux ARM64 或 AMD64 镜像。')
  return {imageId, platform:os + '/' + arch}
}

function build() {
  stage(context)
  const file = join(config, 'compose.yaml')
  const compose = readFileSync(file, 'utf8').replaceAll('\r\n','\n')
  const block = '    build:\n      context: ../..\n      dockerfile: packaging/server/Dockerfile\n'
  const image = '    image: ' + tag + '\n'
  assert(compose.startsWith('name: study-system\n') && compose.split(block).length === 2,
    '服务构建配置变化，请复核候选 Compose 文件。')
  // A random local tag prevents replacing either a deployed image or an earlier candidate.
  writeFileSync(file, compose.replace(block, image + block))
  docker(['compose','-p','study-build-' + suffix,'-f','compose.yaml','build','study'], config, {
    STUDY_OWNER_FILE:join(temp, 'unused-during-build')
  })
  return compose.replace('name: study-system\n', 'name: study-system-candidate\n')
    .replace(block, image + '    pull_policy: never\n')
}

function guide(archive, platform) {
  return [
    '# Study System 自部署候选版',
    '',
    '此包适用于 ' + platform + '。请先用空卷和测试笔记试用。首次运行需要 Docker 和 Compose v2。',
    '如果已有同名项目，请另选 Compose 项目名和空闲端口。升级前停止服务，备份整个数据卷和所有外接目录。',
    '',
    '## 首次启动',
    '',
    '1. 核对随包的校验值。image.json 记录了镜像 ID 和压缩包的 SHA-256。请保留镜像压缩文件，交给 Docker 直接加载。',
    '2. 用密码管理器生成随机密码，存入目录外的 UTF-8 单行文件。长度为 16 至 256 个字符，首尾不要空白。',
    '   文件应只允许所有者和容器中的 UID 1000 读取，放在笔记库和持久卷之外。',
    '3. 在本目录的 POSIX 终端中，将下方密码路径换成实际绝对路径后执行。',
    '',
    '~~~sh',
    'docker image load --input ' + archive,
    'export STUDY_OWNER_FILE="$HOME/.config/study-system/owner"',
    'docker compose up -d --wait',
    '~~~',
    '',
    '在运行 Docker 的电脑上打开 http://127.0.0.1:4382，填写密码和设备名称。端口冲突时，先设置 STUDY_HOST_PORT。',
    '若启动失败，可运行 docker compose logs study 查看启动提示，核对密码文件和数据卷权限。',
    '默认项目名为 study-system-candidate。再次启动请沿用同一项目名、密码文件和可选配置。',
    '停止用 docker compose down，保留 data 卷。不要使用删除卷选项。',
    '',
    '## 停机备份与恢复',
    '',
    '先等待任务完成。保持所有者密码文件设置，准备独立的备份目录并允许 UID 1000 读写。将下面的备份路径换成实际路径。',
    '备份包含私有数据，请限制访问。外接知识库需单独备份。每次备份使用全新的子目录，示例为 prior。',
    '',
    '~~~sh',
    'export BACKUP_DIR="$HOME/study-backups"',
    'docker compose stop study',
    'docker compose run --rm --no-deps -v "$BACKUP_DIR:/backup" study node apps/desktop/data-copy.mjs backup /data /backup/prior',
    'docker compose run --rm --no-deps -v "$BACKUP_DIR:/backup:ro" study node apps/desktop/data-copy.mjs verify /backup/prior',
    '~~~',
    '',
    '只需备份时，按原配置重新启动。需要恢复时，保持原服务停止。选择未使用的项目名和新卷，以下以 study-recovered 为例。',
    '',
    '~~~sh',
    'docker compose -p study-recovered -f compose.yaml -f compose.restore.yaml run --rm --no-deps -v "$BACKUP_DIR:/backup:ro" study node apps/desktop/data-copy.mjs restore /backup/prior /data/recovered',
    'docker compose -p study-recovered -f compose.yaml -f compose.restore.yaml up -d --wait',
    '~~~',
    '',
    '恢复后重新登录，检查知识库、历史和任务进度，再按需连接外接目录。保留原卷，避免同时运行两份服务。',
    '后续操作应继续使用相同的 -p 和两个 -f 参数。再次备份此恢复项目时，将备份源从 /data 改为 /data/recovered。',
    '',
    '## 可选功能',
    '',
    '- 手机和其他设备需要独立的 HTTPS 域名。通过同机反向代理转发至回环端口，保留 Host、Origin 和 Cookie，关闭事件流缓冲。',
    '  在启动前将 STUDY_PUBLIC_ORIGIN 设为实际 HTTPS 站点地址。更改密码或地址后请强制重建并重新登录。',
    '- 连接测试副本时设置 STUDY_NOTES_DIR 为已存在的目录绝对路径，运行 docker compose -f compose.yaml -f compose.notes.yaml up -d --wait。',
    '  默认为只读。需要写入时，先确认目录支持硬链接，设置 STUDY_NOTES_READ_ONLY=false 重新启动，再在应用内授权。',
    '- 可选搜索服务需要另行联网拉取 SearXNG 镜像。设置 STUDY_SEARXNG_URL=http://searxng:8080 后运行 docker compose --profile search up -d --wait。',
    '  搜索词可能发往上游引擎，请避免私人信息。若同时挂载笔记，请保留两项 -f 参数。',
    ''
  ].join('\n')
}

async function verify(candidate, withSearch) {
  assert.deepEqual(await smoke(mkdtempSync(join(temp, 'run-')), withSearch, candidate), expected)
  console.log('候选镜像九项操作通过。')
}

async function run() {
  const compose = build()
  const info = inspect()
  const {imageId, platform} = info
  const release = {directory, imageId, journey}
  const archive = 'study-system-' + platform.replace('/', '-') + '.tar.gz'
  const compressed = join(directory, archive)
  const raw = join(temp, 'image.tar')
  let tagged = true
  function untag() {
    assert.deepEqual(inspect(), info, '候选标签已变化，停止操作。')
    docker(['image','rm',tag], temp)
    tagged = false
  }
  try {
    mkdirSync(directory)
    assert(!compose.includes('    build:') && compose.includes('    pull_policy: never'))
    writeFileSync(join(directory, 'compose.yaml'), compose)
    for (const file of ['compose.notes.yaml','compose.restore.yaml','searxng.yml']) copyFileSync(join(config, file), join(directory, file))
    copyFileSync(join(context, 'LICENSE'), join(directory, 'LICENSE'))
    writeFileSync(join(directory, 'README.md'), guide(archive, platform))

    await verify(release, false)
    assert.deepEqual(inspect(), info)
    docker(['image','save','--output',raw,tag],temp)
    await pipeline(createReadStream(raw), createGzip(), createWriteStream(compressed, {flags:'wx'}))
    // Load the compressed deliverable under its real tag before the second clean deployment.
    untag()
    docker(['image','load','--input',compressed],temp)
    tagged = true
    assert.deepEqual(inspect(), info)
    await verify({...release, restore:true}, search)
    const digest = createHash('sha256')
    for await (const chunk of createReadStream(compressed)) digest.update(chunk)
    const manifest = {
      tag, imageId, platform, archive, bytes:lstatSync(compressed).size, sha256:digest.digest('hex'),
      checks:expected, reloadVerified:true, restoreVerified:true, searchConfigVerified:search
    }
    assert.equal(destination(out), output)
    for (const file of readdirSync(directory))
      copyFileSync(join(directory, file), join(output, file), constants.COPYFILE_EXCL)
    writeFileSync(join(output,'image.json'), JSON.stringify(manifest,null,2) + '\n', {flag:'wx'})
    console.log(JSON.stringify(manifest))
  } finally {
    if (tagged) untag()
  }
}

try {
  await run()
} finally {
  rmSync(temp, {recursive:true, force:true, maxRetries:3})
}
