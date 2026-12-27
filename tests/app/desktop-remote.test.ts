import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { api, protocol } from '../../packages/contracts/index.ts'
import { allowedDownload, allowedRequest, negotiate, serverOrigin } from '../../apps/desktop/remote.mjs'

const address = 'https://study.example.org'
const info = { protocol, mode: 'server', instance: randomUUID(), authenticated: false }

test('desktop only accepts bare HTTPS origins or explicit loopback HTTP endpoints', () => {
  assert.equal(serverOrigin(' HTTPS://STUDY.EXAMPLE.ORG:443/ '), address)
  for (const origin of ['http://127.0.0.1:4381', 'http://localhost', 'http://[::1]:4312', 'https://host:9443'])
    assert.equal(serverOrigin(origin + '/'), origin)
  for (const input of [undefined, 4, 'file:///tmp', 'https://', 'javascript:alert(1)', 'http://server',
    'http://127.1', 'http://2130706433', 'http://[::ffff:127.0.0.1]', 'http://localhost.example.org',
    'https://user:pw@example.org', 'https://@example.org', 'https://server:0', 'https://server:80000',
    'https://name\\@example.org', 'https://bad\nhost', address + '/api', address + '/..', address + '#',
    address + '?', address + '/?password=secret', address + '/#token', 'http://127.0.0.1?next=https://host'])
    assert.throws(() => serverOrigin(input), /HTTPS/)
})

test('desktop handshake sends no credentials and binds the memory partition to origin and instance', async () => {
  const probe = (host: string, identity = info) => negotiate(host, (url: string, options: RequestInit) => {
    assert.equal(url, host + api + '/handshake')
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.cache, 'no-store')
    assert.deepEqual(options.headers, { Accept: 'application/json', 'X-Study-Client': String(protocol) })
    return Response.json(identity)
  }, AbortSignal.timeout(1000))
  const remote = await probe(address)
  assert.equal(remote.origin, address)
  assert.equal(remote.instance, info.instance)
  assert.match(remote.partition, /^study-server-[a-f0-9]{64}$/)
  assert.equal((await probe(address)).partition, remote.partition)
  assert.notEqual((await probe(address, {...info, instance: randomUUID()})).partition, remote.partition)
  assert.notEqual((await probe('https://other.example.org')).partition, remote.partition)
})

test('desktop rejects local services, protocol mismatch, redirects and excessive responses without revealing server text', async () => {
  const probe = (response: Response) => negotiate(address, () => response, AbortSignal.timeout(1000))
  await assert.rejects(probe(Response.json({...info, mode: 'local'})), /部署模式/)
  await assert.rejects(probe(Response.json({...info, instance: '../path'})), /部署模式/)
  await assert.rejects(probe(Response.json({...info, protocol: protocol + 1})), /协议不兼容/)
  await assert.rejects(probe(new Response('', { status: 426 })), /协议不兼容/)
  await assert.rejects(probe(new Response('private server error')), /部署模式/)
  await assert.rejects(probe(Response.redirect('https://other.example.org')), /部署模式/)
  await assert.rejects(probe(Response.json({...info, extra:'x'.repeat(5000)})), /部署模式/)
  await assert.rejects(negotiate(address, () => { throw Error('private server error') }, AbortSignal.timeout(10)),
    (error: Error) => error.message.includes('请检查地址') && !error.message.includes('private'))
})

test('desktop denies foreign origins, embedded frames and downloads outside the note and attachment routes', () => {
  const allowed = (url: string, resourceType = 'xhr') => allowedRequest(address, { url, resourceType })
  assert.ok(allowed(address + '/', 'mainFrame'))
  assert.ok(allowed(address + api + '/jobs'))
  assert.ok(allowed('blob:' + address + '/abc', 'image'))
  assert.ok(!allowed('blob:' + address + '/abc', 'script'))
  assert.ok(!allowed(address + '/', 'subFrame'))
  assert.ok(!allowed('file:///etc'))
  assert.ok(!allowed('https://study.example.org.other.example.org/a'))
  assert.ok(!allowed('http://127.0.0.1:4381' + api + '/capabilities'))
  assert.ok(!allowed('https://token@study.example.org/'))
  assert.ok(!allowed('https://study.example.org:9443/api'))
  assert.ok(allowedDownload(address, address, address + api + '/assets/doc-123'))
  assert.ok(allowedDownload(address, address, address + api + '/writing/w-123/markdown?version=1'))
  assert.ok(allowedDownload(address, address, address + api + '/edits/e-123/markdown'))
  assert.ok(!allowedDownload(address, address, address + api + '/capabilities'))
  assert.ok(!allowedDownload(address, 'https://other.example.org', address + api + '/assets/doc-123'))
  assert.ok(!allowedDownload(address, address, 'https://other.example.org' + api + '/assets/doc-123'))
})
