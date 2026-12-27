import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { startApp } from '../server/app.ts'

const temp=mkdtempDisposableSync(join(tmpdir(),'单篇工作台-'))
const dir=join(temp.path,'课程笔记')
const file=join(dir,'安装与排错.md')
const first='在空目录中运行 \x60demo init\x60，完成初始化。'
const next='在空目录中运行 \x60demo setup\x60，完成初始化。'
const prepare='准备一个空目录，确认当前账号有写入权限。'
const personal='我第一次安装时遇到权限错误，改用自己的目录就解决了。'
const original=['#   安装与排错','',first,'',prepare,'',personal,'',
  '![安装界面](安装.png)','![[结果.png]]','','~~~sh','demo status','~~~','','提示：先检查当前版本。',''].join('\r\n')
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
const read=()=>readFileSync(file,'utf8')
const errors=[],calls=[]
const endpoint=createServer(async(req,res)=>{
  let data=''
  req.setEncoding('utf8')
  for await (const chunk of req) data+=chunk
  const input=JSON.parse(JSON.parse(data).messages[1].content)
  calls.push(input)
  const updates=input.blocks.map(({id})=>({id,status:'change',after:next,version:'2.1',
    sourceIds:['S1'],reason:'2.1 版安装说明将初始化命令改为 demo setup。'}))
  res.writeHead(200,{'Content-Type':'application/json'})
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({updates})},finish_reason:'stop'}],usage:{total_tokens:75}}))
})
let service,browser,page
const screenshot=async name=>{
  if (!process.argv.includes('--screenshots')) return
  mkdirSync('.tmp',{recursive:true})
  await page.screenshot({path:'.tmp/ai20-'+name+'.png',animations:'disabled'})
}
try {
  mkdirSync(dir)
  writeFileSync(file,original)
  for (const name of ['安装.png','结果.png']) writeFileSync(join(dir,name),png)
  endpoint.listen(0,'127.0.0.1')
  await once(endpoint,'listening')
  service=await startApp({dataDir:join(temp.path,'应用'),mounts:[dir]})
  browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'})
  page=await browser.newPage({viewport:{width:1320,height:880},locale:'zh-CN',serviceWorkers:'block'})
  page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    if (new URL(route.request().url()).origin===service.origin) return route.continue()
    errors.push('站外请求')
    return route.abort()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const input=name=>page.getByLabel(name,{exact:true})
  const diff=page.locator('.edit-diff')
  const width=async()=>assert.equal(await page.locator('dialog[open]').evaluateAll(
    dialogs=>dialogs.some(d=>d.scrollWidth>d.clientWidth+1)),false)
  await page.goto(service.origin+'/#'+service.launch)
  await button('连接已有目录').click()
  await input('允许在原目录创建和保存笔记').check()
  await button('连接知识库').click()
  await button('笔记工作台').click()
  await page.getByText(/这篇笔记还没有处理记录/).waitFor()
  await screenshot('home')
  await button('整理笔记').click()
  await button('开始整理').click()
  await button('上移第 3 段').click()
  await button('预览改动').click()
  await diff.waitFor()
  assert.equal(read(),original)
  assert.equal(await page.locator('.ed-asset').count(),2)
  await screenshot('organize')
  const [download]=await Promise.all([page.waitForEvent('download'),button('下载草稿').click()])
  const draft=readFileSync(await download.path(),'utf8')
  for (const text of [first,prepare,personal,'![[结果.png]]','demo status']) assert.ok(draft.includes(text))
  assert.notEqual(draft,original)
  await button('返回调整').click()
  await button('取消任务').click()
  await button('确认取消任务').click()
  await button('完成').click()
  assert.equal(read(),original)

  // Select the command line in the real CodeMirror editor. The CRLF bytes
  // before it must not shift the selected original by two characters.
  await button('分栏').click()
  await page.locator('.cm-line').filter({hasText:'demo init'}).click({clickCount:3})
  await button('笔记工作台').click()
  assert.equal(await button('所选内容').getAttribute('aria-pressed'),'true')
  await button('更新笔记').click()
  await input('处理要求').fill('只核实初始化命令。')
  await button('开始更新').click()
  await button('选择依据').click()
  await button('去资料研究').click()
  await input('研究问题').fill('2.1 版初始化命令')
  await input('粘贴正文').fill('2.1 版初始化命令为 demo setup。\n\n未勾选的课后问题。')
  await button('开始研究').click()
  await button('回到笔记工作台').click()
  await button('选择依据').click()
  await input('研究记录').selectOption({index:1})
  await input('选用 [S1]').check()
  await button('确认选段').click()

  // Manual checks work before configuring a model. The preview can be
  // inspected in either form without changing the note on disk.
  await input('第 1 项核对结果').selectOption('change')
  await input('第 1 项替换为').fill(next)
  await input('第 1 项依据 [S1]').check()
  await input('第 1 项版本或日期').fill('2.1')
  await input('第 1 项理由').fill('练习材料里的初始化子命令已变更。')
  await button('预览改动').click()
  await diff.waitFor()
  await button('阅读预览').click()
  await page.locator('.ed-preview .md-preview').getByText('demo setup',{exact:true}).waitFor()
  await button('查看原文').click()
  assert.match(await page.locator('.ed-preview pre').innerText(),/demo init/)
  assert.equal(read(),original)
  assert.equal(calls.length,0)
  await button('返回调整').click()

  await button('AI 建议').click()
  await input('生成模型').selectOption('local')
  await button('连接设置').click()
  await input('接口地址').fill('http://127.0.0.1:'+endpoint.address().port+'/v1/chat/completions')
  await input('模型名称').fill('edit-test')
  await button('保存连接').click()
  await button('返回改稿').click()
  assert.equal(await button('生成建议').isDisabled(),true)
  assert.equal(calls.length,0)
  await input('允许发送改稿材料').check()
  await button('生成建议').click()
  await page.getByText(/已生成建议/).first().waitFor()
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0].blocks.map(b=>b.text),[first])
  assert.equal(calls[0].evidence.length,1)
  assert.doesNotMatch(JSON.stringify(calls[0]),/课后问题|安装与排错|我第一次|demo status|\.png/)
  await button('预览改动').click()
  await diff.waitFor()
  assert.match(await diff.innerText(),/demo setup/)
  await page.locator('.ed-report summary').first().click()
  await screenshot('review')
  await button('备份并写回').click()
  assert.equal(read(),original)
  await button('确认写回').click()
  await button('恢复原稿').waitFor()
  assert.equal(read(),original.replace(first,next))
  await page.reload()
  await button('笔记工作台').click()
  await page.locator('.ed-record').filter({hasText:'更新笔记'}).first().click()
  await button('恢复原稿').click()
  await button('确认恢复').click()
  await page.getByText('已恢复原稿',{exact:true}).first().waitFor()
  assert.equal(read(),original)
  await button('完成').click()

  await page.setViewportSize({width:390,height:844})
  await button('收起侧栏').click()
  await button('笔记工作台').click()
  await button('美化笔记').click()
  await width()
  await button('开始美化').click()
  await button('预览改动').click()
  await diff.waitFor()
  await width()
  await screenshot('mobile')
  await button('备份并写回').click()
  const external=original+'外部新增批注。'
  writeFileSync(file,external)
  await button('确认写回').click()
  await button('重读原文').waitFor()
  assert.equal(read(),external)
  await button('另存副本').click()
  await page.getByLabel('副本名称').fill('排版副本')
  await button('确认另存').click()
  await page.locator('.crumb[title="排版副本.md"]').waitFor()
  const copy=readFileSync(join(dir,'排版副本.md'),'utf8')
  assert.ok(copy.startsWith('# 安装与排错'))
  assert.ok(copy.includes(personal) && copy.includes(first) && copy.includes('demo status'))
  assert.equal(read(),external)
  assert.equal(calls.length,1)
  for(const name of ['安装.png','结果.png']) assert.deepEqual(readFileSync(join(dir,name)),png)
  assert.deepEqual(errors,[])
  console.log('单篇工作台验收通过 · 调序、取消、选区更新、研究取证、手动核查、一次授权、下载、备份写回、重开恢复、窄屏冲突另存。')
} catch(error) {
  if (page && process.argv.includes('--screenshots')) {
    console.log((await page.locator('body').innerText()).slice(-890),errors)
    await screenshot('error')
  }
  throw error
} finally {
  await browser?.close()
  await service?.close()
  endpoint.close()
  temp.remove()
}
