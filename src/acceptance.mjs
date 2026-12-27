// Offline release evidence. A successful packaging run is never an approval.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const operations = ['write','continue','organize','update','beautify','import','batch','merge','index']
const cases = {
  windows:['user-install','file-in-use','phone-resume','signature'],
  macos:['clean-install','deny-then-grant','phone-resume','signature'],
  docker:['recreate','remount','phone-submit','two-devices','revoke']
}
const common = [
  ...operations,'upgrade','cancel-upgrade','rollback','restore-with-attachments',
  'before-replace','after-replace','before-receipt','no-unapproved-write','no-wrong-archive',
  'library-isolation','no-secret-leak','no-false-success','real-model','real-search'
]
const sha = value => /^[a-f0-9]{64}$/.test(value)
const read = file => JSON.parse(readFileSync(file,'utf8'))
const text = value => typeof value==='string' && value.trim().length>0

async function digest(file) {
  const info = lstatSync(file)
  assert(info.isFile() && info.nlink===1, '只接受独立文件')
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}

export async function inspect(directory) {
  const manifest = join(directory,'candidate.json')
  const fingerprint = await digest(manifest)
  const meta = read(manifest)
  const {target,files,source,commit,snapshot,version} = meta
  assert(Object.hasOwn(cases,target) && ['preview','commit'].includes(source) &&
    sha(snapshot) && /^[a-f0-9]{40,64}$/.test(commit) && text(version), '候选包标识不完整')
  const expected = new Set(['candidate.json','SHA256SUMS'])
  let sums=''
  for (const file of files) {
    assert(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(file.name) && !expected.has(file.name), '文件名重复或无效')
    expected.add(file.name)
    const path=join(directory,file.name)
    assert(await digest(path)===file.sha256 && lstatSync(path).size===file.bytes,'文件校验失败 '+file.name)
    sums+=file.sha256+'  '+file.name+'\n'
  }
  assert.deepEqual(readdirSync(directory).sort(),[...expected].sort(),'请将验收记录放在产物目录以外')
  const checksums=join(directory,'SHA256SUMS')
  assert(lstatSync(checksums).isFile() && readFileSync(checksums,'utf8')===sums+fingerprint+'  candidate.json\n','摘要文件不匹配')
  const suffix = {windows:'.exe',macos:'.dmg',docker:'.tar.gz'}[target]
  assert.equal(files.filter(f=>f.name.endsWith(suffix) && f.bytes>0).length,1,'缺少唯一安装包或镜像')
  let native = false
  let architecture = ''
  if (target==='docker') {
    assert(expected.has('image.json') && expected.has('compose.yaml') && expected.has('compose.restore.yaml'),'缺少容器配置或回执')
    const image = read(join(directory,'image.json'))
    assert(files.some(f=>f.name===image.archive && f.name.endsWith(suffix) && f.sha256===image.sha256 && f.bytes===image.bytes))
    assert(['linux/arm64','linux/amd64'].includes(image.platform) && image.reloadVerified===true && image.restoreVerified===true)
    assert.deepEqual(image.checks,operations)
    architecture=image.platform
    native=true
  } else if (expected.has('study-acceptance.json')) {
    const evidence=read(join(directory,'study-acceptance.json'))
    assert(evidence.packaged===true && evidence.remoteResume===true && evidence.version===version &&
      evidence.platform===(target==='macos'?'darwin':'win32') && ['arm64','x64'].includes(evidence.arch))
    assert.deepEqual(evidence.operations,operations)
    architecture=evidence.arch
    native=true
  }
  return {target,source,commit,snapshot,version,fingerprint,native,architecture}
}

// Only anonymous counts. The trial is advisory and independent of the mandatory platform checks.
export function template(snapshot) {
  assert(sha(snapshot),'请填写已审阅快照的 SHA-256')
  return {
    snapshot,compatibility:'',limitations:'',
    trial:{participants:0,independent:0,ownKeyBlocked:0,providedKeyBlocked:0},
    platforms:Object.fromEntries(Object.entries(cases).map(([target,items])=>[target,{
      fingerprint:'',system:'',checks:Object.fromEntries([...common,...items].map(name=>[name,{
        outcome:'pending',input:'',expected:'',observed:'',evidence:''
      }]))
    }]))
  }
}

export function evaluate(record, candidates) {
  const required=template(record.snapshot)
  const missing=[]
  if (!text(record.compatibility)||!text(record.limitations)) missing.push('兼容范围与未覆盖项')
  for (const [target,fields] of Object.entries(required.platforms)) {
    const platform=record.platforms?.[target]
    const build=candidates.find(c=>c.target===target)
    if (!build || !build.native || build.source!=='commit' || build.snapshot!==record.snapshot ||
      build.fingerprint!==platform?.fingerprint || !text(platform.system))
      missing.push(target+' · 原生验证、快照或候选摘要')
    for (const name of Object.keys(fields.checks)) {
      const row=platform?.checks?.[name]
      if (row?.outcome!=='pass'||![row.input,row.expected,row.observed,row.evidence].every(text))
        missing.push(target+'/'+name)
    }
  }
  const trial=record.trial
  const counted=trial && ['participants','independent','ownKeyBlocked','providedKeyBlocked']
    .every(k=>Number.isSafeInteger(trial[k]) && trial[k]>=0 && trial[k]<=trial.participants)
  return {complete:missing.length===0,missing,
    trial:counted && trial.participants===5 ? (trial.independent>=4?'达到试用建议':'未达到试用建议'):'尚无完整的五人试用记录'}
}

async function main() {
  const {positionals:[action,...paths],values} = parseArgs({
    allowPositionals:true,options:{record:{type:'string'},sha256:{type:'string'}}
  })
  if (action==='init' && values.record && values.sha256) {
    writeFileSync(values.record,JSON.stringify(template(values.sha256),null,2)+'\n',{flag:'wx',mode:0o600})
    return
  }
  assert(['inspect','check'].includes(action)&&paths.length,'请使用 init、inspect 或 check，检查时传入候选目录')
  const builds=[]
  for (const path of paths) {
    const info=await inspect(resolve(path))
    assert(!builds.some(b=>b.target===info.target),'平台重复')
    builds.push(info)
    console.log(JSON.stringify(info))
  }
  if (action==='check') {
    assert(values.record,'需要 --record 指定验收记录')
    const result=evaluate(read(values.record),builds)
    console.log(JSON.stringify(result,null,2))
    if (!result.complete) process.exitCode=2
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(error=>{console.error('验收检查停止。'+error.message);process.exitCode=1})
