// A preference is a finite choice, never a user-supplied prompt or an authorization.
export const options = {
  opening: { example:'先举例', theory:'先讲原理', summary:'先给结论' },
  depth: { basic:'入门简明', standard:'循序渐进', advanced:'深入分析' },
  practice: { yes:'附一道练习', no:'不额外加练习' },
  style: { plain:'通俗易懂', concise:'短句精炼', formal:'严谨正式' },
  reviewMode: { auto:'自动复核', manual:'逐步确认' }
} as const
export type PreferenceKey = keyof typeof options
export type Choices = { [K in PreferenceKey]: keyof typeof options[K] }
export type Overrides = Partial<Choices>
export type Scope = 'library'|'instance'
export const preferenceKeys = Object.keys(options) as PreferenceKey[]
export const labels: Record<PreferenceKey,string> = {
  opening:'开头顺序', depth:'讲解深度', practice:'文末练习', style:'表达风格', reviewMode:'审阅方式'
}
export const defaults: Choices = {opening:'example',depth:'standard',practice:'yes',style:'plain',reviewMode:'auto'}
export const sourceLabels = { task:'仅本篇', library:'当前库', instance:'本机通用', default:'默认' }
export type PreferenceSource = {
  scope:Scope|'task'|'default',id?:string,version?:number,
  fallback?:{scope:'instance',id:string,version:number}
}
export type PreferenceSnapshot = {values:Choices,sources:Record<PreferenceKey,PreferenceSource>}
// A saved job pins rule versions. Retired rules are never loaded from an embedded copy.
export type PreferenceRefs = {
  sources:PreferenceSnapshot['sources'], overrides:Overrides, reviewMode:Choices['reviewMode']
}
export type Rule = {key:PreferenceKey,value:string,id:string,version:number,enabled:boolean,scope:Scope}
export type Suggestion = {key:PreferenceKey,value:string,id:string}
export type PreferenceInfo = {
  revision:string, effective:PreferenceSnapshot, rules:Rule[],
  learning:boolean, suggestions:Suggestion[], muted:PreferenceKey[], observations:number
}
export type PreferenceAction =
  | {action:'save',scope:Scope,choices:Overrides}
  | {action:'pause'|'enable'|'delete'|'move',id:string}
  | {action:'learn',enabled:boolean}
  | {action:'clear'|'unmute'}
  | {action:'accept',id:string,scope:Scope}
  | {action:'dismiss'|'mute',id:string}

export function optionLabel(key:PreferenceKey,value:string):string {
  return (options[key] as Record<string,string>)[value]
}

const legacyAliases:Record<string,[PreferenceKey,string]> = {
  'depth:入门':['depth','basic'], 'depth:简明':['depth','basic'], 'depth:深入':['depth','advanced'],
  'depth:deep':['depth','advanced'], 'depth:基础':['depth','basic'], 'depth:适中':['depth','standard'],
  'style:短句':['style','concise'], 'style:short':['style','concise'], 'style:简洁':['style','concise'],
  'style:正式':['style','formal'], 'style:通俗':['style','plain'], 'style:先举例':['opening','example'],
  'style:先给结论':['opening','summary'], 'style:先讲原理':['opening','theory']
}

// Parse on the device. Only explicitly selected, enumerated options may leave the preview.
export function legacyPreview(writing?:unknown,local?:unknown) {
  function object(data:unknown) {
    if (!data || typeof data!=='object' || Array.isArray(data)) throw Error('请选择有效的偏好配置文件。')
    return data as Record<string,unknown>
  }
  const first=writing===undefined ? {} : object(writing)
  const second=local===undefined ? {} : object(object(local).preferences)
  const choices:Overrides={}
  const fields:Partial<Record<PreferenceKey,'writing.json'|'study.local.json'>>={}
  let unsupported=0
  for (const [name,raw] of Object.entries({...first,...second})) {
    const key=name==='review_mode'?'reviewMode':name
    if (!Object.hasOwn(options,key) || typeof raw!=='string') { unsupported++;continue }
    const value=raw.trim()
    const match=Object.entries(options[key as PreferenceKey]).find(([code,label])=>code===value || label===value)
    const result=match ? [key as PreferenceKey,match[0]] as const : legacyAliases[key+':'+value]
    if (!result) { unsupported++;continue }
    const [field,option]=result
    Object.assign(choices,{[field]:option})
    fields[field]=Object.hasOwn(second,name)?'study.local.json':'writing.json'
  }
  return {choices,fields,unsupported}
}

// Section titles are ephemeral. Recognize only an explicit order of topics,
// never infer a person's ability, facts, review mode or permissions from prose.
export function examplePreview(sections:string[]) {
  const choices:Overrides={}
  const fields:Partial<Record<PreferenceKey,string>>={}
  const headings=sections.map(s=>s.trim().replace(/^(?:第[一二三四五六七八九十0-9]+[章节]|\d+[.、])\s*/u,''))
  if (headings.filter(Boolean).length>=2) {
    const example=/^(?:实例|案例|例子|举例|动手实验|实验|对照实验|实际案例|先做实验|先举例|动手实践|动手试一试)$/
    const theory=/^(?:原理|基本原理|理论|理论基础|概念|概念解释|原理说明|原理解析|原理讲解)$/
    if (example.test(headings[0]) && headings.slice(1).some(s=>theory.test(s))) {
      choices.opening='example'
      fields.opening='先有案例或实验章节，后面才解释原理'
    } else if (theory.test(headings[0]) && headings.slice(1).some(s=>example.test(s))) {
      choices.opening='theory'
      fields.opening='先有原理章节，后面才展示案例或实验'
    } else if (/^(?:结论|结论先行|要点速览|核心结论|先说结论)$/.test(headings[0])) {
      choices.opening='summary'
      fields.opening='第一节先列结论或要点'
    }
    const last=headings.filter(s=>!/^(?:参考资料|出处|参考文献|来源|引用)$/.test(s)).at(-1)
    if (last && /^(?:练习|练习题|课后练习|动手练习|自测|自测题|小测验|思考题)$/.test(last)) {
      choices.practice='yes'
      fields.practice='正文末尾有练习或自测章节'
    }
  }
  return {choices,fields,unsupported:0}
}
