import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ListChecks, LogOut, RefreshCw, Server, Smartphone, TabletSmartphone } from 'lucide-react'
import type { AppError } from '../../../packages/contracts/index.ts'
import type { DeviceSession, Handshake } from '../../../packages/contracts/session.ts'
import { problem, request, revoke } from './client.ts'
import { Brand, Dialog, Bookplate } from './Library.tsx'
import './server.css'

export function Login({done,locked=false}:{done:()=>void,locked?:boolean}) {
  const [device,setDevice]=useState(matchMedia('(max-width:760px)').matches?'我的手机':'我的电脑')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function login(form:HTMLFormElement) {
    if (busy) return
    const field=form.elements.namedItem('password') as HTMLInputElement
    setError('')
    setBusy(true)
    try {
      await request('/sessions',{password:field.value,device:device.trim()})
      done()
    } catch(e) {setError(problem(e));setBusy(false)}
    finally {field.value=''}
  }
  return <main className="owner-login">
    <div>
      <Brand/>
      <h1>{locked?'重新登录':'登录你的学习空间'}</h1>
      <p className="server-address"><Server/>{location.host}</p>
      <p className="help">{locked?'此设备已退出。重新登录可回到当前页面，未保存的修改仍在此窗口中。':'笔记和任务保存在这台服务器上。登录后，可以在不同设备上接着写。'}</p>
      <form onSubmit={e=>{e.preventDefault();void login(e.currentTarget)}}>
        <label>设备名称<input required maxLength={60} autoComplete="off" value={device}
          onChange={e=>setDevice(e.target.value)} placeholder="例如，书房电脑"/></label>
        <label>所有者密码<input required type="password" name="password" autoComplete="current-password" maxLength={256}/></label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy||!device.trim()}>{busy?'正在登录…':'登录'}<ArrowRight/></button>
      </form>
      <small>仅在信任的设备上登录。可在「设备」中退出。</small>
    </div>
    {!locked && <Bookplate/>}
  </main>
}

// Keep the editor mounted across session expiry, but never replay the interrupted write.
export function SessionLock() {
  const [reason,setReason]=useState<AppError>()
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    if (reason) {
      const lock=dialog.current!
      lock.showModal()
      return ()=>lock.close()
    }
    let active=true
    let pending=false
    const lock=(event:Event)=>setReason((event as CustomEvent<AppError>).detail)
    async function check() {
      if (document.hidden || pending) return
      pending=true
      try {
        const state=await request<Handshake>('/handshake')
        if (active && !state.authenticated) await request('/capabilities')
      } catch { /* 401 or instance changes dispatch study-locked. Offline work stays visible. */ }
      finally {pending=false}
    }
    const timer=window.setInterval(check,15000)
    window.addEventListener('study-locked',lock)
    window.addEventListener('focus',check)
    document.addEventListener('visibilitychange',check)
    return ()=>{
      active=false
      clearInterval(timer)
      window.removeEventListener('study-locked',lock)
      window.removeEventListener('focus',check)
      document.removeEventListener('visibilitychange',check)
    }
  },[reason])
  if (!reason) return null
  return <dialog ref={dialog} className="session-lock" aria-label="会话已停止" onCancel={e=>e.preventDefault()}>
    {reason.code==='SESSION'?<Login locked done={()=>setReason(undefined)}/>:
      <div><h2>已暂停连接</h2><p className="help">{reason.message} 当前窗口不会向新的服务提交操作。</p>
        <button className="outline" onClick={()=>location.reload()}>重新打开</button></div>}
  </dialog>
}

function Devices({close,logout}:{close:()=>void,logout:()=>void}) {
  const [list,setList]=useState<DeviceSession[]>()
  const [selected,setSelected]=useState<DeviceSession>()
  const [busy,setBusy]=useState(false)
  const [issue,setIssue]=useState('')
  async function refresh(target?:DeviceSession) {
    setBusy(true)
    setIssue('')
    try {
      if (target) {
        await revoke(target.current?'current':target.id)
        if (target.current) return logout()
        setSelected(undefined)
      }
      setList(await request<DeviceSession[]>('/sessions'))
    } catch(e) {setIssue(problem(e))}
    finally {setBusy(false)}
  }
  useEffect(()=>{void refresh()},[])
  return <Dialog title="已登录的设备" close={()=>!busy&&close()}>
    <p className="server-address"><Server/>{location.host}</p>
    {issue && <p role="alert">{issue}</p>}
    {selected?<><p className="help">确认退出「{selected.device}」？已提交的任务仍会在服务器上运行。{selected.current?'当前窗口未保存的更改将丢失。':'这台设备需要重新登录才能继续操作。'}</p>
      <footer><button disabled={busy} onClick={()=>setSelected(undefined)}>取消</button>
        <button className="primary" disabled={busy} onClick={()=>void refresh(selected)}>确认退出</button></footer></>:
      <><ul className="device-list">{list?.map(item=><li key={item.id}>
        <Smartphone/><div><strong>{item.device}</strong>{item.current && <span><Check/>当前</span>}
          <small>登录于 {new Date(item.createdAt).toLocaleString()}</small>
          <small>有效至 {new Date(item.expiresAt).toLocaleDateString()}</small>
        </div><button disabled={busy} className="outline" onClick={()=>setSelected(item)}
          aria-label={item.current?'退出当前设备':'退出 '+item.device}><LogOut/>退出</button>
      </li>)}</ul>
      <footer><button disabled={busy} onClick={()=>void refresh()}><RefreshCw/>刷新列表</button></footer></>}
  </Dialog>
}

export function ServerBar({progress,logout,disabled}:{disabled?:boolean,progress?:()=>void,logout:()=>void}) {
  const [show,setShow]=useState(false)
  return <>
    <div className="server-bar">
      <span title={location.host}><Server/>服务器 <b>{location.host}</b></span>
      {progress&&<button disabled={disabled} onClick={progress}><ListChecks/>进度与审阅</button>}
      <button disabled={disabled} onClick={()=>setShow(true)}><TabletSmartphone/>设备</button>
    </div>
    {show && <Devices close={()=>setShow(false)} logout={logout}/>}
  </>
}
