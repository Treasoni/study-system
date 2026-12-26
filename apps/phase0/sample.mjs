// A single public exercise adapted from examples/learning/editing. No vault discovery.
export const claim = '把两段速度相加再除以 2，全程的平均速度是每小时 15 千米。'
export const note = [
  '# 骑车去图书馆的平均速度',
  '我骑车去图书馆，沿直线同向骑了两段，每段 6 千米。前半段每小时 12 千米，后半段每小时 18 千米。',
  '![骑行路线](路线.svg)',
  '## 我的计算',
  claim,
  '## 课后想一想',
  '如果两段各骑 30 分钟，结果会一样吗？\n'
].join('\n\n')

export const quote = '全程 12 千米，共用 50 分钟，也就是 5/6 小时。用 12 除以 5/6，得到每小时 14.4 千米。'
export const source = {
  title: '怎样理解平均速度',
  section: '骑车练习',
  text: '沿直线同向骑行，两段各 6 千米。前半段每小时 12 千米，骑了 30 分钟。后半段每小时 18 千米，骑了 20 分钟。' +
    quote + '骑得慢的那一段多花了 10 分钟，所以它对全程平均速度的影响更大。'
}
