import type { Artifact, LiveView, Pin, Reminder, Table, Todo } from '../../../packages/contracts/index.js'
import { AppError, decode, id, json, now } from './db.js'
import type { Store } from './db.js'
import type { Events } from './events.js'
import type { Agents } from './agents.js'
import type { Knowledge } from './knowledge.js'

type ArtifactRow = { id: string; agent_id: string | null; revision: number; data: string; updated_at: string }
type TodoRow = { id: string; title: string; agentId: string | null; dueAt: string | null; project: string; done: number }

const artifactView = (row: ArtifactRow): Artifact => ({
  id: row.id, type: 'table', version: 1, revision: row.revision, data: decode(row.data), agentId: row.agent_id, updatedAt: row.updated_at,
})
const todoSelect = 'SELECT id, title, agent_id AS agentId, due_at AS dueAt, project, done FROM todos'

export class Components {
  constructor(private store: Store, private agents: Agents, private knowledge: Knowledge, private events: Events) {}

  todos() {
    return this.store.all<TodoRow>(`${todoSelect} ORDER BY created_at, rowid`).map(row => ({ ...row, done: Boolean(row.done) }))
  }

  saveTodo(input: Omit<Todo, 'id'>, key = id()) {
    if (input.agentId) this.agents.get(input.agentId)
    this.store.run(`INSERT INTO todos VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET title = excluded.title, done = excluded.done, due_at = excluded.due_at,
      agent_id = excluded.agent_id, project = excluded.project`, key, input.agentId, input.title, Number(input.done), input.dueAt, input.project, now())
    this.events.changed('todos', key)
    return { ...input, id: key }
  }

  reminders() {
    return this.store.all<{ id: string; title: string; dueAt: string; fired: number }>('SELECT id, title, due_at AS dueAt, fired FROM reminders ORDER BY due_at')
      .map(row => ({ ...row, fired: Boolean(row.fired) }))
  }

  remind(input: Pick<Reminder, 'title' | 'dueAt'>) {
    const key = id()
    this.store.run('INSERT INTO reminders (id, title, due_at) VALUES (?, ?, ?)', key, input.title, input.dueAt)
    this.events.changed('reminders', key)
    return { ...input, id: key, fired: false }
  }

  artifacts() { return this.store.all<ArtifactRow>('SELECT * FROM artifacts ORDER BY updated_at DESC').map(artifactView) }

  artifact(key: string) { return artifactView(this.store.require<ArtifactRow>('SELECT * FROM artifacts WHERE id = ?', key)) }

  saveArtifact(data: Table, agent: string | null, existing?: { id: string; revision: number }) {
    const key = existing?.id ?? id()
    const time = now()
    this.store.transaction(() => {
      if (existing) {
        const previous = this.artifact(existing.id)
        if (agent && previous.agentId !== agent) throw new AppError(403, 'This agent cannot modify the table.')
        const updated = this.store.run('UPDATE artifacts SET data = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?',
          json(data), time, key, existing.revision)
        if (!updated.changes) throw new AppError(409, 'This table already has a newer revision.')
      } else {
        this.store.run('INSERT INTO artifacts VALUES (?, ?, ?, 1, 1, ?, ?)', key, agent, 'table', json(data), time)
      }
      this.store.run('INSERT INTO artifact_revisions VALUES (?, ?, ?, ?)', key, (existing?.revision ?? 0) + 1, json(data), time)
    })
    this.events.changed('artifacts', key)
    return this.artifact(key)
  }

  artifactRevisions(key: string) {
    this.artifact(key)
    return this.store.all<{ revision: number; data: string; createdAt: string }>(
      'SELECT revision, data, created_at AS createdAt FROM artifact_revisions WHERE artifact_id = ? ORDER BY revision DESC', key)
      .map(row => ({ ...row, data: decode<Table>(row.data) }))
  }

  views() {
    return this.store.all<LiveView>('SELECT id, service, account_id AS accountId, resource_id AS resourceId FROM live_views')
  }

  view(service: LiveView['service'], account: string, resource = 'all') {
    const existing = this.store.get<{ id: string }>('SELECT id FROM live_views WHERE service = ? AND account_id = ? AND resource_id = ?', service, account, resource)
    if (existing) return existing.id
    const key = id()
    this.store.run('INSERT INTO live_views VALUES (?, ?, ?, ?)', key, service, account, resource)
    this.events.changed('views', key)
    return key
  }

  pins() { return this.store.all<Pin>('SELECT id, scope, kind, target_id AS targetId FROM pins ORDER BY rowid') }

  pin(input: Omit<Pin, 'id'>) {
    if (input.scope !== 'dashboard') this.agents.get(input.scope)
    if (input.kind === 'artifact') this.artifact(input.targetId)
    if (input.kind === 'document') this.knowledge.get(null, input.targetId, false)
    if (input.kind === 'live') this.store.require('SELECT 1 FROM live_views WHERE id = ?', input.targetId)
    this.store.run('INSERT OR IGNORE INTO pins VALUES (?, ?, ?, ?)', id(), input.scope, input.kind, input.targetId)
    this.events.changed('pins')
    return this.pins()
  }

  unpin(key: string) {
    this.store.run('DELETE FROM pins WHERE id = ?', key)
    this.events.changed('pins')
  }
}
