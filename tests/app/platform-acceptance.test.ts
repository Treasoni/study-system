import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { startApp } from '../../apps/server/app.ts'
import { api, protocol, type Capabilities, type Entry, type Library, type Note } from '../../packages/contracts/index.ts'
import type { EditTask } from '../../packages/contracts/editing.ts'

const text = '#   第一次记录\r\n\r\n图例保留。\r\n\r\n![图例](图示.png)\r\n'
const image = Buffer.from([137,80,78,71,13,10,26,10,0,255])

async function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'Study 安装验收-'))
  const dataDir = join(temp.path,'工作区')
  const mount = join(temp.path,'中文 课程库')
  const file = join(mount,'课程.md')
  const attachment = join(mount,'图示.png')
  mkdirSync(mount)
  writeFileSync(file,text)
  writeFileSync(attachment,image)
  let server: Awaited<ReturnType<typeof startApp>> | undefined
  t.after(async () => {
    try { await server?.close() }
    finally { temp.remove() }
  })
  function verify(expected: string) {
    assert.deepEqual(readFileSync(file),Buffer.from(expected))
    assert.deepEqual(readFileSync(attachment),image)
    assert.equal(readdirSync(mount).length,2)
  }
  // Simulate the native picker's return value. This never changes OS permissions.
  let allowed = false
  async function open() {
    await server?.close()
    server = await startApp({dataDir,pickFolder:async()=>allowed ? mount : null})
    const {origin,launch} = server
    const headers = {origin,'x-study-client':String(protocol),'content-type':'application/json'}
    const login = await fetch(origin + api + '/sessions',{method:'POST',headers,body:JSON.stringify({token:launch})})
    assert.equal(login.status,200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    await login.json()
    return async function request<T>(path:string, body?:object, status=200): Promise<T> {
      const res = await fetch(origin+api+path,{
        headers:{...headers,cookie,'idempotency-key':randomUUID()},
        method:body ? 'POST' : 'GET',body:JSON.stringify(body)
      })
      const result = await res.json()
      assert.equal(res.status,status,path+' '+(result?.code??''))
      return result as T
    }
  }
  const request = await open()
  const instance = (await request<Capabilities>('/capabilities')).instance
  assert.equal(await request('/mounts/pick',{}),null)
  assert.deepEqual((await request<Capabilities>('/capabilities')).mounts,[])
  const config = {kind:'connected',name:'测试库',writable:true}
  await request('/libraries',{...config,mountId:randomUUID()},403)
  assert.deepEqual(await request('/libraries'),[])
  verify(text)
  allowed = true
  const grant = await request<{id:string}>('/mounts/pick',{})
  const library = await request<Library>('/libraries',{...config,mountId:grant.id},201)
  const list = await request<Entry[]>('/libraries/'+library.id+'/notes')
  const note = await request<Note>('/notes/'+list.find(item=>item.kind==='note')!.id)
  const draft = await request<EditTask>('/edits',{
    noteId:note.id,noteVersion:note.version,mode:'beautify',range:{from:0,to:text.length}
  },201)
  assert.notEqual(draft.draft,text)
  assert.equal(draft.assets.length,1)
  verify(text)
  return {mount,request,open,instance,verify,draft,path:'/edits/'+draft.id}
}

test('cancel picker, reselect a Chinese folder, reopen an edit and restore its exact original and attachment',async t=>{
  const {open,instance,verify,draft,path} = await fixture(t)
  const next = await open()
  assert.equal((await next<Capabilities>('/capabilities')).instance,instance)
  assert.deepEqual(await next(path),draft)
  const saved = await next<EditTask>(path+'/actions',{action:'save',confirm:true,version:draft.version})
  assert.ok(saved.receipt?.revisionId)
  verify(draft.draft)
  const again = await open()
  assert.deepEqual(await again(path),saved)
  const restored = await again<EditTask>(path+'/actions',{action:'restore',confirm:true,version:saved.version})
  assert.equal(restored.status,'restored')
  assert.equal(restored.receipt?.restoredVersion,draft.noteVersion)
  verify(text)
})

test('Windows file in use prevents replacement, preserves the draft and allows retry after release',
  {skip:process.platform!=='win32' && 'requires native Windows file sharing'},async t=>{
    const {mount,request,verify,draft,path,open} = await fixture(t)
    // Open for shared reading only. Another process may read and back up the
    // original but cannot replace or rename it while this handle is open.
    const command = [
      "$ErrorActionPreference='Stop'",
      "$file=Get-Item -LiteralPath '课程.md'",
      '$stream=[System.IO.File]::Open($file.FullName,[System.IO.FileMode]::Open,[System.IO.FileAccess]::Read,[System.IO.FileShare]::Read)',
      "try { [Console]::WriteLine('locked'); [Console]::ReadLine() | Out-Null } finally { $stream.Dispose() }"
    ].join(';')
    const handle = spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',command],{
      cwd:mount,windowsHide:true,timeout:20000
    })
    const exited = once(handle,'close')
    const write = {action:'save',confirm:true,version:draft.version}
    try {
      const [ready] = await Promise.race([once(handle.stdout,'data'),exited])
      assert.equal(String(ready).trim(),'locked')
      await request(path+'/actions',write,409)
      assert.equal(handle.exitCode,null)
      verify(text)
      assert.deepEqual(await request(path),draft)
    } finally {
      handle.stdin.end('\n')
      await exited
    }
    assert.equal(handle.exitCode,0)
    const next = await open()
    assert.deepEqual(await next(path),draft)
    assert.equal((await next<EditTask>(path+'/actions',write)).status,'saved')
    verify(draft.draft)
  })
