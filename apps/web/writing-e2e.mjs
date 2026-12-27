import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { startApp } from '../server/app.ts'

const dir=mkdtempDisposableSync(join(tmpdir(),'study-writing-ui-'))
const prompts=[],errors=[]
const recovery=process.argv.includes('--recovery')
const sample='先固定手机，再对比招牌的边缘。'.repeat(23)+'[S2]'
function respond(input) {
    if (input==='请仅用中文回复“连接成功”。') return {text:'连接成功',tokens:2}
    const p=JSON.parse(input)
    prompts.push(p)
    const result=p.step==='outline'?{titles:['固定手机','观察边缘'],...(recovery?
      {sample:{'观察什么？':'招牌边缘。','怎样对照？':'固定手机。'},sourceId:'S2'}:{sample})}
      :p.step==='chapter'?{title:p.currentTitle,text:(recovery && p.currentTitle==='固定手机'?sample.slice(0,46):'')+p.currentTitle+'是本次实验的一步。[S2]'}
      :{summary:'对比固定手机后的照片。[S2]',quiz:[{question:'应观察什么？',answer:'招牌边缘。[S2]'}]}
    return {text:JSON.stringify(result),tokens:9}
}
// The real transport, consent, wire format and response parser run against a
// local deterministic Chat Completions endpoint. Never read a provider key.
const server=createServer(async(req,res)=>{
  let raw=''
  req.setEncoding('utf8')
  for await (const chunk of req) raw+=chunk
  const body=JSON.parse(raw)
  if (req.url!=='/v1/chat/completions' || body.model!=='writing-test' || body.stream) errors.push('错误的模型请求')
  const {text,tokens}=respond(body.messages[1].content)
  res.writeHead(200,{'content-type':'application/json'})
  res.end(JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}],usage:{total_tokens:tokens}}))
})
let browser,service,page
try {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  service=await startApp({dataDir:join(dir.path,'data')})
  browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'})
  page=await browser.newPage({viewport:{width:1320,height:850},serviceWorkers:'block',locale:'zh-CN'})
  page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    if (new URL(route.request().url()).origin===service.origin) return route.continue()
    errors.push('站外请求')
    return route.abort()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const input=name=>page.getByLabel(name,{exact:true})
  const shot=async name=>{
    if (process.argv.includes('--screenshots')) await page.screenshot({path:'.tmp/ai19-'+name+'.png',animations:'disabled'})
  }
  const width=async()=>{
    const overflow=await page.locator('dialog[open]').evaluateAll(nodes=>nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className))
    assert.deepEqual(overflow,[])
  }
  await page.goto(service.origin+'/#'+service.launch)
  await button('用我的讲义开始').waitFor()
  await shot('welcome')
  await button('用我的讲义开始').click()
  await input('讲义文件').setInputFiles({name:'课堂实验.md',mimeType:'text/markdown',
    buffer:Buffer.from('# 说明\n切勿外发这句话。\n\n固定手机，比较拍照前后招牌边缘。')})
  await button('选取段落').click()
  await page.locator('.wr-passage input').first().uncheck()
  await input('我的理解').fill('先拍两张做对照。')
  await input('笔记标题').fill('夜景观察')
  await button('预览与保存').click()
  const preview=page.locator('.wr-preview')
  await preview.getByText(/第 4 行/).waitFor()
  assert.doesNotMatch(await preview.innerText(),/切勿外发/)
  const [download]=await Promise.all([page.waitForEvent('download'),button('下载 Markdown').click()])
  const raw=readFileSync(await download.path(),'utf8')
  assert.match(raw,/先拍两张做对照/)
  assert.doesNotMatch(raw,/切勿外发/)
  await button('保存为新笔记').click()
  await button('确认保存').click()
  await page.locator('.desk .crumb').getByText('夜景观察').or(page.locator('.desk .crumb[title="夜景观察.md"]')).first().waitFor()
  assert.equal(prompts.length,0)
  await button('新建笔记').click()
  await input('笔记名称').fill('摄影目录')
  await button('创建笔记').click()
  await page.locator('.desk .crumb[title="摄影目录.md"]').waitFor()
  await page.reload()
  await page.getByRole('button',{name:/继续 · 夜景观察/}).click()
  assert.equal(await page.getByRole('textbox',{name:'我的理解'}).inputValue(),'先拍两张做对照。')
  await shot('draft')
  await button('用 AI 写作').click()
  await input('写作模型').selectOption('local')
  await button('配置 本地模型').click()
  await input('接口地址').fill('http://127.0.0.1:'+server.address().port+'/v1/chat/completions')
  await input('模型名称').fill('writing-test')
  await button('保存连接').click()
  await button('测试生成').click()
  await page.getByText(/已收到模型回复/).waitFor()
  await button('返回写作').click()
  await input('写作模型').selectOption('local')
  await input('审阅方式').selectOption('manual')
  await page.locator('.pref-inline details summary').first().click()
  await page.locator('.pref-inline .pref-preview summary').click()
  const opening=page.locator('.pref-inline .pref-preview p').first()
  assert.match(await opening.innerText(),/^站在同一个位置/)
  await input('开头顺序').selectOption('theory')
  await page.locator('.pref-inline .pref-preview p').first().getByText(/^拍照时/).waitFor()
  await page.locator('.pref-inline .pref-preview summary').click()
  await button('以后都这样').click()
  await button('记在这个库').click()
  await page.getByText(/已记在当前知识库/).waitFor()
  assert.equal(await button('开始写作').isDisabled(),true)
  await page.getByText(/所选原文较短。样稿需要/).waitFor()
  await input('允许发送写作材料').check()
  await shot('choices')
  await button('开始写作').click()
  await button('手动修改').click()
  const draft=page.getByRole('textbox',{name:'样稿'})
  assert.equal(await draft.inputValue(),recovery?'观察什么？ 招牌边缘。[S2]\n\n怎样对照？ 固定手机。[S2]':sample)
  await draft.fill('先解释原理。'+sample)
  await button('保存修正').click()
  await button('确认并继续').click()
  await page.getByText(/第 1 章等待核对/).waitFor()
  if (recovery) await page.getByText(/本章与样稿有较长的相同表述/).waitFor()
  await shot('review')
  await page.reload()
  await page.getByRole('button',{name:/继续 · 夜景观察/}).click()
  await button('确认并继续').click()
  await page.getByText(/第 2 章等待核对/).waitFor()
  await button('确认并继续').click()
  await button('确认成稿').click()
  await button('再练一次').click()
  await page.getByText('下次打开可继续练习').waitFor()
  assert.deepEqual(prompts.map(p=>p.step),['outline','chapter','chapter','review'])
  assert.equal(prompts[1].outline.sample,'先解释原理。'+sample)
  assert.ok(prompts.every(p=>p.preferences.opening==='theory' && p.evidence.length===1 && p.evidence[0].id==='S2'))
  assert.doesNotMatch(JSON.stringify(prompts),/切勿外发|课堂实验|我的笔记/)
  await page.setViewportSize({width:390,height:844})
  await width()
  await shot('mobile')
  await button('预览与保存').click()
  await input('笔记名称').fill('夜景成稿')
  await width()
  await button('保存为新笔记').click()
  await button('确认保存').click()
  await page.locator('.desk .crumb[title="夜景成稿.md"]').waitFor()
  await button('收录到目录').click()
  assert.ok(await input('选择 夜景成稿.md').isChecked())
  await input('目录页').selectOption({label:'摄影目录.md'})
  await button('生成预览').click()
  await page.getByText('待添加链接 · 1',{exact:true}).waitFor()
  await button('开始执行').click()
  await button('确认执行').click()
  await page.getByText('已处理所有选中项，跳过的笔记保持原样。',{exact:true}).waitFor()
  await button('完成').click()
  await page.locator('.workspace:not([inert])').waitFor()
  assert.equal(prompts.length,4)
  await page.reload()
  const article=page.getByRole('article',{name:'笔记预览'})
  await article.getByText(/招牌边缘/).first().waitFor()
  const text=await article.innerText()
  for (const snippet of ['第 4 行','固定手机','观察边缘','我的理解','自测']) assert.ok(text.includes(snippet))
  assert.doesNotMatch(text,/切勿外发/)
  assert.deepEqual(errors,[])
  console.log('写作验收通过 · 离线选段、下载、重开、个人写法、改样稿、逐章续写、复核自测、窄屏保存与单独收录到目录。模拟模型 4 次生成。')
} catch (error) {
  if (page && process.argv.includes('--screenshots')) {
    console.log((await page.locator('body').innerText()).slice(-950),errors)
    await page.screenshot({path:'.tmp/ai19-error.png'})
  }
  throw error
} finally {
  await browser?.close()
  await service?.close()
  server.close()
  dir.remove()
}
