import { randomUUID, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { AppError } from '../../packages/contracts/index.ts'
import type { DeviceSession } from '../../packages/contracts/session.ts'

export const deviceSchema = `
  CREATE TABLE device_owner (id INTEGER PRIMARY KEY CHECK(id=1), verifier BLOB NOT NULL);
  CREATE TABLE device_sessions (
    id TEXT PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE, device TEXT NOT NULL,
    createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL
  );
`
export type ServerAccess = {origin: string, ownerFile: string}
export const deviceLifetime = 30 * 24 * 3600
const cost = { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 }

function publicOrigin(value: string) {
  try {
    if (!/^https?:\/\/[^/@\\?#\s]+\/?$/.test(value)) throw Error()
    const url = new URL(value)
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (!loopback && (url.protocol !== 'https:' || url.port === '0')) throw Error()
    return url
  } catch {
    throw Error('请设置对外访问地址。仅本机回环地址可使用 HTTP，其他地址请使用 HTTPS。')
  }
}

function readPassword(file: string) {
  try {
    const info = statSync(file)
    if (!info.isFile() || info.size > 1026) throw Error()
    const password = new TextDecoder('utf-8', {fatal:true}).decode(readFileSync(file)).replace(/\r?\n$/, '')
    if (password.length < 16 || password.length > 256 || password !== password.trim()
      || /\p{Cc}/u.test(password)) throw Error()
    return password
  } catch {
    throw Error('无法读取所有者密码。请提供 UTF-8 单行文件，密码长度 16 至 256 个字符，首尾不能有空白。')
  }
}

export function ownerAccess(db: DatabaseSync, instance: string, options: ServerAccess) {
  const address = publicOrigin(options.origin)
  const salt = 'study-owner-v1:' + instance + ':' + address.origin
  const verifier = scryptSync(readPassword(options.ownerFile), salt, 32, cost)
  const previous = db.prepare('SELECT verifier FROM device_owner WHERE id=1').get()?.verifier
  // Changing either the deployment address or its secret invalidates every browser,
  // including those whose cookies have not expired yet.
  if (!(previous instanceof Uint8Array) || !verifier.equals(previous)) {
    db.exec('DELETE FROM device_sessions')
    db.prepare('INSERT OR REPLACE INTO device_owner VALUES (1,?)').run(verifier)
  }
  const clean = db.prepare('DELETE FROM device_sessions WHERE expiresAt<=?')
  const find = db.prepare('SELECT 1 FROM device_sessions WHERE tokenHash=? AND expiresAt>?')
  const logout = db.prepare('DELETE FROM device_sessions WHERE tokenHash=?')
  clean.run(Date.now())

  let failures: number[] = []
  let busy = 0
  async function login(password: unknown, name: unknown, oldKey: string, newKey: string) {
    if (typeof name !== 'string' || !name.trim() || name.length > 60 || /\p{Cc}/u.test(name)
      || typeof password !== 'string' || !password || password.length > 256)
      throw new AppError(422, 'INVALID_INPUT', '请填写密码和设备名称。设备名最多 60 个字符。')

    // A single owner shares a retry budget across devices. Do not trust proxy IP headers.
    failures = failures.filter(at => at > Date.now() - 60_000)
    if (busy >= 2 || failures.length + busy >= 5)
      throw new AppError(429, 'LOGIN_LIMIT', '尝试过于频繁，请稍后再试。')
    busy++
    try {
      const derived = await new Promise<Buffer>((resolve, reject) => {
        scrypt(password, salt, 32, cost, (error, key) => error ? reject(error) : resolve(key))
      })
      if (!timingSafeEqual(verifier, derived)) {
        failures.push(Date.now())
        throw new AppError(401, 'LOGIN_FAILED', '密码不正确，请重试。')
      }
      failures = []
    } finally {
      busy--
    }
    const now = Date.now()
    clean.run(now)
    logout.run(oldKey)
    db.prepare('INSERT INTO device_sessions VALUES (?,?,?,?,?)').run(
      randomUUID(), newKey, name.trim(), now, now + deviceLifetime * 1000)
  }
  function devices(currentKey: string): DeviceSession[] {
    clean.run(Date.now())
    return db.prepare(`SELECT id, device, createdAt, expiresAt, tokenHash=? AS active
      FROM device_sessions ORDER BY active DESC, createdAt DESC`).all(currentKey).map(row => ({
      id: String(row.id), device: String(row.device), current: !!row.active,
      createdAt: Number(row.createdAt), expiresAt: Number(row.expiresAt)
    }))
  }
  function revoke(id: string, key: string) {
    db.prepare('DELETE FROM device_sessions WHERE id=? AND tokenHash<>?').run(id, key)
  }
  return {
    // A loopback origin ending in :0 follows the ephemeral listen port in tests.
    origin: (port: number) => address.port === '0' ? address.origin.slice(0, -1) + port : address.origin,
    secure: address.protocol === 'https:',
    authenticated: (key: string) => !!find.get(key, Date.now()),
    logout: (key: string) => logout.run(key),
    login, devices, revoke
  }
}
