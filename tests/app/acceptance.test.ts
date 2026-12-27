import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startApp } from '../../apps/server/app.ts'
import { journey } from '../../apps/desktop/journey.mjs'
import { api, protocol } from '../../packages/contracts/index.ts'

test('the installed application fixture completes all nine entry points offline', async()=>{
  const temp=mkdtempDisposableSync(join(tmpdir(),'study-accept-'))
  const app=await startApp({dataDir:join(temp.path,'中文验收')})
  try {
    const headers={origin:app.origin,'content-type':'application/json','x-study-client':String(protocol)}
    const login=await fetch(app.origin+api+'/sessions',{method:'POST',headers,body:JSON.stringify({token:app.launch})})
    const cookie=login.headers.get('set-cookie')!.split(';')[0]
    const result=await journey(async(path:string,data?:object)=>{
      const res=await fetch(app.origin+api+path,{method:data?'POST':'GET',
        headers:{...headers,cookie,'idempotency-key':randomUUID()},body:JSON.stringify(data)})
      const record=await res.json()
      assert.ok(res.ok,path+' · '+record.code)
      return record
    })
    assert.deepEqual(result,['write','continue','organize','update','beautify','import','batch','merge','index'])
  } finally {
    await app.close()
    temp.remove()
  }
})
