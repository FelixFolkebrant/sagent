import { z } from 'zod'

export const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,80}$/)
export const dateTime = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString())
export const grant = z.enum(['none', 'read', 'edit'])
export const agentInput = z.object({
  name: z.string().trim().min(1).max(64),
  avatar: z.enum(['assistant', 'project', 'study', 'outreach']).default('project'),
  instructions: z.string().max(8000).default(''),
  model: z.string().trim().max(150).default(''),
  voice: z.string().trim().max(80).default(''),
  enabled: z.boolean().default(true),
  shared: grant.default('none'),
  allowAvailability: z.boolean().default(false),
  grants: z.object({ calendar: grant, mail: grant, web: z.boolean(), mcp: z.boolean() })
    .default({ calendar: 'none', mail: 'none', web: false, mcp: false }),
  maxSteps: z.number().int().min(1).max(20).default(8),
  maxTokens: z.number().int().min(512).max(100_000).default(24_000),
  maxSeconds: z.number().int().min(5).max(300).default(90),
  maxCost: z.number().positive().max(10).default(0.25),
})
export type AgentInput = z.input<typeof agentInput>
export type Agent = z.output<typeof agentInput> & { id: string; createdAt: string; working: boolean }

export const reference = z.discriminatedUnion('type', [
  z.object({ type: z.literal('document'), id: identifier, revision: z.string().max(96).optional(),
    selection: z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative() }).optional() }),
  z.object({ type: z.literal('attachment'), id: identifier }),
])
export type Reference = z.infer<typeof reference>
export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'speech'; text: string }
  | { type: 'document'; id: string; title: string; revision: string; excerpt?: string; start?: number; end?: number }
  | { type: 'attachment'; id: string; name: string; mime: string }
  | { type: 'artifact'; id: string }
  | { type: 'task'; id: string }
  | { type: 'approval'; id: string }
  | { type: 'live'; id: string; service: 'calendar' | 'mail' }
export type Message = {
  id: string; convoId: string; sender: 'user' | 'agent'; agentId: string | null; runId: string | null
  parts: MessagePart[]; status: 'complete' | 'streaming' | 'interrupted' | 'failed'; createdAt: string
}
export const messageInput = z.object({
  requestId: identifier,
  text: z.string().trim().max(24_000).default(''),
  references: z.array(reference).max(6).default([]),
  agentIds: z.array(identifier).max(6).optional(),
  guest: z.boolean().default(false),
}).refine(value => value.text.length > 0 || value.references.length > 0, 'Write a message or attach a resource.')

export const convoInput = z.object({
  title: z.string().trim().max(180).default('New convo'),
  agentId: identifier,
  documentId: identifier.optional(),
})
export type Convo = {
  id: string; title: string; agentId: string; participantIds: string[]
  settled: boolean; snoozedUntil: string | null; working: boolean; pendingCount: number
  createdAt: string; updatedAt: string
}
export type Run = {
  id: string; agentId: string; convoId: string | null; taskId: string | null; messageId: string | null; turnId: string | null
  status: 'running' | 'completed' | 'cancelled' | 'failed' | 'interrupted' | 'waiting'
  reason: string | null; startedAt: string; endedAt: string | null
  inputTokens: number; outputTokens: number; cost: number; steps: number
}

export const documentInput = z.object({
  repo: identifier.default('shared'),
  path: z.string().trim().min(1).max(240),
  content: z.string().max(200_000).default(''),
})
export type DocumentSummary = {
  id: string; repo: string; path: string; title: string; revision: string; updatedAt: string
  tags: string[]; skill: boolean; archived: boolean; description?: string
}
export type Document = DocumentSummary & { content: string; links: DocumentSummary[]; backlinks: DocumentSummary[]; convoIds: string[] }
export type Revision = { id: string; author: string; date: string; subject: string }

export const tableInput = z.object({
  title: z.string().trim().min(1).max(120),
  columns: z.array(z.string().max(120)).min(1).max(12),
  rows: z.array(z.array(z.string().max(800)).max(12)).max(100),
}).refine(table => table.rows.every(row => row.length === table.columns.length), 'Every row must match the column count.')
export type Table = z.infer<typeof tableInput>
export type Artifact = {
  id: string; type: 'table'; version: 1; revision: number; data: Table; agentId: string | null; updatedAt: string
}
export const pinInput = z.object({
  scope: identifier,
  kind: z.enum(['artifact', 'document', 'live']),
  targetId: identifier,
})
export type Pin = z.infer<typeof pinInput> & { id: string }
export type LiveView = { id: string; service: 'calendar' | 'mail'; accountId: string; resourceId: string }

export const todoInput = z.object({
  title: z.string().trim().min(1).max(240), done: z.boolean().default(false), agentId: identifier.nullable().default(null),
  dueAt: dateTime.nullable().default(null), project: z.string().trim().max(120).default(''),
})
export type Todo = z.infer<typeof todoInput> & { id: string }
export type Reminder = { id: string; title: string; dueAt: string; fired: boolean }

export const taskInput = z.object({
  agentId: identifier, title: z.string().trim().min(1).max(180), request: z.string().trim().min(1).max(12000),
  dependsOn: identifier.optional(),
})
export type Task = {
  id: string; agentId: string; title: string; request: string; requesterId: string | null
  convoId: string | null; parentId: string | null; scheduleId: string | null; dependsOn: string | null
  source: 'user' | 'agent' | 'schedule'; attempts: number
  status: 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled'
  result: string | null; parts: MessagePart[]; reason: string | null; createdAt: string; updatedAt: string
  availability: { from: string; through: string; busy: { start: string; end: string }[]; complete: boolean } | null
}
export const scheduleInput = z.object({
  agentId: identifier, title: z.string().trim().min(1).max(180), request: z.string().trim().min(1).max(12000),
  cron: z.string().trim().max(100).nullable().default(null), at: dateTime.nullable().default(null),
  timezone: z.string().trim().min(1).max(80).default('Europe/Stockholm'),
  enabled: z.boolean().default(true), missed: z.enum(['latest', 'skip']).default('latest'),
}).refine(value => Boolean(value.cron) !== Boolean(value.at), 'Choose one time or a cron expression.')
export type Schedule = z.infer<typeof scheduleInput> & { id: string; nextAt: string | null }
export type Notification = {
  id: string; kind: 'task' | 'approval' | 'reminder' | 'schedule'; targetId: string
  agentId: string | null; title: string; read: boolean; createdAt: string
}

export const externalAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('calendar.create'), calendarId: z.string().min(1).max(240),
    title: z.string().trim().min(1).max(300), start: dateTime, end: dateTime }),
  z.object({ type: z.literal('calendar.update'), calendarId: z.string().min(1).max(240), eventId: z.string().min(1).max(240),
    title: z.string().trim().min(1).max(300), start: dateTime, end: dateTime, revision: z.string().min(1).max(200) }),
  z.object({ type: z.literal('mail.draft'), to: z.email().max(254), subject: z.string().max(998), body: z.string().min(1).max(16000),
    replyToId: z.string().min(1).max(240).optional() }),
  z.object({ type: z.literal('mail.send'), to: z.email().max(254), subject: z.string().max(998), body: z.string().min(1).max(16000),
    replyToId: z.string().min(1).max(240).optional() }),
  z.object({ type: z.literal('schedule.enable'), schedule: scheduleInput }),
]).superRefine((value, context) => {
  if ('start' in value && value.start >= value.end) context.addIssue({ code: 'custom', message: 'End must be after start.' })
  if ('subject' in value && /[\r\n]/.test(value.subject)) context.addIssue({ code: 'custom', message: 'Use a single-line subject.' })
})
export type ExternalAction = z.infer<typeof externalAction>
export type Approval = {
  id: string; agentId: string | null; accountId: string; action: ExternalAction
  runId: string | null; convoId: string | null; taskId: string | null
  status: 'pending' | 'approved' | 'declined' | 'executing' | 'completed' | 'denied' | 'review' | 'cancelled'
  result: string | null; createdAt: string
}

export type CalendarSource = { id: string; title: string; selected: boolean; writable: boolean }
export type CalendarEvent = {
  id: string; calendarId: string; title: string; start: string; end: string; allDay: boolean
  location: string; revision: string; url: string
}
export type MailItem = {
  id: string; threadId: string; from: string; to: string; subject: string; snippet: string
  receivedAt: string; unread: boolean
}
export type Connection = {
  id: string; label: string; calendar: boolean; mail: boolean; calendarWrite: boolean; mailWrite: boolean
  sync: { service: 'calendar' | 'mail'; updatedAt: string | null; error: string | null }[]
}
export const catalogKind = z.enum(['voice', 'model'])
export const catalogId = z.string().trim().min(1).max(150)
export type CatalogKind = z.infer<typeof catalogKind>
export type ModelOption = { id: string; name: string }
export type CatalogOption = ModelOption & { enabled: boolean; previewUrl?: string }
export type AgentCatalog = { defaultId: string; options: CatalogOption[] }
export type Workspace = {
  demo: boolean; model: string; voice: string; googleConfigured: boolean; modelConfigured: boolean
  catalogs: Record<CatalogKind, AgentCatalog>
  agents: Agent[]; convos: Convo[]; documents: DocumentSummary[]; tasks: Task[]; todos: Todo[]
  reminders: Reminder[]; schedules: Schedule[]; notifications: Notification[]; approvals: Approval[]
  artifacts: Artifact[]; pins: Pin[]; views: LiveView[]; connection: Connection | null
}
export type ConvoDetail = { convo: Convo; messages: Message[]; runs: Run[]; documentIds: string[] }
export type WorkspaceEvent =
  | { type: 'workspace.changed'; scope: string; id?: string }
  | { type: 'convo.changed'; convoId: string }
  | { type: 'message.delta'; convoId: string; runId: string; agentId: string; messageId: string; text: string; offset: number }
  | { type: 'connected' }
