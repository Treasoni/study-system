import { parentPort, workerData } from 'node:worker_threads'
import { extractText, getDocumentProxy } from 'unpdf'

// Always pass bytes. No URL, remote font service, rendering or embedded files.
async function parse(data: Uint8Array) {
  const doc = await getDocumentProxy(data, {
    useWorkerFetch: false, useWasm: false, disableFontFace: true, useSystemFonts: false,
    stopAtErrors: true, maxImageSize: 0, enableXfa: false, verbosity: 0
  })
  const pages: string[] = []
  const gaps: string[] = []
  try {
    let remaining = 1_000_000
    for (let n = 1; n <= doc.numPages; n++) {
      if (n > 100 || remaining <= 0) {
        gaps.push(`第 ${n} 至 ${doc.numPages} 页超过解析上限，请分段提供。`)
        break
      }
      try {
        const { text } = await extractText(doc, { pages: [n], mergePages: true })
        const content = text.replace(/\x00/g, '').trim()
        if (!content) gaps.push(`第 ${n} 页没有可提取的文字，请为扫描页补充文本。`)
        if (content.length > remaining) gaps.push(`第 ${n} 页内容过长，末尾未提取。`)
        pages.push(content.slice(0, remaining))
        remaining -= content.length
      } catch {
        gaps.push(`第 ${n} 页解析失败，请补充原文。`)
        pages.push('')
      }
    }
    return { pages, gaps, total: doc.numPages }
  } finally {
    await doc.loadingTask.destroy()
  }
}

try {
  parentPort!.postMessage(await parse(workerData))
} catch (error) {
  const protectedFile = error instanceof Error && error.name === 'PasswordException'
  parentPort!.postMessage({
    pages: [], total: 0, gaps: [protectedFile
      ? '文档受密码保护，请提供可读取的文件或粘贴正文。'
      : '无法解析 PDF，请检查文件是否完整或粘贴正文。']
  })
}
