import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { startApp } from '../server/app.ts'

const dir=mkdtempDisposableSync(join(tmpdir(),'study-remote-ui-'))
const password=randomUUID()
const ownerFile=join(dir.path,'owner')
writeFileSync(ownerFile,password,{mode:0o600})
const errors=[],calls=[]
const hold=Promise.withResolvers()
const issued=Promise.withResolvers()
const options={
  dataDir:join(dir.path,'data'),server:{origin:'http://127.0.0.1:0',ownerFile},
  services:{
    async generate(_config,_key,_system,prompt) {
      const input=JSON.parse(prompt)
      calls.push(input.step)
      if (input.step==='outline') {issued.resolve();await hold.promise}
      const content=input.step==='outline'?{titles:['固定手机','观察边缘'],sample:'先固定手机，再对比招牌的边缘。'.repeat(23)+'[S2]'}
        :{title:input.currentTitle,text:input.currentTitle+'是本次实验的一步。[S2]'}
      return {text:JSON.stringify(content),tokens:9}
    }
  }
}
let browser,service,page
const screenshots=process.argv.includes('--screenshots')
async function shot(name) {
  const overflow=await page.locator('html,dialog[open],.server-bar,.owner-login').evaluateAll(nodes=>
    nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className||n.tagName))
  assert.deepEqual(overflow,[],name)
  if (screenshots) await page.screenshot({path:'.tmp/ai22-'+name+'.png',animations:'disabled'})
}
const button=name=>page.getByRole('button',{name,exact:true})
const input=name=>page.getByLabel(name,{exact:true})
async function visit(context,device) {
  page=await context.newPage()
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(9000)
  await page.goto(service.origin)
  if (device) {
    await input('设备名称').fill(device)
    if (device==='随身手机') await shot('login')
    await input('所有者密码').fill(password)
    await button('登录').click()
  }
  await button('设备').waitFor()
  return page
}
async function review() {
  await button('进度与审阅').click()
  const row=page.locator('.activity-row').filter({hasText:'写作'}).first()
  await row.waitFor()
  await row.click()
  await button('确认并继续').waitFor()
}
try {
  service=await startApp(options)
  browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'})
  const mobile=await browser.newContext({viewport:{width:375,height:812},isMobile:true,hasTouch:true,locale:'zh-CN'})
  const computer=await browser.newContext({viewport:{width:1250,height:840},locale:'zh-CN'})
  for (const context of [mobile,computer]) await context.route('**/*',route=>
    new URL(route.request().url()).origin===service.origin?route.continue():route.abort())
  await visit(mobile,'随身手机')
  await button('用我的讲义开始').click()
  await input('或直接粘贴原文').fill('认识夜景照片。\n\n固定手机，比较拍照前后招牌边缘。')
  const seen=[]
  await page.route('**/api/v1/research',async route=>{
    seen.push(route.request().headers()['idempotency-key'])
    if (seen.length!==1) return route.continue()
    const response=await route.fetch()
    assert.equal(response.status(),202)
    await route.abort()
  })
  await button('选取段落').click()
  await page.getByText(/无法连接服务器/).waitFor()
  await button('选取段落').click()
  await input('笔记标题').waitFor()
  assert.ok(seen[0] && seen.length===2 && seen[0]===seen[1])
  await input('笔记标题').fill('夜景观察')
  await button('用 AI 写作').click()
  await input('写作模型').selectOption('local')
  await button('配置 本地模型').click()
  await input('接口地址').fill('http://127.0.0.1:11434/v1/chat/completions')
  await input('模型名称').fill('fixture')
  await button('保存连接').click()
  await page.getByText(/连接已保存/).waitFor()
  await button('返回写作').click()
  await input('写作模型').selectOption('local')
  await input('审阅方式').selectOption('manual')
  await input('允许发送写作材料').check()
  await button('开始写作').click()
  await Promise.race([issued.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('未开始生成')),8000).unref())])
  await page.close()
  const desktop=await visit(computer,'书房电脑')
  await button('进度与审阅').click()
  await page.locator('.activity-row').filter({hasText:'进行中'}).waitFor()
  hold.resolve()
  const waiting=page.locator('.activity-row').filter({hasText:'待审阅'})
  await waiting.waitFor()
  await shot('desktop-progress')
  await waiting.click()
  await button('确认并继续').waitFor()
  await button('确认并继续').click()
  await page.getByRole('status').filter({hasText:/第 1 章等待核对/}).waitFor()
  const port=Number(new URL(service.origin).port)
  await service.close()
  service=await startApp({...options,port})
  const phone=await visit(mobile)
  await button('进度与审阅').click()
  await button('待处理').click()
  await page.locator('.activity-row').filter({hasText:'待审阅'}).waitFor()
  await shot('progress')
  await page.locator('.activity-row').filter({hasText:'待审阅'}).click()
  await page.getByRole('status').filter({hasText:/第 1 章等待核对/}).waitFor()
  await button('确认并继续').waitFor()
  await shot('review')
  await button('确认并继续').click()
  await page.getByRole('status').filter({hasText:/第 2 章等待核对/}).waitFor()
  page=desktop
  await button('确认并继续').click()
  await page.getByText(/写作任务已变化/).waitFor()
  assert.deepEqual(calls,['outline','chapter','chapter'])
  await button('重新读取').click()
  await page.getByRole('status').filter({hasText:/第 2 章等待核对/}).waitFor()
  await page.reload()
  await page.locator('.desk').getByRole('button',{name:'新建笔记'}).click()
  await input('笔记名称').fill('随手记')
  await button('创建笔记').click()
  const editor=input('Markdown 编辑器')
  await editor.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('留在当前窗口的修改')
  const modified=page.getByRole('article',{name:'笔记预览'}).getByText('留在当前窗口的修改')
  await modified.waitFor()
  await button('进度与审阅').click()
  await page.locator('.activity-row').filter({hasText:'待审阅'}).click()
  await button('返回编辑').click()
  await button('关闭').click()
  await modified.waitFor()
  await button('设备').click()
  await button('退出 随身手机').waitFor()
  await shot('devices')
  await button('退出 随身手机').click()
  await button('确认退出').click()
  await button('退出 随身手机').waitFor({state:'detached'})
  await button('关闭').click()
  await modified.waitFor()
  page=phone
  await page.bringToFront()
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await input('所有者密码').waitFor()
  await page.keyboard.press('Escape')
  await shot('locked')
  await input('所有者密码').fill(password)
  await button('登录').click()
  await page.locator('.wr-dialog').getByText(/第 2 章等待核对/).waitFor()
  await page.reload()
  await review()
  await page.reload()
  await button('设备').click()
  await button('退出当前设备').click()
  await button('确认退出').click()
  await input('所有者密码').waitFor()
  await page.reload()
  await input('所有者密码').waitFor()
  assert.deepEqual(errors,[])
  console.log('多设备验收通过 · 手机提交后关页、电脑接续、服务重启、手机审阅、旧版本拦截、设备撤销与退出。使用隔离浏览器上下文和模拟模型。')
} catch(e) {
  if (page&&!page.isClosed()&&screenshots) {
    console.log((await page.locator('body').innerText()).slice(-600),errors)
    await page.screenshot({path:'.tmp/ai22-error.png'})
  }
  throw e
} finally {
  hold.resolve()
  await browser?.close()
  await service?.close()
  dir.remove()
}
