import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { createHashHistory, createRootRoute, createRoute, createRouter, RouterProvider, useNavigate, useRouterState } from '@tanstack/react-router'
import { Command, PanelLeftOpen } from 'lucide-react'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/inter/400-italic.css'
import { AgentForm, AgentSidebar, AgentSpace } from './agents.js'
import { api, useApi } from './api.js'
import { ConvoSidebar, ConvoToolbar, ConvoView } from './convos.js'
import { DocumentView, KnowledgeGraph, KnowledgeSidebar } from './knowledge.js'
import type { NavOptions, PanelType, Section, Side } from './state.js'
import { useWorkspace, WorkspaceProvider } from './state.js'
import { ApprovalDetails, ArtifactDetails, Dashboard, DashboardSidebar, LiveDetails, SettingsView, TaskDetails } from './workbench.js'
import { DesignIcon, Dialog, Empty, IconButton, SearchInput } from './ui.js'
import './styles.css'

const destinations = {
  dashboard: '/dashboard', convos: '/convos', agents: '/agents', knowledge: '/knowledge', settings: '/settings',
} as const
const labels = { dashboard: 'Dashboard', convos: 'Convos', agents: 'Agents', knowledge: 'Knowledge', settings: 'Settings' }
const panelTypes: PanelType[] = ['convo', 'document', 'task', 'artifact', 'approval', 'live']
type Search = { item?: string; mode?: string; panel?: string; type?: PanelType; google?: string }
const cleanSearch = (search: Record<string, unknown>): Search => ({
  item: typeof search.item === 'string' ? search.item : undefined,
  mode: typeof search.mode === 'string' ? search.mode : undefined,
  panel: typeof search.panel === 'string' ? search.panel : undefined,
  type: panelTypes.includes(search.type as PanelType) ? search.type as PanelType : undefined,
  google: typeof search.google === 'string' ? search.google : undefined,
})
const rootRoute = createRootRoute({ component: RouteApp })
const routeTree = rootRoute.addChildren(['/', ...Object.values(destinations)].map(path =>
  createRoute({ getParentRoute: () => rootRoute, path, validateSearch: cleanSearch, component: () => null })))
const router = createRouter({ routeTree, history: createHashHistory(), defaultNotFoundComponent: RouteApp })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 800, refetchOnWindowFocus: true } } })

function RouteApp() {
  const location = useRouterState({ select: value => value.location })
  const navigate = useNavigate()
  const client = useQueryClient()
  const auth = useApi<{ authenticated: boolean; demo: boolean }>(['auth'], '/auth')
  const locations = useRef<Partial<Record<Section, Search>>>({})
  const section = (Object.keys(destinations) as Section[]).find(key => destinations[key] === location.pathname) ?? 'convos'
  const { item, mode, panel, type, google } = cleanSearch(location.search)
  if (item || mode) locations.current[section] = { item, mode }
  const go = (next: Section, options?: NavOptions) => {
    const saved = locations.current[next]
    const nextItem = options?.item ?? (next === section ? item : saved?.item)
    const nextMode = options ? options.mode : saved?.mode
    const nextPanel = options?.panel !== undefined ? options.panel
      : next === section && !(options?.item && options.item !== item) && panel && type ? { id: panel, type } : null
    void navigate({ to: destinations[next], replace: options?.replace, search: {
      item: nextItem, mode: nextMode, panel: nextPanel?.id, type: nextPanel?.type,
    } })
  }
  async function signOut() {
    await api('/auth', 'DELETE')
    client.clear()
    void auth.refetch()
  }
  if (auth.isError) return <Empty title="Sagent is unavailable"><button type="button" className="button" onClick={() => void auth.refetch()}>Retry</button></Empty>
  if (!auth.data) return <Empty title="Opening Sagent…" />
  if (!auth.data.authenticated) return <Login loggedIn={() => void auth.refetch()} />
  return <WorkspaceProvider route={{ section, item, mode: mode ?? (google ? `google-${google}` : undefined),
    panel: panel && type ? { id: panel, type } : undefined, go }}><AppShell signOut={() => void signOut()} /></WorkspaceProvider>
}

function Login({ loggedIn }: { loggedIn: () => void }) {
  const [token, setToken] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  return <div className="signin"><form onSubmit={async event => {
    event.preventDefault()
    setBusy(true)
    try { await api('/auth', 'POST', { token }); loggedIn() }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Sign-in failed.') }
    finally { setBusy(false) }
  }}>
    <DesignIcon name="brand" /><h1>Sign in to Sagent</h1>
    <label>Workspace token<input autoFocus type="password" autoComplete="current-password" required value={token} onChange={event => setToken(event.target.value)} /></label>
    {message && <p className="stale-state" role="alert">{message}</p>}
    <button className="button primary" disabled={busy}>Sign in</button>
  </form></div>
}

function Navbar({ showCommands, signOut }: { showCommands: () => void; signOut: () => void }) {
  const { section, go, ws } = useWorkspace()
  const [profile, setProfile] = useState(false)
  return <header className={`navbar navbar-${section}`}>
    <button type="button" className="brand-link" aria-label="Sagent dashboard" onClick={() => go('dashboard', { mode: 'overview', panel: null })}>
      <DesignIcon name="brand" />
    </button>
    <nav aria-label="Primary">
      {(['dashboard', 'convos', 'agents', 'knowledge'] as const).map(key =>
        <button type="button" className={section === key ? 'active' : ''} aria-current={section === key ? 'page' : undefined}
          key={key} onClick={() => go(key)}>{labels[key]}</button>)}
    </nav>
    <div className="navbar-account">
      <IconButton label="Command palette" className="palette-trigger" onClick={showCommands}><Command size={17} /></IconButton>
      <IconButton icon="settings" label="Settings" onClick={() => go('settings', { panel: null })} />
      <div className="menu-anchor">
        <button type="button" className="profile" aria-label="Workspace profile" onClick={() => setProfile(value => !value)} aria-expanded={profile}>{ws.demo ? 'F' : 'S'}</button>
        {profile && <div className="popover toolbar-popover profile-menu">
          <button type="button" onClick={() => { go('settings'); setProfile(false) }}>Workspace settings</button>
          <button type="button" onClick={() => { setProfile(false); showCommands() }}>Command palette</button>
          {!ws.demo ? <button type="button" onClick={() => { setProfile(false); signOut() }}>Sign out</button> :
            <span className="popover-note">Demo workspace</span>}
        </div>}
      </div>
    </div>
    <DesignIcon name="navbar-divider" className="navbar-divider" />
  </header>
}

function AppShell({ signOut }: { signOut: () => void }) {
  const { ws, section, item, panel, mode, go, open } = useWorkspace()
  const [commands, setCommands] = useState(false)
  const [collapsed, setCollapsed] = useState<Partial<Record<Section, boolean>>>({})
  const [mobile, setMobile] = useState(false)
  const [selection, setSelection] = useState<Side>()
  const fallbackConvo = ws.convos.find(room => !room.settled && !room.snoozedUntil) ?? ws.convos[0]
  const convo = ws.convos.find(room => room.id === item) ?? fallbackConvo
  const document = ws.documents.find(doc => doc.id === item) ?? (ws.demo ? ws.documents.find(doc => doc.id === 'voice-control') : undefined)
    ?? ws.documents.find(doc => doc.path !== 'MEMORY.md' && !doc.archived) ?? ws.documents[0]
  const agent = ws.agents.find(agent => agent.id === item) ?? (ws.demo ? ws.agents.find(agent => agent.id === 'project-manager') : undefined) ?? ws.agents[0]
  const current = section === 'convos' ? convo?.id : section === 'knowledge' ? document?.id : section === 'agents' ? agent?.id : item
  const closed = Boolean(collapsed[section])
  const closePanel = () => go(section, { item: current, mode, panel: null })
  const reveal = () => setMobile(false)
  const collapse = () => { setCollapsed(state => ({ ...state, [section]: true })); setMobile(false) }
  const activeSection = useRef(section)
  useEffect(() => {
    if (section !== activeSection.current) { setMobile(false); activeSection.current = section }
  }, [section])
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobile(false)
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setCommands(value => !value) }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [])
  useEffect(() => {
    if (selection) { open(selection); setSelection(undefined) }
  }, [selection])
  const showSidebar = section !== 'settings'
  return <div className={`app-shell section-${section}`}>
    <Navbar showCommands={() => setCommands(true)} signOut={signOut} />
    <div className={`app-body ${closed || !showSidebar ? 'sidebar-closed' : ''} ${mobile ? 'mobile-sidebar-open' : ''} ${panel ? 'has-context' : ''}`}>
      {showSidebar && <>
        <aside className="sidebar" aria-label={`${labels[section]} sidebar`}>
          {section === 'convos' && <ConvoSidebar current={current} reveal={reveal} />}
          {section === 'agents' && <AgentSidebar current={current} reveal={reveal} collapse={collapse} />}
          {section === 'knowledge' && <KnowledgeSidebar current={current} reveal={reveal} collapse={collapse} />}
          {section === 'dashboard' && <DashboardSidebar />}
        </aside>
        <IconButton label="Show sidebar" className="show-sidebar" onClick={() => {
          setCollapsed(value => ({ ...value, [section]: false }))
          setMobile(value => !value)
        }}><PanelLeftOpen size={17} /></IconButton>
        {mobile && <button className="sidebar-screen" aria-label="Close sidebar" onClick={reveal} />}
      </>}
      <main className="main-view">
        {section === 'convos' && <ConvoView id={convo?.id ?? ''} key={convo?.id} split={Boolean(panel)} topActions={
          <ConvoToolbar current={convo?.id} panelOpen={Boolean(panel)} toggle={closePanel} panelDocument={doc =>
            go('convos', { item: convo?.id, panel: { type: 'document', id: doc.id } })} />
        } />}
        {section === 'knowledge' && (mode?.startsWith('graph') ? <KnowledgeGraph scope={mode.startsWith('graph-') ? mode.slice(6) : undefined} /> :
          <DocumentView id={document?.id ?? ''} key={document?.id} split={Boolean(panel)} onToggle={closePanel} />)}
        {section === 'agents' && (mode === 'create' || mode === 'edit' ? <AgentForm agent={mode === 'edit' ? agent : undefined} key={mode === 'edit' ? agent?.id : 'new'} closePanel={closePanel} />
          : <AgentSpace agent={agent} closePanel={closePanel} />)}
        {section === 'dashboard' && <Dashboard />}
        {section === 'settings' && <SettingsView signOut={signOut} />}
      </main>
      {panel && <ContextPanel target={panel} close={closePanel} key={panel.type} />}
    </div>
    {commands && <Commands close={() => setCommands(false)} onOpen={setSelection} />}
  </div>
}

function ContextPanel({ target, close }: { target: Side; close: () => void }) {
  const { ws, go } = useWorkspace()
  const [width, setWidth] = useState<number>()
  const drag = useRef<{ x: number; width: number } | undefined>(undefined)
  const pane = useRef<HTMLElement>(null)
  const title = target.type === 'convo' ? ws.convos.find(room => room.id === target.id)?.title ?? 'Convo'
    : target.type === 'document' ? ws.documents.find(doc => doc.id === target.id)?.title ?? 'Document'
      : target.type === 'task' ? 'Task' : target.type === 'approval' ? 'Approval' : target.type === 'live' ? 'Live view' : 'Table'
  function expand() {
    if (target.type === 'convo') go('convos', { item: target.id, panel: null })
    else if (target.type === 'document') go('knowledge', { item: target.id, panel: null })
    else go('dashboard', { item: target.id, mode: target.type, panel: null })
  }
  function resize(value: number) { setWidth(Math.min(Math.max(310, value), Math.max(325, window.innerWidth * 0.6))) }
  return <aside ref={pane} className={`context-panel context-${target.type}`} aria-label={`${title} context`}
    style={width ? { '--context-width': width + 'px' } as CSSProperties : undefined}>
    <button type="button" role="separator" aria-label="Resize context panel" aria-orientation="vertical" aria-valuenow={width ?? (target.type === 'document' ? 548 : 342)}
      className="panel-resize" onPointerDown={event => {
        drag.current = { x: event.clientX, width: pane.current?.getBoundingClientRect().width ?? 342 }
        event.currentTarget.setPointerCapture(event.pointerId)
      }} onPointerMove={event => {
        if (drag.current) resize(drag.current.width + drag.current.x - event.clientX)
      }} onLostPointerCapture={() => { drag.current = undefined }} onKeyDown={event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          resize((pane.current?.offsetWidth ?? 342) + (event.key === 'ArrowLeft' ? 24 : -24))
        }
      }} />
    <header className="panel-header">
      <IconButton icon={target.type === 'document' ? 'panel-flipped' : 'collapse'} label="Close context panel" onClick={close} />
      <strong className={target.type === 'document' ? 'sr-only' : undefined}>{title}</strong>
      <IconButton icon={target.type === 'document' ? 'folder' : 'expand'} label={`Open ${target.type} in main view`} onClick={expand} />
    </header>
    {target.type === 'convo' && <ConvoView id={target.id} key={target.id} compact />}
    {target.type === 'document' && <DocumentView id={target.id} key={target.id} compact secondary />}
    {target.type === 'task' && <TaskDetails id={target.id} />}
    {target.type === 'artifact' && <ArtifactDetails key={target.id} id={target.id} />}
    {target.type === 'approval' && <ApprovalDetails id={target.id} />}
    {target.type === 'live' && <LiveDetails key={target.id} id={target.id} />}
  </aside>
}

function Commands({ close, onOpen }: { close: () => void; onOpen: (target: Side) => void }) {
  const { ws, go } = useWorkspace()
  const [query, setQuery] = useState('')
  const test = (label: string) => label.toLowerCase().includes(query.trim().toLowerCase())
  return <Dialog title="Command palette" close={close}><SearchInput label="Search commands" value={query} onChange={setQuery} />
    <div className="dialog-list">
      {(Object.keys(labels) as Section[]).filter(key => test(labels[key])).map(key => <button type="button" className="picker-row" key={key}
        onClick={() => { close(); go(key) }}>{labels[key]}</button>)}
      {test('New agent') && <button className="picker-row" type="button" onClick={() => { close(); go('agents', { mode: 'create', panel: null }) }}>New agent</button>}
      {test('Notifications approvals') && <button className="picker-row" type="button" onClick={() => { close(); go('dashboard', { mode: 'notifications', panel: null }) }}>Notifications</button>}
      {query.trim() && <>
        {ws.convos.filter(room => test(room.title)).slice(0, 6).map(room => <button key={room.id} type="button" className="picker-row" onClick={() => {
          close(); go('convos', { item: room.id, panel: null })
        }}><DesignIcon name="new-convo" />{room.title}</button>)}
        {ws.documents.filter(doc => test(doc.path)).slice(0, 8).map(doc => <button type="button" className="picker-row" key={doc.id}
          onClick={() => { close(); onOpen({ type: 'document', id: doc.id }) }}><DesignIcon name="file" />{doc.title}</button>)}
      </>}
    </div>
  </Dialog>
}

createRoot(document.getElementById('root')!).render(<QueryClientProvider client={queries}><RouterProvider router={router} /></QueryClientProvider>)
