import { setTimeout as delay } from 'node:timers/promises'

// The demo worker receives only a checkpoint and delay. Never a path, note or credential.
const sample = [
  '# 海边的潮汐',
  '记录见 [[潮位表]]。',
  '```mermaid', 'flowchart LR', '  A[低潮] --> B[高潮]', '```',
  '```js', 'const hours = 6', '```',
  '![示意图](潮位.png)'
].join('\n')

export const checks = [
  { message: '已识别示例标题', pattern: /^# .+/m },
  { message: '已找到示例双链', pattern: /\[\[潮位表\]\]/ },
  { message: '已找到示例图表', pattern: /^```mermaid$/m },
  { message: '已找到示例代码块', pattern: /^```js$/m },
  { message: '已找到图片引用，示例检查完成', pattern: /!\[示意图\]\(潮位\.png\)/ }
]

if (import.meta.main) {
  const checkpoint = Number(process.argv[2])
  const stepMs = Number(process.argv[3])
  if (!process.send || !Number.isInteger(checkpoint) || checkpoint < 0 || checkpoint >= checks.length ||
      !Number.isSafeInteger(stepMs) || stepMs < 0) throw Error('需要由调度器启动示例检查。')
  process.once('disconnect', () => process.exit(0))
  for (let index = checkpoint; index < checks.length; index++) {
    await delay(stepMs)
    if (!checks[index].pattern.test(sample)) throw Error('示例内容校验失败。')
    process.send(index + 1)
  }
  // Stay connected until the scheduler commits the final message and disconnects.
  // Closing our end here can let exit overtake the last IPC message on Windows.
}
