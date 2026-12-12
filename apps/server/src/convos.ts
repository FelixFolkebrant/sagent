import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { z } from 'zod'
import type { Convo, ConvoDetail, Message, MessagePart, Reference, Run, convoInput, messageInput } from '../../../packages/contracts/index.js'
import { AppError, decode, ftsQuery, id, json, now } from './db.js'
import type { Store } from './db.js'
import type { Agents } from './agents.js'
import type { Events } from './events.js'
import type { Knowledge } from './knowledge.js'

type Room = {
  id: string; title: string; agent_id: string; settled: number; snoozed_until: string | null
  working: number; pending: number; created_at: string; updated_at: string
}
export type MessageRow = {
  id: string; convo_id: string; agent_id: string | null; run_id: string | null; parts: string
  status: Message['status']; sensitive: number; created_at: string; rowid: number
}
export type Turn = {
  id: string; convo_id: string; user_message_id: string | null; agent_ids: string; next_index: number
  status: 'queued' | 'running' | 'complete' | 'cancelled'; prompt: string | null; trigger: string; created_at: string
}
export type RunRow = {
  id: string; agent_id: string; convo_id: string | null; task_id: string | null; turn_id: string | null; message_id: string | null
  status: Run['status']; trigger: string; reason: string | null; started_at: string; ended_at: string | null
  input_tokens: number; output_tokens: number; cost: number; steps: number
}
type Attachment = { id: string; name: string; mime: string; size: number; convo_id: string; agent_ids: string; message_id: string | null }
const roomSql = `SELECT convos.*,
  (EXISTS (SELECT 1 FROM runs WHERE convo_id = convos.id AND status = 'running')
    OR EXISTS (SELECT 1 FROM tasks WHERE convo_id = convos.id AND status IN ('queued', 'running', 'waiting'))) AS working,
  (SELECT count(*) FROM turns WHERE convo_id = convos.id AND status = 'queued') AS pending
  FROM convos`

export function mapRun(row: RunRow): Run {
  return {
    id: row.id, agentId: row.agent_id, convoId: row.convo_id, taskId: row.task_id, messageId: row.message_id, turnId: row.turn_id,
    status: row.status, reason: row.reason, startedAt: row.started_at, endedAt: row.ended_at,
    inputTokens: row.input_tokens, outputTokens: row.output_tokens, cost: row.cost, steps: row.steps,
  }
}

export function mapMessage(row: MessageRow): Message {
  return {
    id: row.id, convoId: row.convo_id, sender: row.agent_id ? 'agent' : 'user', agentId: row.agent_id, runId: row.run_id,
    parts: decode(row.parts), status: row.status, createdAt: row.created_at,
  }
}
export const messageText = (parts: MessagePart[]) => parts.filter(part => part.type === 'text').map(part => part.text).join('\n')

export class Convos {
  constructor(private store: Store, private agents: Agents, private knowledge: Knowledge,
    private events: Events, private attachmentsDir: string) {
    mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 })
  }

  private map(row: Room): Convo {
    return {
      id: row.id, title: row.title, agentId: row.agent_id,
      participantIds: this.store.all<{ agent_id: string }>('SELECT agent_id FROM convo_members WHERE convo_id = ? ORDER BY rowid', row.id).map(member => member.agent_id),
      settled: Boolean(row.settled), snoozedUntil: row.snoozed_until && row.snoozed_until > now() ? row.snoozed_until : null,
      working: Boolean(row.working), createdAt: row.created_at, updatedAt: row.updated_at, pendingCount: row.pending,
    }
  }

  list() { return this.store.all<Room>(`${roomSql} ORDER BY updated_at DESC, rowid DESC`).map(row => this.map(row)) }
  get(key: string) { return this.map(this.store.require<Room>(`${roomSql} WHERE id = ?`, key)) }

  detail(key: string, before?: string): ConvoDetail {
    const convo = this.get(key)
    const limit = before
      ? this.store.require<{ rowid: number }>('SELECT rowid FROM messages WHERE convo_id = ? AND id = ?', key, before).rowid
      : Number.MAX_SAFE_INTEGER
    return {
      convo, messages: this.store.all<MessageRow>('SELECT rowid, * FROM messages WHERE convo_id = ? AND rowid < ? ORDER BY rowid DESC LIMIT 200', key, limit)
        .reverse().map(mapMessage),
      runs: this.store.all<RunRow>('SELECT * FROM runs WHERE convo_id = ? ORDER BY rowid DESC LIMIT 200', key).reverse().map(mapRun),
      documentIds: this.store.all<{ document_id: string }>('SELECT document_id FROM document_convos WHERE convo_id = ?', key).map(row => row.document_id),
    }
  }

  search(query: string) {
    const term = ftsQuery(query)
    if (!term) return []
    const keys = new Set(this.store.all<{ convo_id: string }>('SELECT convo_id FROM convo_search WHERE convo_search MATCH ? ORDER BY rank LIMIT 100', term)
      .map(row => row.convo_id))
    return this.list().filter(room => keys.has(room.id))
  }

  create(data: z.output<typeof convoInput>, fixtureId?: string) {
    this.agents.active(data.agentId)
    if (data.documentId) this.knowledge.get(data.agentId, data.documentId, false)
    const key = fixtureId ?? id()
    const time = now()
    this.store.transaction(() => {
      this.store.run('INSERT INTO convos (id, title, agent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        key, data.title || 'New convo', data.agentId, time, time)
      this.addMember(key, data.agentId)
      if (data.documentId) this.link(key, data.documentId)
    })
    this.events.changed('convos', key)
    return this.get(key)
  }

  private addMember(key: string, agent: string) {
    this.store.run('INSERT OR IGNORE INTO convo_members VALUES (?, ?)', key, agent)
  }

  update(key: string, input: { title?: string; agentId?: string; participantId?: string; settled?: boolean; snoozedUntil?: string | null }) {
    const room = this.get(key)
    if (input.agentId) this.agents.active(input.agentId)
    if (input.participantId) this.agents.active(input.participantId)
    this.store.transaction(() => {
      if (input.participantId) this.addMember(key, input.participantId)
      if (input.agentId) this.addMember(key, input.agentId)
      this.store.run('UPDATE convos SET title = ?, agent_id = ?, settled = ?, snoozed_until = ? WHERE id = ?',
        input.title ?? room.title, input.agentId ?? room.agentId, Number(input.settled ?? room.settled),
        input.snoozedUntil === undefined ? room.snoozedUntil : input.snoozedUntil, key)
    })
    this.events.changed('convos', key)
    this.events.convo(key)
    return this.get(key)
  }

  link(convo: string, doc: string) {
    this.store.run('INSERT OR IGNORE INTO document_convos VALUES (?, ?)', doc, convo)
  }

  insertMessage(convo: string, agent: string | null, parts: MessagePart[], run: string | null = null, status: Message['status'] = 'complete') {
    const key = id()
    this.store.run('INSERT INTO messages (id, convo_id, agent_id, run_id, parts, search_text, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      key, convo, agent, run, json(parts), messageText(parts), status, now())
    return key
  }

  saveMessage(key: string, parts: MessagePart[], status: Message['status'], sensitive: boolean) {
    this.store.run('UPDATE messages SET parts = ?, search_text = ?, status = ?, sensitive = ? WHERE id = ?',
      json(parts), status === 'streaming' ? '' : messageText(parts), status, Number(sensitive), key)
  }

  private targets(room: Convo, input: z.output<typeof messageInput>) {
    if (input.agentIds?.length) return [...new Set(input.agentIds)]
    const mentions = new Set<string>()
    const byName = this.agents.list().filter(agent => agent.enabled).sort((a, b) => b.name.length - a.name.length)
    for (const match of input.text.matchAll(/@(?:"([^"\n]+)"|([^@\n]+))/g)) {
      const phrase = (match[1] ?? match[2]).trim().toLowerCase()
      const agent = byName.find(item => {
        const name = item.name.toLowerCase()
        const slug = name.replace(/\s+/g, '-')
        return [name, slug].some(alias => phrase === alias || (phrase.startsWith(alias) && /^\W/.test(phrase.slice(alias.length))))
      })
      if (agent) mentions.add(agent.id)
    }
    return mentions.size ? [...mentions] : [room.agentId]
  }

  significantPart(convo: string, targets: string[], ref: Reference): MessagePart {
    if (ref.type === 'attachment') {
      const attachment = this.attachment(ref.id)
      if (attachment.convo_id !== convo || attachment.message_id) throw new AppError(409, 'This file is unavailable for this message.')
      return { type: 'attachment', id: ref.id, name: attachment.name, mime: attachment.mime }
    }
    const document = this.knowledge.get(null, ref.id, false)
    for (const target of targets) this.knowledge.get(target, ref.id, false)
    if (ref.revision && ref.revision !== document.revision) throw new AppError(409, 'The attached document has changed.')
    const { start, end } = ref.selection ?? {}
    if (start !== undefined && end !== undefined && (end > document.content.length || end <= start || end - start > 10000)) {
      throw new AppError(400, 'Select up to 10,000 characters from the current revision.')
    }
    return { type: 'document', id: ref.id, revision: document.revision, title: document.title,
      start, end, excerpt: start !== undefined ? document.content.slice(start, end) : undefined }
  }

  submit(key: string, input: z.output<typeof messageInput>) {
    const existing = this.store.get<Turn>('SELECT * FROM turns WHERE id = ?', input.requestId)
    if (existing) {
      if (existing.convo_id !== key || existing.trigger !== 'message') throw new AppError(409, 'Request ID already in use.')
      return { requestId: existing.id, messageId: existing.user_message_id }
    }
    const room = this.get(key)
    if (room.pendingCount >= 16) throw new AppError(429, 'This convo already has 16 queued responses.')
    const targets = this.targets(room, input)
    for (const target of targets) this.agents.active(target)
    let parts: MessagePart[] = input.text ? [{ type: 'text', text: input.text }] : []
    const refs = new Set<string>()
    for (const ref of input.references) {
      if (refs.has(ref.id)) continue
      refs.add(ref.id)
      parts = [...parts, this.significantPart(key, targets, ref)]
    }
    const message = this.store.transaction(() => {
      const message = this.insertMessage(key, null, parts)
      for (const part of parts) {
        if (part.type === 'attachment') {
          this.store.run('UPDATE attachments SET message_id = ?, agent_ids = ? WHERE id = ?', message, json(targets), part.id)
        }
        if (part.type === 'document') this.link(key, part.id)
      }
      if (!input.guest) for (const target of targets) this.addMember(key, target)
      const focus = input.guest ? room.agentId : targets[0]
      const title = room.title === 'New convo' && input.text ? input.text.replace(/\s+/g, ' ').slice(0, 62) : room.title
      this.store.run('UPDATE convos SET title = ?, agent_id = ?, settled = 0, snoozed_until = NULL, updated_at = ? WHERE id = ?',
        title, focus, now(), key)
      this.store.run('INSERT INTO turns (id, convo_id, user_message_id, agent_ids, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        input.requestId, key, message, json(targets), 'queued', now())
      return message
    })
    this.events.changed('convos', key)
    this.events.convo(key)
    return { requestId: input.requestId, messageId: message }
  }

  enqueueContinuation(key: string, agent: string, prompt: string, turnId: string, trigger: string) {
    this.store.run(`INSERT OR IGNORE INTO turns (id, convo_id, agent_ids, status, prompt, trigger, created_at)
      VALUES (?, ?, ?, 'queued', ?, ?, ?)`, turnId, key, json([agent]), prompt, trigger, now())
  }

  upload(convo: string, name: string, mime: string, bytes: Buffer) {
    this.get(convo)
    if (bytes.length > 6 * 1024 * 1024 || bytes.length < 1) throw new AppError(413, 'Files must be between 1 byte and 6 MB.')
    const filename = basename(name).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 200)
    if (/\.(md|txt|csv|json)$/i.test(filename)) mime = 'text/plain'
    const valid = {
      'image/png': bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
      'image/jpeg': bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
      'application/pdf': bytes.subarray(0, 5).toString() === '%PDF-',
      'text/plain': !bytes.includes(0) && !bytes.toString('utf8').includes('\uFFFD'),
    }
    if (!filename || !valid[mime as keyof typeof valid]) throw new AppError(415, 'Choose a UTF-8 text file, PNG, JPEG or PDF.')
    const key = id()
    writeFileSync(join(this.attachmentsDir, key), bytes, { flag: 'wx', mode: 0o600 })
    this.store.run('INSERT INTO attachments (id, convo_id, name, mime, size) VALUES (?, ?, ?, ?, ?)', key, convo, filename, mime, bytes.length)
    return { type: 'attachment' as const, id: key, name: filename, mime }
  }

  private attachment(key: string) { return this.store.require<Attachment>('SELECT * FROM attachments WHERE id = ?', key) }

  readAttachment(key: string, agent: string | null = null, convo?: string) {
    const file = this.attachment(key)
    if (agent && (!decode<string[]>(file.agent_ids).includes(agent) || !convo || file.convo_id !== convo)) {
      throw new AppError(403, 'This attachment is unavailable to the current agent.')
    }
    return { ...file, bytes: readFileSync(join(this.attachmentsDir, file.id)) }
  }

  history(turn: Turn) {
    const end = turn.user_message_id
      ? this.store.require<{ rowid: number }>('SELECT rowid FROM messages WHERE id = ?', turn.user_message_id).rowid
      : Number.MAX_SAFE_INTEGER
    const history = this.store.all<MessageRow>(`SELECT messages.rowid, messages.* FROM messages
      LEFT JOIN runs ON runs.id = messages.run_id
      LEFT JOIN turns ON turns.id = runs.turn_id
      LEFT JOIN messages AS user ON user.id = turns.user_message_id
      WHERE messages.convo_id = ? AND messages.status <> 'streaming'
        AND ((messages.agent_id IS NULL AND messages.rowid <= ?) OR
          (messages.agent_id IS NOT NULL AND COALESCE(user.rowid, 0) <= ?))
      ORDER BY messages.rowid DESC LIMIT 70`, turn.convo_id, end, end)
    return history.reverse()
  }
}
