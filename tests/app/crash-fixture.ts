// Only the disposable child installs these traps. No production shutdown handlers run.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { basename, join } from 'node:path'
import { StatementSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import { startApp } from '../../apps/server/app.ts'
import { api } from '../../packages/contracts/index.ts'
import type { ManageTask } from '../../packages/contracts/management.ts'

const {root, point, route, key, action} = JSON.parse(fs.readFileSync(0,'utf8'))
assert.match(basename(root), /^study-crash-/)
const {origin,launch} = await startApp({dataDir:join(root,'data'),mounts:[join(root,'notes')]})
const headers = {origin,'x-study-client':'1','content-type':'application/json'}
const login = await fetch(origin + api + '/sessions', {method:'POST',headers,body:JSON.stringify({token:launch})})
assert(login.ok)
const cookie = login.headers.get('set-cookie')!.split(';')[0]
await login.json()

function crash(): never {
  fs.writeSync(1, point)
  if (process.platform !== 'win32') process.kill(process.pid, 'SIGKILL')
  process.exit(87)
}

if (point === 'batch') {
  // The second item has a verified receipt in memory, but its durable row still says writing.
  const run = StatementSync.prototype.run
  Object.defineProperty(StatementSync.prototype, 'run', {
    value(this:StatementSync, ...args:unknown[]) {
      if (this.sourceSQL.startsWith('INSERT INTO management VALUES') && typeof args[4] === 'string') {
        const task:ManageTask = JSON.parse(args[4])
        if (task.rows[1]?.status === 'done' && task.rows[1].receipt?.noteId) crash()
      }
      return Reflect.apply(run, this, args)
    }
  })
} else {
  const rename = fs.renameSync
  fs.renameSync = (from,to) => {
    if (basename(String(from)) !== 'note' || basename(String(to)) !== 'target.md') return rename(from,to)
    if (point === 'before') crash()
    rename(from,to)
    if (point === 'after') crash()
  }
}

const response = await fetch(origin + api + route, {
  method:'POST',headers:{...headers,cookie,'idempotency-key':key},body:JSON.stringify(action)
})
assert(response.ok, await response.text())
await wait(4000)
throw Error('未到达预期中断位置。')
