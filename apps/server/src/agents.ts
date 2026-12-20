import { agentInput } from '../../../packages/contracts/index.js'
import type { Agent, AgentInput } from '../../../packages/contracts/index.js'
import { AppError, decode, id, json, now } from './db.js'
import type { Store } from './db.js'
import type { AgentCatalogs } from './agent-catalog.js'
import type { Events } from './events.js'

type AgentRow = { id: string; config: string; created_at: string; account_id: string | null; working: number }

const agentRows = `SELECT agents.*,
  EXISTS (SELECT 1 FROM runs WHERE agent_id = agents.id AND status = 'running') AS working
  FROM agents`

export class Agents {
  constructor(private store: Store, private catalogs: AgentCatalogs, private events: Events) {}

  private map(row: AgentRow): Agent {
    return { ...agentInput.parse(decode(row.config)), id: row.id, createdAt: row.created_at, working: Boolean(row.working) }
  }

  list() {
    return this.store.all<AgentRow>(`${agentRows} ORDER BY created_at, rowid`).map(row => this.map(row))
  }

  get(agentId: string): Agent {
    return this.map(this.store.require<AgentRow>(`${agentRows} WHERE id = ?`, agentId))
  }

  active(agentId: string) {
    const agent = this.get(agentId)
    if (!agent.enabled) throw new AppError(409, `${agent.name} is disabled.`)
    return agent
  }

  accountFor(agentId: string) {
    return this.store.require<{ account_id: string | null }>('SELECT account_id FROM agents WHERE id = ?', agentId).account_id
  }

  save(input: AgentInput, agentId?: string, fixtureId?: string) {
    const parsed = agentInput.parse(input)
    const existing = agentId ? this.get(agentId) : undefined
    for (const kind of ['model', 'voice'] as const) {
      const { defaultId, options } = this.catalogs.get(kind)
      parsed[kind] ||= defaultId
      if (parsed[kind] !== existing?.[kind] && !options.some(item => item.id === parsed[kind] && item.enabled)) {
        throw new AppError(400, `Choose a ${kind} enabled in Settings.`)
      }
    }
    const agent = parsed
    const account = this.store.get<{ id: string }>('SELECT id FROM connection')
    if (this.store.get('SELECT 1 FROM agents WHERE name = ? AND id <> ?', agent.name, agentId ?? '')) {
      throw new AppError(409, 'An agent already uses this name.')
    }
    const key = agentId ?? fixtureId ?? id()
    if (existing) {
      this.store.run('UPDATE agents SET name = ?, config = ?, enabled = ?, account_id = ? WHERE id = ?',
        agent.name, json(agent), Number(agent.enabled), account?.id ?? null, key)
    } else {
      this.store.run('INSERT INTO agents VALUES (?, ?, ?, ?, ?, ?)',
        key, agent.name, json(agent), Number(agent.enabled), account?.id ?? null, now())
    }
    this.events.changed('agents', key)
    return this.get(key)
  }
}
