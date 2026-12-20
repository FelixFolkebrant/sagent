import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Bell, CalendarDays, Check, Clock, ListTodo, Pin as PinIcon, Table2, X } from 'lucide-react'
import type {
  Approval, Artifact, CalendarEvent, CalendarSource, Connection, ExternalAction, LiveView, MailItem,
  Schedule, Table, Task, Todo, Workspace,
} from '../../../packages/contracts/index.js'
import { PartView } from './convos.js'
import { CatalogSettings } from './catalog-settings.js'
import { api, useApi } from './api.js'
import { useWorkspace } from './state.js'
import { Avatar, Card, DesignIcon, Dialog, DialogForm, Empty, GoogleIcon, IconButton, Status, displayDate, localInputDate } from './ui.js'

export function TodoList({ todos, agentId, add, closeAdd }: { todos: Todo[]; agentId?: string; add?: boolean; closeAdd?: () => void }) {
  const { action, ws } = useWorkspace()
  const client = useQueryClient()
  const [toggling, setToggling] = useState<Record<string, boolean>>({})
  async function toggle(todo: Todo, done: boolean) {
    setToggling(previous => ({ ...previous, [todo.id]: done }))
    const result = await action(() => api<Todo>(`/todos/${todo.id}`, 'PUT', { ...todo, done }), { refresh: false })
    if (result) client.setQueryData<Workspace>(['workspace'], previous => previous && ({
      ...previous, todos: previous.todos.map(item => item.id === todo.id ? result : item),
    }))
    setToggling(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== todo.id)))
  }
  const [title, setTitle] = useState('')
  const [project, setProject] = useState('')
  const [owner, setOwner] = useState(agentId ?? '')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const groups = [...new Set(todos.map(todo => todo.project))]
  return <>
    <div className="todo-list">
      {groups.map(name => <div key={name}>
        {name && <div className="todo-project">{name}</div>}
        {todos.filter(todo => todo.project === name).map(todo => <label className={`todo-row ${(toggling[todo.id] ?? todo.done) ? 'checked' : ''}`} key={todo.id}>
          <input type="checkbox" checked={toggling[todo.id] ?? todo.done} disabled={toggling[todo.id] !== undefined}
            onChange={event => void toggle(todo, event.target.checked)} /><span>{todo.title}</span>{todo.dueAt && <time dateTime={todo.dueAt}>{displayDate(todo.dueAt)}</time>}
        </label>)}
      </div>)}
    </div>
    {add && closeAdd && <Dialog title="New todo" close={closeAdd}><DialogForm label="Add todo" cancel={closeAdd} busy={busy} submit={async event => {
      event.preventDefault()
      setBusy(true)
      const result = await action(() => api('/todos', 'POST', { title, project, agentId: owner || null, dueAt: dateFromInput(due) }))
      setBusy(false)
      if (result) { setTitle(''); setProject(''); setDue(''); closeAdd() }
    }}>
      <label>What needs doing?<input autoFocus value={title} onChange={event => setTitle(event.target.value)} required maxLength={240} /></label>
      <label>Project<input value={project} onChange={event => setProject(event.target.value)} maxLength={120} /></label>
      {!agentId && <label>Assigned agent<select value={owner} onChange={event => setOwner(event.target.value)}><option value="">Unassigned</option>
        {ws.agents.map(agent => <option value={agent.id} key={agent.id}>{agent.name}</option>)}</select></label>}
      <label>Due date<input type="datetime-local" value={due} onChange={event => setDue(event.target.value)} /></label>
    </DialogForm></Dialog>}
  </>
}

const dateFromInput = (time: string) => time ? new Date(time).toISOString() : null

export function TaskList({ tasks }: { tasks: Task[] }) {
  const { open } = useWorkspace()
  return <div className="work-list">{tasks.map(task => <button key={task.id} className="work-row" type="button" onClick={() => open({ type: 'task', id: task.id })}>
    <span>{task.title}</span><Status value={task.status} />
  </button>)}</div>
}

export function TaskDetails({ id }: { id: string }) {
  const { ws, action, open, go } = useWorkspace()
  const state = useApi<Task>(['task', id], `/tasks/${id}`, !ws.tasks.some(task => task.id === id))
  const task = ws.tasks.find(item => item.id === id) ?? state.data
  if (!task) return <Empty title="Task unavailable" />
  const agent = ws.agents.find(item => item.id === task.agentId)
  const approval = ws.approvals.find(item => item.taskId === id && ['pending', 'review'].includes(item.status))
  const dependency = ws.tasks.find(item => item.id === task.dependsOn)
  return <section className="detail-view">
    <h1>{task.title}</h1>
    <div className="detail-meta"><Avatar agent={agent} />{agent?.name}<Status value={task.status} /></div>
    <dl className="detail-fields">
      <dt>Origin</dt><dd>{task.source === 'schedule' ? ws.schedules.find(item => item.id === task.scheduleId)?.title ?? 'Schedule'
        : task.source === 'agent' ? ws.agents.find(item => item.id === task.requesterId)?.name ?? 'Delegated' : 'Requested by you'}</dd>
      <dt>Created</dt><dd>{displayDate(task.createdAt)}</dd>
      {task.reason && <><dt>State</dt><dd>{task.reason}</dd></>}
    </dl>
    {task.source !== 'agent' && <p className="detail-request">{task.request}</p>}
    {task.result && <div className="detail-result"><h2>Result</h2><p>{task.result}</p></div>}
    {task.parts.length > 0 && <div className="message-references">{task.parts.map((part, index) => <PartView part={part} key={index} />)}</div>}
    {task.availability && <div className="availability-result">
      <h2>Busy windows</h2>
      <p className="muted">{displayDate(task.availability.from)} – {displayDate(task.availability.through)}</p>
      <ul>{task.availability.busy.map(window => <li key={window.start}>{displayDate(window.start)} – {displayDate(window.end)}</li>)}</ul>
      {task.availability.busy.length === 0 && <p>No busy windows found.</p>}
      {!task.availability.complete && <p>Showing the first 150 busy windows.</p>}
    </div>}
    <div className="detail-buttons">
      {approval && <button className="button primary" onClick={() => open({ type: 'approval', id: approval.id })}>Review approval</button>}
      {dependency && <button className="button" onClick={() => open({ type: 'task', id: dependency.id })}>View dependency</button>}
      {task.convoId && <button className="button" onClick={() => go('convos', { item: task.convoId!, panel: null })}>Open convo</button>}
      {['queued', 'running', 'waiting'].includes(task.status) && <button className="button danger" onClick={() => void action(() => api(`/tasks/${id}/cancel`, 'POST'))}>Cancel task</button>}
    </div>
  </section>
}

export function NewTaskDialog({ close, agentId }: { close: () => void; agentId?: string }) {
  const { ws, action, open } = useWorkspace()
  const [agent, setAgent] = useState(agentId ?? ws.agents.find(item => item.enabled)?.id ?? '')
  const [title, setTitle] = useState('')
  const [request, setRequest] = useState('')
  const [dependency, setDependency] = useState('')
  const [busy, setBusy] = useState(false)
  return <Dialog title="New task" close={close}>
    <DialogForm cancel={close} label="Start task" busy={busy || !agent} submit={async event => {
      event.preventDefault()
      setBusy(true)
      const task = await action(() => api<Task>('/tasks', 'POST', { agentId: agent, title, request, dependsOn: dependency || undefined }))
      setBusy(false)
      if (task) { close(); open({ type: 'task', id: task.id }) }
    }}>
      <label>Agent<select value={agent} onChange={event => setAgent(event.target.value)} required>
        {!agent && <option value="">Enable an agent first</option>}
        {ws.agents.filter(item => item.enabled).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <label>Title<input autoFocus required value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>Request<textarea required value={request} onChange={event => setRequest(event.target.value)} rows={4} /></label>
      <label>Wait for<select value={dependency} onChange={event => setDependency(event.target.value)}><option value="">No dependency</option>
        {ws.tasks.filter(task => ['queued', 'running', 'waiting'].includes(task.status)).map(task => <option value={task.id} key={task.id}>{task.title}</option>)}</select></label>
    </DialogForm>
  </Dialog>
}

export function ApprovalDetails({ id }: { id: string }) {
  const { ws, action } = useWorkspace()
  const approval = ws.approvals.find(item => item.id === id)
  if (!approval) return <Empty title="Approval unavailable" />
  return <section className="detail-view"><h1>{actionTitle(approval.action)}</h1>
    <div className="detail-meta"><Status value={approval.status} />
      {approval.agentId && <span>{ws.agents.find(agent => agent.id === approval.agentId)?.name}</span>}</div>
    <div className="approval-details">
      <span className="muted">{approval.action.type === 'schedule.enable' ? 'Sagent' :
        ws.connection?.id === approval.accountId ? ws.connection.label : approval.accountId}</span>
      <ActionSummary data={approval.action} />
    </div>
    {approval.result && <p className="detail-request" role="status">{approval.result}</p>}
    {approval.status === 'pending' && <div className="detail-buttons">
      <button className="button" onClick={() => void action(() => api(`/approvals/${id}/decision`, 'POST', { approve: false }))}>Decline</button>
      <button className="button primary" onClick={() => void action(() => api(`/approvals/${id}/decision`, 'POST', { approve: true }))}>Approve action</button>
    </div>}
    {approval.status === 'review' && <button className="button" onClick={() => void action(() => api(`/approvals/${id}/review`, 'POST'))}>Mark reviewed</button>}
  </section>
}

function actionTitle(action: ExternalAction) {
  switch (action.type) {
    case 'calendar.create': return 'Create calendar event'
    case 'calendar.update': return 'Update calendar event'
    case 'mail.draft': return 'Create Gmail draft'
    case 'mail.send': return 'Send email'
    case 'schedule.enable': return 'Enable schedule'
  }
}

function ActionSummary({ data }: { data: ExternalAction }) {
  if ('calendarId' in data) return <dl className="detail-fields">
    <dt>Calendar</dt><dd>{data.calendarId}</dd><dt>Title</dt><dd>{data.title}</dd>
    <dt>Starts</dt><dd>{displayDate(data.start)}</dd><dt>Ends</dt><dd>{displayDate(data.end)}</dd>
    {'eventId' in data && <><dt>Event</dt><dd>{data.eventId}</dd><dt>Revision</dt><dd>{data.revision}</dd></>}
  </dl>
  if ('to' in data) return <><dl className="detail-fields">
    <dt>To</dt><dd>{data.to}</dd><dt>Subject</dt><dd>{data.subject}</dd>
    {data.replyToId && <><dt>In reply to</dt><dd>{data.replyToId}</dd></>}
  </dl><p className="mail-body">{data.body}</p></>
  return <dl className="detail-fields">
    <dt>Schedule</dt><dd>{data.schedule.title}</dd>
    <dt>When</dt><dd>{data.schedule.cron ?? (data.schedule.at && displayDate(data.schedule.at))} · {data.schedule.timezone}</dd>
    <dt>Request</dt><dd>{data.schedule.request}</dd>
    <dt>Missed runs</dt><dd>{data.schedule.missed === 'latest' ? 'Run the latest occurrence' : 'Skip'}</dd>
  </dl>
}

function ApprovalList({ items }: { items: Approval[] }) {
  const { open } = useWorkspace()
  return <div className="work-list">{items.map(approval => <button type="button" className="work-row" key={approval.id}
    onClick={() => open({ type: 'approval', id: approval.id })}><span>{actionTitle(approval.action)}</span><Status value={approval.status} /></button>)}</div>
}

export function PinDialog({ type, id, close }: { type: 'artifact' | 'live'; id: string; close: () => void }) {
  const { ws, action } = useWorkspace()
  return <Dialog title={type === 'live' ? 'Pin live view' : 'Pin table'} close={close}><div className="dialog-list">
    {[{ id: 'dashboard', name: 'Dashboard' }, ...ws.agents].map(scope => <button type="button" className="picker-row" key={scope.id} onClick={async () => {
      if (await action(() => api('/pins', 'POST', { scope: scope.id, kind: type, targetId: id }))) close()
    }}><PinIcon size={15} />{scope.name}</button>)}
  </div></Dialog>
}

export function PinCards({ scope }: { scope: string }) {
  const { ws, open, action } = useWorkspace()
  const pins = ws.pins.filter(item => item.scope === scope)
  if (!pins.length) return null
  return <section className="pin-section">
    <h2>Pinned</h2><div className="pin-grid">{pins.map(pin => {
      const artifact = ws.artifacts.find(item => item.id === pin.targetId)
      const document = ws.documents.find(item => item.id === pin.targetId)
      const live = ws.views.find(item => item.id === pin.targetId)
      const title = artifact?.data.title ?? document?.title ?? (live ? live.service === 'calendar' ? 'Google Calendar' : 'Gmail' : 'Unavailable item')
      return <Card key={pin.id} title={title} actions={<>
        <IconButton icon="expand" label={`Open ${title}`} onClick={() => open({ type: pin.kind, id: pin.targetId })} />
        <IconButton label={`Unpin ${title}`} onClick={() => void action(() => api(`/pins/${pin.id}`, 'DELETE'))}><X size={14} /></IconButton>
      </>}>
        {artifact && <TableView table={artifact.data} />}
        {document && <button className="line-button" onClick={() => open({ type: 'document', id: document.id })}>{document.path}</button>}
        {live && <LiveData view={live} embedded />}
      </Card>
    })}</div>
  </section>
}

function TableView({ table }: { table: Table }) {
  return <div className="table-scroll"><table className="data-table"><thead><tr>{table.columns.map((column, index) => <th key={index}>{column}</th>)}</tr></thead>
    <tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody>
  </table></div>
}

export function ArtifactDetails({ id }: { id: string }) {
  const { ws } = useWorkspace()
  const [edit, setEdit] = useState(false)
  const [pin, setPin] = useState(false)
  const [history, setHistory] = useState(false)
  const artifact = ws.artifacts.find(item => item.id === id)
  const revisions = useApi<{ revision: number; data: Table; createdAt: string }[]>(['artifact-revisions', id, artifact?.revision],
    `/artifacts/${id}/revisions`, history)
  const [snapshot, setSnapshot] = useState<Table>()
  if (!artifact) return <Empty title="Table unavailable" />
  return <section className="detail-view"><h1>{artifact.data.title}</h1><TableView table={artifact.data} />
    <div className="detail-buttons">
      <button type="button" className="button" onClick={() => setEdit(true)}>Edit table</button>
      <button type="button" className="button" onClick={() => setPin(true)}><PinIcon size={14} /> Pin</button>
      <button type="button" className="button ghost" onClick={() => { setHistory(true); setSnapshot(undefined) }}>Revisions</button>
    </div>
    {edit && <TableDialog artifact={artifact} close={() => setEdit(false)} />}
    {pin && <PinDialog type="artifact" id={id} close={() => setPin(false)} />}
    {history && <Dialog title="Table revisions" close={() => setHistory(false)} className="wide-dialog">
      <div className="dialog-list">{revisions.data?.map(item => <button className="picker-row" type="button" key={item.revision} onClick={() => setSnapshot(item.data)}>
        <span>Revision {item.revision}<small>{displayDate(item.createdAt)}</small></span></button>)}</div>
      {snapshot && <TableView table={snapshot} />}
    </Dialog>}
  </section>
}

function TableDialog({ artifact, close }: { artifact?: Artifact; close: () => void }) {
  const { action, open } = useWorkspace()
  const [draft, setDraft] = useState<Table>(artifact?.data ?? { title: '', columns: ['Name', 'Notes'], rows: [['', '']] })
  const [busy, setBusy] = useState(false)
  return <Dialog title={artifact ? 'Edit table' : 'New table'} close={close} className="wide-dialog">
    <DialogForm cancel={close} busy={busy} submit={async event => {
      event.preventDefault()
      setBusy(true)
      const result = await action(() => api<Artifact>(artifact ? `/artifacts/${artifact.id}` : '/artifacts',
        artifact ? 'PUT' : 'POST', artifact ? { revision: artifact.revision, data: draft } : draft))
      setBusy(false)
      if (result) { close(); open({ type: 'artifact', id: result.id }) }
    }}>
      <label>Title<input required value={draft.title} onChange={event => setDraft(value => ({ ...value, title: event.target.value }))} /></label>
      <div className="table-scroll"><table className="data-table editable-table">
        <thead><tr>{draft.columns.map((column, index) => <th key={index}><input aria-label={`Column ${index + 1} name`} value={column}
          onChange={event => setDraft(value => ({ ...value, columns: value.columns.map((name, position) => position === index ? event.target.value : name) }))} /></th>)}
          <th/></tr></thead>
        <tbody>{draft.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}><input value={cell}
          aria-label={`Row ${index + 1}, column ${column + 1}`} onChange={event => setDraft(value => ({ ...value,
            rows: value.rows.map((previous, position) => position === index ? previous.map((older, number) => number === column ? event.target.value : older) : previous),
          }))} /></td>)}
          <td><IconButton label={`Remove row ${index + 1}`} icon="remove" onClick={() => setDraft(value => ({ ...value, rows: value.rows.filter((_, position) => index !== position) }))} /></td>
        </tr>)}</tbody>
      </table></div>
      <div className="detail-buttons"><button type="button" className="button small" disabled={draft.rows.length >= 100}
        onClick={() => setDraft(value => ({ ...value, rows: [...value.rows, value.columns.map(() => '')] }))}>Add row</button>
        <button type="button" className="button small" disabled={draft.columns.length >= 12}
          onClick={() => setDraft(value => ({ ...value, columns: [...value.columns, 'Column'], rows: value.rows.map(row => [...row, '']) }))}>Add column</button>
        <button type="button" className="button small" disabled={draft.columns.length < 2}
          onClick={() => setDraft(value => ({ ...value, columns: value.columns.slice(0, -1), rows: value.rows.map(row => row.slice(0, -1)) }))}>Remove last column</button>
      </div>
    </DialogForm>
  </Dialog>
}

export function LiveDetails({ id }: { id: string }) {
  const { ws } = useWorkspace()
  const view = ws.views.find(item => item.id === id)
  if (!view) return <Empty title="Live view unavailable" />
  return <section className="detail-view"><h1>{view.service === 'calendar' ? 'Google Calendar' : 'Gmail'}</h1><LiveData view={view} /></section>
}

function LiveData({ view, embedded = false }: { view: LiveView; embedded?: boolean }) {
  const { ws, open } = useWorkspace()
  const connection = ws.connection?.id === view.accountId ? ws.connection : null
  const [pin, setPin] = useState(false)
  const viewType = view.service
  const [event, setEvent] = useState<CalendarEvent | true | null>(null)
  const [compose, setCompose] = useState<MailItem | true | null>(null)
  const [message, setMessage] = useState<string>()
  const [week, setWeek] = useState(0)
  const start = new Date(Date.now() + week * 7 * 86400_000)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start.getTime() + 7 * 86400_000)
  const range = new URLSearchParams({ start: start.toISOString(), end: end.toISOString() })
  if (view.resourceId !== 'all') range.set('calendar', view.resourceId)
  const cal = useApi<CalendarEvent[]>(['live', 'calendar', view.accountId, view.resourceId, week], `/calendar/${view.accountId}?${range}`, Boolean(connection?.calendar && viewType === 'calendar'))
  const mail = useApi<MailItem[]>(['live', 'mail', view.accountId], `/mail/${view.accountId}`, Boolean(connection?.mail && viewType === 'mail'))
  const sync = connection?.sync.find(item => item.service === viewType)
  if (!connection?.[viewType]) return <p className="muted">Connect this account to load the live view.</p>
  const stale = sync?.error ?? (sync?.updatedAt && Date.now() - Date.parse(sync.updatedAt) > 5 * 60_000 && !ws.demo ? 'Sync is delayed.' : null)
  return <div className="live-view">
    {stale && <p className="stale-state" role="status">{stale}</p>}
    {!sync?.updatedAt && !stale && <p className="muted">Waiting for the first sync…</p>}
    {viewType === 'calendar' ? <>
      {!embedded && <div className="live-toolbar">
        <button className="button small" type="button" onClick={() => setWeek(value => value - 1)}>Previous</button>
        <span>{start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – {new Date(end.getTime() - 86400_000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        <button className="button small" type="button" onClick={() => setWeek(value => value + 1)}>Next</button>
      </div>}
      <div className="work-list">{(cal.data ?? []).slice(0, embedded ? 4 : 45).map(item => <button className="work-row live-row" key={item.id + item.calendarId}
        onClick={() => setEvent(item)} type="button">
        <CalendarDays size={15} /><span>{item.title}<small>{item.allDay ? 'All day · ' : ''}{displayDate(item.start)}</small></span></button>)}</div>
      {cal.isSuccess && !cal.data.length && <p className="muted">No events this week.</p>}
      {cal.isError && <p className="muted">Calendar unavailable.</p>}
    </> : <>
      <div className="work-list">{(mail.data ?? []).slice(0, embedded ? 4 : 35).map(item => <button className="work-row live-row" key={item.id}
        type="button" onClick={() => setMessage(item.id)}><span className={item.unread ? 'unread-dot' : 'mail-dot'} />
        <span>{item.subject}<small>{item.from}</small></span></button>)}</div>
      {mail.isSuccess && !mail.data.length && <p className="muted">Inbox is empty.</p>}
      {mail.isError && <p className="muted">Gmail unavailable.</p>}
    </>}
    {!embedded && <div className="detail-buttons">
      {viewType === 'calendar' && connection.calendarWrite && <button className="button" onClick={() => setEvent(true)}>New event</button>}
      {viewType === 'mail' && connection.mailWrite && <button className="button" onClick={() => setCompose(true)}>Compose</button>}
      <button className="button ghost" onClick={() => setPin(true)}><PinIcon size={14} /> Pin live view</button>
    </div>}
    {pin && <PinDialog type="live" id={view.id} close={() => setPin(false)} />}
    {event && event !== true && !connection.calendarWrite && <Dialog title={event.title} close={() => setEvent(null)}>
      <p>{displayDate(event.start)} – {displayDate(event.end)}</p>{event.location && <p>{event.location}</p>}
    </Dialog>}
    {event && connection.calendarWrite && <CalendarDialog account={connection} event={event === true ? undefined : event}
      close={() => setEvent(null)} submitted={approval => { setEvent(null); open({ type: 'approval', id: approval.id }) }} />}
    {message && <MailDialog account={connection} id={message} close={() => setMessage(undefined)} reply={item => { setMessage(undefined); setCompose(item) }} />}
    {compose && <ComposeMailDialog account={connection} reply={compose === true ? undefined : compose}
      close={() => setCompose(null)} submitted={approval => { setCompose(null); open({ type: 'approval', id: approval.id }) }} />}
  </div>
}

function CalendarDialog({ account, event, close, submitted }: {
  account: Connection; event?: CalendarEvent; close: () => void; submitted: (approval: Approval) => void
}) {
  const { action } = useWorkspace()
  const calendars = useApi<CalendarSource[]>(['live', 'sources', account.id], `/calendar/${account.id}/sources`)
  const sources = calendars.data?.filter(item => item.writable && item.selected) ?? []
  const [calendar, setCalendar] = useState(event?.calendarId ?? '')
  const [title, setTitle] = useState(event?.title ?? '')
  const [start, setStart] = useState(event ? localInputDate(event.start) : '')
  const [end, setEnd] = useState(event ? localInputDate(event.end) : '')
  const [busy, setBusy] = useState(false)
  const chosen = calendar || sources[0]?.id || ''
  return <Dialog title={event ? 'Edit calendar event' : 'New calendar event'} close={close}>
    <DialogForm label="Review action" cancel={close} busy={busy || !sources.some(source => source.id === chosen) || Boolean(event?.allDay)} submit={async e => {
      e.preventDefault()
      setBusy(true)
      const input = { calendarId: chosen, title, start: dateFromInput(start), end: dateFromInput(end) }
      const result = await action(() => api<Approval>('/approvals', 'POST', { accountId: account.id, action: event
        ? { ...input, type: 'calendar.update', eventId: event.id, revision: event.revision } : { ...input, type: 'calendar.create' } }))
      setBusy(false)
      if (result) submitted(result)
    }}>
      <label>Calendar<select value={chosen} onChange={e => setCalendar(e.target.value)} disabled={Boolean(event)}>
        {!sources.length && <option value="">No selected calendars with edit access</option>}
        {sources.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      <label>Title<input autoFocus required value={title} onChange={e => setTitle(e.target.value)} /></label>
      <div className="field-grid"><label>Starts<input type="datetime-local" required value={start} onChange={e => setStart(e.target.value)} /></label>
        <label>Ends<input type="datetime-local" required value={end} onChange={e => setEnd(e.target.value)} /></label></div>
      {event?.allDay && <p className="muted">Edit all-day events in Google Calendar.</p>}
    </DialogForm>
  </Dialog>
}

function MailDialog({ account, id, close, reply }: { account: Connection; id: string; close: () => void; reply: (mail: MailItem) => void }) {
  const query = useApi<MailItem & { body: string }>(['live', 'message', account.id, id], `/mail/${account.id}/${encodeURIComponent(id)}`)
  const message = query.data
  return <Dialog title={message?.subject ?? (query.isError ? 'Mail unavailable' : 'Loading mail…')} close={close}>
    {message && <><p className="muted">{message.from} · {displayDate(message.receivedAt)}</p>
      <div className="mail-body">{message.body || message.snippet || 'No plain-text message body.'}</div>
      {account.mailWrite && <button className="button" onClick={() => reply(message)}>Reply</button>}
    </>}
  </Dialog>
}

function ComposeMailDialog({ account, reply, close, submitted }: {
  account: Connection; reply?: MailItem; close: () => void; submitted: (approval: Approval) => void
}) {
  const { action } = useWorkspace()
  const [to, setTo] = useState(reply?.from.match(/<([^>]+)>/)?.[1] ?? reply?.from ?? '')
  const [subject, setSubject] = useState(reply ? /^re:/i.test(reply.subject) ? reply.subject : `Re: ${reply.subject}` : '')
  const [text, setText] = useState('')
  const [mode, setMode] = useState<'mail.draft' | 'mail.send'>('mail.draft')
  const [busy, setBusy] = useState(false)
  return <Dialog title={reply ? 'Reply to email' : 'Compose mail'} close={close}>
    <DialogForm label="Review action" cancel={close} busy={busy} submit={async event => {
      event.preventDefault()
      setBusy(true)
      const approval = await action(() => api<Approval>('/approvals', 'POST', { accountId: account.id,
        action: { type: mode, to, subject, body: text, replyToId: reply?.id } }))
      setBusy(false)
      if (approval) submitted(approval)
    }}>
      <label>To<input type="email" autoFocus required value={to} onChange={event => setTo(event.target.value)} /></label>
      <label>Subject<input value={subject} onChange={event => setSubject(event.target.value)} /></label>
      <label>Message<textarea rows={7} required value={text} onChange={event => setText(event.target.value)} /></label>
      <label>Action<select value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
        <option value="mail.draft">Save draft</option><option value="mail.send">Send email</option></select></label>
    </DialogForm>
  </Dialog>
}

function ScheduleDialog({ item, close, agentId }: { item?: Schedule; close: () => void; agentId?: string }) {
  const { ws, action } = useWorkspace()
  const [agent, setAgent] = useState(item?.agentId ?? agentId ?? ws.agents.find(value => value.enabled)?.id ?? '')
  const [title, setTitle] = useState(item?.title ?? '')
  const [request, setRequest] = useState(item?.request ?? '')
  const [once, setOnce] = useState(!item?.cron)
  const [at, setAt] = useState(item?.at ? localInputDate(item.at) : '')
  const [cron, setCron] = useState(item?.cron ?? '0 8 * * 1-5')
  const [timezone, setTimezone] = useState(item?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Europe/Stockholm')
  const [missed, setMissed] = useState<'latest' | 'skip'>(item?.missed ?? 'latest')
  const [enabled, setEnabled] = useState(item?.enabled ?? true)
  const [busy, setBusy] = useState(false)
  return <Dialog title={item ? 'Edit schedule' : 'New schedule'} close={close}>
    <DialogForm cancel={close} label={item ? 'Save schedule' : 'Create schedule'} busy={busy || !agent} submit={async event => {
      event.preventDefault()
      setBusy(true)
      const result = await action(() => api(item ? `/schedules/${item.id}` : '/schedules', item ? 'PUT' : 'POST', {
        title, request, at: once ? dateFromInput(at) : null, cron: once ? null : cron, agentId: agent, timezone, missed, enabled,
      }))
      setBusy(false)
      if (result) close()
    }}>
      <label>Agent<select value={agent} onChange={event => setAgent(event.target.value)} required>
        {!agent && <option value="">Choose an agent</option>}{ws.agents.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>
      <label>Title<input autoFocus required value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>Request<textarea required value={request} rows={3} onChange={event => setRequest(event.target.value)} /></label>
      <div className="field-grid"><label>Frequency<select value={once ? 'once' : 'recurring'} onChange={event => setOnce(event.target.value === 'once')}>
        <option value="once">Once</option><option value="recurring">Recurring</option></select></label>
        <label>{once ? 'Run at' : 'Cron expression'}<input type={once ? 'datetime-local' : 'text'} required value={once ? at : cron}
          onChange={event => once ? setAt(event.target.value) : setCron(event.target.value)} /></label></div>
      <div className="field-grid"><label>Timezone<input required value={timezone} onChange={event => setTimezone(event.target.value)} /></label>
        <label>Missed runs<select value={missed} onChange={event => setMissed(event.target.value as typeof missed)}>
          <option value="latest">Run latest</option><option value="skip">Skip</option></select></label></div>
      <label className="check"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />Enabled</label>
    </DialogForm>
  </Dialog>
}

function ScheduleList({ schedules, edit }: { schedules: Schedule[]; edit: (item: Schedule) => void }) {
  const { action, ws } = useWorkspace()
  return <div className="work-list">{schedules.map(item => <div className="work-row schedule-row" key={item.id}>
    <button className="line-button" type="button" onClick={() => edit(item)}>
      <span>{item.title}</span><small>{ws.agents.find(agent => agent.id === item.agentId)?.name} · {item.nextAt ? displayDate(item.nextAt) : 'Finished'}</small>
    </button>{item.nextAt && <button type="button" className="button small" onClick={() => void action(() =>
      api(`/schedules/${item.id}`, 'PATCH', { enabled: !item.enabled }))}>{item.enabled ? 'Pause' : 'Resume'}</button>}
  </div>)}</div>
}

function ReminderDialog({ close }: { close: () => void }) {
  const { action } = useWorkspace()
  const [title, setTitle] = useState('')
  const [when, setWhen] = useState('')
  return <Dialog title="New reminder" close={close}><DialogForm cancel={close} label="Set reminder" submit={async event => {
    event.preventDefault()
    if (await action(() => api('/reminders', 'POST', { title, dueAt: dateFromInput(when) }))) close()
  }}>
    <label>Reminder<input autoFocus required value={title} onChange={event => setTitle(event.target.value)} /></label>
    <label>Remind me at<input required type="datetime-local" value={when} onChange={event => setWhen(event.target.value)} /></label>
  </DialogForm></Dialog>
}

export function DashboardSidebar() {
  const { go, mode, ws } = useWorkspace()
  const sections = [
    { mode: 'overview', name: 'Overview', Icon: Table2 }, { mode: 'notifications', name: 'Notifications', Icon: Bell },
    { mode: 'scheduled', name: 'Scheduled', Icon: Clock }, { mode: 'tasks', name: 'Tasks', Icon: ListTodo },
  ]
  return <div className="dashboard-sidebar-list">{sections.map(section => <button className={`tree-row ${(mode ?? 'overview') === section.mode ? 'selected' : ''}`}
    type="button" key={section.mode} onClick={() => go('dashboard', { mode: section.mode, panel: null })}><section.Icon size={15} />
    <span>{section.name}</span>{section.mode === 'notifications' && ws.notifications.some(item => !item.read) && <span className="unread-dot" />}
  </button>)}</div>
}

export function Dashboard() {
  const { ws, mode, item, open, action, go } = useWorkspace()
  const [dialog, setDialog] = useState<'task' | 'todo' | 'reminder' | 'schedule' | 'table' | null>(null)
  const [schedule, setSchedule] = useState<Schedule>()
  const agent = (mode === 'notifications' || mode === 'scheduled') ? ws.agents.find(agent => agent.id === item) : undefined
  const notifications = ws.notifications.filter(entry => !agent || agent.id === entry.agentId)
  const approvals = ws.approvals.filter(entry => (!agent || agent.id === entry.agentId) && ['pending', 'review'].includes(entry.status))
  const schedules = ws.schedules.filter(entry => !agent || agent.id === entry.agentId)
  const active = ws.tasks.filter(entry => ['queued', 'running', 'waiting'].includes(entry.status))
  const close = () => { setDialog(null); setSchedule(undefined) }
  const edit = (value: Schedule) => { setSchedule(value); setDialog('schedule') }
  if (item && mode === 'task') return <TaskDetails id={item} />
  if (item && mode === 'approval') return <ApprovalDetails id={item} />
  if (item && mode === 'artifact') return <ArtifactDetails key={item} id={item} />
  if (item && mode === 'live') return <LiveDetails key={item} id={item} />
  return <section className="dashboard scroll-panel">
    <header className="page-title"><div><h1>{mode === 'notifications' ? 'Notifications' : mode === 'scheduled' ? 'Scheduled' : mode === 'tasks' ? 'Tasks' : 'Dashboard'}</h1>
      {agent && <p>{agent.name}</p>}</div>
      {mode === 'scheduled' ? <button className="button primary" onClick={() => setDialog('schedule')}>New schedule</button>
        : mode !== 'notifications' && <button className="button primary" onClick={() => setDialog('task')} disabled={!ws.agents.some(item => item.enabled)}>New task</button>}
    </header>
    {ws.demo && <div className="demo-indicator"><span className="demo-dot" /> Demo mode</div>}
    {mode === 'notifications' ? <>
      <Card title="Approvals"><ApprovalList items={approvals} />{!approvals.length && <p className="muted">Nothing waiting for approval.</p>}</Card>
      <Card title="Activity"><div className="work-list">{notifications.map(entry => <div className="work-row notification-row" key={entry.id}>
        <button className="line-button" type="button" onClick={() => {
          void action(() => api(`/notifications/${entry.id}/read`, 'POST'))
          if (entry.kind === 'task' || entry.kind === 'approval') open({ type: entry.kind, id: entry.targetId })
          if (entry.kind === 'schedule') go('dashboard', { mode: 'scheduled' })
        }}><span>{entry.title}</span><small>{displayDate(entry.createdAt)}</small></button>
        {!entry.read && <IconButton label="Mark as read" onClick={() => void action(() => api(`/notifications/${entry.id}/read`, 'POST'))}><Check size={15} /></IconButton>}
      </div>)}</div>{!notifications.length && <p className="muted">No activity yet.</p>}</Card>
    </> : mode === 'scheduled' ? <Card title="Schedules">
      <ScheduleList schedules={schedules} edit={edit} />{!schedules.length && <p className="muted">No schedules yet.</p>}
    </Card> : mode === 'tasks' ? <Card title="All tasks">
      <TaskList tasks={ws.tasks} />{!ws.tasks.length && <p className="muted">No tasks yet.</p>}
    </Card> : <>
      <div className="dashboard-grid">
        <Card title="Current work"><TaskList tasks={active} />{!active.length && <p className="muted">No tasks in progress.</p>}</Card>
        <Card title="Needs attention"><ApprovalList items={approvals} />{!approvals.length && <p className="muted">Nothing needs your attention.</p>}</Card>
        <Card title="Todo" actions={<IconButton label="New todo" onClick={() => setDialog('todo')}>+</IconButton>}>
          <TodoList todos={ws.todos} add={dialog === 'todo'} closeAdd={close} />{!ws.todos.length && <p className="muted">No open todos.</p>}</Card>
        <Card title="Upcoming" actions={<IconButton label="Add reminder" onClick={() => setDialog('reminder')}>+</IconButton>}>
          <ScheduleList schedules={schedules.filter(item => item.enabled).slice(0, 4)} edit={edit} />
          <div className="work-list">{ws.reminders.filter(item => !item.fired).map(reminder => <div className="work-row" key={reminder.id}><span>{reminder.title}</span><time>{displayDate(reminder.dueAt)}</time></div>)}</div>
          {!schedules.some(item => item.enabled) && !ws.reminders.some(item => !item.fired) && <p className="muted">Nothing scheduled.</p>}
        </Card>
        {ws.views.filter(view => view.accountId === ws.connection?.id).map(view => <Card title={view.service === 'calendar' ? 'Google Calendar' : 'Gmail'}
          key={view.id} actions={<IconButton icon="expand" label={`Open ${view.service}`} onClick={() => open({ type: 'live', id: view.id })} />}>
          <LiveData view={view} embedded />
        </Card>)}
        <Card title="Saved tables" actions={<IconButton label="New table" onClick={() => setDialog('table')}>+</IconButton>}>
          {ws.artifacts.map(artifact => <button className="work-row" type="button" key={artifact.id} onClick={() => open({ type: 'artifact', id: artifact.id })}>
            <span>{artifact.data.title}</span><DesignIcon name="expand" /></button>)}
          {!ws.artifacts.length && <p className="muted">No saved tables.</p>}
        </Card>
      </div>
      <PinCards scope="dashboard" />
    </>}
    {dialog === 'task' && <NewTaskDialog close={close} />}
    {dialog === 'schedule' && <ScheduleDialog item={schedule} agentId={agent?.id} close={close} />}
    {dialog === 'reminder' && <ReminderDialog close={close} />}
    {dialog === 'table' && <TableDialog close={close} />}
  </section>
}

export function SettingsView({ signOut }: { signOut: () => void }) {
  const { ws, action, tell, mode, go } = useWorkspace()
  const [calendarWrite, setCalendarWrite] = useState(false)
  const [mailWrite, setMailWrite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [disconnect, setDisconnect] = useState(false)
  const [selected, setSelected] = useState<string[] | null>(null)
  const account = ws.connection
  const tab = mode === 'voices' || mode === 'models' ? mode : 'general'
  const sources = useApi<CalendarSource[]>(['live', 'sources', account?.id], `/calendar/${account?.id}/sources`, tab === 'general' && Boolean(account?.calendar))
  const included = selected ?? sources.data?.filter(item => item.selected).map(item => item.id) ?? []
  async function connect(service: 'calendar' | 'mail', write: boolean) {
    const result = await action(() => api<{ url: string }>('/google/start', 'POST', { service, write }), { refresh: false })
    if (result) window.location.assign(result.url)
  }
  async function sync(reset: boolean) {
    setBusy(true)
    const result = await action(() => api<Connection>('/google/sync', 'POST', { reset }))
    setBusy(false)
    if (result) tell(result.sync.some(item => item.error) ? 'Sync needs attention.' : 'Google data refreshed.')
  }
  return <section className="dashboard settings-view scroll-panel">
    <header className="page-title"><h1>Settings</h1>{!ws.demo && <button className="button" onClick={signOut}>Sign out</button>}</header>
    <nav className="settings-nav" aria-label="Settings pages">
      {([{ id: 'general', label: 'General', icon: 'settings' }, { id: 'voices', label: 'Voices', icon: 'wave' },
        { id: 'models', label: 'AI models', icon: 'model' }] as const).map(item =>
        <button type="button" key={item.id} aria-current={tab === item.id ? 'page' : undefined}
          onClick={() => go('settings', { mode: item.id, panel: null })}>
          <DesignIcon name={item.icon} />{item.label}
        </button>)}
    </nav>
    {tab !== 'general' ? <CatalogSettings kind={tab === 'voices' ? 'voice' : 'model'} key={tab} /> : <>
    {mode === 'google-error' && <p className="stale-state">Could not connect Google. Check your account and OAuth configuration.</p>}
    {mode === 'google-connected' && <p role="status">Google account connected.</p>}
    <div className="settings-grid">
      <Card title="General">
        <dl className="detail-fields"><dt>Mode</dt><dd>{ws.demo ? 'Demo' : 'Live'}</dd>
          <dt>Default model</dt><dd>{ws.catalogs.model.options.find(option => option.id === ws.model)?.name ?? ws.model}</dd>
          <dt>Default voice</dt><dd>{ws.catalogs.voice.options.find(option => option.id === ws.voice)?.name ?? ws.voice}</dd>
          <dt>Model provider</dt><dd>{ws.demo ? 'Deterministic demo' : ws.modelConfigured ? 'OpenRouter' : 'OpenRouter key required'}</dd></dl>
      </Card>
      <Card title="Connections">
        {account && <p className="connection-account">{account.label}</p>}
        {(['calendar', 'mail'] as const).map(service => {
          const status = account?.sync.find(item => item.service === service)
          return <div className="settings-connection-row" key={service}>
            <GoogleIcon service={service} />
            <div className="spacer"><strong>{service === 'calendar' ? 'Google Calendar' : 'Gmail'}</strong>
              <small>{account?.[service] ? status?.error ?? (status?.updatedAt ? `Synced ${displayDate(status.updatedAt)}` : 'Waiting for first sync') : 'Disconnected'}</small>
            </div>
            {ws.googleConfigured && <div className="connection-option">
              <label className="check"><input type="checkbox" checked={service === 'calendar' ? calendarWrite : mailWrite}
                onChange={event => service === 'calendar' ? setCalendarWrite(event.target.checked) : setMailWrite(event.target.checked)} /> Request edit access</label>
              <button className="button small" onClick={() => void connect(service, service === 'calendar' ? calendarWrite : mailWrite)}>
                {account?.[service] ? 'Reconnect' : 'Connect'}</button>
            </div>}
          </div>
        })}
        {!ws.googleConfigured && !ws.demo && <p className="muted">Set the Google OAuth client ID and secret on the server to connect an account.</p>}
        {account?.calendar && <div className="calendar-selection">
          <h3>Selected calendars</h3>
          {sources.data?.map(item => <label className="check" key={item.id}><input type="checkbox" checked={included.includes(item.id)} onChange={event =>
            setSelected(event.target.checked ? [...included, item.id] : included.filter(id => id !== item.id))} />{item.title}</label>)}
          {selected && <button className="button small" onClick={async () => {
            if (await action(() => api(`/calendar/${account.id}/sources`, 'PUT', { selected }))) {
              setSelected(null); void sources.refetch()
            }
          }}>Save selection</button>}
        </div>}
        {account && !ws.demo && <div className="detail-buttons">
          <button className="button" disabled={busy} onClick={() => void sync(false)}>Sync now</button>
          <button className="button" disabled={busy} onClick={() => void sync(true)}>Full resync</button>
          <button className="button danger" onClick={() => setDisconnect(true)}>Disconnect</button>
        </div>}
      </Card>
    </div>
    {disconnect && <Dialog title="Disconnect Google account" close={() => setDisconnect(false)}>
      <p>This clears the local mail and calendar cache and removes the account grants from agents.</p>
      <div className="detail-buttons"><button className="button" onClick={() => setDisconnect(false)}>Cancel</button><button className="button danger"
        onClick={async () => { if (await action(() => api('/google', 'DELETE'))) setDisconnect(false) }}>Disconnect</button></div>
    </Dialog>}
    </>}
  </section>
}
