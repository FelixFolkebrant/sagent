import { useState } from 'react'
import { MoreHorizontal, Settings2 } from 'lucide-react'
import type { Agent, AgentInput, DocumentSummary } from '../../../packages/contracts/index.js'
import { api } from './api.js'
import { ConvoListItem, NewConvoDialog } from './convos.js'
import { NewDocumentDialog } from './knowledge.js'
import { useWorkspace } from './state.js'
import { Avatar, Card, DesignIcon, Dialog, Empty, GoogleIcon, IconButton, SearchInput, shortTime } from './ui.js'
import { NewTaskDialog, PinCards, TaskList, TodoList } from './workbench.js'

export function AgentSidebar({ current, reveal, collapse }: { current?: string; reveal: () => void; collapse: () => void }) {
  const { ws, go, mode } = useWorkspace()
  const [query, setQuery] = useState('')
  const agents = ws.agents.filter(agent => agent.name.toLowerCase().includes(query.toLowerCase()))
  const unread = ws.notifications.filter(item => !item.read).length
  return <>
    <div className="sidebar-search agent-sidebar-search">
      <SearchInput label="Search agent directory" value={query} onChange={setQuery} />
      <IconButton label="New agent" className="small-plus new-agent-control" onClick={() => { go('agents', { mode: 'create', panel: null }); reveal() }}>+</IconButton>
      <IconButton label="Collapse sidebar" icon="collapse" onClick={collapse} />
    </div>
    <div className="sidebar-list agent-list">
      {agents.map(agent => {
        const selected = current === agent.id && mode !== 'create'
        const attention = agent.working || ws.approvals.some(item => item.agentId === agent.id && ['pending', 'review'].includes(item.status))
        return <button type="button" className={`agent-list-item ${selected ? 'selected' : ''} ${!selected && !attention ? 'idle' : ''}`}
          aria-current={selected ? 'true' : undefined} onClick={() => { go('agents', { item: agent.id, panel: null }); reveal() }} key={agent.id}>
          <Avatar agent={agent} muted={!selected} /><span>{agent.name}</span>
          {!agent.enabled && <small>Disabled</small>}{attention && <DesignIcon name="activity" />}
        </button>
      })}
      {(mode === 'create' || !ws.agents.length) && <button type="button" className={`agent-list-item new-agent-item ${mode === 'create' ? 'selected' : ''}`}
        onClick={() => { go('agents', { mode: 'create', panel: null }); reveal() }}>New Agent</button>}
    </div>
    <div className="sidebar-footer agent-footer">
      <button className="sidebar-group" onClick={() => go('dashboard', { mode: 'notifications', panel: null })}>
        <span>Notifications</span><span>{unread}</span><DesignIcon name="chevron" /></button>
      <button className="sidebar-group" onClick={() => go('dashboard', { mode: 'scheduled', panel: null })}>
        <span>Scheduled</span><span>{ws.schedules.filter(item => item.enabled).length}</span><DesignIcon name="chevron" /></button>
    </div>
  </>
}

function AgentToolbar({ agent, closePanel }: { agent?: Agent; closePanel: () => void }) {
  const { go, panel, open, ws } = useWorkspace()
  const [createConvo, setCreateConvo] = useState(false)
  const [menu, setMenu] = useState(false)
  return <div className="agent-toolbar view-toolbar">
    {agent && <>
      <div className="menu-anchor">
        <IconButton label="Agent settings" className="agent-details-button" onClick={() => setMenu(value => !value)}><MoreHorizontal size={17} /></IconButton>
        {menu && <div className="popover toolbar-popover">
          <button onClick={() => { setMenu(false); go('agents', { item: agent.id, mode: 'edit' }) }}>Edit agent</button>
          <button onClick={() => { setMenu(false); go('dashboard', { mode: 'scheduled', item: agent.id, panel: null }) }}>Agent schedules</button>
          <button onClick={() => setMenu(false)}>Close</button>
        </div>}
      </div>
      <IconButton icon="history" label="Agent activity" onClick={() => go('dashboard', { mode: 'notifications', item: agent.id })} />
      <div className="combined-actions">
        <DesignIcon name="view-actions" />
        <IconButton label="New convo with agent" disabled={!agent.enabled} onClick={() => setCreateConvo(true)} />
        <IconButton label={panel ? 'Close context panel' : 'Open recent convo beside agent'} onClick={() => {
          if (panel) { closePanel(); return }
          const recent = ws.convos.find(room => room.participantIds.includes(agent.id))
          if (recent) open({ type: 'convo', id: recent.id })
          else setCreateConvo(true)
        }} />
      </div>
    </>}
    {!agent && <><DesignIcon name="history" /><DesignIcon name="view-actions" /></>}
    {createConvo && agent && <NewConvoDialog agent={agent.id} close={() => setCreateConvo(false)} />}
  </div>
}

export function AgentSpace({ agent, closePanel }: { agent?: Agent; closePanel: () => void }) {
  const { ws, go, open } = useWorkspace()
  const [create, setCreate] = useState<'convo' | 'note' | 'todo' | 'task' | null>(null)
  if (!agent) return <Empty title="Create your first agent">
    <button className="button primary" onClick={() => go('agents', { mode: 'create' })}>New Agent</button>
  </Empty>
  const tasks = ws.tasks.filter(task => task.agentId === agent.id && ['queued', 'running', 'waiting'].includes(task.status))
  const todos = ws.todos.filter(todo => todo.agentId === agent.id)
  const convos = ws.convos.filter(room => room.participantIds.includes(agent.id) && !room.settled)
  const docs = ws.documents.filter(doc => doc.repo === agent.id || (agent.shared !== 'none' && doc.repo === 'shared'))
    .filter(doc => !doc.archived && doc.path !== 'MEMORY.md')
  const status = !agent.enabled ? 'Disabled' : agent.working ? 'Working' : tasks.some(task => task.status === 'waiting') ? 'Waiting for input'
    : todos.some(todo => !todo.done) ? 'Waiting on todo' : 'Available'
  function showDocument(doc: DocumentSummary) { go('knowledge', { item: doc.id, panel: null }) }
  return <section className="agent-view">
    <AgentToolbar agent={agent} closePanel={closePanel} />
    <div className="agent-space scroll-panel">
      <header className="agent-header">
        <Avatar agent={agent} large /><h1>{agent.name}</h1>
        <IconButton label="Edit agent" className="agent-edit" onClick={() => go('agents', { item: agent.id, mode: 'edit', panel: null })}><MoreHorizontal size={19} /></IconButton>
      </header>
      <div className="agent-grid top-agent-grid">
        <Card title="Current projects" actions={<IconButton className="card-plus activity-create" label="New task for agent" onClick={() => setCreate('task')} disabled={!agent.enabled}>+</IconButton>}>
          <TaskList tasks={tasks} />
        </Card>
        <Card title="Status">
          <p className="agent-status">{status}</p>
          {ws.approvals.filter(item => item.agentId === agent.id && ['pending', 'review'].includes(item.status)).map(item =>
            <button type="button" className="line-button" key={item.id} onClick={() => open({ type: 'approval', id: item.id })}>Review approval</button>)}
        </Card>
      </div>
      <div className="agent-grid bottom-agent-grid">
        <Card title="Recent conversations" actions={<IconButton className="card-plus" label="Start new convo" onClick={() => setCreate('convo')} disabled={!agent.enabled}>+</IconButton>}>
          <div className="recent-convos">{convos.slice(0, 3).map(room => <ConvoListItem key={room.id} room={room} compact
            onOpen={() => go('convos', { item: room.id, panel: null })} />)}</div>
        </Card>
        <Card title="Todo" actions={<IconButton className="card-plus" label="Add todo" onClick={() => setCreate('todo')}>+</IconButton>}>
          <TodoList todos={todos} agentId={agent.id} add={create === 'todo'} closeAdd={() => setCreate(null)} />
        </Card>
        <Card title="Knowledge" actions={<>
          <IconButton icon="folder-active" label="Open agent knowledge" onClick={() => go('knowledge', { item: docs[0]?.id, mode: `files-${agent.id}`, panel: null })} />
          <IconButton icon="graph" label="Open agent knowledge graph" onClick={() => go('knowledge', { mode: `graph-${agent.id}`, panel: null })} />
          <IconButton className="card-plus" label="Create agent note" onClick={() => setCreate('note')}>+</IconButton>
        </>}>
          <div className="agent-knowledge-list">{docs.slice(0, 5).map(doc =>
            <button type="button" key={doc.id} onClick={() => showDocument(doc)}><DesignIcon name="document" />
              <span>{doc.title}</span><time dateTime={doc.updatedAt}>{shortTime(doc.updatedAt)}</time></button>)}</div>
        </Card>
      </div>
      <PinCards scope={agent.id} />
    </div>
    {create === 'convo' && <NewConvoDialog agent={agent.id} close={() => setCreate(null)} />}
    {create === 'note' && <NewDocumentDialog defaultRepo={agent.id} saved={doc => { setCreate(null); showDocument(doc) }} close={() => setCreate(null)} />}
    {create === 'task' && <NewTaskDialog agentId={agent.id} close={() => setCreate(null)} />}
  </section>
}

type AgentDraft = Required<Omit<AgentInput, 'grants'>> & { grants: NonNullable<AgentInput['grants']> }
const newDraft = (agent?: Agent): AgentDraft => ({
  name: '', avatar: 'project', instructions: '', model: '', voice: '', enabled: true, shared: 'none', allowAvailability: false,
  grants: { calendar: 'none', mail: 'none', web: false, mcp: false }, maxSteps: 8, maxTokens: 24000, maxSeconds: 90, maxCost: 0.25, ...agent,
})

export function AgentForm({ agent, closePanel }: { agent?: Agent; closePanel: () => void }) {
  const { ws, go, action, tell } = useWorkspace()
  const [draft, setDraft] = useState<AgentDraft>(() => newDraft(agent))
  const [expanded, setExpanded] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [avatars, setAvatars] = useState(false)
  const [busy, setBusy] = useState(false)
  const patch = <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => setDraft(previous => ({ ...previous, [key]: value }))
  const setGrant = <K extends keyof AgentDraft['grants']>(key: K, value: AgentDraft['grants'][K]) =>
    setDraft(previous => ({ ...previous, grants: { ...previous.grants, [key]: value } }))
  const services = ['calendar', 'mail'] as const
  const granted = services.filter(service => draft.grants[service] !== 'none')
  const mayAdd = services.filter(service => ws.connection?.[service] && draft.grants[service] === 'none')
  const serviceTitle = { calendar: 'Google Calendar', mail: 'Gmail' }
  const cancel = () => go('agents', { item: agent?.id, panel: null })
  return <section className="agent-view agent-form-view">
    <AgentToolbar agent={agent} closePanel={closePanel} />
    <form className="agent-form scroll-panel" aria-label={agent ? 'Edit agent' : 'Create agent'} onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      const saved = await action(() => api<Agent>(agent ? `/agents/${agent.id}` : '/agents', agent ? 'PUT' : 'POST', draft))
      setBusy(false)
      if (saved) go('agents', { item: saved.id, panel: null })
    }}>
      <header className="agent-form-header">
        <button type="button" className="avatar-button" aria-label="Choose avatar" onClick={() => setAvatars(true)}><Avatar agent={draft} large /></button>
        <input aria-label="Agent name" className="agent-name-input" placeholder="New Agent" value={draft.name} required maxLength={64}
          onChange={event => patch('name', event.target.value)} />
        <IconButton label="Agent permissions and budgets" className="form-advanced-control" onClick={() => setAdvanced(true)}><Settings2 size={16} /></IconButton>
        <button type="button" className="button ghost agent-cancel" onClick={cancel}>Cancel</button>
        <button className="button primary agent-create" type="submit" disabled={busy}>{agent ? 'Save' : 'Create'}</button>
      </header>
      <div className="agent-form-grid">
        <div className="agent-main-fields">
          <textarea aria-label="Instructions" placeholder="Instructions" value={draft.instructions} maxLength={8000}
            onChange={event => patch('instructions', event.target.value)} className="agent-instructions" />
          <div className="agent-connections">
            <div className="connection-heading">
              <button type="button" className="connection-toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
                Connections<DesignIcon name={expanded ? 'down' : 'down-compact'} className={expanded ? '' : 'rotated-chevron'} />
              </button>
              {!expanded && <div className="connection-mini-icons">{granted.map(service => <GoogleIcon key={service} service={service} small />)}</div>}
              {!expanded && <button type="button" className="text-button compact-add-connection" onClick={() => setShowAdd(true)}>Add connection<DesignIcon name="plus" /></button>}
            </div>
            {expanded && <>
              {granted.map(service => <div className="connection-row" key={service}>
                <span className="provider-icon"><GoogleIcon service={service} /></span>
                <span className="connection-name"><strong>{serviceTitle[service]}</strong><small>Google</small></span>
                <label className="setting-select connection-permission">
                  <select value={draft.grants[service]} aria-label={`${serviceTitle[service]} access`}
                    onChange={event => setGrant(service, event.target.value as 'read' | 'edit')}>
                    <option value="read">Read</option><option value="edit" disabled={!ws.connection?.[`${service}Write`] && draft.grants[service] !== 'edit'}>Read/Edit</option>
                  </select><DesignIcon name="down" />
                </label>
                <IconButton label={`Remove ${serviceTitle[service]} grant`} icon="remove" onClick={() => setGrant(service, 'none')} />
              </div>)}
              <button type="button" className="add-connection-button" onClick={() => setShowAdd(true)}><DesignIcon name="plus" />Add connection</button>
            </>}
          </div>
        </div>
        <div className="agent-side-fields">
          <div className="voice-model-card">
            <label className="setting-select"><DesignIcon name="wave" />
              <input aria-label="Voice" placeholder={ws.voice} value={draft.voice} list="voice-options" onChange={event => patch('voice', event.target.value)} />
              <datalist id="voice-options">{[ws.voice, 'alba', 'marius', 'javert', 'jean', 'fantine', 'cosette', 'eponine', 'azelma']
                .filter((name, index, list) => list.indexOf(name) === index).map(voice => <option value={voice} key={voice} />)}</datalist>
              <DesignIcon name="down" />
            </label>
            <label className="setting-select"><DesignIcon name="model" />
              <input aria-label="Model" placeholder={ws.model} value={draft.model} list="model-options" onChange={event => patch('model', event.target.value)} />
              <datalist id="model-options">{[ws.model, 'openai/gpt-4.1-mini', 'anthropic/claude-sonnet-4.6', 'google/gemini-3-flash-preview']
                .filter((name, index, list) => list.indexOf(name) === index).map(model => <option value={model} key={model} />)}</datalist>
              <DesignIcon name="down" />
            </label>
          </div>
          <Card className="knowledge-access" title="Knowledge">
            <details open><summary><DesignIcon name="tree-right" className="tree-chevron" /><DesignIcon name="folder" />
              {draft.name.trim().toLowerCase().replace(/\s+/g, '-') || 'new-agent'}</summary>
              <div><DesignIcon name="identity" />identity</div>
              <div><DesignIcon name="file" />user-preference</div>
              <details><summary><DesignIcon name="tree-right" className="tree-chevron" /><DesignIcon name="folder" />references</summary>
                {agent && ws.documents.filter(doc => doc.repo === agent.id && doc.path !== 'MEMORY.md').map(doc =>
                  <button type="button" className="line-button" key={doc.id} onClick={() => go('knowledge', { item: doc.id })}>{doc.title}</button>)}
              </details>
            </details>
            <label className="shared-select"><DesignIcon name="shared" /><select aria-label="Shared notes access" value={draft.shared}
              onChange={event => patch('shared', event.target.value as AgentDraft['shared'])}>
              <option value="none">Shared notes</option><option value="read">Shared notes · Read</option><option value="edit">Shared notes · Read/Edit</option>
            </select></label>
          </Card>
        </div>
      </div>
    </form>
    {showAdd && <Dialog title="Add connection" close={() => setShowAdd(false)}>
      {mayAdd.length ? <div className="dialog-list">{mayAdd.map(service => <button className="picker-row" key={service} onClick={() => {
        setGrant(service, 'read'); setShowAdd(false)
      }}><GoogleIcon service={service} />{serviceTitle[service]}</button>)}</div> :
        <p className="muted">{ws.connection ? 'All available Google connections are assigned.' : 'Connect an account in Settings.'}</p>}
      <button type="button" className="button" onClick={() => go('settings')}>Connection settings</button>
    </Dialog>}
    {avatars && <Dialog title="Agent avatar" close={() => setAvatars(false)}><div className="avatar-options">
      {(['assistant', 'project', 'study', 'outreach'] as const).map(avatar => <IconButton label={avatar} key={avatar} className={draft.avatar === avatar ? 'selected' : ''}
        onClick={() => { patch('avatar', avatar); setAvatars(false) }}><Avatar agent={{ avatar, name: avatar }} large /></IconButton>)}</div></Dialog>}
    {advanced && <Dialog title="Agent permissions and budgets" close={() => setAdvanced(false)}>
      <div className="dialog-form">
        <label className="check"><input type="checkbox" checked={draft.enabled} onChange={event => patch('enabled', event.target.checked)} />Enabled</label>
        <label className="check"><input type="checkbox" checked={draft.allowAvailability} onChange={event => patch('allowAvailability', event.target.checked)} />Share calendar availability with other agents</label>
        <label className="check"><input type="checkbox" checked={draft.grants.web} onChange={event => setGrant('web', event.target.checked)} />Allow public web research</label>
        <label className="check"><input type="checkbox" checked={draft.grants.mcp} onChange={event => setGrant('mcp', event.target.checked)} />Allow configured MCP read tools</label>
        <div className="field-grid">
          {([['maxSteps', 'Steps per run', 1, 20, 1], ['maxTokens', 'Tokens per run', 512, 100000, 1],
            ['maxSeconds', 'Seconds per run', 5, 300, 1], ['maxCost', 'Cost per run in USD', 0.001, 10, 0.001]] as const).map(([field, label, min, max, step]) =>
            <label key={field}>{label}<input type="number" min={min} max={max} step={step} value={draft[field]}
              onChange={event => patch(field, Number(event.target.value))} /></label>)}
        </div>
        <footer><button type="button" className="button primary" onClick={() => {
          if (!draft.maxSteps || !draft.maxTokens || !draft.maxSeconds || !draft.maxCost) { tell('Enter positive limits.'); return }
          setAdvanced(false)
        }}>Done</button></footer>
      </div>
    </Dialog>}
  </section>
}
