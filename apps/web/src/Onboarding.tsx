import { useEffect, useState } from 'react'
import { ArrowRight, BookOpenText, ChevronRight, CircleHelp, LibraryBig, Monitor, Plug, RefreshCw, Server } from 'lucide-react'
import { AppError, type Entry, type Library, type Note } from '../../../packages/contracts/index.ts'
import type { Provider } from '../../../packages/contracts/research.ts'
import { onServer, problem, request } from './client.ts'
import { Connections, models } from './Connections.tsx'
import { Dialog, type AddMode } from './Library.tsx'
import './onboarding.css'

const exampleName='夜景摄影示例库'
const lessons=[
  {name:'01 夜景为什么拍糊了',text:[
    '# 夜景为什么拍糊了？',
    '> 先看照片里不会动的东西。招牌和路人的模糊程度一样吗？',
    '## 做一次对照',
    '1. 看 [[02 街角观察表]]，比较手持和固定手机拍出的两张照片。\n2. 打开 [[03 我的实验笔记]]，点「编辑」，写下你判断的理由。\n3. 保存后切到「阅读」，再点文末的链接回来。',
    '## 把观察写成笔记',
    '点侧栏的「试写示例」，从讲义里选取两段，在「我的理解」里补上一句自己的观察，预览后另存。这个练习不需要模型。',
    '要写自己的内容时，点「写笔记」。个人讲义和这组练习分开保存。'
  ].join('\n\n')+'\n'},
  {name:'02 街角观察表',text:[
    '# 街角观察表',
    '同一盏路灯下，用同一台手机拍三张照片。下表是练习用的示例记录。',
    '| 尝试 | 拍摄条件 | 招牌边缘 | 人物轮廓 |\n| --- | --- | --- | --- |\n| 甲 | 手持，人物步行 | 有拖影 | 有拖影 |\n| 乙 | 手机固定，人物步行 | 清晰 | 有拖影 |\n| 丙 | 手机固定，人物站定 | 清晰 | 清晰 |',
    '甲和乙只改变了手机的支撑方式。乙和丙只改变了人物的动作。哪一组可以用来判断手机是否抖动？',
    '去 [[03 我的实验笔记]] 记下判断，或回到 [[01 夜景为什么拍糊了]]。'
  ].join('\n\n')+'\n'},
  {name:'03 我的实验笔记',text:[
    '# 我的实验笔记',
    '## 我注意到',
    '固定手机以后，招牌变清晰了，路人却仍有拖影。',
    '## 我的解释',
    '把这句话换成你自己的判断。可以从“比较乙和丙，我发现……”开始。',
    '## 下次再试',
    '如果拍摄对象换成经过的自行车，我还会看画面里的哪些静止物体？',
    '对照 [[02 街角观察表]] · 返回 [[01 夜景为什么拍糊了]]'
  ].join('\n\n')+'\n'}
]

// A name alone never grants permission to put examples in a personal library.
async function inspectExample() {
  const libs=await request<Library[]>('/libraries')
  // An external namesake may have been disconnected on another device.
  // Reuse the numbered sample even after the original name becomes available.
  const sampleName=new RegExp('^'+exampleName+'(?: [0-9]+)?$')
  let library=libs.find(item=>item.sample && item.kind==='managed' && sampleName.test(item.name))
  let name=exampleName
  let suffix=1
  while (!library && libs.some(item=>item.name===name)) name=exampleName+' '+(++suffix)
  const existing=!!library
  library ??= await request<Library>('/libraries',{name,kind:'managed',sample:true},undefined,'camera-v1-library-'+suffix)
  if (!library.sample || library.kind!=='managed') throw new AppError(409,'EXAMPLE_CONFLICT','请核对示例库后重试。')
  const entries=await request<Entry[]>('/libraries/'+library.id+'/notes')
  const notes=entries.filter(item=>item.kind==='note')
  const missing=lessons.filter(lesson=>!notes.some(note=>note.path===lesson.name+'.md'))
  const saved=notes.find(note=>note.path===lessons[0].name+'.md')??notes[0]
  const first=saved?await request<Note>('/notes/'+saved.id):undefined
  return {library,existing,missing,first,key:existing?crypto.randomUUID():'camera-v1-'+library.id}
}

type ExamplePlan=Awaited<ReturnType<typeof inspectExample>>

export function PrepareExample({done,close}:{done:(lib:Library,first?:Note)=>void,close:()=>void}) {
  const [attempt,setAttempt]=useState<{confirmed?:ExamplePlan}>({})
  const [choice,setChoice]=useState<ExamplePlan>()
  const [failure,setFailure]=useState<{message:string,plan?:ExamplePlan}>()
  useEffect(()=>{
    let active=true
    async function open() {
      let plan=attempt.confirmed
      try {
        if (!plan) {
          plan=await inspectExample()
          // A missing file in an existing library may have been renamed or
          // removed intentionally. Only add files the user explicitly chose.
          if (plan.existing && plan.missing.length) return setChoice(plan)
        }
        const {library,missing,key}=plan
        let first=plan.first
        for (const lesson of missing) {
          if (!active) return
          const note=await request<Note>('/libraries/'+library.id+'/notes',lesson,undefined,key+'-'+lessons.indexOf(lesson))
          if (lesson===lessons[0]) first=note
        }
        if (active) done(library,first)
      } catch(e) {if (active) setFailure({message:problem(e),plan})}
    }
    void open()
    return ()=>{active=false}
  },[attempt])
  function resume(confirmed?:ExamplePlan) {
    setFailure(undefined)
    setChoice(undefined)
    setAttempt({confirmed})
  }
  return <Dialog title="夜景摄影示例库" close={()=>{if(failure||choice)close()}}>
    {choice?<><p>「{choice.library.name}」中没有找到以下练习</p>
      <ul>{choice.missing.map(item=><li key={item.name}>{item.name}</li>)}</ul>
      <p className="help">文件可能已改名或移走。可以按现状打开，或按原名补充示例。已有文件会保留。</p>
      <footer><button className="outline" onClick={()=>resume(choice)}>补充缺少的示例</button>
        <button className="primary" onClick={()=>done(choice.library,choice.first)}>按现状打开</button></footer></>:
    failure?<><p role="alert">{failure.message}</p>
      <p className="help">示例库尚未全部就绪。重试时会检查已创建的笔记，保留你的修改。</p>
      <footer><button onClick={close}>返回</button>
        <button className="primary" onClick={()=>resume(failure.plan)}><RefreshCw/>重试</button></footer>
    </>:<p role="status">正在打开练习笔记…</p>}
  </Dialog>
}

function ModelSetup({close}:{close:()=>void}) {
  const [providers,setProviders]=useState<Provider[]>()
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    request<Provider[]>('/providers').then(result=>{if(active)setProviders(result)})
      .catch(e=>{if(active)setError(problem(e))})
    return ()=>{active=false}
  },[])
  return <Dialog className="rs-dialog" title="连接设置" close={close}>
    {providers?<Connections providers={providers} initial={models.find(kind=>providers.some(provider=>provider.kind===kind))??'openai'}
      onSaved={item=>setProviders(list=>[...(list??[]).filter(p=>p.kind!==item.kind),item])}/>:
      error?<p role="alert">{error}</p>:<p className="hint">正在读取已有连接…</p>}
    <footer><button onClick={close}>返回入门指南</button></footer>
  </Dialog>
}

type GuideProps={
  lib?:Library,close:()=>void,add:(mode:AddMode)=>void,example:()=>void,write:()=>void,
  records?:()=>void,refresh?:()=>void,access?:()=>void,history?:()=>void,troubleshoot?:boolean
}
export function Guide({lib,close,add,example,write,records,refresh,access,history,troubleshoot}:GuideProps) {
  const [help,setHelp]=useState(!!troubleshoot)
  const [settings,setSettings]=useState(false)
  const remote=onServer()
  const connect=()=>setSettings(true)
  const steps=[
    {title:'选一个保存位置',text:'新建独立知识库，或连接已有的 Markdown 目录。外接目录默认只读，先试读再决定是否允许写入。',
      action:()=>add('managed'),label:'新建知识库'},
    {title:'接入模型',optional:true,text:'摘录讲义可以跳过这一步。需要 AI 时，先保存模型名称和连接信息。调用前核对发送内容与费用，密钥只填在连接设置里。',
      action:connect,label:'设置模型'},
    {title:'提出一个具体问题',text:'例如“手机固定后，为什么路人还是模糊的？”添加讲义或粘贴原文，点「选取段落」，只保留需要的材料。',
      action:write,label:'开始写笔记'},
    {title:'改成自己的说法',text:'在「我的理解」补一句观察。用 AI 写作时，可选逐步确认，在样稿上点「手动修改」，保存修正后再继续。'},
    {title:'保存并重开',text:'从「预览与保存」选择「保存为新笔记」，核对名称后确认。重开时在侧栏点文件名，未写完的稿件从「写作记录」继续。',
      action:records,label:'写作记录'}
  ]
  const issues=[
    {title:'目录无法读取或保存',text: (remote?'请先确认服务器仍挂载原目录，检查卷的读写设置。':'在系统设置中检查文件夹访问权限。')+'关闭占用文件的其他应用，保留未保存的文字，再刷新文件列表。只读目录要先授权写入，也可以把草稿下载到别处。',
      action:refresh??(()=>add('connected')),label:refresh?'刷新文件列表':'连接已有目录'},
    {title:'模型连接失败或没有密钥',text:'核对模型名称、服务地址和账户额度。测试生成会请求模型，可能产生费用。没有可用模型时，仍可用讲义选段与批注完成笔记。'+(remote?'服务重启后请重新填写密钥。':''),
      action:connect,label:'检查连接'},
    {title:'上次的任务找不到了',text:'先核对所在知识库和设备。服务器与本机分别保存任务。写作草稿在「写作记录」，搜集过的材料在「资料研究」里。网络中断后先看已有记录，再决定是否重新提交。',
      action:records,label:'查看写作记录'},
    {title:'文件已变化或想撤销保存',text:'原文有新修改时，先把自己的草稿另存。普通编辑器保存前的原文可从「历史记录」载入，核对后再保存。整批归档请在「知识库管理」的处理记录中恢复。',
      action:history,label:'查看当前笔记历史'}
  ]
  return <Dialog title="入门指南" className="guide" close={close}>
    <div className="guide-location">{remote?<Server/>:<Monitor/>}
      <span>{remote?'服务器 · '+location.host:'本机工作区'}{lib?' · '+lib.name:''}</span>
    </div>
    <nav aria-label="指南内容">
      <button aria-pressed={!help} onClick={()=>setHelp(false)}><BookOpenText/>第一篇笔记</button>
      <button aria-pressed={help} onClick={()=>setHelp(true)}><CircleHelp/>常见问题</button>
    </nav>
    <div key={String(help)} className="guide-body">
      {help?<div className="guide-issues">
        {issues.map(({title,text,action,label},i)=><details key={title} open={i===0}>
          <summary>{title}<ChevronRight/></summary>
          <p>{text}</p>
          {action&&<button className="outline" onClick={action}>{label}</button>}
          {i===0&&access&&<button className="outline" onClick={access}>管理目录权限</button>}
        </details>)}
      </div>:<>
        <div className="guide-example">
          <LibraryBig/><div><b>先练习一下</b><p>三篇互相链接的夜景笔记，保存在{remote?'服务器':'本机'}的独立示例库。无需密钥。</p></div>
          <button className="primary" onClick={example}>打开示例库<ArrowRight/></button>
        </div>
        <ol>{steps.map(({title,optional,text,action,label},i)=><li key={title}>
          <span>{i+1}</span>
          <div><h3>{title}{optional&&<small>可跳过</small>}</h3><p>{text}</p></div>
          {action&&<button className="outline" onClick={action}>{optional&&<Plug/>}{label}</button>}
        </li>)}</ol>
      </>}
    </div>
    {settings&&<ModelSetup close={()=>setSettings(false)}/>}
  </Dialog>
}

export function StartupHelp({error}:{error:unknown}) {
  const code=error instanceof AppError?error.code:''
  if (code==='LAUNCH'||code==='SESSION') return <p className="help">请重新启动本机应用。使用浏览器时，从最新的临时入口进入，旧链接只能使用一次。</p>
  if (code==='INCOMPATIBLE'||code==='INSTANCE_CHANGED') return <p className="help">核对连接地址和应用版本。升级前备份工作区，确认版本兼容后重新打开。</p>
  return <p className="help">本机使用时请检查应用是否仍在运行。连接服务器时请核对网址、网络与证书。先恢复连接，再检查原任务的进度。</p>
}
