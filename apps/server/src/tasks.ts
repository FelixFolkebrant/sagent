import { CronExpressionParser } from 'cron-parser'
import type { Approval, ExternalAction, MessagePart, Notification, Schedule, Task } from '../../../packages/contracts/index.js'
import { AppError, decode, id, json, now } from './db.js'
import type { Store } from './db.js'
import type { Agents } from './agents.js'
import type { Events } from './events.js'

export type TaskRow = {
  id: string; agent_id: string; requester_id: string | null; convo_id: string | null; parent_id: string | null
  origin_run_id: string | null; schedule_id: string | null; title: string; request: string; source: Task['source']
  status: Task['status']; result: string | null; result_parts: string; public_result: string | null; reason: string | null
  depends_on: string | null; attempts: number; available_at: string; created_at: string; updated_at: string
}
type ScheduleRow = { id: string; config: string; enabled: number; next_at: string | null }
export type ApprovalRow = {
  id: string; agent_id: string | null; account_id: string; action: string; run_id: string | null
  convo_id: string | null; task_id: string | null; status: Approval['status']; result: string | null
  created_at: string; continued: number
}

type Origin = { agentId: string; convoId: string | null; taskId: string | null; runId: string }

export const taskView = (row: TaskRow): Task => ({
  id: row.id, agentId: row.agent_id, requesterId: row.requester_id, convoId: row.convo_id, parentId: row.parent_id,
  scheduleId: row.schedule_id, title: row.title, request: row.request, source: row.source, status: row.status,
  result: row.result, parts: decode(row.result_parts), availability: row.public_result ? decode(row.public_result) : null, reason: row.reason, attempts: row.attempts, dependsOn: row.depends_on,
  createdAt: row.created_at, updatedAt: row.updated_at,
})
const scheduleView = (row: ScheduleRow): Schedule => ({
  ...decode<Omit<Schedule, 'id' | 'nextAt'>>(row.config), id: row.id, enabled: Boolean(row.enabled), nextAt: row.next_at,
})
const approvalView = (row: ApprovalRow): Approval => ({
  id: row.id, agentId: row.agent_id, accountId: row.account_id, action: decode(row.action), runId: row.run_id,
  convoId: row.convo_id, taskId: row.task_id, status: row.status, result: row.result, createdAt: row.created_at,
})

export class Tasks {
  constructor(private store: Store, private agents: Agents, private events: Events) {}

  tasks() { return this.store.all<TaskRow>('SELECT * FROM tasks ORDER BY rowid DESC LIMIT 250').map(taskView) }

  task(key: string) { return this.store.require<TaskRow>('SELECT * FROM tasks WHERE id = ?', key) }

  newTask(input: { agentId: string; title: string; request: string; dependsOn?: string | null },
    source: Task['source'] = 'user', origin?: Origin, schedule?: { id: string; occurrence: string }) {
    this.agents.active(input.agentId)
    const dependency = input.dependsOn ? this.task(input.dependsOn) : null
    const key = id()
    const time = now()
    const status = dependency && !['completed', 'failed', 'cancelled'].includes(dependency.status) ? 'waiting' : 'queued'
    this.store.run(`INSERT INTO tasks (id, agent_id, requester_id, convo_id, parent_id, origin_run_id, schedule_id,
      occurrence, title, request, source, status, depends_on, available_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, key, input.agentId, origin?.agentId ?? null,
    origin?.convoId ?? null, origin?.taskId ?? null, origin?.runId ?? null, schedule?.id ?? null,
    schedule?.occurrence ?? null, input.title, input.request, source, status, dependency?.id ?? null, time, time, time)
    if (!schedule) this.events.changed('tasks', key)
    if (origin?.convoId) this.events.convo(origin.convoId)
    return taskView(this.task(key))
  }

  delegate(origin: Origin, agentId: string, input: { from: string; through: string }) {
    if (agentId === origin.agentId) throw new AppError(400, 'Choose another agent.')
    if (origin.taskId && this.task(origin.taskId).source === 'agent') throw new AppError(403, 'Delegated work cannot delegate again.')
    const matches = this.store.require<{ total: number }>(`SELECT count(*) AS total FROM tasks WHERE
      origin_run_id = ? OR (parent_id IS NOT NULL AND parent_id = ?)`, origin.runId, origin.taskId)
    if (matches.total >= 3) throw new AppError(429, 'This request reached its delegation budget.')
    if (Date.parse(input.through) - Date.parse(input.from) > 31 * 86400_000 || input.through <= input.from) {
      throw new AppError(400, 'Choose an availability window of up to 31 days.')
    }
    return this.newTask({ agentId, title: 'Find calendar availability', request: json(input) }, 'agent', origin)
  }

  delegatedResult(agent: string, key: string) {
    const task = this.task(key)
    if (task.requester_id !== agent) throw new AppError(403, 'This task was not delegated by the current agent.')
    return { status: task.status, availability: task.public_result ? decode<unknown>(task.public_result) : null }
  }

  notify(kind: Notification['kind'], key: string, title: string, agent: string | null, convo?: string | null, urgent = false) {
    const timestamp = now()
    const room = convo && this.store.get<{ snoozed_until: string | null }>('SELECT snoozed_until FROM convos WHERE id = ?', convo)
    const visible = !urgent && room && room.snoozed_until && room.snoozed_until > timestamp ? room.snoozed_until : timestamp
    this.store.run('INSERT INTO notifications VALUES (?, ?, ?, ?, ?, 0, ?, ?)', id(), agent, kind, key, title, visible, timestamp)
  }

  notifications() {
    return this.store.all<Omit<Notification, 'read'> & { read: number }>(`SELECT id, kind, target_id AS targetId, agent_id AS agentId,
      title, read, created_at AS createdAt FROM notifications WHERE visible_at <= ? ORDER BY rowid DESC LIMIT 250`, now())
      .map(row => ({ ...row, read: Boolean(row.read) }))
  }

  markRead(key: string) {
    this.store.run('UPDATE notifications SET read = 1 WHERE id = ?', key)
    this.events.changed('notifications')
  }

  finishTask(task: TaskRow, status: Task['status'], result: string | null, reason: string | null, publicResult?: unknown, parts?: MessagePart[]) {
    this.store.transaction(() => {
      this.store.run('UPDATE tasks SET status = ?, result = ?, reason = ?, public_result = ?, result_parts = ?, updated_at = ? WHERE id = ?',
        status, result, reason, publicResult ? json(publicResult) : task.public_result, parts ? json(parts) : task.result_parts, now(), task.id)
      if (['completed', 'failed', 'cancelled'].includes(status)) {
        this.notify('task', task.id, `${task.title} · ${status}`, task.agent_id, task.convo_id, status === 'failed')
      }
    })
    this.events.changed('tasks', task.id)
    if (task.convo_id) this.events.convo(task.convo_id)
  }

  schedules() { return this.store.all<ScheduleRow>('SELECT * FROM schedules ORDER BY created_at DESC').map(scheduleView) }

  private cron(cron: string, timezone: string, from: string) {
    try {
      return CronExpressionParser.parse(cron, { currentDate: from, tz: timezone, strict: false })
    } catch {
      throw new AppError(400, 'Enter a valid cron expression and IANA timezone.')
    }
  }

  saveSchedule(input: Omit<Schedule, 'id' | 'nextAt'>, key = id()) {
    this.agents.get(input.agentId)
    try { new Intl.DateTimeFormat('en', { timeZone: input.timezone }) } catch {
      throw new AppError(400, 'Enter an IANA timezone, such as Europe/Stockholm.')
    }
    if (input.cron && input.cron.trim().split(/\s+/).length !== 5) throw new AppError(400, 'Use five cron fields, for example 0 8 * * 1-5.')
    const next = input.cron ? this.cron(input.cron, input.timezone, now()).next().toISOString() : input.at
    this.store.run(`INSERT INTO schedules VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET agent_id = excluded.agent_id, config = excluded.config,
      next_at = excluded.next_at, enabled = excluded.enabled`,
    key, input.agentId, json(input), next, Number(input.enabled), now())
    this.events.changed('schedules', key)
    return { ...input, id: key, nextAt: next }
  }

  toggleSchedule(key: string, enabled: boolean) {
    this.store.require('SELECT 1 FROM schedules WHERE id = ?', key)
    this.store.run('UPDATE schedules SET enabled = ? WHERE id = ?', Number(enabled), key)
    this.events.changed('schedules', key)
  }

  due(time = now()) {
    const schedules = this.store.all<ScheduleRow>(`SELECT schedules.* FROM schedules JOIN agents ON agents.id = schedules.agent_id
      WHERE schedules.enabled = 1 AND agents.enabled = 1 AND next_at <= ? ORDER BY next_at LIMIT 30`, time)
    for (const row of schedules) {
      this.store.transaction(() => {
        const schedule = scheduleView(row)
        const due = row.next_at!
        const next = schedule.cron ? this.cron(schedule.cron, schedule.timezone, time).next().toISOString() : null
        const latest = schedule.cron ? this.cron(schedule.cron, schedule.timezone, new Date(Date.parse(time) + 1).toISOString()).prev().toISOString() ?? due : due
        const occurrence = latest > due ? latest : due
        const claimed = this.store.run('UPDATE schedules SET next_at = ?, enabled = ? WHERE id = ? AND next_at = ? AND enabled = 1',
          next, Number(Boolean(next)), row.id, due)
        if (!claimed.changes) return
        const running = this.store.get('SELECT 1 FROM tasks WHERE schedule_id = ? AND status IN (?, ?, ?) LIMIT 1', row.id, 'queued', 'running', 'waiting')
        const missed = schedule.missed === 'skip' && Date.parse(time) - Date.parse(occurrence) > 60_000
        if (!running && !missed && !this.store.get('SELECT 1 FROM tasks WHERE schedule_id = ? AND occurrence = ?', row.id, occurrence)) {
          this.newTask(schedule, 'schedule', undefined, { id: row.id, occurrence })
        }
      })
      this.events.changed('schedules', row.id)
    }
    for (const reminder of this.store.all<{ id: string; title: string }>('SELECT id, title FROM reminders WHERE fired = 0 AND due_at <= ?', time)) {
      this.store.transaction(() => {
        this.store.run('UPDATE reminders SET fired = 1 WHERE id = ?', reminder.id)
        this.notify('reminder', reminder.id, reminder.title, null)
      })
      this.events.changed('reminders', reminder.id)
    }
    if (this.store.run('UPDATE convos SET snoozed_until = NULL WHERE snoozed_until <= ?', time).changes) this.events.changed('convos')
  }

  approvals() { return this.store.all<ApprovalRow>('SELECT * FROM approvals ORDER BY rowid DESC LIMIT 250').map(approvalView) }

  approval(key: string) { return this.store.require<ApprovalRow>('SELECT * FROM approvals WHERE id = ?', key) }

  propose(action: ExternalAction, account: string, origin?: Origin) {
    const key = id()
    this.store.transaction(() => {
      this.store.run(`INSERT INTO approvals (id, agent_id, account_id, action, run_id, convo_id, task_id, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`, key, origin?.agentId ?? null, account, json(action),
      origin?.runId ?? null, origin?.convoId ?? null, origin?.taskId ?? null, now())
      this.notify('approval', key, 'Approval requested', origin?.agentId ?? null, origin?.convoId, true)
    })
    this.events.changed('approvals', key)
    return approvalView(this.approval(key))
  }

  decide(key: string, approve: boolean) {
    const status = approve ? 'approved' : 'declined'
    const changed = this.store.run(`UPDATE approvals SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'`, status, now(), key)
    if (!changed.changes) throw new AppError(409, 'This approval has already been resolved.')
    this.events.changed('approvals', key)
    return approvalView(this.approval(key))
  }

  review(key: string) {
    const changed = this.store.run("UPDATE approvals SET status = 'denied', result = 'Reviewed by the owner. No replay.' WHERE id = ? AND status = 'review'", key)
    if (!changed.changes) throw new AppError(409, 'This action is unavailable for review.')
    this.events.changed('approvals', key)
  }

  approvalOutcome(key: string, status: Approval['status'], result: string) {
    this.store.run('UPDATE approvals SET status = ?, result = ? WHERE id = ?', status, result, key)
    this.events.changed('approvals', key)
  }
}
