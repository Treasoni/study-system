import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { startApp } from '../server/app.ts'

const dir=mkdtempDisposableSync(join(tmpdir(),'study-guide-'))
const screenshots=process.argv.includes('--screenshots')
const errors=[]
let browser,service,page
const button=name=>page.getByRole('button',{name,exact:true})
const guideButton=name=>page.locator('.guide').getByRole('button',{name,exact:true})
const field=name=>page.getByLabel(name,{exact:true})
const title='夜景摄影示例库'
const get=async path=>page.evaluate(path=>fetch('/api/v1'+path).then(r=>r.json()),path)
async function shot(name) {
  const overflow=await page.locator('html,dialog[open],.guide-body,.welcome,.sidebar').evaluateAll(nodes=>
    nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className||n.tagName))
  assert.deepEqual(overflow,[],name)
  if (screenshots) await page.screenshot({path:'.tmp/ai23-'+name+'.png',animations:'disabled'})
}
async function visit(width,height) {
  page=await browser.newPage({viewport:{width,height},locale:'zh-CN',serviceWorkers:'block'})
  page.setDefaultTimeout(7500)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if (url.origin!==service.origin || url.pathname.endsWith('/providers/test')) {
      errors.push('意外请求 '+url.pathname)
      return route.abort()
    }
    return route.continue()
  })
  await page.goto(service.origin+'/#'+service.launch)
}
try {
  service=await startApp({dataDir:join(dir.path,'本机'),services:{
    async generate(){assert.fail('offline example called a model')},
    async search(){assert.fail('offline example called search')},
    async page(){assert.fail('offline example called a webpage')}
  }})
  browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'})
  await visit(1320,854)
  await button('入门指南').waitFor()
  assert.equal(await page.locator('dialog[open]').count(),0)
  await shot('welcome')
  await button('入门指南').click()
  await button('设置模型').waitFor()
  await shot('guide')
  await button('设置模型').click()
  await button('本地模型').click()
  await field('接口地址').fill('http://127.0.0.1:11434/v1/chat/completions')
  await field('模型名称').fill('example')
  await button('保存连接').click()
  await page.getByText(/连接已保存/).waitFor()
  await button('返回入门指南').click()
  await guideButton('新建知识库').click()
  await field('知识库名称').fill(title)
  await button('创建知识库').click()
  await button('入门指南').click()

  // Simulate a lost response after a successful second note write.
  const requests=[]
  await page.route('**/api/v1/libraries/*/notes',async route=>{
    if (route.request().method()!=='POST') return route.continue()
    requests.push(route.request().headers()['idempotency-key'])
    if (requests.length!==2) return route.continue()
    assert.equal((await route.fetch()).status(),201)
    await route.abort()
  })
  await button('打开示例库').click()
  await page.getByText(/示例库尚未全部就绪/).waitFor()
  await button('重试').click()
  const preview=page.getByRole('article',{name:'笔记预览'})
  await preview.getByRole('heading',{name:'夜景为什么拍糊了？'}).waitFor()
  await button(title+' 2').waitFor()
  const libs=await get('/libraries')
  assert.equal(libs.length,2)
  assert.equal(libs[1].sample,true)
  const notes=id=>get('/libraries/'+id+'/notes')
  assert.deepEqual(await notes(libs[0].id),[])
  assert.equal((await notes(libs[1].id)).length,3)
  assert.equal(new Set(requests).size,3)
  assert.equal(requests[1],requests[3])
  const writes=requests.length
  await shot('sample')
  await preview.getByRole('link',{name:'02 街角观察表'}).click()
  await preview.getByRole('link',{name:'03 我的实验笔记'}).click()
  await preview.getByRole('heading',{name:'我的实验笔记'}).waitFor()
  await button('编辑').click()
  await field('Markdown 编辑器').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('新写的观察不能被示例覆盖')
  await button('保存').click()
  await page.getByText('已保存',{exact:true}).waitFor()
  await button('入门指南').click()
  await button('常见问题').click()
  await shot('help')
  await guideButton('刷新文件列表').click()
  await button('入门指南').click()
  await button('打开示例库').click()
  await page.locator('.desk .crumb[title="01 夜景为什么拍糊了.md"]').waitFor()
  await button('03 我的实验笔记').click()
  await button('阅读').click()
  await preview.getByText('新写的观察不能被示例覆盖').waitFor()
  assert.equal(requests.length,writes)
  const folder=join(dir.path,'本机','libraries',libs[1].id,'notes')
  renameSync(join(folder,'03 我的实验笔记.md'),join(folder,'改名后的实验.md'))
  renameSync(join(folder,'02 街角观察表.md'),join(dir.path,'移走的笔记.md'))
  await button('入门指南').click()
  await guideButton('打开示例库').click()
  await button('按现状打开').click()
  await button('改名后的实验').waitFor()
  assert.equal((await notes(libs[1].id)).length,2)
  assert.equal(requests.length,writes)
  await button('入门指南').click()
  await guideButton('打开示例库').click()
  await button('补充缺少的示例').click()
  await button('03 我的实验笔记').waitFor()
  assert.equal((await notes(libs[1].id)).length,4)
  assert.equal(readFileSync(join(folder,'改名后的实验.md'),'utf8'),'新写的观察不能被示例覆盖')
  await button('试写示例').click()
  await button('选取段落').click()
  await field('笔记标题').fill('第一次练习')
  await field('我的理解').fill('先比较路灯边缘。')
  await button('预览与保存').click()
  await button('保存为新笔记').click()
  await button('确认保存').click()
  await page.locator('.desk .crumb[title="第一次练习.md"]').waitFor()
  await page.reload()
  await preview.getByText(/先比较路灯边缘/).waitFor()
  assert.deepEqual(await notes(libs[0].id),[])
  assert.equal((await notes(libs[1].id)).length,5)
  await button('写笔记').click()
  await page.getByText(/保存在「我的笔记」/).waitFor()
  await page.close()
  await service.close()

  const ownerFile=join(dir.path,'owner')
  const password=randomUUID()
  writeFileSync(ownerFile,password,{mode:0o600})
  const external=join(dir.path,'外接目录')
  mkdirSync(external)
  service=await startApp({dataDir:join(dir.path,'服务器'),server:{origin:'http://127.0.0.1:0',ownerFile},
    sharedSearch:true,mounts:[external]})
  await visit(360,740)
  await field('所有者密码').fill(password)
  await button('登录').click()
  await button('入门指南').waitFor()
  await shot('mobile-welcome')
  await button('入门指南').click()
  await page.locator('.guide-location').getByText(/服务器/).waitFor()
  await shot('mobile-guide')
  // The deployment's managed search must never be selected as a writing model.
  await button('设置模型').click()
  await field('模型名称').waitFor()
  await button('返回入门指南').click()
  await button('常见问题').click()
  await page.getByText(/请先确认服务器仍挂载原目录/).waitFor()
  await button('关闭').click()
  const other=await browser.newContext()
  const post=async(path,data)=>{
    const response=await other.request.post(service.origin+'/api/v1'+path,{data,headers:{
      Origin:service.origin,'X-Study-Client':'1','Idempotency-Key':randomUUID()
    }})
    assert.ok(response.ok(),path)
    return response.json()
  }
  await post('/sessions',{password,device:'另一台电脑'})
  const mountId=(await get('/capabilities')).mounts[0].id
  const otherLibrary=await post('/libraries',{kind:'connected',name:title,mountId})
  await button('打开示例库').click()
  await page.getByRole('heading',{name:'夜景为什么拍糊了？'}).waitFor()
  await shot('mobile-sample')
  await button('打开侧栏').click()
  await button('入门指南').click()
  await button('常见问题').click()
  await shot('mobile-help')
  const sample=(await get('/libraries')).find(item=>item.sample)
  assert.equal(sample.name,title+' 2')
  await post('/libraries/'+otherLibrary.id+'/access',{access:'disconnect'})
  await other.close()
  await button('第一篇笔记').click()
  await guideButton('打开示例库').click()
  await page.locator('dialog[open]').waitFor({state:'detached'})
  assert.deepEqual(await get('/libraries'),[sample])
  assert.deepEqual(errors,[])
  console.log('首次使用验收通过 · 设置模型、示例库断线重试、同名个人库隔离、互链、保留修改、无模型试写、保存重开、服务器窄屏指引。')
} catch(e) {
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText()).slice(-750),errors)
    if (screenshots) await page.screenshot({path:'.tmp/ai23-guide-error.png'})
  }
  throw e
} finally {
  await browser?.close()
  await service?.close()
  dir.remove()
}
