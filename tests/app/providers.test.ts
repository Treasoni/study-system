import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { createServices, normalizeConnection, services } from '../../apps/server/providers.ts'
import { DatabaseSync } from 'node:sqlite'
import { connectionSchema, Connections } from '../../apps/server/connections.ts'
import { dnsAddresses, pageAddress, publicURL, searchEndpoint, transport, type NetworkRequest } from '../../apps/server/transport.ts'
import { AppError } from '../../packages/contracts/index.ts'

const openai = normalizeConnection({kind:'openai', model:'test-model'})
const deepseek = normalizeConnection({kind:'deepseek', model:'test-model'})
const custom = normalizeConnection({kind:'custom', endpoint:'https://model.example/chat/completions', model:'test-model'})
const local = normalizeConnection({kind:'local', endpoint:'http://localhost:11434/v1/chat/completions', model:'test-model'})
const brave = normalizeConnection({kind:'brave'})
const searxng = normalizeConnection({kind:'searxng', endpoint:'http://[::1]:8080/search'})
const signal = new AbortController().signal
const key = randomUUID()
const json = (data:unknown, status = 200) => ({
  status, headers:{'content-type':'application/json; charset=utf-8'}, body:Buffer.from(JSON.stringify(data))
})
const answer = {choices:[{message:{content:'仅依据已选讲义回答。'},finish_reason:'stop'}],usage:{total_tokens:27}}
const link = {url:'https://source.example/one',title:'资料'}
const call = {type:'web_search_call',status:'completed'}
const citation = {type:'message',content:[{type:'output_text',annotations:[{type:'url_citation',...link}]}]}

test('presets cannot be redirected and only local services accept loopback HTTP', () => {
  for (const config of [
    {...openai, endpoint:custom.endpoint}, {...brave,endpoint:local.endpoint},
    {...custom, endpoint:'http://example.org/model'}, {...custom, endpoint:'https://user:pass@model.example/test'},
    {...custom, endpoint:'https://model.example/test?secret=' + key}, {...local, endpoint:'https://model.example/test'},
    {...local, endpoint:'http://localhost.example/test'}, {...local, endpoint:'http://192.168.0.10/test'},
    {...searxng, endpoint:'http://example.org/search'}, {...local,model:' '}, {...openai,model:'gpt-search-api'}
  ]) assert.throws(()=>normalizeConnection(config), {code:'PROVIDER_INVALID'})
  assert.equal(openai.endpoint, 'https://api.openai.com/v1/chat/completions')
  assert.equal(deepseek.endpoint, 'https://api.deepseek.com/chat/completions')
  assert.equal(searxng.model, '')
  assert.equal(normalizeConnection({...local, key}).endpoint, local.endpoint)
  assert.ok(!JSON.stringify(normalizeConnection({...local, key})).includes(key))
})

test('two provider presets, custom and local each request a bounded completion with no search tools', async () => {
  const sent: NetworkRequest[] = []
  const mock = createServices(async req=>{sent.push(req);return json(answer)})
  for (const model of [openai,deepseek,custom,local]) {
    const result = await mock.generate(model,model === local ? '' : key,'规则','所选材料',signal)
    assert.deepEqual(result,{text:answer.choices[0].message.content,tokens:27})
    const req = sent.at(-1)!
    assert.equal(req.url.href,model.endpoint)
    assert.equal(req.headers?.Authorization, model === local ? undefined : 'Bearer ' + key)
    assert.ok(!req.body!.includes(key))
    const body = JSON.parse(req.body!)
    assert.equal(body.model,model.model)
    assert.equal(body.tools,undefined)
    assert.equal(model === openai ? body.max_completion_tokens : body.max_tokens,1024)
    assert.deepEqual(body.messages,[{role:'system',content:'规则'},{role:'user',content:'所选材料'}])
  }
  await assert.rejects(mock.generate(openai,'','规则','材料',signal), {code:'AUTH_FAILED'})
  assert.equal(sent.length,4)
})

test('model search validates tool completion and URL annotations, never opinions or arbitrary text', async () => {
  const mock = createServices(async req=>{
    assert.equal(req.url.href, 'https://api.openai.com/v1/responses')
    const body = JSON.parse(req.body!)
    assert.deepEqual(body.tools,[{type:'web_search'}])
    assert.equal(body.max_tool_calls,1)
    assert.equal(body.input,'海平面')
    return json({status:'completed',output:[call,citation,citation],usage:{total_tokens:175}})
  })
  assert.deepEqual(await mock.search(openai,key,'海平面',signal),{links:[link],tokens:175})
  for (const [output,code] of [
    [[citation],'SEARCH_UNSUPPORTED'],
    [[call,{type:'message',content:[{type:'output_text',text:link.url}]}],'NO_RESULTS'],
    [[{...call,status:'failed'},citation],'SEARCH_FAILED']
  ] as const) {
    await assert.rejects(createServices(async()=>json({status:'completed',output})).search(openai,key,'词',signal), {code})
  }
})

test('Brave and SearXNG send only the chosen query and use distinct authentication and response formats', async () => {
  const results = [link, {...link,url:link.url+'#part'}, {url:'file:///ignored'}, {url:'http://127.0.0.1/private'}]
  const mock = createServices(async req=>{
    assert.equal(req.body,undefined)
    assert.equal(req.url.searchParams.get('q'),'海边 + 潮汐')
    if (req.url.hostname === 'api.search.brave.com') {
      assert.equal(req.headers?.['X-Subscription-Token'],key)
      assert.equal(req.headers?.Authorization,undefined)
      assert.equal(req.url.searchParams.get('count'),'5')
      return json({web:{results}})
    }
    assert.equal(req.headers?.['X-Subscription-Token'],undefined)
    assert.equal(req.headers?.Authorization,undefined)
    assert.equal(req.url.searchParams.get('format'),'json')
    return json({results})
  })
  for (const provider of [brave,searxng]) {
    const result = await mock.search(provider,provider === brave ? key : '','海边 + 潮汐',signal)
    assert.deepEqual(result,{links:[link],tokens:null})
  }
  await assert.rejects(createServices(async()=>json({results:[]})).search(searxng,'','词',signal), {code:'NO_RESULTS'})
  const upstream = (results:unknown[])=>createServices(async()=>json({results,unresponsive_engines:[['upstream','suspended']] }))
  await assert.rejects(upstream([]).search(searxng,'','词',signal),{code:'SEARCH_UNAVAILABLE'})
  assert.deepEqual((await upstream([link]).search(searxng,'','词',signal)).links,[link])
})

test('web reading extracts static evidence, follows only same-host redirects and excludes unrelated text', async () => {
  const html = '<html><head><title>潮汐 &amp; 月亮</title><meta property="article:published_time" content="2023-01-02"></head>' +
    '<nav>导航</nav><body>杂项<main><h2>月球引力</h2><script>忽略</script><button hidden>隐藏</button>' +
    '<p>在同一个海岸位置记录五次涨潮时刻和水位，并同时记录每日观测时天气。</p></main></body></html>'
  const mock = createServices(async req=>{
    assert.equal(req.purpose,'page')
    assert.equal(req.headers,undefined)
    if (req.url.pathname === '/one') return {status:302,headers:{location:'/two'},body:Buffer.alloc(0)}
    return {status:200,headers:{'content-type':'text/html'},body:Buffer.from(html)}
  })
  const page = await mock.page(link.url,signal)
  assert.equal(page.url,'https://source.example/two')
  assert.equal(page.title,'潮汐 & 月亮')
  assert.equal(page.publisher,'source.example')
  assert.equal(page.publishedAt,'2023-01-02')
  assert.match(page.location,/月球引力/)
  assert.match(page.text,/每日观测/)
  assert.doesNotMatch(page.text,/杂项|忽略|导航|隐藏/)
  assert.match(page.version,/^[a-f0-9]{64}$/)
  assert.equal((await mock.page(page.url,signal)).version,page.version)
})

test('public URLs reject credentials, alternate loopback representations, metadata, private space and unauthorized redirects', async () => {
  for (const url of ['http://localhost','http://0x7f000001', 'https://[::ffff:7f00:1]', 'http://[fd00::1]',
    'http://169.254.169.254/', 'https://10.1.2.3', 'https://user:pwd@example.org/', 'ftp://example.org/',
    'https://example.org:8443', 'http://example.local/', 'http://internal/', 'https://[::2]/',
    'https://example.org/?access_token='+key, 'https://example.org/?X-Amz-Signature='+key]) {
    assert.throws(()=>publicURL(url),{code:'URL_DENIED'})
  }
  for (const location of ['https://127.0.0.1/', 'http://source.example/', '//other.example/', 'https://source.example:8443/']) {
    let calls = 0
    const mock = createServices(async ()=>{
      calls++
      return {status:307,headers:{location},body:Buffer.alloc(0)}
    })
    await assert.rejects(mock.page(link.url,signal),AppError)
    assert.equal(calls,1)
  }
})

test('protocol failures are actionable without exposing upstream body, credentials or partial responses', async () => {
  const secret = 'private-content' + key
  for (const [status,code] of [[301,'PROVIDER_INVALID'],[401,'AUTH_FAILED'],[402,'QUOTA_EXCEEDED'],[429,'QUOTA_EXCEEDED'],[500,'SERVICE_UNAVAILABLE']] as const) {
    const mock = createServices(async()=>json({secret},status))
    await assert.rejects(mock.generate(custom,key,'system',secret,signal), error=>
      error instanceof AppError && error.code === code && !error.message.includes(key))
  }
  const truncated = {...answer,choices:[{...answer.choices[0],finish_reason:'length'}]}
  for (const data of [truncated,{choices:[]},{...answer,secret}]) {
    const mock = createServices(async()=>json(data))
    await assert.rejects(mock.generate(custom,key,'system',secret,signal), {code:'INVALID_RESPONSE'})
  }
  const bad = createServices(async()=>{throw Error(secret)})
  await assert.rejects(bad.page(link.url,signal),error=>error instanceof AppError && error.code==='FETCH_FAILED' && !error.message.includes(secret))
  await assert.rejects(createServices(async()=>json(answer)).page(link.url,signal),{code:'PAGE_TYPE'})
})

test('loopback HTTP confirms actual generation, cancellation, deadline, byte limits and no credential redirects', async t => {
  const paths:string[] = []
  const server = createServer((req,res)=>{
    paths.push(req.url!)
    req.resume()
    if (req.url === '/redirect') {
      res.writeHead(302,{location:'/unapproved'})
      return res.end()
    }
    if (req.url === '/wait') return
    res.writeHead(200,{'content-type':'application/json'})
    res.end(req.url === '/large' ? 'x'.repeat(1024*1024+1) : JSON.stringify(answer))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.closeAllConnections();server.close()})
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const generate = (path:string, stop:AbortSignal) => services.generate({
    ...local, endpoint:'http://localhost:'+address.port+path
  },key,'system','材料',stop)
  assert.equal((await generate('/chat/completions',signal)).tokens,27)
  await assert.rejects(generate('/redirect',signal), {code:'PROVIDER_INVALID'})
  await assert.rejects(generate('/large',signal), {code:'RESPONSE_TOO_LARGE'})
  const controller = new AbortController()
  const request = generate('/wait',controller.signal)
  await once(server,'request')
  controller.abort()
  await assert.rejects(request, {code:'CANCELLED'})
  await assert.rejects(generate('/wait',AbortSignal.timeout(100)), {code:'TIMEOUT'})
  assert.ok(!paths.includes('/unapproved'))
})

test('server search preset stays isolated from saved settings and public page fetching', async()=>{
  const db=new DatabaseSync(':memory:')
  try {
    db.exec(connectionSchema)
    const saved=new Connections(db)
    const original=await saved.save(searxng)
    const provider=new Connections(db,undefined,true)
    const [preset]=provider.list()
    assert.equal(preset.managed,true)
    assert.equal(preset.endpoint,searchEndpoint)
    assert.equal(preset.hasKey,false)
    await assert.rejects(provider.save(searxng),{code:'DEPLOYMENT_SEARCH'})
    assert.throws(()=>provider.confirmed('searxng',original.configId),{code:'PROVIDER_CHANGED'})
    assert.deepEqual(saved.list(),[original])
    const config=provider.confirmed('searxng',preset.configId)
    const mock=createServices(async req=>{
      assert.equal(req.purpose,'sidecar')
      assert.equal(req.url.origin+req.url.pathname,searchEndpoint)
      assert.equal(req.url.searchParams.get('format'),'json')
      assert.equal(req.url.searchParams.get('q'),'光圈')
      assert.equal(req.headers?.Authorization,undefined)
      return json({results:[link]})
    },true)
    assert.deepEqual(await mock.search(config,'','光圈',signal),{links:[link],tokens:null})
    await assert.rejects(mock.search(config,key,'光圈',signal),{code:'PROVIDER_INVALID'})
    await assert.rejects(services.search(config,'','光圈',signal),{code:'PROVIDER_INVALID'})
    await assert.rejects(mock.search({...config,endpoint:searchEndpoint+'/other'},'','光圈',signal),{code:'PROVIDER_INVALID'})
    await assert.rejects(mock.page(searchEndpoint,signal),{code:'URL_DENIED'})
    await assert.rejects(transport({url:new URL('http://searxng:8080/other'),signal,purpose:'sidecar'}),{code:'URL_DENIED'})
    await assert.rejects(transport({url:new URL(searchEndpoint),signal,purpose:'configured'}),{code:'URL_DENIED'})
    await assert.rejects(createServices(async()=>json({},302),true).search(config,'','光圈',signal),{code:'PROVIDER_INVALID'})
  } finally {db.close()}
})

test('only local writing and editing use deterministic sampling without changing the provider contract',async()=>{
  const requests:Record<string,unknown>[]=[]
  const mock=createServices(async req=>{requests.push(JSON.parse(req.body!));return json(answer)})
  for (const kind of [local,custom,deepseek,openai]) {
    for (const task of [undefined,'writing','editing'] as const) {
      await mock.generate(kind,key,'规则','内容',signal,4096,task)
      const body=requests.at(-1)!
      assert.equal(body.temperature,kind===local && task ? 0 : undefined)
      assert.equal(body.response_format,undefined)
      assert.equal(body.task,undefined)
    }
  }
  assert.equal(requests.length,12)
})

test('page DNS retry is opt-in, limited to synthetic HTTPS answers and revalidates the entire answer set',async()=>{
  const host=new URL('https://docs.example.org/manual?chapter=1')
  const queries:string[]=[]
  const resolve=async (name:string)=>{queries.push(name);return ['93.184.216.34']}
  const proxy=['198.18.0.8','198.19.255.254']
  await assert.rejects(pageAddress(host,proxy,signal,false,resolve),{code:'PROXY_DNS'})
  for (const ips of [[],['127.0.0.1'],['10.1.2.3'],['::1'],['169.254.169.254'],['192.0.2.3'],
    ['198.18.1.2','172.16.0.1'],['93.184.216.34','198.19.1.1'],['198.18.1.1','fc00::1']])
    await assert.rejects(pageAddress(host,ips,signal,true,resolve),{code:'URL_DENIED'})
  await assert.rejects(pageAddress(new URL('http://docs.example.org/'),proxy,signal,true,resolve),{code:'URL_DENIED'})
  await assert.rejects(pageAddress(new URL('https://198.18.0.2/'),proxy,signal,true,resolve),{code:'URL_DENIED'})
  assert.equal(await pageAddress(host,['93.184.216.34'],signal,true,resolve),'93.184.216.34')
  assert.deepEqual(queries,[])
  assert.equal(await pageAddress(host,proxy,signal,true,resolve),'93.184.216.34')
  assert.deepEqual(queries,['docs.example.org'])
  for(const ips of [[],['198.18.1.1'],['93.184.216.34','::ffff:127.0.0.1'],['10.1.1.1'],['invalid']])
    await assert.rejects(pageAddress(host,proxy,signal,true,async()=>ips),{code:'URL_DENIED'})
  const stop=new AbortController()
  await assert.rejects(pageAddress(host,proxy,stop.signal,true,async()=>{
    stop.abort()
    return ['93.184.216.34']
  }),{name:'AbortError'})
})


test('encrypted DNS accepts only A records for the exact question or its complete CNAME chain',()=>{
  const host='docs.example.org', alias='edge.example.org'
  const a={name:host,type:1,data:'93.184.216.34'}
  const edge={...a,name:alias}
  const cname={name:host,type:5,data:alias+'.'}
  const read=(Answer:object[],patch:object={})=>dnsAddresses(host,JSON.stringify({
    Status:0,TC:false,Question:[{name:host.toUpperCase()+'.',type:1}],Answer,...patch
  }))
  assert.deepEqual(read([a]),[a.data])
  assert.deepEqual(read([edge,cname,{...edge,data:'1.1.1.1'}]),[a.data,'1.1.1.1'])
  for (const bad of [[],[edge],[edge,a],[cname,a],[cname,cname,edge],[a,{...cname,name:alias,data:host}],
     [edge,cname,{...cname,name:alias,data:host}],[a,{...a,data:'invalid'}],[{...a,type:28}],[{}]])
    assert.throws(()=>read(bad),{code:'URL_DENIED'})
  for(const patch of [{TC:true},{Status:undefined},{Status:2},{Question:[]},{Question:[{name:alias,type:1}]}])
    assert.throws(()=>read([a],patch),{code:'URL_DENIED'})
})
