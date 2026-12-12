import { tool } from 'ai'
import type { ToolSet } from 'ai'
import { z } from 'zod'
import { dateTime, externalAction, identifier, scheduleInput, tableInput, todoInput } from '../../../packages/contracts/index.js'
import type { MessagePart } from '../../../packages/contracts/index.js'
import { AppError, json, now } from './db.js'
import type { Store } from './db.js'
import type { Config } from './config.js'
import type { Agents } from './agents.js'
import type { Convos, RunRow } from './convos.js'
import type { Knowledge } from './knowledge.js'
import type { Tasks } from './tasks.js'
import type { Components } from './components.js'
import type { Connections } from './connections.js'
import type { TrustedMcp } from './mcp.js'

export interface Services {
  store: Store; config: Config; agents: Agents; convos: Convos; knowledge: Knowledge
  tasks: Tasks; components: Components; connections: Connections; mcp: TrustedMcp
}

export function createRunTools(services: Services, run: RunRow, signal: AbortSignal, state: {
  part(part: MessagePart): void; sensitive(): void; dependency(key: string): void; approval(key: string): void
  pending(): boolean
}) {
  const { store, config, agents, convos, knowledge, tasks, components, connections, mcp } = services
  const agentId = run.agent_id
  const origin = { agentId, convoId: run.convo_id, taskId: run.task_id, runId: run.id }
  const registry: ToolSet = {}
  const active = new Set<string>()
  const descriptions = new Map<string, { description: string; allowed: () => boolean }>()
  const agent = () => agents.active(agentId)
  const account = () => agents.accountFor(agentId)
  const has = (service: 'calendar' | 'mail', write = false) => {
    const key = account()
    if (!key) return false
    try { connections.authorize(key, service, agentId, write); return true } catch { return false }
  }
  const requireAccount = () => {
    const key = account()
    if (!key) throw new AppError(403, 'This agent has no connected account grant.')
    return key
  }

  function register<S extends z.ZodType>(
    name: string, description: string, schema: S, execute: (value: z.output<S>) => unknown | Promise<unknown>,
    options: { initial?: boolean; allowed?: () => boolean; sensitive?: boolean } = {},
  ) {
    const allowed = options.allowed ?? (() => true)
    descriptions.set(name, { description, allowed })
    if (options.initial) active.add(name)
    registry[name] = tool({
      description, inputSchema: schema,
      execute: async (value, { toolCallId }) => {
        signal.throwIfAborted()
        agent()
        if (!active.has(name) || !allowed() || state.pending()) throw new AppError(403, 'This tool is unavailable in the current run.')
        const input = schema.parse(value)
        store.run('INSERT INTO tool_calls VALUES (?, ?, ?, ?, NULL, ?)', run.id, toolCallId, name, 'running', now())
        try {
          if (options.sensitive) state.sensitive()
          const result = await execute(input)
          store.run('UPDATE tool_calls SET status = ?, result = ? WHERE run_id = ? AND id = ?', 'completed',
            json(result ?? null).slice(0, 20_000), run.id, toolCallId)
          return result
        } catch (error) {
          store.run('UPDATE tool_calls SET status = ? WHERE run_id = ? AND id = ?', 'failed', run.id, toolCallId)
          throw new Error(error instanceof AppError ? error.message : 'The tool could not complete its request.')
        }
      },
    })
  }

  const always = { initial: true, sensitive: true }
  register('knowledge_search', 'Find authorized Markdown documents or skills using keywords.', z.object({
    query: z.string().min(1).max(200), skills: z.boolean().default(false),
  }), input => knowledge.search(agentId, input.query, input.skills).slice(0, 12), always)
  register('knowledge_read', 'Read an authorized Markdown note or activate a Markdown skill by ID.', z.object({
    id: identifier, start: z.number().int().min(0).optional(),
  }), input => {
    const doc = knowledge.get(agentId, input.id, false)
    const offset = input.start ?? 0
    return { id: doc.id, path: doc.path, revision: doc.revision, content: doc.content.slice(offset, offset + 7800),
      next: doc.content.length > offset + 7800 ? offset + 7800 : null }
  }, always)
  register('knowledge_list', 'List a bounded index of accessible documents and skill descriptions.', z.object({
    folder: z.string().max(240).optional(),
  }), input => knowledge.list(agentId, false).filter(doc => !input.folder || doc.path.startsWith(input.folder)).slice(0, 35), { sensitive: true })
  register('knowledge_create', 'Create a Markdown note, preference or skill. For a skill, use skills/name/SKILL.md and provide name and description in YAML frontmatter.',
    z.object({ shared: z.boolean().default(false), path: z.string().max(240), content: z.string().max(30_000) }),
    input => {
      const doc = knowledge.create(agentId, { repo: input.shared ? 'shared' : agentId, path: input.path, content: input.content })
      state.part({ type: 'document', id: doc.id, title: doc.title, revision: doc.revision })
      return { id: doc.id, revision: doc.revision }
    }, { sensitive: true })
  register('knowledge_edit', 'Save the full Markdown source of a document using its current revision.', z.object({
    id: identifier, revision: z.string().max(96), content: z.string().max(30_000),
  }), input => {
    const doc = knowledge.update(agentId, input.id, input.revision, input.content)
    state.part({ type: 'document', id: doc.id, title: doc.title, revision: doc.revision })
    return { id: doc.id, revision: doc.revision }
  }, { sensitive: true })
  register('knowledge_archive', 'Archive or restore a document or Markdown skill in discovery.', z.object({
    id: identifier, revision: z.string().max(96), archived: z.boolean(),
  }), input => {
    const doc = knowledge.archive(agentId, input.id, input.revision, input.archived)
    return { id: doc.id, revision: doc.revision, archived: doc.archived }
  }, { sensitive: true })
  register('convo_attachment', 'Read an attached UTF-8 file by reference.', z.object({ id: identifier }), input => {
    const file = convos.readAttachment(input.id, agentId, run.convo_id ?? undefined)
    if (file.mime !== 'text/plain') throw new AppError(415, 'Use the image or PDF attached to the latest message.')
    return { name: file.name, content: file.bytes.toString('utf8').slice(0, 8000) }
  }, { allowed: () => Boolean(run.convo_id), sensitive: true })

  register('workspace_table', 'Create a persistent editable comparison or data table for the user.', tableInput, input => {
    const artifact = components.saveArtifact(input, agentId)
    state.part({ type: 'artifact', id: artifact.id })
    return { id: artifact.id, revision: artifact.revision }
  })
  register('workspace_todo', 'Add a personal todo to the current agent’s space.', todoInput.pick({ title: true, project: true, dueAt: true }),
    input => components.saveTodo({ ...input, agentId, done: false }))
  register('workspace_reminder', 'Set a one-off reminder the user requested.', z.object({
    title: z.string().trim().min(1).max(240), dueAt: dateTime,
  }), input => components.remind(input))

  register('calendar_list', 'List selected calendars and events over a requested time window.', z.object({
    from: dateTime, through: dateTime,
  }), input => {
    const key = requireAccount()
    const connection = connections.authorize(key, 'calendar', agentId)
    const selected = connections.calendars(key).filter(item => item.selected)
    const viewId = components.view('calendar', key)
    state.part({ type: 'live', id: viewId, service: 'calendar' })
    return { calendars: selected, events: connections.calendar(key, agentId, input.from, input.through).slice(0, 40), sync: connection.sync }
  }, { allowed: () => has('calendar'), sensitive: true })
  register('mail_inbox', 'List recent Gmail inbox headers and unread status.', z.object({ limit: z.number().int().min(1).max(25).default(8) }), input => {
    const key = requireAccount()
    const connection = connections.authorize(key, 'mail', agentId)
    state.part({ type: 'live', id: components.view('mail', key), service: 'mail' })
    return { messages: connections.inbox(key, agentId).slice(0, input.limit), sync: connection.sync }
  }, { allowed: () => has('mail'), sensitive: true })
  register('mail_read', 'Read the text body of a specific email from the authorized Gmail account.',
    z.object({ id: z.string().max(240) }), async input => {
      const message = await connections.readMail(requireAccount(), agentId, input.id, signal)
      return { ...message, body: message.body.slice(0, 8000) }
    }, { allowed: () => has('mail'), sensitive: true })

  const propose = (action: z.output<typeof externalAction>, accountId: string) => {
    connections.checkAction(accountId, action, agentId)
    const approval = tasks.propose(action, accountId, origin)
    state.part({ type: 'approval', id: approval.id })
    state.approval(approval.id)
    return { status: 'awaiting approval', approvalId: approval.id }
  }
  register('connection_propose_write', 'Request approval for an exact Calendar create/update or Gmail draft/send. This stops the run until the user decides.',
    z.object({ action: externalAction }), input => {
      if (input.action.type === 'schedule.enable') throw new AppError(400, 'Use schedule_propose for recurring work.')
      return propose(input.action, requireAccount())
    }, { allowed: () => has('calendar', true) || has('mail', true), sensitive: true })
  register('schedule_propose', 'Suggest a recurring or one-off background task. The user must approve it before it is enabled.',
    scheduleInput, input => propose({ type: 'schedule.enable', schedule: { ...input, agentId } }, 'workspace'))

  register('agents_list', 'Find other agents that can share calendar availability.', z.object({}), () =>
    agents.list().filter(item => item.enabled && item.allowAvailability && item.id !== agentId)
      .map(item => ({ id: item.id, name: item.name })))
  register('task_delegate_availability', 'Ask another authorized agent for busy windows. Returns only dates and times, with no event details. Wait only when necessary.',
    z.object({ agentId: identifier, from: dateTime, through: dateTime, wait: z.boolean().default(false) }), input => {
      if (!agents.active(input.agentId).allowAvailability) throw new AppError(403, 'The recipient cannot share availability.')
      const task = tasks.delegate(origin, input.agentId, { from: input.from, through: input.through })
      state.part({ type: 'task', id: task.id })
      if (input.wait) state.dependency(task.id)
      return { taskId: task.id, status: task.status }
    }, { allowed: () => !run.task_id || tasks.task(run.task_id).source !== 'agent' })
  register('task_result', 'Check status or authorized availability output of a task delegated by this agent.',
    z.object({ id: identifier }), input => {
      const task = tasks.task(input.id)
      const member = agents.active(task.agent_id)
      const accountId = agents.accountFor(member.id)
      if (!member.allowAvailability || !accountId) throw new AppError(403, 'Availability sharing was revoked.')
      connections.authorize(accountId, 'calendar', member.id)
      return tasks.delegatedResult(agentId, input.id)
    }, { sensitive: true })

  register('web_search', 'Find public webpages with Brave Search using a concise public query.', z.object({ query: z.string().trim().min(1).max(300) }),
    async input => {
      const url = new URL('https://api.search.brave.com/res/v1/web/search')
      url.search = new URLSearchParams({ q: input.query, count: '6' }).toString()
      const response = await fetch(url, { headers: { 'X-Subscription-Token': config.braveKey! }, redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) })
      if (!response.ok) throw new AppError(502, 'Brave Search could not complete the request.')
      const data = await response.json() as { web?: { results?: { title: string; description: string; url: string }[] } }
      if (!agent().grants.web) throw new AppError(403, 'Web research access was revoked.')
      return data.web?.results?.slice(0, 6).map(item => ({
        title: item.title.slice(0, 240), url: item.url.slice(0, 1200), snippet: item.description.slice(0, 600),
      })) ?? []
    }, { allowed: () => Boolean(config.braveKey && agent().grants.web) })

  const mcpAllowed = () => Boolean(agent().grants.mcp && mcp.list().length)
  register('mcp_list', 'List MCP read tools that the owner explicitly allowed.', z.object({}), () => mcp.list(), { allowed: mcpAllowed })
  register('mcp_schema', 'Discover the validated input schema for a trusted MCP read tool.',
    z.object({ id: z.string().max(120) }), input => mcp.describe(input.id, signal), { allowed: mcpAllowed })
  register('mcp_read', 'Call a configured MCP read tool using its current schema.', z.object({ id: z.string().max(120),
    arguments: z.record(z.string(), z.unknown()) }), input => mcp.call(input.id, input.arguments, signal, () => {
    if (!mcpAllowed()) throw new AppError(403, 'MCP access was revoked.')
  }), { allowed: mcpAllowed, sensitive: true })

  register('discover_tools', 'Discover capabilities for Markdown, tasks, tables, Gmail, Calendar, scheduling, web or trusted MCP.', z.object({
    query: z.string().max(150).default(''),
  }), input => {
    const words = input.query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    const available = [...descriptions].filter(([, entry]) => entry.allowed())
    const matches = available.filter(([name, entry]) => !words.length ||
      words.some(word => `${name} ${entry.description}`.toLowerCase().includes(word)))
    const selected = (matches.length ? matches : available).slice(0, 16)
    for (const [name] of selected) active.add(name)
    return selected.map(([name, entry]) => ({ name, description: entry.description }))
  }, { initial: true })

  return { tools: registry, active: () => Array.from(active).filter(key => descriptions.get(key)?.allowed()),
    capabilities: () => [...descriptions].filter(([, entry]) => entry.allowed()).map(([name]) => name) }
}
