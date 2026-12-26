import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Connections, connectionSchema, type CredentialStore } from '../../apps/server/connections.ts'
import { openDatabase } from '../../apps/server/database.ts'
import { ResearchQueue } from '../../apps/server/research.ts'
import { services } from '../../apps/server/providers.ts'
import { Libraries } from '../../packages/storage/libraries.ts'

const custom = {kind:'custom',endpoint:'https://a.example/v1/chat/completions',model:'example'} as const

test('session-only keys are not serialized or reused at a new endpoint',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(connectionSchema)
  const profiles=new Connections(db,async()=>null)
  const key=randomUUID()
  const saved=await profiles.save({...custom,key})
  assert.equal(saved.keyStorage,'session')
  assert.equal(await profiles.key(saved),key)
  assert.ok(!JSON.stringify([profiles.list(),db.prepare('SELECT * FROM providers').all()]).includes(key))
  profiles.clearSession()
  assert.equal(profiles.list()[0].needsKey,true)
  assert.equal(profiles.list()[0].hasKey,false)
  await assert.rejects(profiles.key(saved),{code:'MISSING_KEY'})
  const replaced=await profiles.save({...custom,key:randomUUID()})
  assert.equal(replaced.configId,saved.configId)
  const other=await profiles.save({...custom,endpoint:'https://b.example/v1/chat/completions'})
  assert.equal(await profiles.key(other),'')
  assert.notEqual(other.configId,saved.configId)
  await assert.rejects(profiles.key(saved),{code:'PROVIDER_CHANGED'})
})

test('sealed credentials survive reopen and are bound to one provider and address',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(connectionSchema)
  const vault=new Map<string,string>()
  const store:CredentialStore=async(op,payload)=>{
    if (op==='open') return vault.get(payload) ?? null
    const id=randomUUID()
    vault.set(id,payload)
    return id
  }
  const key=randomUUID()
  const saved=await new Connections(db,store).save({...custom,key})
  assert.equal(saved.keyStorage,'system')
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM providers').all()).includes(key))
  const reopened=new Connections(db,store)
  assert.equal(await reopened.key(saved),key)
  const changing=reopened.key(saved)
  await reopened.save({...custom,model:'replacement'})
  await assert.rejects(changing,{code:'PROVIDER_CHANGED'})
  db.prepare('UPDATE providers SET endpoint=?').run('https://changed.example/api')
  await assert.rejects(reopened.key(reopened.config('custom')),{code:'MISSING_KEY'})
  const cleared=await reopened.save({...custom,clearKey:true})
  assert.equal(cleared.keyStorage,'none')
  assert.equal(db.prepare('SELECT sealed FROM providers').get()?.sealed,null)
})

test('note changes during generation require confirmation and refresh only note evidence',async t=>{
  const root=mkdtempSync(join(tmpdir(),'study-source-version-'))
  const {db,dataDir}=openDatabase(root)
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true})})
  const libraries=new Libraries(db,dataDir)
  const library=libraries.create('演示')
  const note=libraries.createNote(library.id,'海岸.md',undefined,'旧记录为十二小时。')
  const profiles=new Connections(db)
  const {configId}=await profiles.save({kind:'local',endpoint:'http://127.0.0.1:18321/v1/chat/completions',model:'test'})
  const prompts:string[]=[]
  const queue=new ResearchQueue(db,libraries,profiles,{...services, async generate(_config,_key,_system,prompt){
    prompts.push(prompt)
    if (prompts.length===1) libraries.save(note.id,note.version,'新记录为十三小时。')
    return {text:'以本次记录为准。[S2]',tokens:11}
  }})
  const {id}=queue.create({mode:'selected',goal:'潮汐周期',libraryId:library.id,allowWeb:false,
    scope:{kind:'notes',ids:[note.id]},materials:[{kind:'text',name:'课堂讲义',text:'记录间隔。'}],
    model:'local',modelConfigId:configId,shareWithModel:true,maxCalls:2,timeoutMs:3000},randomUUID())
  async function settled(){
    for(let i=0;i<100;i++){
      await setImmediate()
      const r=queue.get(id)
      if(r.status!=='running') return r
    }
    assert.fail('未收到研究结果')
  }
  const blocked=await settled()
  assert.equal(blocked.errorCode,'DOC_CHANGED')
  assert.equal(blocked.answer,undefined)
  assert.throws(()=>queue.action(id,{action:'resume',version:blocked.version},randomUUID()),{code:'DOC_CHANGED'})
  queue.action(id,{action:'resume',version:blocked.version,acceptChanges:true},randomUUID())
  const done=await settled()
  assert.equal(done.status,'completed')
  assert.deepEqual(done.usage,{calls:2,searches:0,fetches:0,tokens:22})
  assert.equal(done.sources.length,2)
  assert.deepEqual(done.sources[0],blocked.sources[0])
  assert.match(prompts[0],/旧记录/)
  assert.match(prompts[1],/新记录/)
  assert.doesNotMatch(prompts[1],/旧记录|海岸|课堂讲义/)
  assert.equal(libraries.read(note.id).text,'新记录为十三小时。')
  queue.remove(id,done.version)
  assert.throws(()=>queue.get(id),{code:'NO_RESEARCH'})
  queue.close()
})

test('same-name versions are distinguished and identical material never counts twice', async t=>{
  const root=mkdtempSync(join(tmpdir(),'study-versions-'))
  const {db,dataDir}=openDatabase(root)
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true})})
  const libraries=new Libraries(db,dataDir)
  const libraryId=libraries.create('课堂练习').id
  const note={kind:'text',name:'实验说明',text:'一组记录十分钟。'} as const
  const queue=new ResearchQueue(db,libraries,new Connections(db),services)
  const {id}=queue.create({libraryId,goal:'记录时间',mode:'selected',allowWeb:false,shareWithModel:false,
    maxCalls:1,timeoutMs:3000,materials:[note,note,{...note,text:'一组记录二十分钟。'}]},randomUUID())
  await setImmediate()
  const result=queue.get(id)
  assert.equal(result.status,'completed')
  assert.equal(result.usage.calls,0)
  assert.equal(result.sources.length,2)
  assert.notEqual(result.sources[0].version,result.sources[1].version)
  assert.match(result.gaps.join(' '),/版本/)
  assert.match(result.gaps.join(' '),/重复/)
  queue.close()
})
