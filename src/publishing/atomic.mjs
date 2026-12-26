import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { absolute, child, digest, ensure, identity, requireLinks, sha, stat } from '../migration/storage.mjs'

// Paths are resolved and authorized by the caller. Recheck their identities at
// the point of use, including parents that could have become symlinks.
function checkFile(file,strict) {
  const info=stat(file)
  ensure(info?.isFile() && absolute(file)===file,'文件不存在或路径已变化，请重新预览')
  if (strict) ensure(info.nlink===1,'测试文件不能有硬链接')
}

export function verifyInputs(plan,draft,text,target,original,{strict=false}={}) {
  checkFile(draft,strict)
  const current=strict ? digest(draft)===sha(text) : fs.readFileSync(draft,'utf8')===text
  ensure(draft!==target && current,'审阅期间草稿变化，请重新预览')
  for (const [file,hash] of plan.dependencies) {
    checkFile(file,strict)
    ensure(digest(file)===hash,'引用已变化 '+file)
  }
  if (original) checkFile(target,strict)
  ensure(original ? digest(target)===original : absolute(target)===target && !stat(target),'原文已变化，请重新预览')
}

function backupOriginal(draft,target,original,strict) {
  const folder=child(dirname(draft),'.study-backups')
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  const file=child(folder,original+'.md')
  if (!stat(file)) {
    const body=fs.readFileSync(target)
    ensure(sha(body)===original,'备份前原文发生变化')
    fs.writeFileSync(file,body,{flag:'wx',mode:0o600,flush:true})
  }
  checkFile(file,strict)
  ensure(digest(file)===original,'备份校验失败，未覆盖原文')
  return file
}

// This low-level commit step takes an already approved plan. The CLI can also
// create notes and copy attachments. The desktop trial only replaces a single
// existing file with the exact text that was previewed.
export function publish(plan,draft,text,target,original,{strict=false,quiet=false}={}) {
  if (strict) {
    ensure(typeof original==='string' && /^[a-f0-9]{64}$/.test(original),'缺少原文版本')
    ensure(typeof text==='string' && plan.body===text && !plan.assets.some(a=>a.copy),
      '只能原样写入已预览的草稿，禁止复制附件')
    verifyInputs(plan,draft,text,target,original,{strict})
  }
  const folder=dirname(target)
  if (!original || plan.assets.some(a=>a.copy)) requireLinks(folder)
  const temp=fs.mkdtempSync(join(folder,'.study-publish-'))
  const created=[]
  let newDir
  try {
    const note = join(temp,'note')
    fs.writeFileSync(note,plan.body,{mode:stat(target)?.mode??0o600,flag:'wx',flush:true})
    for (const [i,asset] of plan.assets.entries()) {
      if (!asset.copy) continue
      const stage=join(temp,String(i))
      fs.copyFileSync(asset.from,stage,fs.constants.COPYFILE_EXCL)
      fs.chmodSync(stage,0o600)
      ensure(digest(stage)===asset.hash,'附件内容已变化 '+asset.from)
      const dir=child(folder,'assets')
      if (!stat(dir)) {
        fs.mkdirSync(dir,{mode:0o700})
        newDir=identity(stat(dir))
      }
      fs.linkSync(stage,asset.to)
      created.push({...asset,id:identity(stat(stage))})
    }
    const backup=original ? backupOriginal(draft,target,original,strict) : undefined
    if (backup && !quiet) console.log('原文备份 '+backup)
    if (strict) ensure(digest(note)===sha(text),'待写入内容已变化')
    for (const asset of plan.assets)
      ensure(absolute(asset.to)===asset.to && digest(asset.to)===asset.hash,'目标附件不一致 '+asset.to)
    verifyInputs(plan,draft,text,target,original,{strict})
    // Commit the note last, once every reference has a verified destination.
    if (original) fs.renameSync(note,target)
    else fs.linkSync(note,target)
    return {backup}
  } catch (err) {
    for (const {to,id,hash} of created) {
      try {
        if (absolute(to)===to && identity(stat(to))===id && digest(to)===hash) fs.unlinkSync(to)
      } catch { if (!quiet) console.error('请检查保留的附件 '+to) }
    }
    if (newDir) {
      try {
        const dir=child(folder,'assets')
        if (identity(stat(dir))===newDir) fs.rmdirSync(dir)
      } catch { /* Do not remove another writer's files. */ }
    }
    throw err
  } finally { fs.rmSync(temp,{recursive:true,force:true}) }
}
