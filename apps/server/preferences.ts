import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { api, AppError } from '../../packages/contracts/index.ts'
import { defaults, options, preferenceKeys } from '../../packages/contracts/preferences.ts'
import type {
  Choices, Overrides, PreferenceAction, PreferenceInfo, PreferenceKey, PreferenceRefs,
  PreferenceSnapshot, PreferenceSource, Rule, Scope, Suggestion
} from '../../packages/contracts/preferences.ts'
import type { Libraries } from '../../packages/storage/libraries.ts'
import { body, field, hash, invalid } from './access.ts'

// Each instance owns a separate app.sqlite. The empty owner denotes that instance.
// Pin rule versions in tasks, but delete their values together with the rule.
export const preferenceSchema = `
  CREATE TABLE preference_state (
    owner TEXT PRIMARY KEY, revision TEXT NOT NULL, learning INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE preference_rules (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
    version INTEGER NOT NULL, enabled INTEGER NOT NULL, UNIQUE(owner,name)
  ) STRICT;
  CREATE TABLE preference_values (
    ruleId TEXT REFERENCES preference_rules(id) ON DELETE CASCADE, version INTEGER NOT NULL,
    value TEXT NOT NULL, PRIMARY KEY(ruleId,version)
  ) STRICT;
  CREATE TABLE preference_choices (
    seq INTEGER PRIMARY KEY, libraryId TEXT NOT NULL REFERENCES libraries(id),
    taskId TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL,
    UNIQUE(libraryId,name,taskId)
  ) STRICT;
  CREATE INDEX preference_recent ON preference_choices(libraryId,name,seq DESC);
  CREATE TABLE preference_muted (
    libraryId TEXT REFERENCES libraries(id), name TEXT, PRIMARY KEY(libraryId,name)
  ) STRICT;
  CREATE TABLE preference_requests (key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL) STRICT;
`

export function validateOverrides(value:unknown):Overrides {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw invalid()
  for (const [key,choice] of Object.entries(value)) {
    if (!Object.hasOwn(options,key) || typeof choice!=='string' || !Object.hasOwn(options[key as PreferenceKey],choice))
      throw invalid()
  }
  return {...value}
}

function scope(value:unknown):Scope {
  if (value!=='library' && value!=='instance') throw invalid()
  return value
}

function command(raw:unknown):PreferenceAction {
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) throw invalid()
  const {action,id,scope:area,choices,enabled} = raw as Record<string,unknown>
  const check = (...expected:string[])=>{
    if (Object.keys(raw).some(k=>k!=='action' && !expected.includes(k))) throw invalid()
  }
  switch (action) {
    case 'save':
      check('scope','choices')
      return {action,scope:scope(area),choices:validateOverrides(choices)}
    case 'pause':case 'enable':case 'move':case 'delete':case 'dismiss':case 'mute':
      check('id')
      return {action,id:field(id)}
    case 'accept':
      check('id','scope')
      return {action,id:field(id),scope:scope(area)}
    case 'learn':
      check('enabled')
      if (typeof enabled!=='boolean') throw invalid()
      return {action,enabled}
    case 'clear':case 'unmute':
      check()
      return {action}
    default:throw invalid()
  }
}

const stale = ()=>new AppError(409,'STALE_PREFERENCES','写法或待确认建议已变化，请刷新后重新选择。')
const conflict = ()=>new AppError(409,'KEY_CONFLICT','请求编号已用于其他操作，请刷新后重试。')

export class Preferences {
  private readonly db:DatabaseSync
  private readonly libraries:Libraries

  constructor(db:DatabaseSync,libraries:Libraries) {
    this.db=db
    this.libraries=libraries
  }

  private authorize(id:string) {
    if (!this.libraries.list().some(item=>item.id===id)) throw new AppError(404,'NOT_FOUND','找不到这个知识库。')
  }

  private touch(owner:string) {
    this.db.prepare(`INSERT INTO preference_state(owner,revision) VALUES (?,?)
      ON CONFLICT(owner) DO UPDATE SET revision=excluded.revision`).run(owner,randomUUID())
  }

  private rules(lib:string):Rule[] {
    return this.db.prepare(`SELECT r.*,v.value FROM preference_rules r JOIN preference_values v
      ON r.id=v.ruleId AND v.version=r.version WHERE r.owner IN ('',?) ORDER BY r.owner DESC,r.name`)
      .all(lib).map(r=>({
        id:String(r.id), key:r.name as PreferenceKey, value:String(r.value), version:Number(r.version),
        enabled:!!r.enabled, scope:r.owner?'library':'instance'
      }))
  }

  resolve(lib:string,overrides:Overrides={}):PreferenceSnapshot {
    this.authorize(lib)
    const task=validateOverrides(overrides)
    const rules=this.rules(lib)
    const values={...defaults}
    const sources={} as PreferenceSnapshot['sources']
    for (const key of preferenceKeys) {
      const rule=rules.find(r=>r.enabled && r.key===key)
      if (task[key]!==undefined) {
        sources[key]={scope:'task'}
        Object.assign(values,{[key]:task[key]})
      } else if (rule) {
        const {id,scope,version}=rule
        sources[key]={scope,id,version}
        if (scope==='library') {
          const lower=rules.find(r=>r.enabled && r.key===key && r.scope==='instance')
          if (lower) sources[key].fallback={scope:'instance',id:lower.id,version:lower.version}
        }
        Object.assign(values,{[key]:rule.value})
      } else sources[key]={scope:'default'}
    }
    return {values,sources}
  }

  freeze(snapshot:PreferenceSnapshot):PreferenceRefs {
    const overrides:Overrides={}
    for (const key of preferenceKeys) {
      if (snapshot.sources[key].scope==='task') Object.assign(overrides,{[key]:snapshot.values[key]})
    }
    return {sources:snapshot.sources,overrides,reviewMode:snapshot.values.reviewMode}
  }

  restore(lib:string,refs:PreferenceRefs):PreferenceSnapshot {
    this.authorize(lib)
    const current:PreferenceSnapshot={values:{...defaults,...refs.overrides},sources:{...refs.sources}}
    const find=this.db.prepare(`SELECT value FROM preference_values v JOIN preference_rules r ON r.id=v.ruleId
      WHERE r.enabled AND r.owner=? AND r.name=? AND v.ruleId=? AND v.version=?`)
    for (const key of preferenceKeys) {
      const source:PreferenceSource=refs.sources[key]
      if (source.scope==='task' || source.scope==='default') continue
      let ref:PreferenceSource|undefined=source
      while (ref) {
        const pinned=find.get(ref.scope==='library'?lib:'',key,ref.id!,ref.version!)
        if (pinned) {
          Object.assign(current.values,{[key]:pinned.value})
          current.sources[key]=ref
          break
        }
        // Never pick up a replacement rule created after this task started.
        ref=key==='reviewMode'?undefined:ref.fallback
      }
      if (!ref) {
        current.sources[key]={scope:'default'}
        if (key==='reviewMode') {
          // Existing review obligations belong to the task, independent of a deleted preference.
          current.values.reviewMode=refs.reviewMode
          current.sources.reviewMode={scope:'task'}
        }
      }
    }
    return current
  }

  recheck(lib:string,snapshot:PreferenceSnapshot) {
    return this.restore(lib,this.freeze(snapshot))
  }

  // Called by the writing service inside its transaction, after storing the user's explicit choices.
  // Neither generated text nor an inherited value counts as a vote.
  record(lib:string,taskId:string,overrides:Overrides,previous?:Overrides) {
    this.authorize(lib)
    const choices=validateOverrides(overrides)
    const task=this.db.prepare("SELECT json_extract(state,'$.overrides') AS choices FROM writing WHERE id=? AND libraryId=?")
      .get(taskId,lib)
    if (!task) throw invalid()
    const saved=validateOverrides(JSON.parse(String(task.choices)))
    if (preferenceKeys.some(key=>saved[key]!==choices[key])) throw invalid()
    if (!this.db.prepare('SELECT learning FROM preference_state WHERE owner=?').get(lib)?.learning) return
    const muted=this.muted(lib)
    let changed=false
    for (const key of preferenceKeys) {
      if (muted.includes(key) || (previous && previous[key]===choices[key])) continue
      const value=choices[key]
      const old=this.db.prepare('SELECT value FROM preference_choices WHERE libraryId=? AND taskId=? AND name=?')
        .get(lib,taskId,key)
      if (old?.value===value) continue
      if (old) this.db.prepare('DELETE FROM preference_choices WHERE libraryId=? AND taskId=? AND name=?')
        .run(lib,taskId,key)
      if (value) {
        this.db.prepare('INSERT INTO preference_choices(libraryId,taskId,name,value) VALUES (?,?,?,?)')
          .run(lib,taskId,key,value)
        // Keep only the short history needed to identify a pattern.
        this.db.prepare(`DELETE FROM preference_choices WHERE seq IN (
          SELECT seq FROM preference_choices WHERE libraryId=? AND name=? ORDER BY seq DESC LIMIT -1 OFFSET 3
        )`).run(lib,key)
      }
      changed=true
    }
    if (changed) this.touch(lib)
  }

  forgetTask(lib:string,taskId:string) {
    const result=this.db.prepare('DELETE FROM preference_choices WHERE libraryId=? AND taskId=?').run(lib,taskId)
    if (result.changes) this.touch(lib)
  }

  // Bulk draft cleanup also removes the observations tied to those drafts.
  forgetChoices(lib:string) {
    if (!lib) throw invalid()
    const result=this.db.prepare('DELETE FROM preference_choices WHERE libraryId=?').run(lib)
    if (result.changes) this.touch(lib)
  }

  private muted(lib:string) {
    return this.db.prepare('SELECT name FROM preference_muted WHERE libraryId=?').all(lib).map(r=>r.name as PreferenceKey)
  }

  impact(lib:string) {
    const rules=this.db.prepare('SELECT count(*) AS n FROM preference_rules WHERE owner=?').get(lib)
    const candidates=this.db.prepare('SELECT count(*) AS n FROM preference_choices WHERE libraryId=?').get(lib)
    const learning=!!this.db.prepare('SELECT learning FROM preference_state WHERE owner=?').get(lib)?.learning
    return {rules:Number(rules!.n),candidates:Number(candidates!.n),learning,muted:this.muted(lib).length}
  }

  // Also used when explicitly removing retained data after disconnect. Never touches instance rules.
  clear(lib:string) {
    if (!lib) throw invalid()
    this.db.prepare('DELETE FROM preference_rules WHERE owner=?').run(lib)
    this.db.prepare('DELETE FROM preference_choices WHERE libraryId=?').run(lib)
    this.db.prepare('DELETE FROM preference_muted WHERE libraryId=?').run(lib)
    this.db.prepare('DELETE FROM preference_state WHERE owner=?').run(lib)
    this.touch(lib)
  }

  info(lib:string):PreferenceInfo {
    const effective=this.resolve(lib)
    const get=this.db.prepare('SELECT revision,learning FROM preference_state WHERE owner=?')
    const state=get.get(lib)
    const revision=String(state?.revision??'0')+'.'+String(get.get('')?.revision??'0')
    const muted=this.muted(lib)
    const suggestions:Suggestion[]=[]
    const recent=this.db.prepare(`SELECT seq,value FROM preference_choices
      WHERE libraryId=? AND name=? ORDER BY seq DESC LIMIT 3`)
    for (const key of preferenceKeys) {
      if (!state?.learning || muted.includes(key)) continue
      const rows=recent.all(lib,key)
      if (rows.length!==3 || !rows.every(row=>row.value===rows[0].value)) continue
      const value=String(rows[0].value)
      if (effective.values[key]===value && effective.sources[key].scope!=='default') continue
      suggestions.push({key,value,id:hash(JSON.stringify([lib,key,rows]))})
    }
    return {revision,effective,rules:this.rules(lib),learning:!!state?.learning,suggestions,muted,observations:this.impact(lib).candidates}
  }

  private removeVotes(lib:string,key:PreferenceKey) {
    this.db.prepare('DELETE FROM preference_choices WHERE libraryId=? AND name=?').run(lib,key)
  }

  private save(lib:string,area:Scope,choices:Overrides) {
    if (!Object.keys(choices).length) throw invalid()
    const owner=area==='instance'?'':lib
    for (const [key,value] of Object.entries(choices)) {
      const name=key as PreferenceKey
      const old=this.db.prepare('SELECT id,version FROM preference_rules WHERE owner=? AND name=?').get(owner,name)
      const id=old?String(old.id):randomUUID()
      const version=Number(old?.version??0)+1
      this.db.prepare(`INSERT INTO preference_rules(id,owner,name,version,enabled) VALUES(?,?,?,?,1)
        ON CONFLICT(id) DO UPDATE SET version=excluded.version,enabled=1`).run(id,owner,name,version)
      this.db.prepare('INSERT INTO preference_values VALUES(?,?,?)').run(id,version,value)
      this.removeVotes(lib,name)
    }
    if (area==='instance') this.touch('')
  }

  private apply(lib:string,info:PreferenceInfo,op:PreferenceAction) {
    switch (op.action) {
      case 'save':
        this.save(lib,op.scope,op.choices)
        break
      case 'learn':
        this.db.prepare('UPDATE preference_state SET learning=? WHERE owner=?').run(Number(op.enabled),lib)
        if (!op.enabled) this.db.prepare('DELETE FROM preference_choices WHERE libraryId=?').run(lib)
        break
      case 'clear':
        this.db.prepare('DELETE FROM preference_choices WHERE libraryId=?').run(lib)
        break
      case 'unmute':
        this.db.prepare('DELETE FROM preference_muted WHERE libraryId=?').run(lib)
        break
      case 'accept':case 'dismiss':case 'mute': {
        const item=info.suggestions.find(s=>s.id===op.id)
        if (!item) throw stale()
        if (op.action==='accept') this.save(lib,op.scope,{[item.key]:item.value})
        else this.removeVotes(lib,item.key)
        if (op.action==='mute') this.db.prepare('INSERT INTO preference_muted VALUES(?,?)').run(lib,item.key)
        break
      }
      default: {
        const rule=info.rules.find(r=>r.id===op.id)
        if (!rule) throw stale()
        if (rule.scope==='instance') this.touch('')
        if (op.action==='move' || op.action==='delete') {
          if (op.action==='move') {
            if (info.rules.some(r=>r.key===rule.key && r.scope!==rule.scope))
              throw new AppError(409,'RULE_EXISTS','目标范围已有这项写法，请先保留或删除其中一条。')
            this.save(lib,rule.scope==='instance'?'library':'instance',{[rule.key]:rule.value})
          }
          this.db.prepare('DELETE FROM preference_rules WHERE id=?').run(rule.id)
        } else {
          this.db.prepare('UPDATE preference_rules SET enabled=? WHERE id=?').run(Number(op.action==='enable'),rule.id)
        }
        this.removeVotes(lib,rule.key)
      }
    }
  }

  change(lib:string,key:string,revision:string,raw:unknown) {
    this.authorize(lib)
    const op=command(raw)
    const fingerprint=hash(JSON.stringify([lib,revision,op]))
    if (this.db.prepare(`SELECT key FROM requests WHERE key=? UNION ALL SELECT key FROM job_requests WHERE key=?
      UNION ALL SELECT key FROM research_requests WHERE key=? UNION ALL SELECT key FROM writing_requests WHERE key=?`)
      .get(key,key,key,key)) throw conflict()
    const replay=this.db.prepare('SELECT fingerprint FROM preference_requests WHERE key=?').get(key)
    if (replay) {
      if (replay.fingerprint!==fingerprint) throw conflict()
      return this.info(lib)
    }
    const before=this.info(lib)
    if (before.revision!==revision) throw stale()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.touch(lib)
      this.apply(lib,before,op)
      this.db.prepare('INSERT INTO preference_requests VALUES(?,?)').run(key,fingerprint)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    return this.info(lib)
  }
}

export function registerPreferences(app:FastifyInstance,db:DatabaseSync,libraries:Libraries) {
  const service=new Preferences(db,libraries)
  const path=api+'/libraries/:id/preferences'
  type Item={Params:{id:string}}
  app.get<Item>(path,req=>service.info(req.params.id))
  app.post<Item>(path,req=>{
    const {revision,operation}=body(req,['revision','operation'])
    return service.change(req.params.id,field(req.headers['idempotency-key']),field(revision),operation)
  })
  return service
}
