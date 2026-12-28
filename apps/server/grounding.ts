import type { Source } from '../../packages/contracts/research.ts'

// Conservative checks for explicit claims. A citation alone does not make a
// newly invented time, measurement or reversed comparison valid.
const digits='零一二三四五六七八九'
function numberKey(value:string) {
  if (/^-?\d/.test(value)) return value.replace(/^0+(?=\d)/,'').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'')
  const units:Record<string,number>={十:10,百:100,千:1000}
  let sum=0,part=0
  for (const c of value.replaceAll('两','二').replaceAll('〇','零')) {
    if (units[c]) {
      sum+=(part||1)*units[c]
      part=0
    } else part=part*10+digits.indexOf(c)
  }
  return String(sum+part)
}

function measurements(text:string) {
  const result=new Map<string,string>()
  // Keep a separator between adjacent figures ("08:00 08:15") while
  // tolerating spaces around colons and between a value and its unit.
  const normalized=text.normalize('NFKC')
    .replace(/(?<=[\d零〇一二两三四五六七八九十百千])\s+(?=[\d零〇一二两三四五六七八九十百千])/gu,'、')
    .replace(/\s+/g,'')
  for (const match of normalized.matchAll(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?!\d)/g)) {
    const [,hour,minute,second]=match
    result.set(Number(hour)+':'+minute+':'+(second??'00'),match[0])
  }
  for (const match of normalized.matchAll(/(?<![\d零〇一二两三四五六七八九十])(\d{1,2}|[零〇一二两三四五六七八九十]{1,3})[点时](\d{1,2}|[零〇一二两三四五六七八九十]{1,3})分(?!钟)/gu)) {
    const hour=numberKey(match[1]),minute=numberKey(match[2])
    result.set(hour+':'+minute.padStart(2,'0')+':00',match[0])
  }
  // Match whole quantities, never a substring of a longer number. Keep units
  // distinct and ignore chapter numbers, list markers and source IDs.
  const quantity=/(?<![\d.零〇一二两三四五六七八九十百千])(-?\d{1,12}(?:\.\d{1,8})?|[零〇一二两三四五六七八九十百千]{1,9})(分钟|小时|毫秒|秒钟?|天|摄氏度|°C|%|千米|公里|厘米|毫米|千克|公斤|毫升)/gu
  for (const match of normalized.matchAll(quantity)) {
    const unit=match[2].replace('秒钟','秒').replace('摄氏度','°C').replace('公斤','千克').replace('公里','千米')
    result.set(numberKey(match[1])+unit,match[0])
  }
  return result
}

// Extract the quantities that must be held constant, not the experiment's
// outcome. For instance "保持水温与容积相同" constrains each variable separately.
function controls(text:string) {
  const terms=new Set<string>()
  const add=(list:string)=>{
    for (const item of list.split(/[与和及、]/)) {
      const term=item.split('的').at(-1)!
      if (term.length>=2 && term.length<=12) terms.add(term)
    }
  }
  for (const [,items] of text.matchAll(/(?:保持|确保|保证|控制|维持)([\p{L}、]{2,32}?)(?:均|都|保持)?(?:相同|一致|不变)/gu)) add(items)
  for (const [,items] of text.matchAll(/([\p{L}、]{2,32}?)(?:不同|不一致|不相同)(?:时|就|则|，|、)*(?:不能|无法|不可|不得).{0,10}?(?:对照|比较|对比)/gu))
    add(items.replace(/^(?:如果|假如|当|若)/,''))
  return terms
}

function reversed(sentence:string,term:string) {
  // "比较两次的水温，如果不同，说明…" asserts a conclusion. "水温不同
  // 就不能比较" and "水温不同是否说明…" do not.
  let start=0
  while ((start=sentence.indexOf(term,start))!==-1) {
    start+=term.length
    const condition=sentence.slice(start).match(/^(?:[，,:、]|如果|若|两者|二者|有所|不再|出现|保持|变得|并|的|是|有){0,6}(?:不同|不相同|不一致|不一样|有差异)/)
    if (!condition) continue
    const claim=sentence.slice(start+condition[0].length)
    if (/^(?:[，,:]|的话|时|就|也|仍然|仍|这|那么|那|则|便|因此|所以|可以|能|可|直接|应该|应|进行){0,8}(?:说明|意味着|表明|证明|代表|推断|判断|推知|断定|确定|判定|得出|考虑|归因于|对比|比较|对照|做.{0,6}对照)/.test(claim)) return true
  }
  return false
}

// Some short experiments explicitly state both a tentative explanation and
// a restriction on comparison. A unique, plain-language sentence can be
// quoted verbatim. Never join fragments or choose between competing rules.
export function comparisonQuotes(text:string) {
  if (!controls(text).size) return
  const sentences=text.split(/(?<=[。！？\n])/).map(s=>s.trim())
  const unique=(pattern:RegExp)=>{
    const matches=sentences.filter(s=>pattern.test(s))
    if (matches.length===1 && /^[\p{L}\p{N} ，、；：。,.%°]{4,100}。$/u.test(matches[0])) return matches[0]
  }
  const restriction=unique(/(?:不同|不一致|不相同).{0,5}(?:不能|不可|不得|无法).{0,10}(?:比较|对照|对比)/)
  if (!restriction) return
  return {
    restriction,
    premise:unique(/(?:保持|确保|保证).{2,32}(?:相同|一致|不变)/),
    inference:unique(/^(?:若|当|如果|假如).+(?:应考虑|可能|或许)/)
  }
}

export function withFacts(source:Source) {
  return {...source,measurements:measurements(source.text),controls:controls(source.text)}
}
export type Evidence=ReturnType<typeof withFacts>

export function conflict(text:string,label:string,sources:Evidence[]) {
  const refs=sources.map(s=>'['+s.id+']').join('、')
  for (const [key,value] of measurements(text)) {
    if (!sources.some(s=>s.measurements.has(key)))
      return label+'中的「'+value+'」在 '+refs+' 中没有对应依据。请核对原文里的数值、单位和时刻。'
  }
  const sentences=text.normalize('NFKC').replace(/\s+/g,'').split(/[。！？!?；;]/)
  for (const s of sources) for (const term of s.controls) {
    if (sentences.some(sentence=>reversed(sentence,term)))
      return label+'与 ['+s.id+'] 的比较前提冲突。「'+term+'」不同时不能直接推断结果，请核对原文。'
  }
}
