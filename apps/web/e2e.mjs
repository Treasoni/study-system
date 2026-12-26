import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { startApp } from '../server/app.ts'

const markdown = [
  '---', 'tags: [地理, 海岸]', '---', '# 潮汐观测', '',
  '核对 [[潮位表|观测记录]]。', '',
  '~~~mermaid', 'flowchart LR', '  A[低潮] --> B[高潮]', '~~~', '',
  '~~~js', 'const minutes = 745', '~~~', '',
  '![海岸照片](附件/海岸.png)', '', ''
].join('\r\n')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const root = mkdtempSync(join(tmpdir(), 'Study System 网页验收-'))
const west = join(root, '西岸')
const east = join(root, '东岸')
const filename = '01 潮汐.md'
const target = join(west, filename)
const picture = join(west, '附件', '海岸.png')
const other = '# 另一处观测点\n'
let browser, service

async function exercise(page) {
  page.setDefaultTimeout(12000)
  const button = name => page.getByRole('button', { name, exact: true })
  const preview = page.getByRole('article', { name: '笔记预览' })
  const editor = page.getByLabel('Markdown 编辑器', { exact: true })
  const dialog = page.getByRole('dialog')
  const text = () => readFileSync(target, 'utf8')
  async function save(expectedStatus = 200) {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/api/v1/notes/')),
      button('保存').click()
    ])
    assert.equal(response.status(), expectedStatus)
    if (expectedStatus === 200) await page.getByText('已保存', { exact: true }).waitFor()
  }
  async function append(line) {
    await editor.focus()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.insertText(line)
    await preview.getByText(line, { exact: true }).waitFor()
  }
  async function checkPreview() {
    await preview.getByRole('heading', { name: '潮汐观测' }).waitFor()
    await preview.getByRole('link', { name: '观测记录' }).waitFor()
    await preview.getByText('const minutes = 745', { exact: true }).waitFor()
    for (const name of ['海岸照片', 'Mermaid 图表']) {
      const image = preview.getByRole('img', { name })
      await image.scrollIntoViewIfNeeded()
      await image.evaluate(element => element.decode())
      assert.ok(await image.evaluate(element => element.naturalWidth > 0))
    }
  }

  await page.goto(service.origin + '/#' + service.launch)
  await button('连接已有目录').click()
  assert.equal(page.url(), service.origin + '/')
  const writable = page.getByLabel('允许在原目录创建和保存笔记')
  assert.equal(await writable.isChecked(), false)
  await writable.check()
  await button('连接知识库').click()
  await button('分栏').click()
  await checkPreview()
  assert.equal(await page.getByText('.obsidian', { exact: true }).count(), 0)

  const edit = '两次观测相距 745 分钟。'
  await append(edit)
  await save()
  assert.equal(text(), markdown + edit)
  await page.reload()
  await preview.getByText(edit, { exact: true }).waitFor()
  await preview.getByRole('link', { name: '观测记录' }).click()
  await preview.getByRole('heading', { name: '记录表格' }).waitFor()
  await button('01 潮汐').click()
  await preview.getByText(edit, { exact: true }).waitFor()
  await checkPreview()

  await button('历史记录').click()
  await button('载入此版本').click()
  await dialog.waitFor({ state: 'hidden' })
  await preview.getByText(edit, { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(text(), markdown + edit, '只载入历史时不能覆盖原稿')
  await save()
  assert.equal(text(), markdown)

  await button('任务列表').click()
  await button('运行示例检查').click()
  await dialog.getByText('已完成', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '关闭' }).click()
  assert.equal(text(), markdown)

  const draft = '需要保留的本机草稿。'
  const external = markdown + '来自外部编辑器的批注。'
  await append(draft)
  writeFileSync(target, external)
  await save(412)
  await page.getByText(/原文已变化/).first().waitFor()
  assert.equal(text(), external)
  await button('另存为新笔记').click()
  await page.getByLabel('笔记名称').fill('观测副本')
  await button('创建笔记').click()
  await button('观测副本').waitFor()
  assert.equal(readFileSync(join(west, '观测副本.md'), 'utf8'), markdown + draft)

  await button('西岸').click()
  await button('连接已有目录').click()
  await page.getByLabel('已授权目录').selectOption({ label: '东岸' })
  assert.equal(await writable.isChecked(), false)
  await button('连接知识库').click()
  await preview.getByRole('heading', { name: '另一处观测点' }).waitFor()
  assert.equal(await button('保存').count(), 0)
  await button('任务列表').click()
  await dialog.getByText('这个知识库还没有任务', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '关闭' }).click()
  await button('管理目录权限').click()
  await button('允许编辑原目录').click()
  await button('保存').waitFor()
  await append('未保存的内容')
  await button('东岸').click()
  await button('西岸').click()
  await button('返回编辑').click()
  await preview.getByText('未保存的内容', {exact:true}).waitFor()
  await button('东岸').click()
  await button('西岸').click()
  await button('放弃修改并继续').click()
  await preview.getByText(draft, { exact: true }).waitFor()
  await button('01 潮汐').click()
  await preview.getByText('来自外部编辑器的批注。', { exact: true }).waitFor()
  assert.equal(text(), external)
  assert.equal(readFileSync(join(east, filename), 'utf8'), other)
  assert.deepEqual(readFileSync(picture), png)
  await button('西岸').click()
  await button('东岸').click()
  await button('管理目录权限').click()
  await button('断开连接').click()
  await button('确认断开').click()
  await button('西岸').waitFor()
  await page.reload()
  await preview.getByText('来自外部编辑器的批注。', {exact:true}).waitFor()
  assert.equal(readFileSync(join(east, filename), 'utf8'), other)
  await button('西岸').click()
  await button('新建知识库').click()
  await page.getByLabel('知识库名称').fill('自建库')
  await page.getByRole('checkbox').check()
  await button('创建知识库').click()
  await preview.getByRole('heading', { name:'海边的潮汐' }).waitFor()
  await page.setViewportSize({width:390, height:790})
  await page.reload()
  await preview.getByRole('img', {name:'Mermaid 图表'}).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth), 390)
  await button('打开侧栏').click()
  await button('新建笔记').click()
  await page.getByLabel('笔记名称').fill('观测计划')
  await button('创建笔记').click()
  await editor.waitFor()
  await button('阅读').click()
  await preview.getByRole('heading',{name:'观测计划'}).waitFor()
}

try {
  mkdirSync(join(west, '附件'), { recursive: true })
  mkdirSync(join(west, '.obsidian'))
  mkdirSync(east)
  writeFileSync(target, markdown)
  writeFileSync(picture, png)
  writeFileSync(join(west, '潮位表.md'), '# 记录表格\n')
  writeFileSync(join(east, filename), other)
  service = await startApp({ dataDir: join(root, 'data'), mounts: [west, east], port: 0, stepMs: 130 })
  browser = await chromium.launch({ channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome' })
  const context = await browser.newContext({
    viewport: { width: 1380, height: 880 }, locale: 'zh-CN', serviceWorkers: 'block', acceptDownloads: false
  })
  const blocked = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === service.origin) return route.continue()
    blocked.push(url.origin)
    return route.abort()
  })
  const page = await context.newPage()
  const failures = []
  page.on('pageerror', error => failures.push(error.message))
  await exercise(page)
  assert.deepEqual(failures, [])
  assert.deepEqual(blocked, [])
  console.log('Browser OK: Markdown, Mermaid, links, image, history, tasks, conflict copy and library isolation')
} catch (error) {
  // Playwright navigation errors can include a fragment containing the launch token.
  if (!service) throw error
  throw Error(String(error.stack ?? error).replaceAll(service.launch, '[redacted]'))
} finally {
  await browser?.close()
  await service?.close()
  rmSync(root, { recursive: true, force: true })
}
