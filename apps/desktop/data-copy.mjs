import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import fs from 'node:fs'

const manifest = 'study-backup.json'
const check = (ok,message='备份校验失败，请选择完整、未修改的备份。') => {
  if (!ok) throw Error(message)
}
const directory = path => {
  check(typeof path==='string' && isAbsolute(path),'请提供完整的目录位置。')
  let absolute = resolve(path)
  if (process.platform==='darwin') absolute=absolute.replace(/^\/(var|tmp)\//,'/private/$1/')
  check(fs.lstatSync(absolute).isDirectory() && fs.realpathSync(absolute)===absolute && basename(absolute),
    '目录不能是根目录或链接。')
  return absolute
}
const inside = (base,path) => {
  const rel=relative(base,path)
  return !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep)
}

function digest(file) {
  const stat = fs.lstatSync(file,{bigint:true})
  check(stat.isFile() && stat.nlink===1n,'不能复制链接或特殊文件。')
  const fd=fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW??0) | (fs.constants.O_NONBLOCK??0))
  try {
    const current=fs.fstatSync(fd,{bigint:true})
    check(current.isFile() && current.dev===stat.dev && current.ino===stat.ino && current.nlink===1n)
    const hash=createHash('sha256')
    const buffer=Buffer.allocUnsafe(Math.min(Number(stat.size)+1,1024*1024))
    for (let n; (n=fs.readSync(fd,buffer))>0;) hash.update(buffer.subarray(0,n))
    const end=fs.lstatSync(file,{bigint:true})
    check(end.dev===stat.dev && end.ino===stat.ino && end.ctimeNs===stat.ctimeNs)
    return hash.digest('hex')
  } finally { fs.closeSync(fd) }
}

// Only the internal tree is traversed. External library roots are never followed.
function inventory(root, backup) {
  const allowed=['app.sqlite','libraries',...(backup?[manifest]:[])]
  const names=fs.readdirSync(root).filter(name=>name!=='.DS_Store')
  check(names.length===allowed.length && names.every(name=>allowed.includes(name)),
    '请先退出所有应用和服务，选择仅含工作区文件的完整目录。')
  const records=[]
  function walk(file, path) {
    const stat=fs.lstatSync(file)
    if (!stat.isDirectory()) {
      records.push({path,size:stat.size,sha256:digest(file)})
      return
    }
    records.push({path})
    for (const name of fs.readdirSync(file).sort()) {
      check(!/[\\:\x00-\x1f]/.test(name),'备份目录含异常文件名。')
      walk(join(file,name),path+'/'+name)
    }
  }
  check(fs.lstatSync(join(root,'libraries')).isDirectory())
  check(fs.lstatSync(join(root,'app.sqlite')).isFile())
  walk(join(root,'app.sqlite'),'app.sqlite')
  walk(join(root,'libraries'),'libraries')
  if (backup) digest(join(root,manifest))
  return records
}

function validate(db) {
  const version=Number(db.prepare('PRAGMA user_version').get().user_version)
  check(version>=4 && version<=11,'工作区数据库版本不受支持。')
  check(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get())
  check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok' &&
    !db.prepare('PRAGMA foreign_key_check').get(),'工作区数据库校验失败。')
  check(db.prepare('SELECT id FROM instance').get()?.id)
  return version
}

function inspect(root, backup, run) {
  const records=inventory(root,backup)
  const db=new DatabaseSync(join(root,'app.sqlite'),{readOnly:true})
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN')
    const version=validate(db)
    const rows=db.prepare('SELECT id,kind,root FROM libraries WHERE revokedAt IS NULL').all()
    const files=records.filter(record=>record.sha256)
    const managed=rows.filter(row=>row.kind==='managed')
    for (const row of rows) {
      check(/^[a-f0-9-]{36}$/.test(row.id) && ['managed','connected'].includes(row.kind))
      const home=join(root,'libraries',row.id)
      check(fs.lstatSync(join(home,'work')).isDirectory())
      if (row.kind==='managed') check(fs.lstatSync(join(home,'notes')).isDirectory())
    }
    const summary={version,files:files.length,bytes:files.reduce((sum,item)=>sum+item.size,0),
      managed:managed.length,external:rows.length-managed.length}
    const json=JSON.stringify({format:1,summary,records})+'\n'
    if (backup) {
      const file=join(root,manifest)
      check(fs.statSync(file).size===Buffer.byteLength(json) && fs.readFileSync(file,'utf8')===json)
    }
    if (run) run({summary,json,records,rows})
    return summary
  } finally { db.close() }
}

function rebind(target,version) {
  const db=new DatabaseSync(join(target,'app.sqlite'))
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
    check(validate(db)===version)
    const update=db.prepare('UPDATE libraries SET root=?,identity=? WHERE id=?')
    for (const {id} of db.prepare("SELECT id FROM libraries WHERE kind='managed' AND revokedAt IS NULL").all()) {
      const notes=directory(join(target,'libraries',id,'notes'))
      const stat=fs.lstatSync(notes,{bigint:true})
      update.run(notes,[stat.dev,stat.ino,stat.birthtimeNs].join(':'),id)
    }
    // A restored copy cannot grant read or write access to external folders.
    db.prepare("UPDATE libraries SET writable=0,revokedAt=?,root='revoked:'||id,identity='revoked:'||id WHERE kind='connected' AND revokedAt IS NULL")
      .run(Date.now())
    if (version>=11) db.exec('DELETE FROM device_sessions')
    check(validate(db)===version)
    db.exec('COMMIT')
  } finally { db.close() }
}

function copy(source,output,restore) {
  const root=directory(source)
  check(typeof output==='string' && isAbsolute(output) && basename(output),'请指定新的绝对目录。')
  const target=join(directory(dirname(output)),basename(output))
  check(!inside(root,target) && !inside(target,root),'目标目录不能与原目录重叠。')
  check(!fs.lstatSync(target,{throwIfNoEntry:false}),'目标已存在，请使用新目录。')
  return inspect(root,restore,({summary,json,records,rows})=>{
    for (const row of rows) if (row.kind==='connected' && isAbsolute(row.root))
      check(!inside(row.root,target) && !inside(row.root,root),'目标和备份不能放入外接知识库。')
    fs.mkdirSync(target,{mode:0o700})
    try {
      for (const {path,sha256} of records) {
        const dest=join(target,path)
        if (!sha256) fs.mkdirSync(dest,{mode:0o700})
        else {
          fs.copyFileSync(join(root,path),dest,fs.constants.COPYFILE_EXCL)
          fs.chmodSync(dest,0o600)
          check(digest(dest)===sha256)
        }
      }
      check(JSON.stringify(inventory(root,restore))===JSON.stringify(records),'源文件已变化，未交付副本。')
      if (restore) rebind(target,summary.version)
      else fs.writeFileSync(join(target,manifest),json,{mode:0o600,flag:'wx',flush:true})
    } catch (error) {
      fs.rmSync(target,{recursive:true,force:true,maxRetries:3})
      throw error
    }
  })
}

export function verifyBackup(backupRoot) { return inspect(directory(backupRoot),true) }
export function backupData(dataRoot,output) { return copy(dataRoot,output,false) }
export function restoreData(backupRoot,output) { return copy(backupRoot,output,true) }

// Offline only. The running app holds the exclusive database lock.
if (import.meta.main) {
  try {
    const [action,source,target,...extra]=process.argv.slice(2)
    const valid=action==='verify'?source && !target:['backup','restore'].includes(action) && source && target
    check(valid && !extra.length,'请指定 backup、restore 或 verify 及对应的绝对目录。')
    const result=action==='verify'?verifyBackup(source):action==='backup'?backupData(source,target):restoreData(source,target)
    console.log(JSON.stringify(result))
  } catch (error) {
    console.error(error.code?'无法读写工作区。请停止服务并检查目录、权限和磁盘空间。':error.message)
    process.exitCode=1
  }
}
