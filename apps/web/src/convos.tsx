import { useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowDown, MoreHorizontal, Paperclip, Square } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import type { Agent, Convo, ConvoDetail, DocumentSummary, Message, MessagePart } from '../../../packages/contracts/index.js'
import { api, useApi } from './api.js'
import { blankComposer, useConvo, useWorkspace, visualText } from './state.js'
import type { ComposerDraft } from './state.js'
import { Avatar, DesignIcon, Dialog, Empty, IconButton, ParticipantAvatars, SearchInput, shortTime, Status } from './ui.js'

export function Markdown({ children, className = '' }: { children: string; className?: string }) {
  return <div className={`markdown ${className}`}><ReactMarkdown remarkPlugins={[remarkGfm]}
    components={{ img: ({ alt }) => <span className="muted">{alt || 'Image'}</span> }}>{children}</ReactMarkdown></div>
}

export function AgentPicker({ title, close, agents, choose, initial, multiple = false, guestChoice = false }: {
  title: string; close: () => void; agents: Agent[]; choose: (ids: string[], guest: boolean) => void | Promise<void>;
  initial?: string[]; multiple?: boolean; guestChoice?: boolean
}) {
  const [picked, setPicked] = useState(initial ?? [])
  const [guest, setGuest] = useState(false)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const confirm = async (choice: string[]) => {
    setBusy(true)
    try { await choose(choice, guest) } finally { setBusy(false) }
  }
  return <Dialog title={title} close={close}>
    <SearchInput label="Search agents" value={query} onChange={setQuery} />
    <div className="dialog-list">
      {agents.filter(agent => agent.enabled && agent.name.toLowerCase().includes(query.toLowerCase())).map(agent =>
        <button type="button" className={`picker-row ${picked.includes(agent.id) ? 'selected' : ''}`} key={agent.id} disabled={busy}
          onClick={() => multiple ? setPicked(ids => ids.includes(agent.id) ? ids.filter(id => id !== agent.id) : [...ids, agent.id]) : void confirm([agent.id])}
          aria-pressed={multiple ? picked.includes(agent.id) : undefined}>
          <Avatar agent={agent} /><span>{agent.name}</span>
          {multiple && picked.includes(agent.id) && <DesignIcon name="settle" />}
        </button>)}
      {!agents.some(agent => agent.enabled) && <p className="muted">Enable an agent to start a convo.</p>}
    </div>
    {multiple && <footer className="dialog-footer">
      {guestChoice && <label className="check"><input type="checkbox" checked={guest} onChange={event => setGuest(event.target.checked)} /> Guest response</label>}
      <button type="button" className="button primary" disabled={!picked.length || busy} onClick={() => void confirm(picked)}>Choose</button>
    </footer>}
  </Dialog>
}

export function NewConvoDialog({ close, agent, document }: { close: () => void; agent?: string; document?: DocumentSummary }) {
  const { ws, action, section, go, open, setDraft, drafts } = useWorkspace()
  async function create(ids: string[]) {
    const room = await action(() => api<Convo>('/convos', 'POST', {
      agentId: ids[0], title: document ? `Continuing idea “${document.title}”` : 'New convo', documentId: document?.id,
    }))
    if (!room) return
    close()
    if (document && section === 'knowledge') {
      open({ type: 'convo', id: room.id })
      setDraft(room.id, { ...(drafts[room.id] ?? blankComposer), refs: [{ type: 'document', id: document.id, title: document.title, revision: document.revision }] })
    } else go('convos', { item: room.id, panel: null })
  }
  return <AgentPicker title={document ? 'Start a convo about this note' : 'New convo'} agents={agent ? ws.agents.filter(item => item.id === agent) : ws.agents}
    close={close} choose={create} />
}

export function ConvoListItem({ room, selected, onOpen, compact = false, shortcut = false }: {
  room: Convo; selected?: boolean; onOpen: () => void; compact?: boolean; shortcut?: boolean
}) {
  const { action } = useWorkspace()
  const [snooze, setSnooze] = useState(false)
  const patch = (data: { settled?: boolean; snoozedUntil?: string | null }) => action(() => api<Convo>(`/convos/${room.id}`, 'PATCH', data))
  return <div className={`convo-item ${selected ? 'selected' : ''} ${compact ? 'small-convo-item' : ''} ${shortcut ? 'shortcut' : ''}`}>
    <button className="convo-link" type="button" onClick={onOpen} aria-current={selected ? 'true' : undefined}>
      <span className="convo-item-top"><ParticipantAvatars count={room.participantIds.length} />
        {(!selected || !shortcut) && <time className="convo-time" dateTime={room.updatedAt}>{shortTime(room.updatedAt)}</time>}
      </span>
      <span className="convo-title">{room.title}</span>
    </button>
    {!compact && !shortcut && <div className="convo-row-actions">
      <button type="button" className="text-button snooze-button" onClick={() => setSnooze(value => !value)} aria-expanded={snooze}>
        {room.snoozedUntil ? 'Snoozed' : 'Snooze'}
      </button>
      <IconButton icon="settle" label={room.settled ? 'Reopen convo' : 'Settle convo'} onClick={() => void patch({ settled: !room.settled, snoozedUntil: null })} />
    </div>}
    {snooze && <div className="popover snooze-menu">
      {[[1, 'In one hour'], [24, 'Tomorrow'], [168, 'Next week']].map(([hours, label]) => <button key={hours} type="button" onClick={() => {
        void patch({ snoozedUntil: new Date(Date.now() + Number(hours) * 3600_000).toISOString() })
        setSnooze(false)
      }}>{label}</button>)}
      {room.snoozedUntil && <button type="button" onClick={() => { void patch({ snoozedUntil: null }); setSnooze(false) }}>Unsnooze</button>}
      <button type="button" onClick={() => setSnooze(false)}>Close</button>
    </div>}
  </div>
}

export function ConvoSidebar({ current, reveal }: { current?: string; reveal: () => void }) {
  const { ws, go } = useWorkspace()
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [settled, setSettled] = useState(false)
  const [working, setWorking] = useState(true)
  const [snoozed, setSnoozed] = useState(false)
  const matches = useApi<Convo[]>(['convo-search', query], `/convos/search?q=${encodeURIComponent(query)}`, Boolean(query.trim()))
  const active = ws.convos.filter(room => !room.settled && !room.snoozedUntil)
  const done = ws.convos.filter(room => room.settled)
  const busy = ws.convos.filter(room => room.working)
  const paused = ws.convos.filter(room => room.snoozedUntil && !room.settled)
  const items = (rooms: Convo[], shortcut = false) => rooms.map(room =>
    <ConvoListItem room={room} key={room.id} shortcut={shortcut} selected={!shortcut && current === room.id}
      onOpen={() => { go('convos', { item: room.id }); reveal() }} />)
  return <>
    <div className="sidebar-search convo-sidebar-search">
      <SearchInput value={query} onChange={setQuery} label="Search convos" />
      <IconButton label="New convo" className="small-plus" onClick={() => setCreating(true)}>+</IconButton>
    </div>
    <div className="sidebar-list">{query.trim() ? items(matches.data ?? []) : items(active)}
      {query.trim() && matches.data?.length === 0 && <p className="sidebar-note">No matching convos</p>}
    </div>
    {!query.trim() && <div className="sidebar-footer convo-groups">
      {paused.length > 0 && <>
        <GroupButton label="Snoozed" count={paused.length} expanded={snoozed} toggle={() => setSnoozed(value => !value)} />
        {snoozed && <div className="convo-group-list">{items(paused)}</div>}
      </>}
      <GroupButton label="Settled" count={done.length} expanded={settled} toggle={() => setSettled(value => !value)} />
      {settled && <div className="convo-group-list">{items(done)}</div>}
      <GroupButton label="Working" count={busy.length} expanded={working} toggle={() => setWorking(value => !value)} />
      {working && <div className="convo-group-list working-list">{items(busy, true)}</div>}
    </div>}
    {creating && <NewConvoDialog close={() => { setCreating(false); reveal() }} />}
  </>
}

function GroupButton({ label, count, expanded, toggle }: { label: string; count: number; expanded: boolean; toggle: () => void }) {
  return <button type="button" className={`sidebar-group ${expanded ? 'expanded' : ''}`} aria-expanded={expanded} onClick={toggle}>
    <span>{label}</span><span>{count}</span><DesignIcon name="chevron" />
  </button>
}

export function PartView({ part }: { part: MessagePart }) {
  const { ws, open } = useWorkspace()
  if (part.type === 'text' || part.type === 'speech') return null
  if (part.type === 'attachment') return <a className="reference-chip" href={`/api/attachments/${part.id}`} download>
    <Paperclip size={13} />{part.name}
  </a>
  const label = part.type === 'document' ? part.excerpt ? 'Selected text' : part.title
    : part.type === 'artifact' ? ws.artifacts.find(item => item.id === part.id)?.data.title ?? 'Table'
      : part.type === 'task' ? ws.tasks.find(item => item.id === part.id)?.title ?? 'Task'
        : part.type === 'approval' ? 'Approval' : part.service === 'calendar' ? 'Google Calendar' : 'Gmail'
  return <button type="button" className={`reference-chip ${part.type === 'document' && part.excerpt ? 'selected-text-chip' : ''}`}
    onClick={() => open({ type: part.type, id: part.id })} title={part.type === 'document' ? part.excerpt : undefined}>
    <DesignIcon name={part.type === 'document' ? 'file' : 'expand'} />{label}
  </button>
}

function MessageRow({ message, multiple }: { message: Message; multiple: boolean }) {
  const { ws, streams } = useWorkspace()
  const saved = visualText(message.parts)
  const streamed = message.status === 'streaming' ? streams[message.id]?.text : undefined
  const text = streamed && streamed.length > saved.length ? streamed : saved
  const agent = ws.agents.find(item => item.id === message.agentId)
  const parts = message.parts.filter(part => part.type !== 'text' && part.type !== 'speech')
  if (message.sender === 'user') return <article className="user-message" aria-label="Your message">
    {text && <p>{text}</p>}{parts.length > 0 && <div className="message-references">{parts.map((part, index) => <PartView part={part} key={index} />)}</div>}
  </article>
  return <article className="agent-message" aria-label={agent?.name ?? 'Agent message'}>
    <Avatar message agent={agent} />
    <div className="agent-message-body">
      {multiple && <span className="agent-message-name">{agent?.name}</span>}
      {text ? <Markdown>{text}</Markdown> : message.status === 'streaming' ? <span className="streaming-dots" aria-label="Generating response">•••</span> : null}
      {parts.length > 0 && <div className="message-references">{parts.map((part, index) => <PartView part={part} key={index} />)}</div>}
      {message.status === 'interrupted' && <Status value="Interrupted" />}
      {message.status === 'failed' && <Status value="Response failed" />}
    </div>
  </article>
}

export function ConvoView({ id, compact = false, topActions, split = false }: {
  id: string; compact?: boolean; topActions?: ReactNode; split?: boolean
}) {
  const { ws, connected, streams, go } = useWorkspace()
  const data = useConvo(id)
  const [older, setOlder] = useState<Message[]>([])
  const [olderDone, setOlderDone] = useState(false)
  const [atEnd, setAtEnd] = useState(true)
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const messages = [...older, ...(data.data?.messages ?? [])]
  const agents = new Set(messages.flatMap(row => row.agentId ? [row.agentId] : []))
  const latestRun = data.data?.runs.at(-1)
  const activeRun = data.data?.runs.find(run => run.status === 'running' && !run.taskId)
  useLayoutEffect(() => {
    if (follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [streams, messages.length, activeRun?.id])
  const existing = ws.convos.find(room => room.id === id)
  const room = data.data?.convo ?? existing
  async function loadOlder() {
    const before = messages[0]?.id
    if (!before || !scroll.current) return
    const previousHeight = scroll.current.scrollHeight
    const top = scroll.current.scrollTop
    const page = await api<ConvoDetail>(`/convos/${id}?before=${before}`)
    setOlder(value => [...page.messages, ...value])
    setOlderDone(page.messages.length < 200)
    requestAnimationFrame(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight - previousHeight + top })
  }
  if (!id) return <Empty title="Start a conversation">
    <button type="button" className="button" onClick={() => go('agents')}>Browse agents</button>
  </Empty>
  if (!room) return <Empty title={data.isError ? 'Convo unavailable' : 'Opening convo…'} />
  return <section className={`convo-view ${compact ? 'compact-convo' : ''} ${split ? 'split-convo' : ''}`} aria-label={room.title}>
    {!compact && <div className="convo-toolbar">{topActions}</div>}
    <div className="message-scroll" ref={scroll} onScroll={() => {
      if (!scroll.current) return
      const { scrollHeight, scrollTop, clientHeight } = scroll.current
      follow.current = scrollHeight - scrollTop - clientHeight < 75
      setAtEnd(follow.current)
    }}>
      <div className="conversation-column message-list">
        {!olderDone && (data.data?.messages.length ?? 0) >= 200 && <button className="button ghost load-earlier" type="button" onClick={() => void loadOlder()}>Load earlier messages</button>}
        {messages.map(message => <MessageRow key={message.id} message={message} multiple={agents.size > 1} />)}
        {data.isError && <p className="muted" role="status">Convo history is unavailable.</p>}
        {data.isSuccess && !messages.length && <div className="convo-empty">
          <Avatar agent={ws.agents.find(agent => agent.id === room.agentId)} large />
          <span>{ws.agents.find(agent => agent.id === room.agentId)?.name}</span>
        </div>}
        {latestRun?.reason && (latestRun.status === 'failed' || latestRun.reason === 'Run budget reached.') &&
          <p className="conversation-notice">{latestRun.reason}</p>}
      </div>
    </div>
    <div className="conversation-column composer-column">
      {!atEnd && <IconButton label="Scroll to latest message" className="scroll-latest" onClick={() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: 'smooth' })}><ArrowDown size={16} /></IconButton>}
      {!connected && <div className="composer-state" role="status">Reconnecting…</div>}
      <ConvoComposer room={room} compact={compact} runId={activeRun?.id} />
    </div>
  </section>
}

function ConvoComposer({ room, compact, runId }: { room: Convo; compact: boolean; runId?: string }) {
  const { ws, action, drafts, setDraft, open, tell } = useWorkspace()
  const draft = drafts[room.id] ?? blankComposer
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [menu, setMenu] = useState(false)
  const [selector, setSelector] = useState<'focus' | 'participants' | 'responders' | 'reference' | 'voice' | 'excerpt' | null>(null)
  const [targets, setTargets] = useState<string[]>([])
  const [guest, setGuest] = useState(false)
  const [preview, setPreview] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const submitted = useRef<{ draft: ComposerDraft; key: string } | null>(null)
  const client = useQueryClient()
  const active = ws.agents.find(agent => agent.id === room.agentId)
  const ready = Boolean(draft.text.trim() || draft.refs.length)
  const validTargets = targets.length > 0 || active?.enabled
  const button = ready ? 'Send message' : runId ? 'Stop response' : 'Start voice'
  const change = (text: string) => setDraft(room.id, { ...draft, text })
  useLayoutEffect(() => {
    if (!input.current) return
    input.current.style.height = '0'
    input.current.style.height = Math.min(input.current.scrollHeight, 180) + 'px'
  }, [draft.text])
  async function send(event?: FormEvent) {
    event?.preventDefault()
    if (!ready || busy || uploading || !validTargets) return
    const requestId = submitted.current?.draft === draft ? submitted.current.key : crypto.randomUUID()
    submitted.current = { draft, key: requestId }
    setBusy(true)
    const result = await action(() => api(`/convos/${room.id}/messages`, 'POST', {
      requestId, text: draft.text, references: draft.refs, ...(targets.length ? { agentIds: targets } : {}), guest,
    }))
    setBusy(false)
    if (result) {
      submitted.current = null
      setDraft(room.id, blankComposer)
      setTargets([])
      setGuest(false)
      input.current?.focus()
      void client.invalidateQueries({ queryKey: ['convo', room.id] })
    }
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []).slice(0, 6 - draft.refs.length)
    setUploading(true)
    const newRefs = [...draft.refs]
    for (const file of selected) {
      const result = await action(() => api<{ id: string; name: string }>(
        `/convos/${room.id}/attachments?name=${encodeURIComponent(file.name)}`, 'POST', file), { refresh: false })
      if (result) newRefs.push({ type: 'attachment', id: result.id, title: result.name })
    }
    setDraft(room.id, { ...draft, refs: newRefs })
    setUploading(false)
    event.target.value = ''
  }
  function select(kind: NonNullable<typeof selector>) { setMenu(false); setSelector(kind) }
  return <>
    <form className={`convo-composer ${compact ? 'compact-composer' : ''}`} onSubmit={send} aria-label={`Message ${active?.name ?? 'agent'}`}>
      {room.pendingCount > 0 && <span className="queued-state">{room.pendingCount} queued</span>}
      <textarea ref={input} rows={1} placeholder="Write a message..." aria-label="Write a message" value={draft.text}
        onChange={event => change(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() }
        }} />
      <div className="composer-actions">
        <div className="composer-left">
          <div className="menu-anchor attachment-anchor">
            <IconButton icon="plus" label="Add to message" onClick={() => setMenu(value => !value)} aria-expanded={menu} />
            {menu && <div className="popover composer-menu">
              <button type="button" onClick={() => { files.current?.click(); setMenu(false) }} disabled={uploading || draft.refs.length >= 6}>Attach a file</button>
              <button type="button" onClick={() => select('reference')} disabled={draft.refs.length >= 6}>Reference a document</button>
              <button type="button" onClick={() => select('focus')}>Change active agent</button>
              <button type="button" onClick={() => select('participants')}>Add participant</button>
              <button type="button" onClick={() => select('responders')}>Choose responders</button>
            </div>}
          </div>
          <input ref={files} hidden type="file" aria-label="Choose attachment files" accept=".txt,.md,.csv,.json,.png,.jpeg,.jpg,.pdf" multiple onChange={event => void upload(event)} />
          {draft.refs.map((ref, index) => <span className={`context-chip ${ref.excerpt ? 'selected-text-chip' : ''}`} key={ref.id}>
            <button type="button" title={ref.excerpt ?? ref.title} onClick={() => {
              if (ref.excerpt) { setPreview(ref.excerpt); select('excerpt') }
              else if (ref.type === 'document') open({ type: 'document', id: ref.id })
            }}>{ref.excerpt ? 'Selected text' : ref.title}</button>
            <button type="button" className="chip-remove" aria-label={`Remove ${ref.excerpt ? 'selected text' : ref.title}`} onClick={() =>
              setDraft(room.id, { ...draft, refs: draft.refs.filter((_, position) => index !== position) })}>×</button>
          </span>)}
          {uploading && <span className="muted">Attaching…</span>}
          {targets.length > 0 && <button type="button" className="context-chip" onClick={() => select('responders')}>
            {guest ? 'Guest · ' : ''}{targets.map(id => ws.agents.find(agent => agent.id === id)?.name).filter(Boolean).join(', ')}
          </button>}
        </div>
        <div className="composer-right">
          {(room.participantIds.length > 1 || !active?.enabled) && <button type="button" className={`active-agent ${active?.enabled ? '' : 'always'}`}
            onClick={() => select('focus')} title="Change active agent">{active?.enabled ? active.name : 'Select agent'}</button>}
          {runId && ready && <IconButton label="Stop response" onClick={() => void action(() => api(`/runs/${runId}/cancel`, 'POST'))}><Square size={13} /></IconButton>}
          <button type={ready ? 'submit' : 'button'} className={`composer-submit ${ready ? 'send' : runId ? 'stop' : 'voice'}`}
            aria-label={button} title={button} disabled={ready && (busy || uploading || !validTargets)}
            onClick={() => {
              if (ready) return
              if (runId) void action(() => api(`/runs/${runId}/cancel`, 'POST'))
              else select('voice')
            }}>
            {ready ? <DesignIcon name={compact ? 'send-compact' : 'send'} /> : runId ? <Square size={14} fill="currentColor" /> : <DesignIcon name="call" />}
          </button>
        </div>
      </div>
    </form>
    {(selector === 'focus' || selector === 'participants' || selector === 'responders') && <AgentPicker
      title={selector === 'focus' ? 'Active agent' : selector === 'participants' ? 'Add participant' : 'Responders for the next message'}
      close={() => setSelector(null)} agents={selector === 'participants' ? ws.agents.filter(agent => !room.participantIds.includes(agent.id)) : ws.agents}
      initial={selector === 'responders' ? targets : [room.agentId]} multiple={selector === 'responders'} guestChoice
      choose={async (ids, isGuest) => {
        if (selector === 'responders') { setTargets(ids); setGuest(isGuest); setSelector(null); return }
        const updated = await action(() => api(`/convos/${room.id}`, 'PATCH', selector === 'focus' ? { agentId: ids[0] } : { participantId: ids[0] }))
        if (updated) setSelector(null)
      }} />}
    {selector === 'reference' && <DocumentPicker selectDocument={doc => {
      if (draft.refs.some(ref => ref.id === doc.id)) tell('This document is already attached.')
      else setDraft(room.id, { ...draft, refs: [...draft.refs, { type: 'document', id: doc.id, title: doc.title, revision: doc.revision }] })
      setSelector(null)
    }} close={() => setSelector(null)} />}
    {selector === 'excerpt' && <Dialog title="Selected text" close={() => setSelector(null)}><blockquote className="excerpt-preview">{preview}</blockquote></Dialog>}
    {selector === 'voice' && <VoiceDialog room={room} close={() => setSelector(null)} />}
  </>
}

export function DocumentPicker({ selectDocument, close }: { selectDocument: (doc: DocumentSummary) => void; close: () => void }) {
  const [query, setQuery] = useState('')
  const { ws } = useWorkspace()
  return <Dialog title="Choose a document" close={close}>
    <SearchInput label="Filter documents" value={query} onChange={setQuery} />
    <div className="dialog-list">{ws.documents.filter(doc => !doc.archived && (query ? doc.path.toLowerCase().includes(query.toLowerCase()) : true))
      .map(doc => <button key={doc.id} type="button" className="picker-row" onClick={() => selectDocument(doc)}>
        <DesignIcon name="file" /><span>{doc.title}<small>{doc.path}</small></span></button>)}</div>
  </Dialog>
}

function VoiceDialog({ room, close }: { room: Convo; close: () => void }) {
  const { ws, tell } = useWorkspace()
  const agent = ws.agents.find(item => item.id === room.agentId)
  const command = `sagent-voice --convo ${room.id}`
  return <Dialog title="Voice" close={close}>
    <div className="picker-row voice-agent"><Avatar agent={agent} /><span>{agent?.name ?? 'Choose an agent'}<small>{agent?.voice ?? ws.voice}</small></span></div>
    <p className="muted">Open this convo in the local voice client. Press Space to start recording and Space again to send.</p>
    <pre className="voice-command">{command}</pre>
    <button type="button" className="button" onClick={() => void navigator.clipboard.writeText(command).then(() => tell('Command copied.'))}>Copy command</button>
  </Dialog>
}

export function ConvoToolbar({ current, panelOpen, toggle, panelDocument }: {
  current?: string; panelOpen: boolean; toggle: () => void; panelDocument: (document: DocumentSummary) => void
}) {
  const { ws, action, go } = useWorkspace()
  const room = ws.convos.find(item => item.id === current)
  const [selecting, setSelecting] = useState(false)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  return <>
    {room && <IconButton label="Rename convo" className="convo-more" onClick={() => { setTitle(room.title); setEditing(true) }}><MoreHorizontal size={17} /></IconButton>}
    <IconButton icon="panel" label={panelOpen ? 'Close context panel' : 'Open document context'} onClick={() => panelOpen ? toggle() : setSelecting(true)} />
    {selecting && <DocumentPicker close={() => setSelecting(false)} selectDocument={doc => { panelDocument(doc); setSelecting(false) }} />}
    {editing && room && <Dialog title="Rename convo" close={() => setEditing(false)}>
      <form className="dialog-form" onSubmit={async event => {
        event.preventDefault()
        if (await action(() => api(`/convos/${room.id}`, 'PATCH', { title }))) {
          setEditing(false)
          go('convos', { item: room.id, replace: true })
        }
      }}><label>Title<input autoFocus required value={title} onChange={event => setTitle(event.target.value)} /></label>
        <footer><button className="button primary">Save</button></footer></form>
    </Dialog>}
  </>
}
