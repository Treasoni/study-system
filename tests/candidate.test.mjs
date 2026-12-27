import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, rmSync, unlinkSync } from 'node:fs'
import { inspect, evaluate, template } from '../src/acceptance.mjs'

const snapshot='e'.repeat(64)
const checksum = bytes => createHash('sha256').update(bytes).digest('hex')

test('candidate receipts bind exact file contents and cross-builds do not count as native checks', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'study-media-'))
  t.after(()=>rmSync(dir,{force:true,recursive:true}))
  const file={name:'study.exe',bytes:2,sha256:checksum('MZ')}
  const receipt=JSON.stringify({source:'preview',commit:'a'.repeat(40),target:'windows',version:'0.1.0',snapshot,files:[file]})
  const write=(name,data)=>writeFileSync(join(dir,name),data)
  write('candidate.json',receipt)
  write('SHA256SUMS',file.sha256+'  study.exe\n'+checksum(receipt)+'  candidate.json\n')
  write(file.name,'MZ')
  assert.equal((await inspect(dir)).native,false)
  write('extra.txt','extra')
  await assert.rejects(inspect(dir))
  unlinkSync(join(dir,'extra.txt'))
  write(file.name,'XX')
  await assert.rejects(inspect(dir),/校验失败/)
  write(file.name,'MZ')
  write('candidate.json',receipt.replace('preview','commit'))
  await assert.rejects(inspect(dir),/摘要/)
})

test('release review rejects previews, missing or failed cases, mixed snapshots and simulated devices alone',()=>{
  const record=template(snapshot)
  assert.equal(evaluate(record,[]).complete,false)
  const builds=Object.entries(record.platforms).map(([target,platform])=>{
    const fingerprint=checksum(target)
    Object.assign(platform,{fingerprint,system:'test-system'})
    for(const row of Object.values(platform.checks))
      Object.assign(row,{input:'fixture',expected:'preserve',observed:'preserved',evidence:'local-log',outcome:'pass'})
    return {target,snapshot,fingerprint,native:true,source:'commit'}
  })
  Object.assign(record,{compatibility:'tested subset',limitations:'only tested systems'})
  assert.equal(evaluate(record,builds).complete,true)
  for (const change of [{snapshot:'0'.repeat(64)},{native:false},{source:'preview'},{fingerprint:'c'.repeat(64)}])
    assert.equal(evaluate(record,[{...builds[0],...change},...builds.slice(1)]).complete,false)
  record.platforms.windows.checks['phone-resume'].outcome='pending'
  delete record.platforms.macos.checks.write
  record.platforms.docker.checks.merge.evidence=' '
  assert.deepEqual(evaluate(record,builds).missing,['windows/phone-resume','macos/write','docker/merge'])
})
