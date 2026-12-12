import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createWorkspace } from '../apps/server/src/app.js'
import { configFromEnv } from '../apps/server/src/config.js'
import { googleScopes } from '../apps/server/src/google.js'
import { TrustedMcp } from '../apps/server/src/mcp.js'
import type { ExternalAction } from '../packages/contracts/index.js'

test('native Google sync recovers expired cursors and refreshes live data with agents idle', async t => {
  const root = mkdtempSync(join(tmpdir(), 'sagent-google-test-'))
  let phase = 0
  let refreshes = 0
  let externalAttempts = 0
  let modelCalls = 0
  const states: string[] = []
  const headers = [{ name: 'Subject', value: 'Fixture subject' }, { name: 'From', value: 'Fixture <fixture@example.com>' }]
  const mockFetch: typeof fetch = async (target, options) => {
    const url = new URL(String(target))
    const path = url.pathname
    if (path === '/token') {
      const fields = options?.body as URLSearchParams
      if (fields.get('grant_type') === 'refresh_token') refreshes++
      else assert.ok(fields.get('code_verifier'))
      return Response.json({ access_token: 'fixture-access', refresh_token: 'fixture-refresh',
        expires_in: refreshes ? 3600 : 0, scope: Object.values(googleScopes).join(' ') })
    }
    if (path === '/v1/userinfo') return Response.json({ sub: 'fixture-subject', email: 'fixture@example.com' })
    if (path.endsWith('/calendarList')) return Response.json({ items: [{ id: 'primary', summary: 'Test Calendar', primary: true, accessRole: 'owner' }] })
    if (path.endsWith('/calendars/primary/events') && options?.method === 'POST') {
      externalAttempts++
      return new Response(null, { status: 503 })
    }
    if (path.endsWith('/calendars/primary/events')) {
      if (phase === 2 && url.searchParams.has('syncToken')) return new Response(null, { status: 410 })
      if (phase === 1) assert.equal(url.searchParams.get('syncToken'), 'calendar-0')
      const start = new Date(Date.now() + 60_000).toISOString()
      const end = new Date(Date.now() + 120_000).toISOString()
      return Response.json({ items: [{ id: 'event-1', summary: `Event version ${phase}`, start: { dateTime: start },
        end: { dateTime: end }, etag: `"${phase}"` }], nextSyncToken: `calendar-${phase}` })
    }
    if (path.endsWith('/users/me/profile')) return Response.json({ historyId: `mail-${phase}` })
    if (path.endsWith('/users/me/messages')) return Response.json({ messages: [{ id: 'mail-one' }] })
    if (path.endsWith('/users/me/history')) {
      if (phase === 2) return new Response(null, { status: 404 })
      assert.equal(url.searchParams.get('startHistoryId'), 'mail-0')
      return Response.json({ historyId: 'mail-1', history: [{ messages: [{ id: 'mail-one' }] }] })
    }
    if (path.endsWith('/messages/mail-one')) {
      return Response.json({ id: 'mail-one', threadId: 'fixture-thread', labelIds: phase === 1 ? ['INBOX'] : ['INBOX', 'UNREAD'],
        internalDate: String(Date.now()), snippet: 'Metadata',
        payload: { headers, mimeType: 'text/plain', body: { data: Buffer.from('Fixture body.').toString('base64url') } } })
    }
    throw new Error('Unexpected mocked endpoint')
  }
  const config = configFromEnv({ SAGENT_DATA_DIR: root, SAGENT_TOKEN: 'test-workspace-fixture-token',
    SAGENT_GOOGLE_CLIENT_ID: 'test-id', SAGENT_GOOGLE_CLIENT_SECRET: 'test-secret' })
  const workspace = createWorkspace(config, { fetch: mockFetch, model: () => { modelCalls++; throw new Error('Model should be idle') } })
  t.after(async () => { await workspace.engine.stop(); workspace.store.sqlite.close(); rmSync(root, { force: true, recursive: true }) })
  workspace.events.subscribe(event => { if (event.type === 'workspace.changed') states.push(event.scope) })
  const { connections, tasks } = workspace.services
  const oauth = new URL(connections.google.start('calendar', true))
  const state = oauth.searchParams.get('state')!
  assert.equal(oauth.searchParams.get('code_challenge_method'), 'S256')
  const account = await connections.connect(state, 'fixture-code')
  await assert.rejects(connections.connect(state, 'fixture-code'), { status: 400 })
  await connections.sync()
  assert.equal(refreshes, 1)
  assert.equal(connections.calendar(account, null)[0]?.title, 'Event version 0')
  assert.equal(connections.inbox(account, null)[0]?.unread, true)
  phase = 1
  await connections.sync()
  assert.equal(connections.calendar(account, null)[0]?.title, 'Event version 1')
  assert.equal(connections.inbox(account, null)[0]?.unread, false)
  assert.equal((await connections.readMail(account, null, 'mail-one')).body, 'Fixture body.')
  phase = 2
  await connections.sync()
  assert.equal(connections.calendar(account, null)[0]?.title, 'Event version 2')
  assert.equal(connections.inbox(account, null)[0]?.unread, true)
  assert.ok(states.filter(scope => scope === 'calendar').length >= 3)
  assert.ok(states.filter(scope => scope === 'mail').length >= 3)
  assert.equal(modelCalls, 0)
  workspace.engine.start()
  const action: ExternalAction = { type: 'calendar.create', title: 'Uncertain event', calendarId: 'primary',
    start: new Date(Date.now() + 60_000).toISOString(), end: new Date(Date.now() + 120_000).toISOString() }
  const approval = tasks.propose(action, account)
  tasks.decide(approval.id, true)
  workspace.engine.pump()
  for (let attempt = 0; tasks.approval(approval.id).status === 'executing' && attempt < 20; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(tasks.approval(approval.id).status, 'review')
  workspace.engine.recover()
  workspace.engine.pump()
  assert.equal(externalAttempts, 1)
  assert.throws(() => tasks.decide(approval.id, true), { status: 409 })
  tasks.review(approval.id)
  assert.equal(tasks.approval(approval.id).status, 'denied')
})

test('trusted MCP discovers and validates a known reader and rejects other actions', async t => {
  const root = mkdtempSync(join(tmpdir(), 'sagent-mcp-test-'))
  let writes = 0
  let calls = 0
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk.toString()
    if (!body) { res.writeHead(405).end(); return }
    const data = JSON.parse(body) as { id?: number; method: string; params?: Record<string, unknown> }
    if (!Object.hasOwn(data, 'id')) { res.writeHead(202).end(); return }
    if (data.method === 'server/discover') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        jsonrpc: '2.0', id: data.id, error: { code: -32601, message: 'Method not found' },
      }))
      return
    }
    let result: unknown
    if (data.method === 'initialize') result = { protocolVersion: data.params?.protocolVersion,
      capabilities: { tools: {} }, serverInfo: { name: 'Fixture MCP', version: '1' } }
    else if (data.method === 'tools/list') result = { tools: [
      { name: 'look_up', inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'], additionalProperties: false } },
      { name: 'unknown_action', inputSchema: { type: 'object' } },
    ] }
    else if (data.method === 'tools/call') {
      if (data.params?.name === 'unknown_action') writes++
      else calls++
      result = { content: [{ type: 'text', text: 'Fixture result' }] }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: data.id, result }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(root, { force: true, recursive: true }) })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
  const config = join(root, 'mcp.json')
  writeFileSync(config, JSON.stringify([{ name: 'fixture', url, readTools: { look_up: 'Read one fixture entry' } }]))
  const client = new TrustedMcp(config)
  const signal = AbortSignal.timeout(6000)
  assert.deepEqual(client.list().map(item => item.id), ['fixture/look_up'])
  assert.match(JSON.stringify(await client.describe('fixture/look_up', signal)), /additionalProperties/)
  await assert.rejects(client.call('fixture/unknown_action', {}, signal, () => {}), { status: 403 })
  await assert.rejects(client.call('fixture/look_up', { key: false }, signal, () => {}), { status: 400 })
  assert.match(await client.call('fixture/look_up', { key: 'one' }, signal, () => {}), /Fixture result/)
  assert.equal(calls, 1)
  assert.equal(writes, 0)
})
