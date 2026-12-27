// Offline acceptance fixture. Run only against a disposable profile or Compose project.
// A second authenticated transport can take over the draft created by the first.
export async function journey(request, resume = request) {
  const passed = []
  const check = (value, label) => {
    if (!value) throw Error('操作验收未通过 · ' + label)
  }
  const wait = async (path, task) => {
    for (let n = 0; task.status === 'running' && n < 200; n++) {
      await new Promise(resolve => setTimeout(resolve, 40))
      task = await request(path + '/' + task.id)
    }
    check(task.status === 'completed', path + ' · ' + task.status)
    return task
  }
  const lib = await request('/libraries', {kind:'managed', name:'中文练习库', sample:true})
  const libraryId = lib.id
  const notes = '/libraries/' + libraryId + '/notes'
  const add = (name, text) => request(notes, {name, text})
  const read = id => request('/notes/' + id)
  const goal = '核对观测步骤'
  const evidence = '第二版要求间隔十分钟记录一次。'
  const record = await wait('/research', await request('/research', {
    libraryId, goal, mode:'selected', materials:[{kind:'text', name:'观测讲义', text:evidence}],
    readingOrder:true, maxCalls:1, timeoutMs:10000, allowWeb:false, shareWithModel:false
  }))
  check(record.usage.calls === 0 && record.sourceCount === 1, '离线取证')
  const draft = await request('/writing', {libraryId, researchId:record.id, researchVersion:record.version})
  const route = '/writing/' + draft.id
  const reflection = '我会先校对时钟。'
  const revised = await request(route + '/actions', {
    action:'edit', version:draft.version, title:'观测方法', reflection, goal, selected:['S1']
  })
  check(!revised.calls && revised.markdown.includes(reflection) && revised.markdown.includes(evidence), '写笔记')
  passed.push('write')

  request = resume
  const tasks = await request('/libraries/' + libraryId + '/activity')
  const current = await request(route)
  check(tasks.some(t => t.kind === 'writing' && t.item.id === revised.id) &&
    current.version === revised.version && current.markdown === revised.markdown, '继续笔记')
  const saved = await request(route + '/actions', {
    action:'save', version:current.version, name:'观测方法', confirm:true
  })
  check((await read(saved.noteId)).text === current.markdown, '成稿回读')
  passed.push('continue')

  const edit = (mode, note) => request('/edits', {
    mode, noteId:note.id, noteVersion:note.version, range:{from:0, to:note.text.length}
  })
  const act = (task, data) => request('/edits/' + task.id + '/actions', {version:task.version, ...data})
  async function saveEdit(task) {
    const result = await act(task, {action:'save', confirm:true})
    check(result.status === 'saved' && result.receipt?.revisionId &&
      (await read(task.noteId)).text === task.draft, task.mode + ' 写回')
    return result
  }
  const order = await add('观测步骤', '再记录读数。\n\n先校对时钟。')
  const arranged = await act(await edit('organize',order), {action:'revise', plan:{order:[2,1]}})
  check(arranged.draft.startsWith('先校对时钟。') && (await read(order.id)).text === order.text, '整理预览')
  await saveEdit(arranged)
  passed.push('organize')

  async function update(note) {
    const attached = await act(await edit('update', note), {
      action:'evidence', researchId:record.id, researchVersion:record.version, sourceIds:['S1']
    })
    return act(attached, {action:'revise', plan:{updates:[{
      ...attached.plan.updates[0], enabled:true, status:'change', sourceIds:['S1'],
      after:evidence, version:'2', reason:'按观测讲义第二版核对。'
    }]}})
  }
  const old = await add('手册', '每半小时记录一次。')
  const patched = await update(old)
  check(patched.draft.includes(evidence) && !patched.calls, '逐项核对')
  await saveEdit(patched)
  passed.push('update')

  const raw = await add('格式练习', '#   观测\r\n\r\n保留 [[手册]] 和我的批注。\r\n')
  const styled = await edit('beautify', raw)
  check(styled.draft !== raw.text && styled.draft.includes('[[手册]] 和我的批注。'), '美化')
  const restored = await act(await saveEdit(styled), {action:'restore', confirm:true})
  check(restored.status === 'restored' && (await read(raw.id)).text === raw.text, '恢复原文')
  passed.push('beautify')

  const preview = (mode, items, more = {}) => request('/management', {mode, libraryId, items, ...more})
  async function execute(plan) {
    check(plan.rows.length && plan.rows.every(r => r.status === 'ready'), plan.mode + ' 预览')
    const job = await request('/management/' + plan.id + '/actions', {
      action:'start', version:plan.version, confirm:true, ids:plan.rows.map(r => r.id)
    })
    const {rows} = await wait('/management', job)
    for (const row of rows) {
      check(row.status === 'done' && row.receipt?.noteId &&
        (await read(row.receipt.noteId)).text === row.draft, plan.mode + ' 回执')
    }
    return rows
  }
  const [copy] = await execute(await preview('import', [{noteId:raw.id,name:'格式副本'}]))
  check(copy.receipt.noteId !== raw.id && (await read(raw.id)).text === raw.text, '导入副本')
  passed.push('import')
  const entries = []
  for (const name of ['实验甲','实验乙']) {
    const note = await add(name, '每五分钟记录一次。')
    const task = await update(note)
    entries.push({noteId:note.id, editId:task.id, editVersion:task.version})
  }
  const changes = await execute(await preview('update', entries, {goal}))
  check(changes.length === 2 && new Set(changes.map(r => r.receipt.revisionId)).size === 2, '逐篇备份')
  passed.push('batch')
  const [combined] = await execute(await preview('merge', [
    {noteId:order.id, role:'main', name:'观测汇总'}, {noteId:old.id, role:'merge'}
  ], {goal:'怎样进行观测？'}))
  check(combined.sources.length === 2 && combined.draft.includes(evidence) &&
    (await read(order.id)).text === arranged.draft && (await read(old.id)).text === patched.draft, '整合原件')
  passed.push('merge')
  const index = await add('目录', '# 目录\n')
  const plan = () => preview('index', [{noteId:combined.receipt.noteId}], {indexId:index.id})
  await execute(await plan())
  check((await plan()).rows[0].status === 'skipped', '目录去重')
  passed.push('index')
  return passed
}
