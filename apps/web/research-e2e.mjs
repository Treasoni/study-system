import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { startApp } from '../server/app.ts'

const root = mkdtempSync(join(tmpdir(),'Study 资料研究-'))
const inbound = [], blocked = [], failures = []
const question = '如何估计两次高潮之间的时间？'
const passage = '潮位观测记录显示，相邻两次高潮之间相隔约 12 小时 25 分钟。'
const answer = '可以记录相邻两次高潮的时刻，计算时间差。本次观测的间隔约为 12 小时 25 分钟。[S1]'
const model = createServer(async(req,res)=>{
  let input = ''
  req.setEncoding('utf8')
  for await (const chunk of req) input+=chunk
  inbound.push({url:req.url,body:JSON.parse(input)})
  const content = inbound.length===1 ? '连接成功' : inbound.length===2 ? answer : '相隔约十二小时。'
  res.writeHead(200,{'content-type':'application/json'})
  res.end(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}],usage:{total_tokens:75}}))
})
let browser, service
try {
  model.listen(0,'127.0.0.1')
  await once(model,'listening')
  service = await startApp({dataDir:join(root,'data'),port:0})
  browser = await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'})
  const page = await browser.newPage({viewport:{width:1360,height:900},locale:'zh-CN',serviceWorkers:'block'})
  page.setDefaultTimeout(9000)
  page.on('pageerror',error=>failures.push(error.message))
  await page.route('**/*',route=>{
    const origin = new URL(route.request().url()).origin
    if (origin===service.origin) return route.continue()
    blocked.push(origin)
    return route.abort()
  })
  const button = name=>page.getByRole('button',{name,exact:true})
  const field = name=>page.getByLabel(name,{exact:true})
  const report = page.locator('.rs-report')
  const shot = async name=>{
    if (process.argv.includes('--screenshots')) await page.screenshot({path:'.tmp/ai18-'+name+'.png',animations:'disabled'})
  }
  await page.goto(service.origin+'/#'+service.launch)
  await button('新建知识库').click()
  await field('知识库名称').fill('海岸观察手册')
  await button('创建知识库').click()
  await button('资料研究').click()
  await field('研究问题').fill('这段讲义里有哪些观测数据？')
  await field('粘贴正文').fill(passage)
  await shot('form')
  await button('开始研究').click()
  await report.locator('.rs-state.completed').waitFor()
  await report.locator('details.rs-evidence summary').click()
  assert.equal(await report.locator('.rs-quote').textContent(),passage)
  assert.equal(inbound.length,0)
  await button('连接设置').click()
  await button('本地模型').click()
  await field('接口地址').fill('http://127.0.0.1:'+model.address().port+'/v1/chat/completions')
  await field('模型名称').fill('local-test')
  await button('保存连接').click()
  await button('测试生成').click()
  await page.getByText('已收到模型回复',{exact:false}).waitFor()
  assert.equal(inbound.length,1)
  assert.ok(!JSON.stringify(inbound).includes(passage))
  await button('新建研究').click()
  await field('研究问题').fill(question)
  await field('上传文件').setInputFiles({name:'潮位观测.md',mimeType:'text/markdown',buffer:Buffer.from(passage)})
  await field('汇总模型').selectOption('local')
  assert.ok(await button('开始研究').isDisabled())
  const permit = field('允许将问题和证据发送给模型')
  await permit.check()
  await button('开始研究').click()
  await report.getByText(answer,{exact:true}).waitFor()
  assert.equal(inbound.length,2)
  assert.equal(inbound[1].url,'/v1/chat/completions')
  assert.equal(inbound[1].body.model,'local-test')
  const {citationRule,...prompt} = JSON.parse(inbound[1].body.messages.at(-1).content)
  assert.match(citationRule,/\[S1\]/)
  assert.deepEqual(prompt,{question,evidence:[{id:'S1',text:passage}]})
  await report.locator('.rs-evidence summary').click()
  await shot('report')
  await page.reload()
  await button('资料研究').click()
  await button('研究记录').click()
  await page.locator('.rs-row').filter({hasText:question}).click()
  await report.getByText(answer,{exact:true}).waitFor()
  await page.setViewportSize({width:390,height:800})
  await shot('narrow')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await button('删除研究记录').click()
  await button('确认删除').click()
  await page.locator('.rs-row').first().waitFor()
  assert.equal(await page.locator('.rs-row').count(),1)
  assert.equal(inbound.length,2)
  await button('新建研究').click()
  await field('研究问题').fill(question)
  await field('粘贴正文').fill(passage)
  await field('汇总模型').selectOption('local')
  await permit.check()
  await button('开始研究').click()
  await report.locator('.rs-state.blocked').waitFor()
  await report.locator('.rs-evidence summary').click()
  await report.getByText('手动核对引用',{exact:true}).click()
  await field('核对后的回答').fill('这次记录的时间差为 12 小时 25 分钟。')
  await button('在末尾添加 [S1]').click()
  assert.ok(await button('保存核对结果').isDisabled())
  await field('我已对照原文核对回答和引用').check()
  await button('保存核对结果').click()
  await report.locator('.rs-state.completed').waitFor()
  await report.getByText('人工核对的回答',{exact:true}).waitFor()
  await report.getByText('这次记录的时间差为 12 小时 25 分钟。[S1]',{exact:true}).waitFor()
  assert.equal(inbound.length,3)
  assert.deepEqual(blocked,[])
  assert.deepEqual(failures,[])
  console.log('Research UI OK: local evidence, loopback model, consent, citations, history and deletion')
} catch (error) {
  if (!service) throw error
  throw Error(String(error.stack ?? error).replaceAll(service.launch,'[redacted]'))
} finally {
  await browser?.close()
  await service?.close()
  model.close()
  rmSync(root,{recursive:true,force:true})
}
