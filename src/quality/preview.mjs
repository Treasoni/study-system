import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { existsSync, realpathSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

// Only an explicitly selected scratch vault is touched. Never use the last active vault.
export async function preview(text, folder, screenshot) {
  const name = 'study-preview-' + randomUUID() + '.md'
  let file
  try {
    const root = realpathSync(folder)
    if (!existsSync(join(root,'.obsidian'))) throw Error('请指定已注册的 Obsidian 测试库')
    const cli = (...args) => {
      const output = execFileSync('obsidian',['vault='+basename(root),...args],
        {timeout:12000,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024}).trim()
      if (/^error[: ]/im.test(output)) throw Error('Obsidian 命令失败')
      return output
    }
    if (realpathSync(cli('vault','info=path')) !== root) throw Error('测试库不匹配')
    if (existsSync(screenshot)) throw Error('截图路径已存在')
    writeFileSync(join(root,name),text,{flag:'wx'})
    file = join(root,name)
    await wait(700)
    cli('open','path='+name,'newtab')
    await wait(600)
    const active = () => cli('file').split(/\r?\n/).some(line=>/^path\s+/.test(line) && line.replace(/^path\s+/,'')===name)
    const reading = () => Number(cli('dev:dom','selector=.workspace-leaf.mod-active .markdown-reading-view','total'))>0
    if (!active()) throw Error('未能打开临时笔记')
    if (!reading()) cli('command','id=markdown:toggle-preview')
    await wait(1000)
    if (!active() || !reading()) throw Error('未进入阅读视图')
    cli('dev:screenshot','path='+screenshot)
    if (readFileSync(screenshot).subarray(1,4).toString() !== 'PNG') throw Error('截图无效')
    return '已打开阅读视图并截屏，需人工核对 ' + screenshot
  } catch (error) {
    return '未完成真实渲染验证：' + error.message.split('\n')[0]
  } finally {
    if (file && existsSync(file) && readFileSync(file,'utf8') === text) unlinkSync(file)
  }
}
