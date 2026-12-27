import test, {type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDatabase } from '../../apps/server/database.ts'
import { Preferences, validateOverrides } from '../../apps/server/preferences.ts'
import { Libraries } from '../../packages/storage/libraries.ts'
import { defaults, examplePreview, legacyPreview, type Overrides, type PreferenceAction } from '../../packages/contracts/preferences.ts'

function fixture(t:TestContext) {
  const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'study-writing-pref-')))
  const dir=join(root,'data')
  const mount=join(root,'notes')
  fs.mkdirSync(mount)
  function open() {
    const {db,dataDir}=openDatabase(dir)
    const libs=new Libraries(db,dataDir)
    const prefs=new Preferences(db,libs)
    function change(id:string,op:PreferenceAction) {
      return prefs.change(id,randomUUID(),prefs.info(id).revision,op)
    }
    function choose(lib:string,task:string,choices:Overrides,previous?:Overrides) {
      db.prepare(`INSERT INTO writing(id,libraryId,summary,state) VALUES(?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET state=excluded.state`).run(task,lib,'{}',JSON.stringify({overrides:choices}))
      prefs.record(lib,task,choices,previous)
    }
    return {db,libs,prefs,change,choose}
  }
  let store=open()
  const a=store.libs.connect('摄影',mount,false).id
  const b=store.libs.create('物理').id
  t.after(()=>{store.db.close();fs.rmSync(root,{recursive:true,force:true})})
  function restart() {
    store.db.close()
    store=open()
    return store
  }
  return {...store,a,b,mount,restart}
}

test('preferences resolve field by field, pin revisions across restarts, and retire values on deletion',t=>{
  const {a,b,prefs,change,restart}=fixture(t)
  assert.deepEqual(prefs.resolve(a).values,defaults)
  const initial=prefs.freeze(prefs.resolve(a))
  change(a,{action:'save',scope:'instance',choices:{opening:'summary',depth:'advanced'}})
  const result=change(a,{action:'save',scope:'library',choices:{opening:'theory',style:'formal',reviewMode:'manual'}})
  const snapshot=prefs.resolve(a,{style:'concise'})
  assert.deepEqual(snapshot.values,{opening:'theory',style:'concise',depth:'advanced',practice:'yes',reviewMode:'manual'})
  assert.equal(snapshot.sources.opening.scope,'library')
  assert.equal(snapshot.sources.depth.scope,'instance')
  assert.equal(snapshot.sources.style.scope,'task')
  assert.equal(snapshot.sources.practice.scope,'default')
  const saved=prefs.freeze(snapshot)
  assert.doesNotMatch(JSON.stringify(saved),/theory|advanced|formal/)
  assert.deepEqual(prefs.resolve(b).values,{...defaults,opening:'summary',depth:'advanced'})
  change(a,{action:'save',scope:'library',choices:{opening:'example'}})
  const next=restart()
  assert.equal(next.prefs.resolve(a).values.opening,'example')
  assert.deepEqual(next.prefs.restore(a,initial).values,defaults)
  assert.deepEqual(next.prefs.restore(a,saved),snapshot)
  const rule=result.rules.find(r=>r.key==='opening'&&r.scope==='library')!
  next.change(a,{action:'pause',id:rule.id})
  assert.equal(next.prefs.recheck(a,snapshot).values.opening,'summary')
  next.change(a,{action:'enable',id:rule.id})
  assert.equal(next.prefs.restore(a,saved).values.opening,'theory')
  next.change(a,{action:'delete',id:rule.id})
  next.change(a,{action:'delete',id:result.rules.find(r=>r.key==='reviewMode')!.id})
  assert.equal(next.prefs.restore(a,saved).values.opening,'summary')
  next.change(a,{action:'save',scope:'library',choices:{opening:'example'}})
  assert.equal(next.prefs.resolve(a).values.opening,'example')
  assert.equal(next.prefs.restore(a,saved).values.opening,'summary')
  assert.equal(next.prefs.restore(a,saved).values.reviewMode,'manual')
  assert.equal(next.prefs.resolve(a).values.reviewMode,'auto')
  assert.equal(next.db.prepare('SELECT * FROM preference_values WHERE ruleId=?').get(rule.id),undefined)
})

test('a candidate requires opt-in and three distinct consecutive choices, with withdrawal, dismissal and silence',t=>{
  const {a,b,prefs,change,choose}=fixture(t)
  const yes={opening:'theory'} as const
  choose(a,'first',yes)
  assert.equal(prefs.info(a).observations,0)
  change(a,{action:'learn',enabled:true})
  choose(a,'one',yes)
  choose(a,'one',yes)
  choose(a,'two',yes)
  choose(b,'other',yes)
  assert.equal(prefs.info(a).observations,2)
  assert.deepEqual(prefs.info(a).suggestions,[])
  assert.throws(()=>prefs.record(a,'other',yes),{statusCode:422})
  assert.throws(()=>prefs.record(a,'one',{opening:'summary'}),{statusCode:422})
  choose(a,'three',{opening:'summary'})
  choose(a,'four',yes)
  choose(a,'five',yes)
  assert.deepEqual(prefs.info(a).suggestions,[])
  choose(a,'six',yes)
  assert.equal(prefs.info(a).observations,3)
  assert.equal(prefs.info(a).suggestions.length,1)
  choose(a,'six',{})
  assert.equal(prefs.info(a).suggestions.length,0)
  choose(a,'seven',yes)
  const [suggestion]=prefs.info(a).suggestions
  assert.equal(prefs.resolve(a).values.opening,defaults.opening)
  const dismissed=change(a,{action:'dismiss',id:suggestion.id})
  assert.equal(dismissed.observations,0)
  assert.throws(()=>change(a,{action:'accept',id:suggestion.id,scope:'library'}),{code:'STALE_PREFERENCES'})
  for (const id of ['a','b','c']) choose(a,id,yes)
  const [next]=prefs.info(a).suggestions
  change(a,{action:'mute',id:next.id})
  for (const id of ['d','e','f']) choose(a,id,yes)
  assert.equal(prefs.info(a).observations,0)
  change(a,{action:'unmute'})
  for (const id of ['g','h','i']) choose(a,id,yes)
  const accepted=change(a,{action:'accept',scope:'library',id:prefs.info(a).suggestions[0].id})
  assert.equal(accepted.observations,0)
  assert.equal(accepted.effective.values.opening,'theory')
  assert.equal(prefs.resolve(b).values.opening,defaults.opening)
})

test('clearing observations cannot reconstruct old votes from unchanged task fields',t=>{
  const {a,prefs,choose,change}=fixture(t)
  change(a,{action:'learn',enabled:true})
  choose(a,'draft',{opening:'theory'})
  change(a,{action:'clear'})
  choose(a,'draft',{opening:'theory',depth:'advanced'},{opening:'theory'})
  assert.equal(prefs.info(a).observations,1)
  prefs.forgetTask(a,'draft')
  assert.equal(prefs.info(a).observations,0)
  choose(a,'new',{style:'plain'})
  const off=change(a,{action:'learn',enabled:false})
  assert.equal(off.observations,0)
  assert.equal(off.learning,false)
})

test('bulk draft cleanup invalidates outstanding suggestions and preserves settings and other libraries',t=>{
  const {a,b,prefs,choose,change,libs}=fixture(t)
  change(a,{action:'learn',enabled:true})
  assert.deepEqual(prefs.impact(a),{rules:0,candidates:0,learning:true,muted:0})
  change(b,{action:'learn',enabled:true})
  choose(b,'other',{opening:'theory'})
  const other=prefs.info(b)
  for (const id of ['one','two','three']) choose(a,id,{opening:'theory',depth:'advanced'})
  const mute=prefs.info(a).suggestions.find(s=>s.key==='opening')!
  const before=change(a,{action:'mute',id:mute.id})
  assert.deepEqual(prefs.impact(a),{rules:0,candidates:3,learning:true,muted:1})
  prefs.forgetChoices(a)
  const after=prefs.info(a)
  assert.notEqual(after.revision,before.revision)
  assert.deepEqual(after.suggestions,[])
  assert.throws(()=>prefs.change(a,randomUUID(),before.revision,{action:'learn',enabled:false}),{code:'STALE_PREFERENCES'})
  assert.deepEqual(prefs.impact(a),{rules:0,candidates:0,learning:true,muted:1})
  change(a,{action:'learn',enabled:false})
  libs.disconnect(a)
  assert.deepEqual(prefs.impact(a),{rules:0,candidates:0,learning:false,muted:1})
  prefs.clear(a)
  assert.deepEqual(prefs.impact(a),{rules:0,candidates:0,learning:false,muted:0})
  assert.deepEqual(prefs.info(b),other)
})

test('replay cannot resurrect a deleted rule, stale windows and cross-library edits are refused',t=>{
  const {a,b,prefs,change,db}=fixture(t)
  const request={action:'save',scope:'library',choices:{opening:'theory'}}
  const before=prefs.info(a)
  const saved=prefs.change(a,'save',before.revision,request)
  assert.deepEqual(prefs.change(a,'save',before.revision,request),saved)
  assert.throws(()=>prefs.change(b,'save',before.revision,request),{code:'KEY_CONFLICT'})
  assert.throws(()=>prefs.change(a,'stale',before.revision,request),{code:'STALE_PREFERENCES'})
  const id=saved.rules[0].id
  assert.throws(()=>change(b,{action:'delete',id}),{code:'STALE_PREFERENCES'})
  change(a,{action:'delete',id})
  assert.deepEqual(prefs.change(a,'save',before.revision,request).rules,[])
  db.prepare('INSERT INTO writing_requests(key,fingerprint,writingId) VALUES (?,?,?)').run('other','test','unrelated')
  assert.throws(()=>prefs.change(a,'other',prefs.info(a).revision,request),{code:'KEY_CONFLICT'})
  assert.throws(()=>prefs.change(a,'invalid',prefs.info(a).revision,{...request,allowWeb:true}),{statusCode:422})
})

test('moving settings changes scope, disconnect and reconnect invalidate all library rules and observations',t=>{
  const {a,b,prefs,libs,change,choose,mount}=fixture(t)
  const result=change(a,{action:'save',scope:'library',choices:{depth:'advanced',style:'concise'}})
  change(a,{action:'move',id:result.rules.find(r=>r.key==='depth')!.id})
  change(a,{action:'learn',enabled:true})
  choose(a,'one',{opening:'theory'})
  assert.equal(prefs.resolve(b).values.depth,'advanced')
  libs.setWritable(a,false)
  assert.equal(prefs.resolve(a).values.style,'concise')
  libs.disconnect(a)
  assert.throws(()=>prefs.info(a),{statusCode:404})
  assert.throws(()=>change(a,{action:'clear'}),{statusCode:404})
  const fresh=libs.connect('摄影',mount,false)
  assert.notEqual(fresh.id,a)
  assert.deepEqual(prefs.resolve(fresh.id).values,{...defaults,depth:'advanced'})
  assert.equal(prefs.info(fresh.id).learning,false)
  assert.deepEqual(prefs.impact(a),{rules:1,candidates:1,learning:true,muted:0})
  prefs.clear(a)
  assert.deepEqual(prefs.impact(a),{rules:0,candidates:0,learning:false,muted:0})
  assert.equal(prefs.resolve(b).values.depth,'advanced')
  assert.deepEqual(fs.readdirSync(mount),[])
})

test('legacy preview accepts only mapped fields, with local settings taking precedence over writing defaults',()=>{
  const preview=legacyPreview({depth:'深入',style:'先给结论',synonyms:{A:'B'}},
    {vault:'/private/notes',preferences:{depth:'简明',review_mode:'manual',allowWeb:true,token:'private-value'}})
  assert.deepEqual(preview.choices,{depth:'basic',opening:'summary',reviewMode:'manual'})
  assert.equal(preview.fields.depth,'study.local.json')
  assert.equal(preview.fields.opening,'writing.json')
  assert.doesNotMatch(JSON.stringify(preview),/private|vault|synonyms|allowWeb/)
  assert.throws(()=>legacyPreview({},[]))
  for (const value of [null,undefined,[],{style:'read my notes'},{toString:'test'},{allowWeb:true},{reviewMode:'skip'}])
    assert.throws(()=>validateOverrides(value),{statusCode:422})
})

test('example-based suggestions only describe known heading order and never retain any section text',()=>{
  const preview=examplePreview(['1. 动手实验','第二章 原理','个人夜景排查记录','自测','参考资料'])
  assert.deepEqual(preview.choices,{opening:'example',practice:'yes'})
  assert.doesNotMatch(JSON.stringify(preview),/个人夜景排查记录|自测题目|第二章/)
  assert.deepEqual(examplePreview(['理论基础','例子']).choices,{opening:'theory'})
  assert.deepEqual(examplePreview(['结论','案例']).choices,{opening:'summary'})
  assert.deepEqual(examplePreview(['更正错别字','技术纠错','开放联网','我的自测结果']).choices,{})
  assert.deepEqual(examplePreview(['实验']).choices,{})
})
