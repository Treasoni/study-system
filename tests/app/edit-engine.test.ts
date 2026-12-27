import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze, applyPlan } from '../../apps/server/edit-engine.ts'
import { AppError } from '../../packages/contracts/index.ts'
import type { EditMode, EditPlan, EditUpdate } from '../../packages/contracts/editing.ts'
import type { Source } from '../../packages/contracts/research.ts'

const evidence:Source[]=[{
  id:'S2',kind:'material',title:'第 2 版说明',location:'第 2 行',version:'v2',checkedAt:1,
  text:'第 2 版改为使用 \x60lesson start\x60，检查已并入启动。'
}]
const full=(text:string)=>({from:0,to:text.length})
const planFor=(text:string,mode:EditMode)=>analyze(text,full(text),mode).plan
const apply=(text:string,mode:EditMode,plan=planFor(text,mode))=>applyPlan(text,full(text),mode,plan,evidence)
const rejected=(e:unknown)=>e instanceof AppError && e.statusCode===422
function change(item:EditUpdate,after:string):EditUpdate {
  return {...item,after,status:'change',reason:'新版本合并了步骤。',sourceIds:['S2'],version:'第 2 版',enabled:true}
}

const metadata='\uFEFF---\r\ncreated: 2020-01-01\r\nalias: 旧课\r\n---\r\n\r\n'
const installation='运行 \x60lesson check\x60 检查配置。'
const review='我第一次排错时忘了放入练习数据。'
const protectedBlocks=[
  '![图一](a.png) ![[图二.png|300]]',
  '参见 [[配置#安装|安装步骤]] 与 [补充说明](../extra.md)。',
  '\x60\x60\x60bash\r\n##   源代码\r\n-   内容\r\n\x60\x60\x60',
  '    -   缩进代码',
  '%%\r\n\r\n留给自己的问题。\r\n\r\n%%',
  '$$\r\nE=mc^2\r\n$$',
  '<!-- 这里需要再查 -->',
  '[手册]: https://example.org/docs',
  '原句 ^my-anchor'
].join('\r\n\r\n')
const original=metadata+'##   安装\r\n\r\n'+[review,installation,'准备好练习数据。',protectedBlocks].join('\r\n\r\n')+'\r\n'

test('the same lesson supports three independent plans without mutating protected material',()=>{
  const range=full(original)
  const organize=analyze(original,range,'organize')
  assert.match(organize.warnings.join(''),/可能已过时/)
  const moved=apply(original,'organize',organize.plan)
  assert.equal(moved,original.replace([review,installation,'准备好练习数据。'].join('\r\n\r\n'),
    ['准备好练习数据。',installation,review].join('\r\n\r\n')))
  assert.equal(apply(original,'beautify'),original.replace('##   安装','## 安装'))
  const updates=planFor(original,'update').updates!
  assert.deepEqual(updates.map(row=>row.before),[installation,'准备好练习数据。'])
  assert.equal(apply(original,'update',{updates}),original)
  const revised='运行 \x60lesson start\x60 时自动检查。'
  const changed=apply(original,'update',{updates:[change(updates[0],revised),updates[1]]})
  assert.equal(changed,original.replace(installation,revised))
})

test('staleness reminders distinguish current software from a current user or working directory',()=>{
  const text='确认当前账号可以写入当前目录。\n\n检查当前版本。'
  const report=analyze(text,{from:0,to:text.length},'organize')
  assert.match(report.warnings.join(''),/第 3 行涉及版本/)
  assert.doesNotMatch(report.warnings.join(''),/第 1/)
})

test('reorder is a permutation of complete movable blocks only, keeping all boundary characters',()=>{
  const text='序言\n\n小结。\n\n## 本节\n\n步骤。\n\n尾声。'
  const range={from:text.indexOf('小结'),to:text.indexOf('尾声')}
  const report=analyze(text,range,'organize')
  const [a,b]=report.plan.order!
  const locked=report.blocks.find(b=>b.locked)!.id
  assert.equal(applyPlan(text,range,'organize',{order:[b,a]},[]),'序言\n\n步骤。\n\n## 本节\n\n小结。\n\n尾声。')
  for (const order of [[a,a],[a],[b,locked],[-1,a],[b,a,a]]) {
    assert.throws(()=>applyPlan(text,range,'organize',{order},[]),rejected)
  }
  const partial={from:range.from+1,to:range.to-3}
  assert.deepEqual(analyze(text,partial,'organize').plan.order,[])
})

test('a sentence inside a paragraph may be updated without claiming its neighbors or changing CRLF',()=>{
  const phrase='第 1 版需要手动检查。'
  const text=metadata+'先准备。'+phrase+'🌱继续实验。\r\n再复盘。\r\n'
  const from=text.indexOf(phrase),range={from,to:from+phrase.length}
  const {blocks,plan}=analyze(text,range,'update')
  assert.equal(blocks[0].text,phrase)
  assert.equal(blocks[0].line,6)
  const update=change(plan.updates![0],'第 2 版自动检查。')
  assert.equal(applyPlan(text,range,'update',{updates:[update]},evidence),text.replace(phrase,update.after))
  const cut=text.indexOf('🌱')+1
  for (const position of [cut,text.indexOf('\r')+1,-1,1.5,Infinity]) {
    assert.throws(()=>analyze(text,{from:position,to:text.length},'update'),rejected)
    assert.throws(()=>analyze(text,{from:0,to:position},'update'),rejected)
  }
  assert.throws(()=>analyze('  ',{from:0,to:2},'update'),rejected)
})

test('updates require complete coverage and allow no unsupported claim or hidden replacement',()=>{
  const text='第 1 版需要手动检查。\n\n下一节介绍演示。'
  const [first,last]=planFor(text,'update').updates!
  const ok=change(first,'第 2 版自动检查。')
  const run=(row:EditUpdate)=>apply(text,'update',{updates:[row,last]})
  assert.equal(run({...ok,enabled:false}),text)
  assert.equal(run({...ok,status:'keep',after:first.before,enabled:false}),text)
  for (const patch of [
    {status:'uncertain'},{status:'keep',enabled:false},{sourceIds:[]},{sourceIds:['S1']},{sourceIds:['S2','S2']},
    {sourceIds:[123]},{reason:'\t'},{reason:'x'.repeat(1001)},{version:''},{version:'a'.repeat(161)},
    {id:last.id},{before:'替换错段落'},{after:''},{after:first.before},{enabled:'yes'},{action:'approve'}
  ]) assert.throws(()=>run({...ok,...patch} as EditUpdate),rejected)
  assert.throws(()=>apply(text,'update',{updates:[ok]}),rejected)
  assert.throws(()=>apply(text,'update',{updates:[ok,ok]}),rejected)
  assert.throws(()=>applyPlan(text,full(text),'update',{updates:[ok,last]},[]),rejected)
})

test('protected Markdown, personal notes and metadata stay outside the update plan',()=>{
  const text=metadata+protectedBlocks+'\r\n\r\n## 个人批注\r\n\r\n这次有遗漏。\r\n\r\n### 记录\r\n\r\n稍后再试。\r\n\r\n## 方法\r\n\r\n重新开始。'
  const {blocks,plan}=analyze(text,full(text),'update')
  assert.deepEqual(plan.updates?.map(u=>u.before),['重新开始。'])
  assert.equal(blocks.filter(b=>!b.locked).length,1)
  for (const token of ['created','遗漏','稍后','源代码','图二','练习数据','my-anchor','留给自己']) {
    const document=text+'\r\n\r\n'+review
    const from=document.indexOf(token)
    assert.ok(from>=0)
    assert.deepEqual(analyze(document,{from,to:from+token.length},'update').plan.updates,[])
  }
})

test('new Markdown structures and malformed selections cannot enter through update text',()=>{
  const text='旧说明。'
  const original=planFor(text,'update').updates![0]
  for (const after of ['## 新标题','\x60伪造\x60','[链接](https://example.org)','![[图.png]]','<i>内容</i>',
    '提示\n\n下一段','- 列表','> 引用','---','+++\n属性','![a](b)','正文 ^锚点','%% 注释','\u202e改向','    缩进']) {
    assert.throws(()=>apply(text,'update',{updates:[change(original,after)]}),rejected,after)
  }
  const edge='[链接](https://example.org) 后续'
  assert.deepEqual(analyze(edge,{from:edge.indexOf('后'),to:edge.length},'update').plan.updates,[])
})

test('only selected evidence may justify changing inline commands, even inside a clipped selection',()=>{
  const pos=installation.indexOf('check')
  const range={from:pos,to:pos+5}
  const item=analyze(installation,range,'update').plan.updates![0]
  function replace(after:string,sources=evidence) {
    return applyPlan(installation,range,'update',{updates:[change(item,after)]},sources)
  }
  assert.equal(replace('start'),installation.replace('check','start'))
  assert.throws(()=>replace('unverified'),rejected)
  assert.throws(()=>replace('start',[{...evidence[0],text:'只见到 start 这个词。'}]),rejected)
  const whole=planFor(installation,'update').updates![0]
  for (const after of ['运行命令。','运行 \x60lesson start 检查。','运行 \x60lesson start\x60 和 \x60lesson start\x60。'])
    assert.throws(()=>apply(installation,'update',{updates:[change(whole,after)]}),rejected)
})

test('beautification toggles are independent, preserve facts and are idempotent',()=>{
  const rows=['##    实验','-   检查温度 32 °C\r\n-   复核 5 次','|温度|次数|\r\n|:-|-:|\r\n|32 °C|5|',
    '>[!tip]  提醒\r\n> 温度 32 °C','注意：不要覆盖原文件。']
  const expected=['## 实验','- 检查温度 32 °C\r\n- 复核 5 次','| 温度 | 次数 |\r\n| :--- | ---: |\r\n| 32 °C | 5 |',
    '> [!tip] 提醒\r\n> 温度 32 °C','> [!warning]\r\n> 注意：不要覆盖原文件。']
  const document=(values:string[])=>metadata+[...values,protectedBlocks].join('\r\n\r\n')
  const text=document(rows)
  const edited=apply(text,'beautify')
  assert.equal(edited,document(expected))
  assert.equal(apply(edited,'beautify'),edited)
  const format={headings:false,lists:false,tables:false,callouts:false}
  assert.equal(apply(text,'beautify',{format}),text)
  for (const [i,key] of ['headings','lists','tables','callouts'].entries()) {
    const desired=rows.map((r,j)=>j===i || i===3&&j===4?expected[j]:r)
    assert.equal(apply(text,'beautify',{format:{...format,[key]:true}}),document(desired))
  }
})

test('formatting does not change list nesting when marker padding affects the next item',()=>{
  const list='-   先安装\r\n  - 再启动'
  const text='##   练习\r\n\r\n'+list
  const report=analyze(text,{from:0,to:text.length},'beautify')
  assert.equal(report.blocks[1].locked,'保留复杂列表层级')
  assert.equal(apply(text,'beautify',report.plan),'## 练习\r\n\r\n'+list)
})

test('plans reject unknown fields, missing toggles and mode confusion',()=>{
  const text='##   标题\n\n一行正文。'
  for (const plan of [null,{},[],{order:[]},{format:{lists:true}},{format:{lists:1}},
    {...planFor(text,'beautify'),updates:[]},{...planFor(text,'beautify'),write:true}]) {
    assert.throws(()=>apply(text,'beautify',plan as EditPlan),rejected)
  }
  assert.throws(()=>apply(text,'update',planFor(text,'organize')),rejected)
})

test('mixed paragraphs expose only complete claims before a personal experience',()=>{
  const story='我换到旧电脑后试过好几次。重启后才成功。'
  const revised='执行 \x60lesson start\x60 自动检查。'
  for (const gap of ['','  ','\r\n']) {
    const text=metadata+installation+gap+story
    const {blocks,plan}=analyze(text,full(text),'update')
    assert.deepEqual(blocks.filter(b=>!b.locked).map(b=>b.text),[installation])
    assert.equal(blocks.at(-1)?.text,story)
    assert.equal(blocks.at(-1)?.line,gap==='\r\n'?7:6)
    assert.equal(apply(text,'update',{updates:[change(plan.updates![0],revised)]}),metadata+revised+gap+story)
    const from=text.indexOf('重启')
    assert.deepEqual(analyze(text,{from,to:text.length},'update').plan.updates,[])
  }
  for (const text of [
    '运行 \x60check\x60 时我记录了结果。',
    '运行 \x60check?user=我\x60 检查。',
    '检查后查看 [手册](doc.md)。'+story,
    '检查后查看 ![[实测.png]]。'+story
  ]) assert.deepEqual(planFor(text,'update').updates,[])
})

test('manual corrections preserve mixed line endings after browser newline normalization',()=>{
  const text='第 1 版\r\n使用旧命令。\n请保持配置不变。\r\n'
  const current=planFor(text,'update').updates![0]
  const value=change(current,'第 2 版\n使用新命令。\n请保持配置不变。')
  assert.equal(apply(text,'update',{updates:[value]}),'第 2 版\r\n使用新命令。\n请保持配置不变。\r\n')
  assert.throws(()=>apply(text,'update',{updates:[{...value,after:'删除了换行。'}]}),rejected)
})

test('formatting keeps folded callouts and tables with code, wiki aliases and escaped pipes intact',()=>{
  const protectedTables=[
    '| 例子|说明 |\n|:-:|--|\n|\x60a|b\x60|值|',
    '|例子| 说明 |\n|:-:|--|\n|[[目标\\|别名]]|值|',
    '| 例子 | 说明|\n|:-:|--|\n|![图](a|b.png)|值|'
  ]
  for (const folded of ['-','+']) {
    const text=['>[!note]'+folded+'\n> 说明',...protectedTables].join('\n\n')
    assert.equal(apply(text,'beautify'),text.replace('>[','> ['))
  }
})

test('a general title does not hide all sections and pinned package versions need exact evidence',()=>{
  const text='# 我的学习笔记\n\n安装 \x60pip install demo==1.0\x60。'
  const row=planFor(text,'update').updates![0]
  assert.equal(row.before,'安装 \x60pip install demo==1.0\x60。')
  const command='pip install demo==2.1'
  const plan={updates:[change(row,'安装 \x60'+command+'\x60。')]}
  const run=(source:string)=>applyPlan(text,full(text),'update',plan,[{...evidence[0],text:source}])
  assert.throws(()=>run(command+'0'),rejected)
  assert.throws(()=>run(command+'.6'),rejected)
  assert.equal(run('请执行 '+command+'。'),text.replace('1.0','2.1'))
})
