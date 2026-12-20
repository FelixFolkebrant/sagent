import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { streamSSE } from 'hono/streaming'
import { serveStatic } from '@hono/node-server/serve-static'
import { z } from 'zod'
import {
  agentInput, catalogId, catalogKind, convoInput, dateTime, documentInput, externalAction, identifier, messageInput,
  pinInput, scheduleInput, tableInput, taskInput, todoInput,
} from '../../../packages/contracts/index.js'
import type { Workspace, WorkspaceEvent } from '../../../packages/contracts/index.js'
import { validateWorkspaceConfig } from './config.js'
import type { Config } from './config.js'
import { AppError, Store } from './db.js'
import { Events } from './events.js'
import { Agents } from './agents.js'
import { AgentCatalogs } from './agent-catalog.js'
import { Knowledge } from './knowledge.js'
import { Convos } from './convos.js'
import { Tasks, taskView } from './tasks.js'
import { Components } from './components.js'
import { Connections } from './connections.js'
import { Engine } from './engine.js'
import { TrustedMcp } from './mcp.js'
import { openRouterModel } from './runtime.js'
import type { ModelFactory } from './runtime.js'
import { demoModel, seedDemo } from './demo.js'

const digest = (value: string) => createHash('sha256').update(value).digest()
const equal = (first: string, second: string) => timingSafeEqual(digest(first), digest(second))
const revision = z.string().regex(/^[a-f0-9]{64}$/)
const commit = z.string().regex(/^[a-f0-9]{40,64}$/)
const uuidParam = (c: Context, key = 'id') => identifier.parse(c.req.param(key))
const body = async <T extends z.ZodType>(context: Context, schema: T): Promise<z.output<T>> => {
  let payload: unknown
  try { payload = await context.req.json() } catch { throw new AppError(400, 'Send a valid JSON request.') }
  return schema.parse(payload)
}

export function createWorkspace(config: Config, options: { model?: ModelFactory; fetch?: typeof fetch } = {}) {
  validateWorkspaceConfig(config)
  const store = new Store(join(config.dataDir, 'workspace.sqlite'), config.migrations)
  store.sqlite.exec('CREATE TABLE IF NOT EXISTS workspace_mode (mode TEXT PRIMARY KEY)')
  const mode = config.demo ? 'demo' : 'live'
  store.run('INSERT INTO workspace_mode SELECT ? WHERE NOT EXISTS (SELECT 1 FROM workspace_mode)', mode)
  if (!store.get('SELECT 1 FROM workspace_mode WHERE mode = ?', mode)) {
    store.sqlite.close()
    throw new Error('Use separate data directories for demo and live mode.')
  }
  const events = new Events()
  const catalogs = new AgentCatalogs(store, config, events, options.fetch)
  const agents = new Agents(store, catalogs, events)
  const knowledge = new Knowledge(store, agents, events, join(config.dataDir, 'knowledge'))
  const convos = new Convos(store, agents, knowledge, events, join(config.dataDir, 'attachments'))
  const tasks = new Tasks(store, agents, events)
  const components = new Components(store, agents, knowledge, events)
  const connections = new Connections(store, config, agents, events, options.fetch)
  const mcp = new TrustedMcp(config.mcpFile)
  const services = { store, config, agents, knowledge, convos, tasks, components, connections, mcp }
  if (config.demo) seedDemo(services)
  knowledge.list()
  const engine = new Engine(services, events, options.model ?? (config.demo ? demoModel : openRouterModel(config.openRouterKey)))
  const app = new Hono()
  const sessionName = 'sagent_session'
  const signature = (expires: string) => createHmac('sha256', config.token ?? '').update(`sagent-session:${expires}`).digest('hex')
  const validSession = (c: Context) => {
    const raw = getCookie(c, sessionName)
    if (!raw) return false
    const [expires, hash] = raw.split('.')
    return Boolean(hash && Number(expires) > Date.now() && equal(hash, signature(expires)))
  }
  const auth = (c: Context) => config.demo || validSession(c) ||
    Boolean(config.token && equal(c.req.header('Authorization') ?? '', `Bearer ${config.token}`))
  const allowedOrigin = (origin: string | undefined) => {
    if (origin === config.origin) return true
    if (!origin || !config.demo) return false
    try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname) } catch { return false }
  }
  let failures = 0
  let loginWindow = Date.now()
  app.onError((error, c) => {
    if (error instanceof AppError) return c.json({ error: error.message }, error.status)
    if (error instanceof z.ZodError) return c.json({ error: error.issues[0]?.message ?? 'Invalid request.' }, 400)
    console.error(JSON.stringify({ event: 'request_failed', method: c.req.method, error: error.name }))
    return c.json({ error: 'Sagent could not complete this action.' }, 500)
  })
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      const origin = c.req.header('Origin')
      if ((origin && !allowedOrigin(origin)) || (validSession(c) && !origin && !c.req.header('Authorization'))) {
        throw new AppError(403, 'Use the configured Sagent URL.')
      }
      if (c.req.header('Sec-Fetch-Site') === 'cross-site') throw new AppError(403, 'Cross-site changes are blocked.')
    }
    await next()
  })
  app.use('/api/*', bodyLimit({ maxSize: 6 * 1024 * 1024, onError: c => c.json({ error: 'File is larger than 6 MB.' }, 413) }))
  app.get('/api/auth', c => c.json({ authenticated: auth(c), demo: config.demo }))
  app.post('/api/auth', async c => {
    const { token } = await body(c, z.object({ token: z.string().max(512) }))
    if (Date.now() - loginWindow > 60_000) { failures = 0; loginWindow = Date.now() }
    if (failures >= 10) throw new AppError(429, 'Too many sign-in attempts. Try again in a minute.')
    if (!config.demo && !equal(token, config.token!)) {
      failures++
      throw new AppError(401, 'Incorrect sign-in token.')
    }
    failures = 0
    const expires = String(Date.now() + 14 * 86400_000)
    setCookie(c, sessionName, `${expires}.${signature(expires)}`, { httpOnly: true, secure: config.origin.startsWith('https:'), sameSite: 'Lax', path: '/', maxAge: 14 * 86400 })
    return c.json({ authenticated: true })
  })
  app.delete('/api/auth', c => {
    deleteCookie(c, sessionName, { path: '/' })
    return c.json({ authenticated: config.demo })
  })

  app.use('/api/*', async (c, next) => {
    if (!auth(c)) throw new AppError(401, 'Sign in to Sagent.')
    await next()
  })

  app.get('/api/workspace', c => {
    const model = catalogs.get('model')
    const voice = catalogs.get('voice')
    const snapshot: Workspace = {
      demo: config.demo, model: model.defaultId, voice: voice.defaultId, catalogs: { model, voice },
      googleConfigured: Boolean(config.googleId && config.googleSecret),
      modelConfigured: Boolean(config.demo || config.openRouterKey || options.model),
      agents: agents.list(), convos: convos.list(), documents: knowledge.list(), tasks: tasks.tasks(), todos: components.todos(),
      reminders: components.reminders(), schedules: tasks.schedules(), notifications: tasks.notifications(), approvals: tasks.approvals(),
      artifacts: components.artifacts(), pins: components.pins(), views: components.views(), connection: connections.view(),
    }
    return c.json(snapshot)
  })

  app.get('/api/settings/openrouter-models', async c => c.json(await catalogs.openRouterModels()))
  app.post('/api/settings/models', async c => {
    const { id } = await body(c, z.object({ id: catalogId }))
    return c.json(await catalogs.addModel(id))
  })
  app.delete('/api/settings/models', c => c.json(catalogs.removeModel(catalogId.parse(c.req.query('id')))))
  app.patch('/api/settings/catalog/:kind', async c => {
    const kind = catalogKind.parse(c.req.param('kind'))
    const { id, ...change } = await body(c, z.union([
      z.strictObject({ id: catalogId, enabled: z.boolean() }),
      z.strictObject({ id: catalogId, makeDefault: z.literal(true) }),
    ]))
    return c.json(catalogs.update(kind, id, change))
  })

  app.get('/api/events', c => {
    const room = c.req.query('convo')
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async stream => {
      let pending = 0
      let writing = Promise.resolve()
      const send = (event: WorkspaceEvent) => {
        if (stream.aborted || stream.closed) return
        if (pending >= 150) { stream.abort(); return }
        if (room && 'convoId' in event && event.convoId !== room) return
        pending++
        writing = writing.then(() => stream.writeSSE({ event: 'sagent', data: JSON.stringify(event) }))
          .catch(() => { stream.abort() }).finally(() => { pending-- })
      }
      const unsubscribe = events.subscribe(send)
      send({ type: 'connected' })
      const heartbeat = setInterval(() => {
        if (!stream.aborted && !stream.closed && pending === 0) void stream.write(': keepalive\n\n').catch(() => stream.abort())
      }, 15_000)
      heartbeat.unref()
      try {
        await new Promise<void>(resolve => {
          if (stream.aborted || stream.closed) resolve()
          else stream.onAbort(resolve)
        })
      } finally {
        clearInterval(heartbeat)
        unsubscribe()
      }
    })
  })

  app.post('/api/agents', async c => {
    const agent = agents.save(await body(c, agentInput))
    knowledge.ensureAgent(agent.id)
    return c.json(agent, 201)
  })
  app.put('/api/agents/:id', async c => c.json(agents.save(await body(c, agentInput), uuidParam(c))))
  app.get('/api/convos/search', c => c.json(convos.search((c.req.query('q') ?? '').slice(0, 240))))
  app.post('/api/convos', async c => c.json(convos.create(await body(c, convoInput)), 201))
  app.get('/api/convos/:id', c => c.json(convos.detail(uuidParam(c), c.req.query('before'))))
  app.patch('/api/convos/:id', async c => c.json(convos.update(uuidParam(c), await body(c, z.object({
    title: z.string().trim().min(1).max(180).optional(), agentId: identifier.optional(), participantId: identifier.optional(),
    settled: z.boolean().optional(), snoozedUntil: dateTime.nullable().optional(),
  })))))
  app.post('/api/convos/:id/messages', async c => {
    const request = convos.submit(uuidParam(c), await body(c, messageInput))
    engine.pump()
    return c.json(request, 202)
  })
  app.post('/api/convos/:id/turns/:turn/cancel', c => {
    engine.cancelTurn(uuidParam(c), uuidParam(c, 'turn'))
    return c.json({ ok: true })
  })
  app.post('/api/runs/:id/cancel', c => {
    engine.cancelRun(uuidParam(c))
    return c.json({ ok: true })
  })
  app.post('/api/convos/:id/attachments', async c => {
    const name = z.string().min(1).max(240).parse(c.req.query('name'))
    const data = Buffer.from(await c.req.arrayBuffer())
    return c.json(convos.upload(uuidParam(c), name, c.req.header('Content-Type')?.split(';')[0] ?? '', data), 201)
  })
  app.get('/api/attachments/:id', c => {
    const file = convos.readAttachment(uuidParam(c))
    c.header('Content-Type', file.mime)
    c.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/'/g, '%27')}`)
    return c.body(new Uint8Array(file.bytes))
  })
  app.post('/api/playback', async c => {
    const data = await body(c, z.object({ device: identifier, messageId: identifier, playedThrough: z.number().int().min(1).max(200_000) }))
    store.require("SELECT 1 FROM messages WHERE id = ? AND agent_id IS NOT NULL", data.messageId)
    store.run(`INSERT INTO playback VALUES (?, ?, ?) ON CONFLICT (device, message_id)
      DO UPDATE SET played_through = max(played_through, excluded.played_through)`, data.device, data.messageId, data.playedThrough)
    return c.json({ ok: true })
  })

  app.get('/api/knowledge/search', c => c.json(knowledge.search(null, (c.req.query('q') ?? '').slice(0, 240), c.req.query('skills') === '1')))
  app.get('/api/knowledge/graph', c => c.json(knowledge.edges()))
  app.post('/api/documents', async c => c.json(knowledge.create(null, await body(c, documentInput)), 201))
  app.get('/api/documents/:id', c => c.json(knowledge.get(null, uuidParam(c))))
  app.put('/api/documents/:id', async c => {
    const input = await body(c, z.object({ revision, content: z.string().max(200_000) }))
    knowledge.update(null, uuidParam(c), input.revision, input.content)
    return c.json(knowledge.get(null, uuidParam(c)))
  })
  app.get('/api/documents/:id/revisions', c => c.json(knowledge.revisions(uuidParam(c))))
  app.get('/api/documents/:id/revisions/:commit', c => c.json({
    content: knowledge.revisionContent(uuidParam(c), commit.parse(c.req.param('commit'))),
  }))
  app.post('/api/documents/:id/restore', async c => {
    const input = await body(c, z.object({ revision, commit }))
    knowledge.restore(uuidParam(c), input.revision, input.commit)
    return c.json(knowledge.get(null, uuidParam(c)))
  })
  app.post('/api/documents/:id/archive', async c => {
    const input = await body(c, z.object({ revision, archived: z.boolean() }))
    return c.json(knowledge.archive(null, uuidParam(c), input.revision, input.archived))
  })

  app.post('/api/tasks', async c => {
    const task = tasks.newTask(await body(c, taskInput))
    engine.pump()
    return c.json(task, 201)
  })
  app.get('/api/tasks/:id', c => c.json(taskView(tasks.task(uuidParam(c)))))
  app.post('/api/tasks/:id/cancel', c => {
    engine.cancelTask(uuidParam(c))
    return c.json(taskView(tasks.task(uuidParam(c))))
  })
  app.post('/api/schedules', async c => c.json(tasks.saveSchedule(await body(c, scheduleInput)), 201))
  app.put('/api/schedules/:id', async c => c.json(tasks.saveSchedule(await body(c, scheduleInput), uuidParam(c))))
  app.patch('/api/schedules/:id', async c => {
    const { enabled } = await body(c, z.object({ enabled: z.boolean() }))
    tasks.toggleSchedule(uuidParam(c), enabled)
    return c.json({ ok: true })
  })
  app.post('/api/notifications/:id/read', c => {
    tasks.markRead(uuidParam(c))
    return c.json({ ok: true })
  })
  app.post('/api/approvals', async c => {
    const { accountId, action } = await body(c, z.object({ accountId: identifier, action: externalAction }))
    if (action.type === 'schedule.enable') throw new AppError(400, 'Create a schedule in Scheduled.')
    connections.checkAction(accountId, action, null)
    return c.json(tasks.propose(action, accountId), 201)
  })
  app.post('/api/approvals/:id/decision', async c => {
    const data = await body(c, z.object({ approve: z.boolean() }))
    const result = tasks.decide(uuidParam(c), data.approve)
    engine.pump()
    return c.json(result)
  })
  app.post('/api/approvals/:id/review', c => {
    tasks.review(uuidParam(c))
    return c.json({ ok: true })
  })

  app.post('/api/todos', async c => c.json(components.saveTodo(await body(c, todoInput)), 201))
  app.put('/api/todos/:id', async c => c.json(components.saveTodo(await body(c, todoInput), uuidParam(c))))
  app.post('/api/reminders', async c => c.json(components.remind(await body(c, z.object({
    title: z.string().trim().min(1).max(240), dueAt: dateTime,
  }))), 201))
  app.post('/api/artifacts', async c => c.json(components.saveArtifact(await body(c, tableInput), null), 201))
  app.put('/api/artifacts/:id', async c => {
    const data = await body(c, z.object({ data: tableInput, revision: z.number().int().positive() }))
    return c.json(components.saveArtifact(data.data, null, { id: uuidParam(c), revision: data.revision }))
  })
  app.get('/api/artifacts/:id/revisions', c => c.json(components.artifactRevisions(uuidParam(c))))
  app.post('/api/pins', async c => c.json(components.pin(await body(c, pinInput)), 201))
  app.delete('/api/pins/:id', c => {
    components.unpin(uuidParam(c))
    return c.json({ ok: true })
  })

  app.post('/api/google/start', async c => {
    const { service, write } = await body(c, z.object({ service: z.enum(['calendar', 'mail']), write: z.boolean().default(false) }))
    return c.json({ url: connections.google.start(service, write) })
  })
  app.get('/api/google/callback', async c => {
    const state = c.req.query('state')
    const code = c.req.query('code')
    if (!state || !code) return c.redirect('/#/settings?google=cancelled')
    try {
      const account = await connections.connect(state, code)
      const connection = connections.view()!
      if (connection.calendar) components.view('calendar', account)
      if (connection.mail) components.view('mail', account)
      void connections.sync()
      return c.redirect('/#/settings?google=connected')
    } catch (error) {
      console.error(JSON.stringify({ event: 'connection_failed', code: error instanceof Error ? error.name : 'Unknown' }))
      return c.redirect('/#/settings?google=error')
    }
  })
  app.delete('/api/google', c => {
    connections.disconnect()
    return c.json({ ok: true })
  })
  app.post('/api/google/sync', async c => {
    const { reset } = await body(c, z.object({ reset: z.boolean().default(false) }))
    await connections.sync(reset)
    return c.json(connections.view())
  })
  app.get('/api/calendar/:id/sources', c => c.json(connections.calendars(uuidParam(c))))
  app.put('/api/calendar/:id/sources', async c => {
    const data = await body(c, z.object({ selected: z.array(z.string().max(240)).max(25) }))
    connections.select(uuidParam(c), data.selected)
    void connections.sync()
    return c.json(connections.calendars(uuidParam(c)))
  })
  app.get('/api/calendar/:id', c => {
    const range = z.object({ start: dateTime.optional(), end: dateTime.optional(), calendar: z.string().max(240).optional() }).parse(c.req.query())
    return c.json(connections.calendar(uuidParam(c), null, range.start, range.end, range.calendar))
  })
  app.get('/api/mail/:id', c => c.json(connections.inbox(uuidParam(c), null)))
  app.get('/api/mail/:id/:message', async c => c.json(await connections.readMail(uuidParam(c), null,
    z.string().min(1).max(240).parse(c.req.param('message')))))

  app.all('/api/*', c => c.json({ error: 'This endpoint could not be found.' }, 404))
  if (existsSync(config.webDir)) {
    app.use('*', async (c, next) => {
      c.header('X-Content-Type-Options', 'nosniff')
      c.header('Referrer-Policy', 'no-referrer')
      c.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
      await next()
    })
    app.use('*', serveStatic({ root: config.webDir }))
  }
  app.get('/', c => c.text('Build the web client with pnpm build, or start Vite with pnpm dev.'))

  return { app, store, events, services, engine }
}
