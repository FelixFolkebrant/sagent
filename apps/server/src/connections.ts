import type { CalendarEvent, CalendarSource, Connection, ExternalAction, MailItem } from '../../../packages/contracts/index.js'
import { AppError, decode, json, now } from './db.js'
import type { Store } from './db.js'
import type { Config } from './config.js'
import type { Agents } from './agents.js'
import type { Events } from './events.js'
import { Google, GoogleError, googleScopes } from './google.js'

type Account = { id: string; label: string; scopes: string }
type Service = 'calendar' | 'mail'
type CalendarMetadata = { id: string; summary?: string; primary?: boolean; accessRole?: string; deleted?: boolean }
type GoogleEvent = {
  id: string; status?: string; summary?: string; location?: string; etag?: string; htmlLink?: string
  start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string }
  extendedProperties?: { private?: Record<string, string> }
}
type GmailPart = { mimeType?: string; body?: { data?: string }; parts?: GmailPart[]; headers?: { name: string; value: string }[] }
type GmailMessage = { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: GmailPart }
type History = {
  historyId: string; nextPageToken?: string
  history?: { messages?: { id: string }[]; messagesDeleted?: { message: { id: string } }[] }[]
}
type SyncState = { cursor: string | null; updated_at: string | null; error: string | null }

const calendarPath = (calendar: string) => `/calendars/${encodeURIComponent(calendar)}/events`
const mailPath = (message: string) => `/users/me/messages/${encodeURIComponent(message)}`
const syncError = (error: unknown) => error instanceof GoogleError && [400, 401, 403].includes(error.status)
  ? 'Google access needs attention. Check the granted permissions or reconnect.' : 'Sync failed. Showing the last synced data.'
const header = (message: GmailMessage, name: string) => message.payload?.headers?.find(item => item.name.toLowerCase() === name.toLowerCase())?.value ?? ''
const mailItem = (message: GmailMessage): MailItem => ({
  id: message.id, threadId: message.threadId, from: header(message, 'From'), to: header(message, 'To'),
  subject: header(message, 'Subject') || '(No subject)', snippet: message.snippet ?? '',
  receivedAt: new Date(Number(message.internalDate ?? 0)).toISOString(), unread: message.labelIds?.includes('UNREAD') ?? false,
})
const readableBody = (part?: GmailPart): string => {
  if (!part) return ''
  if (part.mimeType === 'text/plain' && part.body?.data) return Buffer.from(part.body.data, 'base64url').toString('utf8')
  return part.parts?.map(readableBody).filter(Boolean).join('\n\n') ?? ''
}

export class Connections {
  readonly google: Google
  private epoch = 0
  private polling: Promise<void> | null = null

  constructor(private store: Store, private config: Config, private agents: Agents, private events: Events, request?: typeof fetch) {
    this.google = new Google(config, request)
  }

  account() { return this.store.get<Account>('SELECT * FROM connection') ?? null }

  view(): Connection | null {
    const account = this.account()
    if (!account) return null
    const scopes = decode<string[]>(account.scopes)
    return {
      id: account.id, label: account.label,
      calendar: scopes.includes(googleScopes.calendar) || scopes.includes(googleScopes.calendarWrite),
      calendarWrite: scopes.includes(googleScopes.calendarWrite),
      mail: scopes.includes(googleScopes.mail),
      mailWrite: scopes.includes(googleScopes.mailWrite),
      sync: this.store.all<{ service: Service; updatedAt: string | null; error: string | null }>(
        "SELECT service, updated_at AS updatedAt, error FROM sync_state WHERE account_id = ? AND resource = '@summary'", account.id),
    }
  }

  async connect(state: string, code: string) {
    const epoch = this.epoch
    const assertCurrent = () => {
      if (this.epoch !== epoch) throw new AppError(409, 'The Google connection changed.')
    }
    const account = await this.google.connect(state, code, this.account()?.id, assertCurrent)
    assertCurrent()
    this.epoch++
    this.store.run(`INSERT INTO connection VALUES (?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET label = excluded.label, scopes = excluded.scopes`, account.id, account.label, json(account.scopes))
    this.events.changed('connections')
    return account.id
  }

  disconnect() {
    this.epoch++
    this.google.disconnect()
    this.store.transaction(() => {
      this.store.run(`UPDATE agents SET account_id = NULL,
        config = json_set(config, '$.grants.calendar', 'none', '$.grants.mail', 'none')`)
      this.store.run('DELETE FROM connection')
      this.store.run('DELETE FROM sync_state')
      this.store.run('DELETE FROM calendars')
      this.store.run('DELETE FROM calendar_events')
      this.store.run('DELETE FROM mail')
    })
    this.events.changed('connections')
  }

  authorize(accountId: string, service: Service, agent: string | null, write = false) {
    const connection = this.view()
    if (!connection || connection.id !== accountId || !connection[service] || (write && !connection[`${service}Write`])) {
      throw new AppError(403, 'This connected account does not allow the requested action.')
    }
    if (agent) {
      const grant = this.agents.active(agent).grants[service]
      if (this.agents.accountFor(agent) !== accountId || grant === 'none' || (write && grant !== 'edit')) {
        throw new AppError(403, 'The agent’s current grants do not allow this action.')
      }
    }
    return connection
  }

  calendars(account: string): CalendarSource[] {
    this.authorize(account, 'calendar', null)
    return this.store.all<Omit<CalendarSource, 'selected' | 'writable'> & { selected: number; writable: number }>(
      'SELECT id, title, selected, writable FROM calendars WHERE account_id = ? ORDER BY title', account)
      .map(row => ({ ...row, selected: Boolean(row.selected), writable: Boolean(row.writable) }))
  }

  select(account: string, keys: string[]) {
    const calendars = this.calendars(account)
    if (keys.some(key => !calendars.some(item => item.id === key))) throw new AppError(400, 'Select available Google calendars.')
    this.epoch++
    this.store.transaction(() => {
      for (const cal of calendars) {
        this.store.run('UPDATE calendars SET selected = ? WHERE account_id = ? AND id = ?', Number(keys.includes(cal.id)), account, cal.id)
        if (keys.includes(cal.id)) continue
        this.store.run('DELETE FROM calendar_events WHERE account_id = ? AND calendar_id = ?', account, cal.id)
        this.store.run('DELETE FROM sync_state WHERE account_id = ? AND service = ? AND resource = ?', account, 'calendar', cal.id)
      }
    })
    this.events.changed('calendar')
  }

  calendar(account: string, agent: string | null, start?: string, end?: string, calendar?: string) {
    this.authorize(account, 'calendar', agent)
    return this.store.all<{ data: string }>(`SELECT calendar_events.data FROM calendar_events
      JOIN calendars ON calendars.account_id = calendar_events.account_id AND calendars.id = calendar_events.calendar_id
      WHERE calendar_events.account_id = ? AND calendars.selected = 1 AND (? IS NULL OR calendars.id = ?)
        AND calendar_events.end > ? AND calendar_events.start < ? ORDER BY calendar_events.start LIMIT 300`,
    account, calendar ?? null, calendar ?? null, start ?? new Date(Date.now() - 24 * 3600_000).toISOString(),
    end ?? new Date(Date.now() + 31 * 86400_000).toISOString()).map(row => decode<CalendarEvent>(row.data))
  }

  availability(agent: string, from: string, through: string) {
    if (!this.agents.active(agent).allowAvailability) throw new AppError(403, 'This agent has no availability sharing grant.')
    const account = this.agents.accountFor(agent)
    if (!account) throw new AppError(403, 'No calendar is connected for this agent.')
    this.authorize(account, 'calendar', agent)
    const sync = this.state(account, 'calendar', '@summary')
    if (!sync?.updated_at || sync.error || (!this.config.demo && Date.now() - Date.parse(sync.updated_at) > 15 * 60_000) ||
      !this.calendars(account).some(calendar => calendar.selected)) {
      throw new AppError(409, 'Calendar availability requires fresh data from a selected calendar.')
    }
    return this.store.all<{ start: string; end: string }>(`SELECT events.start, events.end FROM calendar_events AS events
      JOIN calendars ON calendars.account_id = events.account_id AND calendars.id = events.calendar_id
      WHERE events.account_id = ? AND calendars.selected = 1 AND events.end > ? AND events.start < ? ORDER BY events.start`, account, from, through)
      .reduce<{ start: string; end: string }[]>((windows, event) => {
        const previous = windows.at(-1)
        const start = event.start < from ? from : event.start
        const end = event.end > through ? through : event.end
        if (previous && start <= previous.end) { if (end > previous.end) previous.end = end }
        else windows.push({ start, end })
        return windows
      }, [])
  }

  inbox(account: string, agent: string | null) {
    this.authorize(account, 'mail', agent)
    return this.store.all<{ data: string }>('SELECT data FROM mail WHERE account_id = ? ORDER BY received_at DESC LIMIT 100', account)
      .map(row => decode<MailItem>(row.data))
  }

  async readMail(account: string, agent: string | null, key: string, signal?: AbortSignal) {
    this.authorize(account, 'mail', agent)
    if (this.config.demo) {
      const item = this.inbox(account, agent).find(row => row.id === key)
      if (!item) throw new AppError(404, 'This demo mail was not found.')
      return { ...item, body: item.snippet }
    }
    const message = await this.google.call<GmailMessage>(account, 'mail', mailPath(key), { query: { format: 'full' }, signal,
      beforeSend: () => { this.authorize(account, 'mail', agent) } })
    this.authorize(account, 'mail', agent)
    return { ...mailItem(message), body: readableBody(message.payload).slice(0, 50_000) }
  }

  checkAction(account: string, action: ExternalAction, agent: string | null) {
    if ('calendarId' in action) {
      this.authorize(account, 'calendar', agent, true)
      const calendar = this.calendars(account).find(item => item.id === action.calendarId)
      if (!calendar?.selected || !calendar.writable) throw new AppError(403, 'Choose a selected calendar that allows edits.')
    } else if ('to' in action) this.authorize(account, 'mail', agent, true)
  }

  async write(key: string, account: string, action: ExternalAction, agent: string | null, checkRun: () => void = () => {}) {
    const beforeSend = () => { checkRun(); this.checkAction(account, action, agent) }
    beforeSend()
    if (this.config.demo) {
      const result = 'Demo action recorded.'
      this.store.run('INSERT INTO fixture_writes VALUES (?, ?, ?)', key, json(action), result)
      if ('calendarId' in action) {
        const event: CalendarEvent = { id: 'eventId' in action ? action.eventId : key, calendarId: action.calendarId,
          title: action.title, start: action.start, end: action.end, allDay: false, location: '', revision: key, url: '' }
        this.saveEvent(account, event)
        this.events.changed('calendar')
      }
      return result
    }
    if ('calendarId' in action) {
      const eventId = key.replaceAll('-', '')
      const body = { summary: action.title, start: { dateTime: action.start }, end: { dateTime: action.end },
        extendedProperties: { private: { sagentApproval: key } } }
      const path = calendarPath(action.calendarId)
      let response: GoogleEvent
      if (action.type === 'calendar.create') {
        try {
          response = await this.google.call<GoogleEvent>(account, 'calendar', path, {
            json: { ...body, id: eventId }, method: 'POST', beforeSend,
          })
        } catch (error) {
          if (!(error instanceof GoogleError) || error.status !== 409) throw error
          response = await this.google.call<GoogleEvent>(account, 'calendar', `${path}/${eventId}`, { beforeSend })
          if (response.extendedProperties?.private?.sagentApproval !== key) throw error
        }
      } else {
        response = await this.google.call<GoogleEvent>(account, 'calendar', `${path}/${encodeURIComponent(action.eventId)}`, {
          json: body, method: 'PATCH', match: action.revision, beforeSend,
        })
      }
      this.epoch++
      const normalized = this.normalizeEvent(action.calendarId, response)
      if (normalized && this.account()?.id === account && this.calendars(account).some(item => item.id === action.calendarId && item.selected)) {
        this.saveEvent(account, normalized)
      }
      this.events.changed('calendar')
      return action.type === 'calendar.create' ? 'Calendar event created.' : 'Calendar event updated.'
    }
    if (!('to' in action)) throw new AppError(400, 'Unknown external action.')
    const headers = [`To: ${action.to}`, `Message-ID: <${key}@sagent.local>`,
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64']
    const words = Array.from(action.subject).reduce<string[]>((chunks, character) => {
      if (!chunks.length || Buffer.byteLength(chunks.at(-1)! + character) > 36) chunks.push(character)
      else chunks[chunks.length - 1] += character
      return chunks
    }, [])
    headers.push(`Subject: ${words.map(word => `=?UTF-8?B?${Buffer.from(word).toString('base64')}?=`).join('\r\n ')}`)
    let threadId: string | undefined
    if (action.replyToId) {
      const reply = await this.google.call<GmailMessage>(account, 'mail', mailPath(action.replyToId), { beforeSend,
        query: { format: 'metadata', metadataHeaders: 'Message-ID' } })
      const messageId = header(reply, 'Message-ID')
      if (!/^<[^<>\r\n]+>$/.test(messageId)) throw new AppError(409, 'This message has no usable reply header.')
      threadId = reply.threadId
      headers.push(`In-Reply-To: ${messageId}`, `References: ${messageId}`)
    }
    const encoded = Buffer.from(action.body).toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? ''
    const message = { threadId, raw: Buffer.from(headers.join('\r\n') + '\r\n\r\n' + encoded).toString('base64url') }
    const draft = action.type === 'mail.draft'
    await this.google.call(account, 'mail', draft ? '/users/me/drafts' : '/users/me/messages/send', {
      method: 'POST', json: draft ? { message } : message, beforeSend,
    })
    this.events.changed('mail')
    return draft ? 'Gmail draft created.' : 'Email sent.'
  }

  private state(account: string, service: Service, resource: string) {
    return this.store.get<SyncState>('SELECT cursor, updated_at, error FROM sync_state WHERE account_id = ? AND service = ? AND resource = ?',
      account, service, resource)
  }

  private stateSave(account: string, service: Service, resource: string, cursor: string | null, error: string | null = null) {
    this.store.run(`INSERT INTO sync_state VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (account_id, service, resource) DO UPDATE SET cursor = excluded.cursor,
      updated_at = coalesce(excluded.updated_at, sync_state.updated_at), error = excluded.error`,
    account, service, resource, cursor, error ? null : now(), error)
  }

  private normalizeEvent(calendar: string, event: GoogleEvent): CalendarEvent | null {
    if (event.status === 'cancelled' || !event.start || !event.end) return null
    const start = event.start.dateTime ?? event.start.date
    const end = event.end.dateTime ?? event.end.date
    if (!start || !end || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) return null
    return { id: event.id, calendarId: calendar, title: event.summary ?? 'Busy',
      start: new Date(start).toISOString(), end: new Date(end).toISOString(), allDay: Boolean(event.start.date),
      location: event.location ?? '', revision: event.etag ?? '', url: event.htmlLink ?? '' }
  }

  private saveEvent(account: string, event: CalendarEvent) {
    this.store.run(`INSERT INTO calendar_events VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (account_id, calendar_id, id) DO UPDATE SET start = excluded.start, end = excluded.end, data = excluded.data`,
    account, event.calendarId, event.id, event.start, event.end, json(event))
  }

  private async syncCalendars(account: string, epoch: number) {
    const sources: CalendarMetadata[] = []
    let page: string | undefined
    do {
      const response: { items?: CalendarMetadata[]; nextPageToken?: string } = await this.google.call(account, 'calendar', '/users/me/calendarList', {
        query: { maxResults: '250', ...(page ? { pageToken: page } : {}) },
      })
      sources.push(...(response.items ?? []))
      page = response.nextPageToken
      if (sources.length > 2000) throw new Error('Calendar list limit exceeded.')
    } while (page)
    if (epoch !== this.epoch) return
    this.store.transaction(() => {
      for (const cal of sources) {
        if (cal.deleted) continue
        this.store.run(`INSERT INTO calendars VALUES (?, ?, ?, ?, ?) ON CONFLICT (account_id, id)
          DO UPDATE SET title = excluded.title, writable = excluded.writable`, account, cal.id, cal.summary ?? cal.id,
        Number(Boolean(cal.primary)), Number(['owner', 'writer'].includes(cal.accessRole ?? '')))
      }
      for (const previous of this.calendars(account)) {
        if (sources.some(cal => !cal.deleted && cal.id === previous.id)) continue
        this.store.run('DELETE FROM calendars WHERE account_id = ? AND id = ?', account, previous.id)
        this.store.run('DELETE FROM calendar_events WHERE account_id = ? AND calendar_id = ?', account, previous.id)
        this.store.run('DELETE FROM sync_state WHERE account_id = ? AND service = ? AND resource = ?', account, 'calendar', previous.id)
      }
    })
    for (const calendar of this.calendars(account).filter(item => item.selected)) {
      if (epoch !== this.epoch) return
      const cursor = this.state(account, 'calendar', calendar.id)?.cursor ?? null
      try {
        await this.syncEvents(account, calendar.id, epoch, cursor)
      } catch (error) {
        if (!cursor || !(error instanceof GoogleError) || error.status !== 410) throw error
        await this.syncEvents(account, calendar.id, epoch, null)
      }
    }
  }

  private async syncEvents(account: string, calendar: string, epoch: number, cursor: string | null) {
    let page: string | undefined
    let token: string | undefined
    const results: GoogleEvent[] = []
    const timeMin = new Date(Date.now() - 30 * 86400_000).toISOString()
    do {
      const response: { items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string } = await this.google.call(account, 'calendar', calendarPath(calendar), {
        query: { singleEvents: 'true', showDeleted: 'true', maxResults: '250',
          ...(cursor ? { syncToken: cursor } : { timeMin }), ...(page ? { pageToken: page } : {}) },
      })
      results.push(...(response.items ?? []))
      page = response.nextPageToken
      token = response.nextSyncToken
      if (results.length > 10_000) throw new Error('Calendar sync window limit exceeded.')
    } while (page)
    if (epoch !== this.epoch) return
    if (!token) throw new Error('Google Calendar did not provide a sync token.')
    this.store.transaction(() => {
      if (!cursor) this.store.run('DELETE FROM calendar_events WHERE account_id = ? AND calendar_id = ?', account, calendar)
      for (const remote of results) {
        const event = this.normalizeEvent(calendar, remote)
        if (event) this.saveEvent(account, event)
        else this.store.run('DELETE FROM calendar_events WHERE account_id = ? AND calendar_id = ? AND id = ?', account, calendar, remote.id)
      }
      this.stateSave(account, 'calendar', calendar, token!)
    })
  }

  private async syncMail(account: string, epoch: number, cursor: string | null) {
    const keys = new Set<string>()
    let next = cursor
    if (cursor) {
      let page: string | undefined
      do {
        const response: History = await this.google.call(account, 'mail', '/users/me/history', {
          query: { startHistoryId: cursor, maxResults: '150', ...(page ? { pageToken: page } : {}) },
        })
        for (const entry of response.history ?? []) {
          for (const msg of entry.messages ?? []) keys.add(msg.id)
          for (const deleted of entry.messagesDeleted ?? []) keys.add(deleted.message.id)
        }
        page = response.nextPageToken
        next = response.historyId
        if (keys.size > 200) { await this.syncMail(account, epoch, null); return }
      } while (page)
    } else {
      const profile = await this.google.call<{ historyId: string }>(account, 'mail', '/users/me/profile')
      const response = await this.google.call<{ messages?: { id: string }[] }>(account, 'mail', '/users/me/messages',
        { query: { labelIds: 'INBOX', maxResults: '100' } })
      for (const message of response.messages ?? []) keys.add(message.id)
      next = profile.historyId
    }
    const changes: { key: string; item: MailItem | null }[] = []
    const ordered = [...keys]
    for (let index = 0; index < ordered.length; index += 8) {
      if (epoch !== this.epoch) return
      const batch = await Promise.all(ordered.slice(index, index + 8).map(async key => {
        try {
          const query = new URLSearchParams({ format: 'metadata' })
          for (const field of ['From', 'To', 'Subject']) query.append('metadataHeaders', field)
          const message = await this.google.call<GmailMessage>(account, 'mail', mailPath(key), { query })
          return { key, item: message.labelIds?.includes('INBOX') ? mailItem(message) : null }
        } catch (error) {
          if (error instanceof GoogleError && error.status === 404) return { key, item: null }
          throw error
        }
      }))
      changes.push(...batch)
    }
    if (epoch !== this.epoch) return
    if (!next) throw new Error('Gmail did not provide a history ID.')
    this.store.transaction(() => {
      if (!cursor) this.store.run('DELETE FROM mail WHERE account_id = ?', account)
      for (const { key, item } of changes) {
        if (!item) this.store.run('DELETE FROM mail WHERE account_id = ? AND id = ?', account, key)
        else this.store.run(`INSERT INTO mail VALUES (?, ?, ?, ?) ON CONFLICT (account_id, id)
          DO UPDATE SET received_at = excluded.received_at, data = excluded.data`, account, item.id, item.receivedAt, json(item))
      }
      this.store.run('DELETE FROM mail WHERE account_id = ? AND id NOT IN (SELECT id FROM mail WHERE account_id = ? ORDER BY received_at DESC LIMIT 100)', account, account)
      this.stateSave(account, 'mail', '@inbox', next)
    })
  }

  async stop() {
    this.epoch++
    await this.polling
  }

  sync(reset = false) {
    if (this.config.demo || !this.account()) return Promise.resolve()
    if (this.polling && !reset) return this.polling
    if (this.polling && reset) throw new AppError(409, 'A sync is already running.')
    const connection = this.view()!
    if (reset) this.store.run("UPDATE sync_state SET cursor = NULL WHERE account_id = ?", connection.id)
    const epoch = this.epoch
    this.polling = Promise.all((['calendar', 'mail'] as const).filter(service => connection[service]).map(async service => {
      try {
        if (service === 'calendar') await this.syncCalendars(connection.id, epoch)
        else {
          const cursor = this.state(connection.id, 'mail', '@inbox')?.cursor ?? null
          try { await this.syncMail(connection.id, epoch, cursor) }
          catch (error) {
            if (!cursor || !(error instanceof GoogleError) || error.status !== 404) throw error
            await this.syncMail(connection.id, epoch, null)
          }
        }
        if (epoch === this.epoch) this.stateSave(connection.id, service, '@summary', null)
      } catch (error) {
        if (epoch === this.epoch) this.stateSave(connection.id, service, '@summary', null, syncError(error))
      } finally {
        if (epoch === this.epoch) this.events.changed(service)
      }
    })).then(() => {}).finally(() => { this.polling = null })
    return this.polling
  }
}
