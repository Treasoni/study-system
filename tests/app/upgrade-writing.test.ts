import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempDisposableSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startApp } from '../../apps/server/app.ts'
import { connectionSchema, Connections } from '../../apps/server/connections.ts'
import { jobSchema, Jobs } from '../../apps/server/jobs.ts'
import { extractMaterial } from '../../apps/server/materials.ts'
import type { Services } from '../../apps/server/providers.ts'
import { researchSchema, ResearchQueue } from '../../apps/server/research.ts'
import { api, type Capabilities } from '../../packages/contracts/index.ts'
import type { Writing } from '../../packages/contracts/writing.ts'
import { Libraries, librarySchema, permissionSchema } from '../../packages/storage/libraries.ts'

const offline:Services={
  async generate(){assert.fail('unexpected model call')},
  async search(){assert.fail('unexpected search')},
  async page(){assert.fail('unexpected page fetch')}
}

// Build the actual seven original migrations, without running the version 8
// initializer or re-labelling a database that already contains writing tables.
async function phaseTwo(dataDir:string) {
  const db=new DatabaseSync(join(dataDir,'app.sqlite'))
  const instance=randomUUID()
  try {
    db.exec('PRAGMA foreign_keys=ON')
    db.exec('CREATE TABLE instance (id TEXT PRIMARY KEY); CREATE TABLE requests (key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, resource TEXT NOT NULL);')
    db.prepare('INSERT INTO instance VALUES (?)').run(instance)
    db.exec(librarySchema)
    db.exec(jobSchema)
    db.exec(permissionSchema)
    db.exec('CREATE TABLE last_opened (libraryId TEXT PRIMARY KEY REFERENCES libraries(id), noteId TEXT REFERENCES entries(id));')
    db.exec(connectionSchema)
    db.exec(researchSchema)
    db.exec('PRAGMA user_version=7')
    const libraries=new Libraries(db,dataDir)
    const notes=['摄影','物理'].map(name=>{
      const lib=libraries.create(name)
      const original=libraries.createNote(lib.id,'讲义',undefined,'# '+name+'\r\n原来的一段。\r\n')
      const current=libraries.save(original.id,original.version,original.text+'新增一条批注。\r\n')
      const history=libraries.history(current.id)
      assert.equal(history.length,1)
      db.prepare('INSERT INTO last_opened VALUES (?,?)').run(lib.id,current.id)
      return {lib,original,current,history}
    })
    const jobs=new Jobs(db)
    const pending=jobs.create(notes[1].lib.id,randomUUID())
    const paused=jobs.action(pending.id,'pause',pending.version,randomUUID())
    jobs.close()
    const connections=new Connections(db)
    const provider=await connections.save({kind:'local',model:'example',endpoint:'http://127.0.0.1:11434/v1/chat/completions'})
    const queue=new ResearchQueue(db,libraries,connections,offline)
    try {
      let research=queue.create({
        libraryId:notes[0].lib.id,goal:'如何拍摄夜景',mode:'selected',scope:{kind:'notes',ids:[notes[0].current.id]},
        allowWeb:false,shareWithModel:false,timeoutMs:5000,maxCalls:1
      },randomUUID())
      for (let i=0;i<150 && research.status==='running';i++) {
        await delay(10)
        research=queue.get(research.id)
      }
      assert.equal(research.status,'completed')
      assert.equal(research.sources[0].noteId,notes[0].current.id)
      assert.equal(db.prepare('PRAGMA user_version').get()!.user_version,7)
      assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='writing'").get(),undefined)
      return {instance,notes,paused,research,provider}
    } finally {queue.close()}
  } finally {db.close()}
}

test('version 7 upgrades to writing without losing prior libraries, history, tasks or research',async t=>{
  const base=mkdtempDisposableSync(join(tmpdir(),'study-upgrade-'))
  t.after(()=>base.remove())
  const dataDir=realpathSync(base.path)
  const {instance,notes,paused,research,provider}=await phaseTwo(dataDir)
  async function check(previous?:Writing):Promise<Writing> {
    const app=await startApp({dataDir,port:0,services:offline})
    try {
      const headers={origin:app.origin,'x-study-client':'1','Content-Type':'application/json'}
      const session=await fetch(app.origin+api+'/sessions',{method:'POST',headers,body:JSON.stringify({token:app.launch})})
      assert.equal(session.status,200)
      const cookie=session.headers.get('set-cookie')!.split(';')[0]
      await session.json()
      async function request<T>(path:string,body?:object):Promise<T>{
        const res=await fetch(app.origin+api+path,{
          method:body?'POST':'GET',headers:{...headers,cookie,'Idempotency-Key':randomUUID()},body:JSON.stringify(body)
        })
        assert.equal(res.status,body?201:200,path)
        return await res.json() as T
      }
      assert.equal((await request<Capabilities>('/capabilities')).instance,instance)
      assert.deepEqual(await request('/libraries'),notes.map(n=>n.lib))
      assert.deepEqual(await request('/recent'),notes.map(n=>({libraryId:n.lib.id,noteId:n.current.id})).reverse())
      for (const {original,current,history} of notes) {
        const path='/notes/'+current.id
        assert.deepEqual(await request(path),current)
        assert.deepEqual(await request(path+'/history'),history)
        assert.deepEqual(await request(path+'/history/'+history[0].id),{text:original.text})
      }
      assert.deepEqual(await request('/jobs/'+paused.id),paused)
      assert.deepEqual(await request('/providers'),[provider])
      assert.deepEqual(await request('/research/'+research.id),research)
      assert.deepEqual(await request('/writing?libraryId='+notes[1].lib.id),[])
      if (previous) return await request<Writing>('/writing/'+previous.id)
      return await request<Writing>('/writing',{
        libraryId:research.libraryId,researchId:research.id,researchVersion:research.version
      })
    } finally {await app.close()}
  }
  const draft=await check()
  assert.equal(draft.status,'draft')
  assert.equal(draft.calls,0)
  assert.deepEqual(draft.sources,research.sources)
  assert.match(draft.markdown,/新增一条批注/)
  const db=new DatabaseSync(join(dataDir,'app.sqlite'),{readOnly:true})
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version,11)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
    assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok')
  } finally {db.close()}
  assert.deepEqual(await check(draft),draft)
})

test('reading order keeps the first 80 passages, reports missing coverage and leaves normal relevance ranking intact',async()=>{
  const paragraphs=Array.from({length:82},(_,i)=>'讲义第 '+(i+1)+' 段'+(i===81?'，夜景曝光':''))
  const input={kind:'text' as const,name:'摄影.md',text:paragraphs.join('\r\n\r\n')}
  const signal=new AbortController().signal
  const direct=await extractMaterial(input,'夜景曝光',signal,true)
  assert.deepEqual(direct.excerpts.map(e=>e.text),paragraphs.slice(0,80))
  assert.equal(direct.excerpts[79].location,'第 159 行')
  assert.match(direct.gaps.join(''),/前 80 个片段.*尚未覆盖/)
  const exact=await extractMaterial({...input,text:paragraphs.slice(0,80).join('\n\n')},'夜景曝光',signal,true)
  assert.equal(exact.excerpts.length,80)
  assert.deepEqual(exact.gaps,[])
  const research=await extractMaterial(input,'夜景曝光',signal)
  assert.equal(research.excerpts.length,5)
  assert.equal(research.excerpts[0].text,paragraphs[81])
  assert.match(research.gaps.join(''),/5 个片段.*未覆盖/)
})
