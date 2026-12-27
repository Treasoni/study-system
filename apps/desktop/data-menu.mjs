import { dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, rmdirSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { backupData, restoreData, verifyBackup } from './data-copy.mjs'

// This directory doubles as a crash marker. Never let server initialization
// create an empty database or open an incomplete copy after an interruption.
const marker = profile => join(profile,'恢复尚未完成')
export function interruptedRestore(profile) {
  const pending = marker(profile)
  if (!lstatSync(pending,{throwIfNoEntry:false})) return false
  dialog.showErrorBox('上次恢复中断，已暂停启动',
    '请先保留以下目录和旁边的 data 目录。若下方目录内有 data，其中是恢复前的原数据。请按恢复说明核对并移回原数据，再移走空的标记目录。\n'+pending)
  return true
}

// Only the native menu opens the picker. No paths, data files or file-management
// methods are exposed to either renderer. All writes wait for a clean server exit.
export function chooseCopy(win, root, restore) {
  const folders = dialog.showOpenDialogSync(win, {
    title:restore?'选择自己创建的完整备份':'选择备份存放位置',
    properties:['openDirectory','dontAddToRecent',...(restore?[]:['createDirectory'])]
  })
  if (!folders?.length) return
  const folder = realpathSync(folders[0])
  if (!lstatSync(root).isDirectory()) throw Error('工作区不能是链接。')
  const data = realpathSync(root)
  const rel = relative(data, folder)
  if (!isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep))
    throw Error('请选择工作区之外的目录。')
  const meta = restore && verifyBackup(folder)
  const choice = dialog.showMessageBoxSync(win, {
    type:restore?'warning':'question', defaultId:0, cancelId:0,
    message:restore?'保留当前数据，恢复备份？':'退出应用并备份本机工作区？',
    detail:(restore
      ? '仅使用自己创建并妥善保管的备份。将恢复 '+meta.managed+' 个独立库。当前数据会另存到原目录旁，不会与备份合并。恢复后需重新连接外接目录，原外接库的旧任务无法通过新连接继续。'
      : '将新建备份目录，包含本机独立知识库、任务、历史和设置。请像保管原笔记一样保护备份。')+
      '外接目录与服务器的文件需要单独备份。请先保存编辑，等待正在写入的任务完成。\n\n'+folder,
    buttons:['取消',restore?'退出并恢复':'退出并备份']
  })
  if (choice===1) return {data,folder,restore}
}

export function finishCopy({data,folder,restore}) {
  const pending = marker(dirname(data))
  const original = join(pending,'data')
  let started = false
  let moved = false
  try {
    if (!restore) {
      const target = join(folder, 'Study System 备份 '+new Date().toISOString().replace(/[:.]/g,'-'))
      const result = backupData(data,target)
      dialog.showMessageBoxSync({type:'info',message:'本机备份已核对',detail:result.files+' 个文件。\n'+target})
      return true
    }
    verifyBackup(folder)
    const retained = join(dirname(data),'恢复前保留-'+randomUUID())
    mkdirSync(pending,{mode:0o700})
    started = true
    renameSync(data,original)
    moved = true
    // Managed library roots are absolute, so rebind at the final location.
    restoreData(folder,data)
    renameSync(pending,retained)
    started = false
    dialog.showMessageBoxSync({type:'info',message:'已恢复本机工作区，请重新启动应用',
      detail:'请检查笔记与任务。恢复前的数据完整保留在\n'+join(retained,'data')})
    return true
  } catch {
    if (started) {
      try {
        if (moved && !existsSync(data)) renameSync(original,data)
        // A remaining original prevents removal of the marker.
        rmdirSync(pending)
      } catch {
        interruptedRestore(dirname(data))
        return false
      }
    }
    dialog.showErrorBox('数据操作未完成','请核对所选目录、备份版本、文件权限和磁盘空间，原数据仍保留。')
    return false
  }
}
