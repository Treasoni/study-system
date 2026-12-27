import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {chromium} from 'playwright'
import {startApp} from '../server/app.ts'

const temp=fs.mkdtempDisposableSync(join(tmpdir(),'知识库管理-'))
const dir=join(temp.path,'技术学习')
const put=(name,body)=>{
  const path=join(dir,name)
  fs.mkdirSync(dirname(path),{recursive:true})
  fs.writeFileSync(path,body)
}
const get=name=>fs.readFileSync(join(dir,name),'utf8')
const snapshot=()=>fs.readdirSync(dir,{recursive:true,encoding:'utf8'}).sort().map(p=>{
  const name=join(dir,p)
  return [p,fs.statSync(name).isFile()?fs.readFileSync(name):null]
})
const main='Docker/Docker 安装.md',extra='Docker/安装补记.md',verify='Docker/安装后验证.md'
const keep='Docker/启动失败排查.md'
const log='其他/学习记录.md',index='目录.md'
put(main,'# 安装\n\n按步骤安装。\n')
put(extra,'注意权限。\r\n')
put(verify,'## 检查\n\n检查运行状态。 ^ok\n\n![[图.png]]')
put(keep,'独立排查步骤')
put('图.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'))
put(log,'---\nrelated: "[[安装后验证]]"\n---\n[[安装后验证]]，![[安装后验证#^ok]]\n'+
  '[步骤](../Docker/安装后验证.md#检查) 和 [[Docker/安装补记|补记]]\n'+
  '示例 '+String.fromCharCode(96)+'[[安装后验证]]'+String.fromCharCode(96)+'\n<!-- [[安装补记]] -->')
put(index,'- [[Docker/安装后验证#检查|跳到检查]]')
const original=snapshot()
const errors=[]
let service,browser,page
const capture=async name=>{
  if(!process.argv.includes('--screenshots')) return
  fs.mkdirSync('.tmp',{recursive:true})
  await page.screenshot({path:'.tmp/ai21-'+name+'.png',animations:'disabled'})
}
try {
  service=await startApp({dataDir:join(temp.path,'应用'),mounts:[dir]})
  browser=await chromium.launch({channel:fs.existsSync(chromium.executablePath())?'chromium':'chrome'})
  page=await browser.newPage({viewport:{width:1360,height:900},locale:'zh-CN',serviceWorkers:'block'})
  page.setDefaultTimeout(8500)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===service.origin) return route.continue()
    errors.push('站外请求')
    return route.abort()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const input=name=>page.getByLabel(name,{exact:true})
  const click=async(...names)=>{for(const name of names) await button(name).click()}
  const choose=async(...names)=>{for(const name of names) await input('选择 '+name).check()}
  const width=async()=>assert.deepEqual(await page.locator('dialog[open]').evaluateAll(nodes=>
    nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)),[])
  await page.goto(service.origin+'/#'+service.launch)
  await click('连接已有目录')
  await input('允许在原目录创建和保存笔记').check()
  await click('连接知识库','知识库管理','整合笔记')
  await input('想回答的问题').fill('怎样完成 Docker 安装和验证？')
  await input('合并后减少篇数').check()
  await choose(main,extra,verify,keep)
  await input('处理方式 '+keep).selectOption('keep')
  await width()
  await capture('home')
  await click('生成预览','确认整合稿','确认审阅')
  await page.getByText('链接修复 · 6 处',{exact:true}).waitFor()
  await page.getByText('库外归档 · 2',{exact:true}).waitFor()
  assert.equal(await page.locator('.mg-repair').count(),6)
  await width()
  await capture('review')
  await click('应用合并')
  assert.deepEqual(snapshot(),original)
  await click('确认合并并归档')
  await button('预览恢复').waitFor()
  assert.deepEqual(fs.readdirSync(join(dir,'Docker')).sort(),['Docker 安装.md','启动失败排查.md'])
  assert.ok(get(main).includes('注意权限') && get(main).includes('检查运行状态'))
  assert.ok(get(log).includes('\x60[[安装后验证]]\x60'))
  await page.reload()
  await click('知识库管理','处理记录')
  await page.locator('.mg-history .ed-record').first().click()
  await click('预览恢复','恢复原件')
  assert.equal(fs.existsSync(join(dir,extra)),false)
  await click('确认恢复')
  await page.getByText('已核验并恢复原件。',{exact:true}).first().waitFor()
  assert.deepEqual(snapshot(),original)
  await click('完成','知识库管理')
  await choose(extra,keep)
  await click('生成预览','开始执行','确认执行','暂停')
  await button('继续未完成项').waitFor()
  await click('继续未完成项','确认继续')
  await page.getByText('已处理所有选中项，跳过的笔记保持原样。',{exact:true}).waitFor()
  assert.ok(get('安装补记 副本.md').includes('注意权限'))
  assert.ok(get('启动失败排查 副本.md').includes('独立排查步骤'))
  assert.equal(get(extra),'注意权限。\r\n')
  await click('完成','知识库管理','整理目录')
  await input('目录页').selectOption({label:index})
  await choose(main,extra,verify)
  await click('生成预览')
  await page.getByText('待添加链接 · 2',{exact:true}).waitFor()
  await page.setViewportSize({width:390,height:844})
  await width()
  await capture('mobile')
  await click('开始执行','确认执行','完成')
  const body=get(index)
  assert.equal(body.split('\n').filter(s=>s.startsWith('- ')).length,3)
  await button('打开侧栏').waitFor()
  await page.setViewportSize({width:1360,height:900})
  await click('打开侧栏','知识库管理','整理目录')
  await input('目录页').selectOption({label:index})
  await choose(main,extra,verify)
  await click('生成预览')
  await page.getByText('没有需要追加的链接。',{exact:true}).first().waitFor()
  assert.ok(await button('开始执行').isDisabled())
  assert.equal(get(index),body)
  await click('新建任务','批量更新笔记')
  await input('共同更新目标').fill('核对 Docker 安装命令')
  await choose(main)
  await click('生成预览','去笔记工作台核对')
  assert.equal(await input('处理要求').inputValue(),'核对 Docker 安装命令')
  await click('开始更新','选择依据','去资料研究')
  await input('研究问题').fill('如何核实安装步骤？')
  await input('粘贴正文').fill('练习版 2.1 的教程要求先检查权限，再按步骤安装。')
  await click('开始研究','回到笔记工作台','选择依据')
  await input('研究记录').selectOption({index:1})
  await input('选用 [S1]').check()
  await click('确认选段')
  await input('第 1 项核对结果').selectOption('change')
  await input('第 1 项替换为').fill('先检查权限，再按步骤安装。')
  await input('第 1 项依据 [S1]').check()
  await input('第 1 项版本或日期').fill('2.1')
  await input('第 1 项理由').fill('教程增加了权限检查。')
  await click('暂存调整')
  await page.getByRole('dialog',{name:'笔记工作台'}).getByRole('button',{name:'关闭',exact:true}).click()
  assert.equal(await input('共同更新目标').inputValue(),'核对 Docker 安装命令')
  assert.ok(await input('选择 '+main).isChecked())
  await click('生成预览','开始执行')
  assert.equal(get(main),'# 安装\n\n按步骤安装。\n')
  await click('确认执行')
  await page.getByText('已处理所有选中项，跳过的笔记保持原样。',{exact:true}).waitFor()
  assert.equal(get(main),'# 安装\n\n先检查权限，再按步骤安装。\n')
  assert.deepEqual(errors,[])
  console.log('知识库管理验收通过 · 整合四篇、确认前零写入、六处修复、两篇归档、重开恢复、导入暂停续做、目录去重、批量核查往返与确认写回。')
} catch(error) {
  if(page && process.argv.includes('--screenshots')){
    console.log((await page.locator('body').innerText()).slice(-670),errors)
    await capture('error')
  }
  throw error
} finally {
  await browser?.close()
  await service?.close()
  temp.remove()
}
