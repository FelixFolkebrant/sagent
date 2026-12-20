import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { externalAction, messageInput } from '../packages/contracts/index.js'
import type { Agent, Approval, Convo, ConvoDetail, Workspace } from '../packages/contracts/index.js'
import { createWorkspace } from '../apps/server/src/app.js'
import { configFromEnv } from '../apps/server/src/config.js'
import { engineFixtureModel } from './fixtures.js'
import { lockWorkspace, makeBackup, restoreBackup } from '../apps/server/src/maintenance.js'

const token = 'sagent-local-test-token-fixed-value'
const origin = 'http://localhost:3000'
function fixture(t: TestContext, demo = false) {
  const root = mkdtempSync(join(tmpdir(), 'sagent-workspace-test-'))
  const config = configFromEnv({
    [demo ? 'SAGENT_DEMO_DATA_DIR' : 'SAGENT_DATA_DIR']: join(root, 'data'),
    SAGENT_TOKEN: token,
    SAGENT_DEMO: demo ? '1' : '0',
  })
  let workspace = createWorkspace(config, demo ? {} : { model: engineFixtureModel })
  let active = true
  const stop = async () => {
    if (!active) return
    active = false
    await workspace.engine.stop()
    workspace.store.sqlite.close()
  }
  t.after(async () => { await stop(); rmSync(root, { recursive: true, force: true }) })
  async function restart() {
    await stop()
    workspace = createWorkspace(config, demo ? {} : { model: engineFixtureModel })
    active = true
    workspace.engine.start()
  }
  async function request<T>(path: string, method = 'GET', body?: unknown) {
    const response = await workspace.app.request('/api' + path, { method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await response.json() as T
    assert.ok(response.ok, `${method} ${path} returned ${response.status} ${JSON.stringify(data).slice(0, 300)}`)
    return data
  }
  return { root, config, get workspace() { return workspace }, request, stop, restart }
}

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5000
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'Timed out waiting for workspace state')
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

test('demo fixtures stay in their own workspace and live runs require a provider', async t => {
  const root = mkdtempSync(join(tmpdir(), 'sagent-mode-test-'))
  const env = {
    SAGENT_DATA_DIR: join(root, 'live'),
    SAGENT_DEMO_DATA_DIR: join(root, 'demo'),
    SAGENT_TOKEN: token,
  }
  const demo = createWorkspace(configFromEnv({ ...env, SAGENT_DEMO: '1' }))
  const live = createWorkspace(configFromEnv(env))
  t.after(async () => {
    await live.engine.stop()
    live.store.sqlite.close()
    demo.store.sqlite.close()
    rmSync(root, { recursive: true, force: true })
  })

  const demoResponse = await demo.app.request('/api/workspace')
  const demoSnapshot = await demoResponse.json() as Workspace
  assert.equal(demoSnapshot.demo, true)
  assert.equal(demoSnapshot.modelConfigured, true)
  assert.ok(demoSnapshot.convos.length > 0)
  assert.ok(demoSnapshot.connection)

  const liveResponse = await live.app.request('/api/workspace', { headers: { Authorization: `Bearer ${token}` } })
  const liveSnapshot = await liveResponse.json() as Workspace
  assert.equal(liveSnapshot.demo, false)
  assert.equal(liveSnapshot.modelConfigured, false)
  assert.deepEqual(liveSnapshot.agents, [])
  assert.deepEqual(liveSnapshot.convos, [])
  assert.deepEqual(liveSnapshot.documents, [])
  assert.deepEqual(liveSnapshot.todos, [])
  assert.equal(liveSnapshot.connection, null)

  const { agents, convos } = live.services
  const agent = agents.save({ name: 'Local agent' })
  const room = convos.create({ agentId: agent.id, title: 'Provider check' })
  convos.submit(room.id, messageInput.parse({ requestId: 'live-provider-check', text: 'Write a reply' }))
  live.engine.start()
  await until(() => convos.detail(room.id).runs.some(run => run.status === 'failed'))
  const detail = convos.detail(room.id)
  assert.match(detail.runs[0].reason ?? '', /Configure an OpenRouter API key/)
  assert.deepEqual(detail.messages[1].parts, [])
})

test('live requests require auth and browser mutations require the configured origin', async t => {
  const { workspace } = fixture(t)
  assert.equal((await workspace.app.request('/api/workspace')).status, 401)
  const login = await workspace.app.request('/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ token }),
  })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await workspace.app.request('/api/workspace', { headers: { Cookie: cookie } })).status, 200)
  const headers = { Cookie: cookie, 'Content-Type': 'application/json', Origin: 'https://other.invalid' }
  assert.equal((await workspace.app.request('/api/agents', { method: 'POST', headers, body: '{"name":"Test"}' })).status, 403)
  headers.Origin = origin
  assert.equal((await workspace.app.request('/api/agents', { method: 'POST', headers, body: '{"name":"Test"}' })).status, 201)
})

test('queued group turns are sequential, survive disconnect, and deduplicate requests', async t => {
  const fixtureState = fixture(t)
  const { request } = fixtureState
  const first = await request<Agent>('/agents', 'POST', { name: 'Project' })
  const second = await request<Agent>('/agents', 'POST', { name: 'Study' })
  const room = await request<Convo>('/convos', 'POST', { agentId: first.id })
  const input = { requestId: randomUUID(), text: '@Project @Study Compare the plans' }
  const submission = await request<unknown>(`/convos/${room.id}/messages`, 'POST', input)
  assert.deepEqual(await request(`/convos/${room.id}/messages`, 'POST', input), submission)
  fixtureState.workspace.engine.start()
  await until(() => fixtureState.workspace.services.convos.detail(room.id).runs.filter(run => run.status === 'completed').length === 2)
  await fixtureState.restart()
  const restored = await request<ConvoDetail>(`/convos/${room.id}`)
  assert.deepEqual(restored.messages.map(message => message.agentId), [null, first.id, second.id])
  assert.equal((await request<Convo[]>('/convos/search?q=plans'))[0]?.id, room.id)
  const fresh = await request<{ requestId: string }>(`/convos/${room.id}/messages`, 'POST', { requestId: 'cancel-me', text: 'Keep writing' })
  await until(() => fixtureState.workspace.services.convos.detail(room.id).runs.some(run => run.turnId === fresh.requestId && run.status === 'running'))
  await new Promise(resolve => setTimeout(resolve, 75))
  await request(`/convos/${room.id}/turns/${fresh.requestId}/cancel`, 'POST')
  await until(() => fixtureState.workspace.services.convos.detail(room.id).runs.some(run => run.turnId === fresh.requestId && run.status === 'cancelled'))
  assert.equal(fixtureState.workspace.services.convos.detail(room.id).messages.at(-1)?.status, 'interrupted')
})

test('Git knowledge protects private files and stale writes and keeps identity after a move', async t => {
  const { workspace } = fixture(t)
  const { agents, knowledge, convos } = workspace.services
  const project = agents.save({ name: 'Project', shared: 'edit' })
  const study = agents.save({ name: 'Study', shared: 'read' })
  const doc = knowledge.create(project.id, { repo: project.id, path: 'projects/deep/Plan.md', content: '# Plan\n\nBlue orchard.' })
  assert.deepEqual(knowledge.search(study.id, 'orchard'), [])
  assert.throws(() => knowledge.get(study.id, doc.id), { status: 403 })
  assert.equal(knowledge.search(project.id, 'orchard')[0]?.id, doc.id)
  const convo = convos.create({ agentId: study.id, title: 'Private scope' })
  assert.throws(() => convos.submit(convo.id, messageInput.parse({ requestId: 'private-test', text: 'Read this',
    references: [{ type: 'document', id: doc.id, revision: doc.revision, selection: { start: 0, end: 5 } }] })), { status: 403 })
  const text = '# Plan\n\nCobalt forest.'
  const edited = knowledge.update(project.id, doc.id, doc.revision, text)
  assert.throws(() => knowledge.update(null, doc.id, doc.revision, 'stale'), { status: 409 })
  const directory = join(workspace.services.config.dataDir, 'knowledge', project.id, 'projects', 'deep')
  renameSync(join(directory, 'Plan.md'), join(directory, 'New place.md'))
  assert.equal(knowledge.get(project.id, doc.id).path, 'projects/deep/New place.md')
  assert.equal(knowledge.search(project.id, 'forest')[0]?.id, doc.id)
  const versions = knowledge.revisions(doc.id)
  assert.ok(versions.length >= 2)
  assert.match(knowledge.revisionContent(doc.id, versions.at(-1)!.id), /Blue orchard/)
  const restored = knowledge.restore(doc.id, edited.revision, versions.at(-1)!.id)
  assert.equal(restored.content, doc.content)
  const skill = knowledge.create(project.id, { repo: project.id, path: 'skills/refine-idea/SKILL.md',
    content: '---\nname: refine-idea\ndescription: Refine a proposal\n---\n\nWrite a small plan.' })
  assert.equal(knowledge.search(project.id, 'proposal', true)[0]?.id, skill.id)
  const archived = knowledge.archive(project.id, skill.id, skill.revision, true)
  assert.equal(archived.archived, true)
  assert.ok(!knowledge.list(project.id, false).some(item => item.id === skill.id))
  assert.equal(knowledge.search(project.id, 'proposal', true)[0]?.archived, true)
  assert.throws(() => knowledge.create(null, { repo: project.id, path: '../forbidden', content: '' }), { status: 400 })
})

test('attachment receipts do not grant newly invited agents access to old files', t => {
  const { workspace } = fixture(t)
  const { agents, convos } = workspace.services
  const first = agents.save({ name: 'First' })
  const second = agents.save({ name: 'Second' })
  const room = convos.create({ title: 'Files', agentId: first.id })
  const attachment = convos.upload(room.id, 'list.txt', 'text/plain', Buffer.from('One attachment'))
  convos.submit(room.id, messageInput.parse({ requestId: 'receipt-one', references: [attachment] }))
  convos.update(room.id, { participantId: second.id })
  assert.equal(convos.readAttachment(attachment.id, first.id, room.id).bytes.toString(), 'One attachment')
  assert.throws(() => convos.readAttachment(attachment.id, second.id, room.id), { status: 403 })
  assert.throws(() => convos.readAttachment(attachment.id, first.id, 'different-room'), { status: 403 })
})

test('approval survives restart, executes only once, and rechecks revoked grants', async t => {
  const fixtureState = fixture(t, true)
  const action = externalAction.parse({ type: 'calendar.create', title: 'Fixture review', calendarId: 'primary',
    start: '2027-01-10T09:00:00Z', end: '2027-01-10T10:00:00Z' })
  const created = await fixtureState.request<Approval>('/approvals', 'POST', { accountId: 'google-demo', action })
  await fixtureState.restart()
  await fixtureState.request(`/approvals/${created.id}/decision`, 'POST', { approve: true })
  await until(() => fixtureState.workspace.services.tasks.approval(created.id).status === 'completed')
  await fixtureState.restart()
  assert.equal(fixtureState.workspace.store.require<{ total: number }>('SELECT count(*) AS total FROM fixture_writes WHERE id = ?', created.id).total, 1)
  const second = fixtureState.workspace.services.tasks.propose(action, 'google-demo')
  fixtureState.workspace.store.run('UPDATE approvals SET agent_id = ? WHERE id = ?', 'personal-assistant', second.id)
  const agent = fixtureState.workspace.services.agents.get('personal-assistant')
  fixtureState.workspace.services.agents.save({ ...agent, grants: { ...agent.grants, calendar: 'none' } }, agent.id)
  await fixtureState.request(`/approvals/${second.id}/decision`, 'POST', { approve: true })
  await until(() => fixtureState.workspace.services.tasks.approval(second.id).status === 'denied')
  assert.equal(fixtureState.workspace.store.get('SELECT 1 FROM fixture_writes WHERE id = ?', second.id), undefined)
})

test('schedules catch up once across DST, release their slot and obey pause', t => {
  const { workspace } = fixture(t)
  const { agents, tasks } = workspace.services
  const agent = agents.save({ name: 'Assistant' })
  const schedule = tasks.saveSchedule({ agentId: agent.id, title: 'Morning review', request: 'Summarize updates', cron: '0 8 * * *',
    at: null, timezone: 'Europe/Stockholm', enabled: true, missed: 'latest' })
  workspace.store.run('UPDATE schedules SET next_at = ? WHERE id = ?', '2027-03-26T07:00:00.000Z', schedule.id)
  tasks.due('2027-03-28T07:30:00.000Z')
  tasks.due('2027-03-28T07:30:00.000Z')
  const result = tasks.tasks().filter(task => task.scheduleId === schedule.id)
  assert.equal(result.length, 1)
  assert.equal(tasks.schedules()[0].nextAt, '2027-03-29T06:00:00.000Z')
  assert.equal(workspace.store.require<{ occurrence: string }>('SELECT occurrence FROM tasks WHERE id = ?', result[0].id).occurrence, '2027-03-28T06:00:00.000Z')
  tasks.toggleSchedule(schedule.id, false)
  tasks.due('2027-03-30T09:00:00.000Z')
  assert.equal(tasks.tasks().filter(task => task.scheduleId === schedule.id).length, 1)
})

test('approved availability delegation reduces cached calendar details to intervals', t => {
  const { workspace } = fixture(t, true)
  const { connections } = workspace.services
  const from = new Date(Date.now() - 3_600_000).toISOString()
  const through = new Date(Date.now() + 3 * 86400_000).toISOString()
  const busy = connections.availability('personal-assistant', from, through)
  assert.equal(busy.length, 1)
  assert.deepEqual(Object.keys(busy[0]), ['start', 'end'])
  assert.throws(() => connections.availability('project-manager', from, through), { status: 403 })
})

test('offline backup restores SQLite, Markdown revisions and attached bytes together', async t => {
  const fixtureState = fixture(t, true)
  const { workspace, config, root } = fixtureState
  const file = workspace.services.convos.upload('update-calendar', 'fixture.txt', 'text/plain', Buffer.from('Backup test'))
  const saved = workspace.services.knowledge.get(null, 'voice-control')
  const backupPath = join(root, 'backup')
  const restoredPath = join(root, 'restored')
  writeFileSync(join(config.dataDir, 'google-credentials.json'), '{"test":true}')
  await fixtureState.stop()
  const unlock = lockWorkspace(config.dataDir)
  try { await assert.rejects(makeBackup(config.dataDir, backupPath), /workspace is in use/) }
  finally { unlock() }
  await makeBackup(config.dataDir, backupPath)
  restoreBackup(backupPath, restoredPath)
  const reopened = createWorkspace({ ...config, dataDir: restoredPath })
  try {
    assert.equal(reopened.services.knowledge.get(null, saved.id).revision, saved.revision)
    assert.ok(reopened.services.knowledge.revisions(saved.id).length)
    assert.equal(reopened.services.convos.readAttachment(file.id).bytes.toString(), 'Backup test')
    assert.throws(() => restoreBackup(backupPath, restoredPath), /empty data directory/)
  } finally { reopened.store.sqlite.close() }
})

test('startup preserves checkpointed output and resumes an untouched queued turn', async t => {
  const state = fixture(t)
  const { workspace } = state
  const { agents, convos } = workspace.services
  const agent = agents.save({ name: 'Project' })
  const room = convos.create({ agentId: agent.id, title: 'Recovery' })
  const first = convos.submit(room.id, messageInput.parse({ requestId: 'running-turn', text: 'Write a response' }))
  convos.submit(room.id, messageInput.parse({ requestId: 'queued-turn', text: 'Then continue with a second response' }))
  workspace.store.run("UPDATE turns SET status = 'running' WHERE id = ?", first.requestId)
  const partial = convos.insertMessage(room.id, agent.id, [{ type: 'text', text: 'Persisted partial answer' }], 'running-message', 'streaming')
  workspace.store.run(`INSERT INTO runs (id, agent_id, convo_id, turn_id, message_id, status, started_at, trigger)
    VALUES ('running-message', ?, ?, ?, ?, 'running', ?, 'message')`, agent.id, room.id, first.requestId, partial, new Date().toISOString())
  await state.restart()
  await until(() => state.workspace.services.convos.detail(room.id).runs.some(run => run.turnId === 'queued-turn' && run.status === 'completed'))
  const restored = state.workspace.services.convos.detail(room.id)
  assert.deepEqual(restored.messages.find(message => message.id === partial)?.parts, [{ type: 'text', text: 'Persisted partial answer' }])
  assert.equal(restored.messages.find(message => message.id === partial)?.status, 'interrupted')
  assert.equal(restored.runs.filter(run => run.turnId === first.requestId).length, 1)
})
