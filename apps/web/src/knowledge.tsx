import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Annotation, EditorState, RangeSetBuilder } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Decoration, drawSelection, EditorView, keymap, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { markdown } from '@codemirror/lang-markdown'
import { ArrowLeft, ArrowRight, Link2, MoreHorizontal } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import type { Document, DocumentSummary, Revision } from '../../../packages/contracts/index.js'
import { ApiError, api, useApi } from './api.js'
import { DocumentPicker, Markdown, NewConvoDialog } from './convos.js'
import { blankComposer, useDocument, useWorkspace } from './state.js'
import type { DocDraft } from './state.js'
import { DesignIcon, Dialog, DialogForm, Empty, IconButton, SearchInput, displayDate } from './ui.js'

const external = Annotation.define<boolean>()
const liveLines = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = this.decorate(view) }
  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged) this.decorations = this.decorate(update.view)
  }
  decorate(view: EditorView) {
    const builder = new RangeSetBuilder<Decoration>()
    for (const range of view.visibleRanges) {
      let line = view.state.doc.lineAt(range.from)
      while (line.from <= range.to) {
        const heading = /^(#{1,6}) /.exec(line.text)
        if (heading) builder.add(line.from, line.from, Decoration.line({ class: `markdown-heading level-${heading[1].length}` }))
        if (line.text.startsWith('> ')) {
          builder.add(line.from, line.from, Decoration.line({ class: 'markdown-quote' }))
          builder.add(line.from, line.from + 2, Decoration.replace({}))
        }
        if (line.number >= view.state.doc.lines) break
        line = view.state.doc.line(line.number + 1)
      }
    }
    return builder.finish()
  }
}, { decorations: value => value.decorations })

function MarkdownEditor({ value, change, selection, raw }: {
  value: string; change: (value: string) => void; selection: (range: { start: number; end: number } | null) => void; raw: boolean
}) {
  const parent = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const events = useRef({ change, selection, value })
  events.current = { change, selection, value }
  useLayoutEffect(() => {
    if (!parent.current) return
    const view = new EditorView({
      parent: parent.current,
      state: EditorState.create({
        doc: events.current.value,
        extensions: [
          EditorView.lineWrapping, EditorView.contentAttributes.of({ 'aria-label': 'Markdown editor' }),
          drawSelection(), history(), keymap.of([...defaultKeymap, ...historyKeymap]), markdown(), ...(raw ? [] : [liveLines]),
          EditorView.updateListener.of(update => {
            if (update.docChanged && !update.transactions.some(tx => tx.annotation(external))) {
              events.current.change(update.state.doc.toString())
            }
            if (update.selectionSet || update.docChanged) {
              const { from, to } = update.state.selection.main
              events.current.selection(from === to ? null : { start: from, end: to })
            }
          }),
        ],
      }),
    })
    editor.current = view
    return () => { view.destroy(); editor.current = null }
  }, [raw])
  useLayoutEffect(() => {
    const view = editor.current
    if (!view || view.state.doc.toString() === value) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: external.of(true) })
  }, [value])
  return <div ref={parent} className={raw ? 'code-editor raw-editor' : 'code-editor'} />
}

export function KnowledgeSidebar({ current, reveal, collapse }: { current?: string; reveal: () => void; collapse: () => void }) {
  const { ws, go, mode } = useWorkspace()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<'search' | 'files' | 'graph'>(mode?.startsWith('graph') ? 'graph' : mode?.startsWith('files') ? 'files' : 'search')
  const [create, setCreate] = useState(false)
  const matches = useApi<DocumentSummary[]>(['knowledge-search', query], `/knowledge/search?q=${encodeURIComponent(query)}`, Boolean(query.trim()))
  const repo = mode?.startsWith('files-') ? mode.slice(6) : undefined
  useEffect(() => {
    if (mode?.startsWith('graph')) setSelected('graph')
    else if (mode?.startsWith('files')) setSelected('files')
    else if (mode === 'search') setSelected('search')
  }, [mode])
  const open = (id: string) => {
    go('knowledge', { item: id, mode: selected === 'graph' ? 'files' : selected, panel: null })
    reveal()
  }
  return <>
    <div className="sidebar-tools">
      <IconButton icon={selected === 'search' ? 'search-active' : 'search'} label="Search knowledge" aria-pressed={selected === 'search'}
        onClick={() => { setSelected('search'); go('knowledge', { item: current, mode: 'search', replace: true }) }} />
      <IconButton icon="folder" label="File tree" aria-pressed={selected === 'files'}
        onClick={() => { setSelected('files'); go('knowledge', { item: current, mode: 'files', replace: true }) }} />
      <IconButton icon="graph" label="Knowledge graph" aria-pressed={selected === 'graph'}
        onClick={() => { setSelected('graph'); go('knowledge', { item: current, mode: 'graph', panel: null }) }} />
      <span className="spacer" />
      <IconButton className="small-plus" label="New knowledge document" onClick={() => setCreate(true)}>+</IconButton>
      <IconButton icon="collapse" label="Collapse sidebar" onClick={collapse} />
    </div>
    {selected === 'search' && <>
      <div className="sidebar-search"><SearchInput value={query} onChange={setQuery} label="Search Markdown" /></div>
      {query.trim() && <div className="sidebar-list tree-search">{matches.data?.map(doc => <button key={doc.id} type="button" className={`tree-row ${doc.id === current ? 'selected' : ''}`}
        onClick={() => open(doc.id)}><DesignIcon name="file" /><span>{doc.title}<small>{doc.path}</small></span></button>)}
      {matches.data?.length === 0 && <p className="sidebar-note">No matching notes</p>}</div>}
    </>}
    {selected === 'files' && <div className="sidebar-list file-tree">
      <RepositoryTree docs={ws.documents} only={repo} current={current} open={open} />
    </div>}
    {selected === 'graph' && <div className="sidebar-list file-tree">
      <RepositoryTree docs={ws.documents} current={current} open={open} />
    </div>}
    {create && <NewDocumentDialog defaultRepo={repo} close={() => setCreate(false)} saved={doc => {
      setCreate(false)
      open(doc.id)
    }} />}
  </>
}

type Branch = { folders: Map<string, Branch>; docs: DocumentSummary[] }
function makeTree(docs: DocumentSummary[]): Branch {
  const root: Branch = { folders: new Map(), docs: [] }
  for (const doc of docs) {
    let branch = root
    for (const step of doc.path.split('/').slice(0, -1)) {
      if (!branch.folders.has(step)) branch.folders.set(step, { folders: new Map(), docs: [] })
      branch = branch.folders.get(step)!
    }
    branch.docs.push(doc)
  }
  return root
}

function FileTree({ branch, current, open }: { branch: Branch; current?: string; open: (key: string) => void }) {
  return <div className="tree-branch">
    {[...branch.folders].map(([name, subtree]) => <details open key={name}>
      <summary className="tree-row"><DesignIcon name="tree-right" className="tree-chevron" /><DesignIcon name="folder" />{name}</summary>
      <FileTree branch={subtree} current={current} open={open} />
    </details>)}
    {branch.docs.map(doc => <button type="button" key={doc.id} onClick={() => open(doc.id)} className={`tree-row ${doc.id === current ? 'selected' : ''}`}>
      <DesignIcon name="file" /><span>{doc.title}</span>{doc.archived && <small>Archived</small>}
    </button>)}
  </div>
}

function RepositoryTree({ docs, only, current, open }: { docs: DocumentSummary[]; only?: string; current?: string; open: (key: string) => void }) {
  const { ws } = useWorkspace()
  const repos = [{ id: 'shared', name: 'Shared notes' }, ...ws.agents]
  return <>{repos.filter(repo => !only || repo.id === only).map(repo => <details key={repo.id} open={repo.id === (only ?? 'shared')}>
    <summary className="tree-row"><DesignIcon name="tree-right" className="tree-chevron" /><DesignIcon name="folder" />{repo.name}</summary>
    <FileTree branch={makeTree(docs.filter(doc => doc.repo === repo.id))} current={current} open={open} />
  </details>)}</>
}

export function NewDocumentDialog({ close, saved, defaultRepo }: { close: () => void; saved: (doc: Document) => void; defaultRepo?: string }) {
  const { ws, action } = useWorkspace()
  const [repo, setRepo] = useState(defaultRepo ?? 'shared')
  const [kind, setKind] = useState('note')
  const [path, setPath] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  return <Dialog title="New knowledge item" close={close}><DialogForm cancel={close} label="Create" busy={busy} submit={async event => {
    event.preventDefault()
    setBusy(true)
    const target = kind === 'folder' ? `${path.replace(/\/$/, '')}/README.md` : kind === 'skill' ? `skills/${path}/SKILL.md` : path
    const content = kind === 'skill' ? `---\nname: ${JSON.stringify(path)}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${path}\n` : ''
    const document = await action(() => api<Document>('/documents', 'POST', { path: target, content, repo }))
    setBusy(false)
    if (document) saved(document)
  }}>
    <label>Repository<select value={repo} onChange={event => setRepo(event.target.value)}><option value="shared">Shared notes</option>
      {ws.agents.map(agent => <option value={agent.id} key={agent.id}>{agent.name}</option>)}</select></label>
    <label>Type<select value={kind} onChange={event => setKind(event.target.value)}><option value="note">Note</option>
      <option value="folder">Folder with an index note</option><option value="skill">Skill</option></select></label>
    <label>{kind === 'skill' ? 'Skill name' : 'Path'}<input autoFocus required value={path} placeholder={kind === 'skill' ? 'refine-project' : 'projects/new-idea'}
      pattern={kind === 'skill' ? '[a-z0-9]+(?:-[a-z0-9]+)*' : undefined} onChange={event => setPath(event.target.value)} /></label>
    {kind === 'skill' && <label>Description<input value={description} required onChange={event => setDescription(event.target.value)} /></label>}
  </DialogForm></Dialog>
}

export function DocumentView({ id, compact = false, secondary = false, onToggle, split = false }: {
  id: string; compact?: boolean; secondary?: boolean; onToggle?: () => void; split?: boolean
}) {
  const { documents, setDocument, setDraft, drafts, section, panel, ws, item, go, open, action, tell, refresh } = useWorkspace()
  const client = useQueryClient()
  const loaded = useDocument(id)
  const document = loaded.data
  const draft = documents[id]
  const newest = useRef<DocDraft | undefined>(draft)
  const latest = useRef(document)
  newest.current = draft
  latest.current = document
  const busy = useRef(false)
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'conflict' | 'error'>('idle')
  const [raw, setRaw] = useState(false)
  const [preview, setPreview] = useState(false)
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  const [dialog, setDialog] = useState<'history' | 'links' | 'convo' | 'pick' | null>(null)
  const [menu, setMenu] = useState(false)
  const [creating, setCreating] = useState(false)
  const [pinning, setPinning] = useState(false)
  const value = draft?.content ?? document?.content ?? ''
  const targetConvo = compact && section === 'convos' ? item ?? ws.convos.find(room => !room.settled)?.id
    : panel?.type === 'convo' ? panel.id : undefined
  async function save(): Promise<Document | undefined> {
    const version = newest.current
    if (!version) return latest.current
    if (busy.current) return undefined
    busy.current = true
    setSaved('saving')
    try {
      const updated = await api<Document>(`/documents/${id}`, 'PUT', version)
      client.setQueryData(['document', id], updated)
      const pending = newest.current
      const next = pending && pending.content !== version.content ? { content: pending.content, revision: updated.revision } : null
      newest.current = next ?? undefined
      setDocument(id, next)
      setSaved('saved')
      refresh()
      return updated
    } catch (error) {
      setSaved(error instanceof ApiError && error.status === 409 ? 'conflict' : 'error')
      return undefined
    } finally { busy.current = false }
  }
  useEffect(() => {
    if (!draft || saved === 'conflict' || saved === 'error') return
    const timer = setTimeout(() => { void save() }, 800)
    return () => clearTimeout(timer)
  }, [draft, saved === 'conflict' || saved === 'error'])
  async function attach() {
    if (!targetConvo || !selection) return
    const version = await save()
    if (!version) return
    const source = drafts[targetConvo] ?? blankComposer
    if (source.refs.length >= 6 && !source.refs.some(ref => ref.id === id)) { tell('Remove an attachment to add this selection.'); return }
    const excerpt = version.content.slice(selection.start, selection.end)
    if (excerpt.length > 10_000) { tell('Select up to 10,000 characters.'); return }
    setDraft(targetConvo, { ...source, refs: [...source.refs.filter(ref => ref.id !== id),
      { type: 'document', id, revision: version.revision, title: version.title, selection, excerpt }] })
  }
  const quickPickConvo = () => document?.convoIds[0] ? open({ type: 'convo', id: document.convoIds[0] }) : setDialog('convo')
  if (!id) return <Empty title="Open a Markdown note"><button className="button" type="button" onClick={() => setCreating(true)}>New document</button>
    {creating && <NewDocumentDialog close={() => setCreating(false)} saved={doc => { setCreating(false); go('knowledge', { item: doc.id }) }} />}
  </Empty>
  if (!document) return <Empty title={loaded.isError ? 'Document unavailable' : 'Opening document…'} />
  const directories = document.path.split('/').slice(0, -1)
  return <section className={`document-view ${compact ? 'compact-document' : ''} ${split ? 'split-document' : ''}`} aria-label={document.title}>
    {!secondary && <header className="document-toolbar">
      <div className="document-navigation">
        <IconButton label="Go back" onClick={() => window.history.back()}><ArrowLeft size={15} /></IconButton>
        <IconButton label="Go forward" onClick={() => window.history.forward()} className="forward"><ArrowRight size={15} /></IconButton>
        <button type="button" className="breadcrumb" onClick={() => setDialog('pick')}>
          {directories.length > 0 && <span>{directories.join(' / ')} / </span>}{document.title}
        </button>
      </div>
      <div className="document-actions">
        {selection && targetConvo && <button className="button small" onClick={() => void attach()}>Attach selected text</button>}
        <IconButton className="document-more" label="Document options" onClick={() => setMenu(value => !value)}><MoreHorizontal size={17} /></IconButton>
        <IconButton icon="history" label="Revision history" onClick={() => setDialog('history')} />
        <IconButton icon="new-convo" label="Start related convo" onClick={() => setDialog('convo')} />
        <IconButton icon="collapse" label={panel ? 'Close context panel' : 'Open related convo'} onClick={() => panel ? onToggle?.() : quickPickConvo()} />
      </div>
    </header>}
    <div className="doc-scroll">
      <div className="document-page">
        {secondary && <div className="secondary-document-tools">
          {selection && targetConvo && <button className="button small" onClick={() => void attach()}>Attach selected text</button>}
          <IconButton label="Document options" className="document-more" onClick={() => setMenu(value => !value)}><MoreHorizontal size={17} /></IconButton>
        </div>}
        <h1>{document.title}</h1>
        {preview ? <Markdown className="document-markdown-preview">{value}</Markdown> : <MarkdownEditor value={value} raw={raw}
          selection={setSelection} change={content => {
            const next: DocDraft = { content, revision: newest.current?.revision ?? document.revision }
            newest.current = next
            setDocument(id, next)
            if (saved === 'saved') setSaved('idle')
          }} />}
        {(draft || saved === 'conflict' || saved === 'error') && <div className="document-save" role="status">
          <span>{saved === 'conflict' ? 'This document changed while you were editing.' : saved === 'error' ? 'Could not save your edits.' : saved === 'saving' ? 'Saving…' : 'Unsaved changes'}</span>
          {saved === 'conflict' ? <>
            <button type="button" className="button small" onClick={() => { setDocument(id, null); setSaved('idle'); void loaded.refetch() }}>Load latest</button>
            <button type="button" className="button small" onClick={() => {
              if (draft && loaded.data) {
                const next = { content: draft.content, revision: loaded.data.revision }
                newest.current = next; setDocument(id, next); setSaved('idle'); void save()
              }
            }}>Save my version</button>
          </> : saved !== 'saving' && <button type="button" className="button small" onClick={() => void save()}>Save now</button>}
        </div>}
      </div>
    </div>
    {menu && <div className="popover document-menu">
      <button onClick={() => { setPreview(false); setRaw(value => !value); setMenu(false) }}>{raw ? 'Live editor' : 'Markdown source'}</button>
      <button onClick={() => { setPreview(value => !value); setMenu(false) }}>{preview ? 'Edit document' : 'Read preview'}</button>
      <button onClick={() => { setDialog('links'); setMenu(false) }}>Links and tags</button>
      {compact && <button onClick={() => { setDialog('history'); setMenu(false) }}>Revision history</button>}
      <button onClick={() => { setPinning(true); setMenu(false) }}>Pin document</button>
      <button onClick={() => {
        setMenu(false)
        void action(() => api(`/documents/${id}/archive`, 'POST', { revision: document.revision, archived: !document.archived }))
      }}>{document.archived ? 'Restore to discovery' : 'Archive from discovery'}</button>
      <button onClick={() => setMenu(false)}>Close</button>
    </div>}
    {dialog === 'history' && <RevisionHistory document={document} close={() => setDialog(null)} restored={updated => {
      setDocument(id, null)
      client.setQueryData(['document', id], updated)
      setDialog(null)
    }} />}
    {dialog === 'pick' && <DocumentPicker selectDocument={doc => { go('knowledge', { item: doc.id }); setDialog(null) }} close={() => setDialog(null)} />}
    {dialog === 'convo' && <NewConvoDialog close={() => setDialog(null)} document={document} />}
    {dialog === 'links' && <Dialog title="Links and tags" close={() => setDialog(null)}>
      <div className="tag-row">{document.tags.map(tag => <span className="context-chip" key={tag}>#{tag}</span>)}</div>
      {([['Links', document.links], ['Backlinks', document.backlinks]] as const).map(([label, docs]) => <section key={label} className="link-group">
        <h3>{label}</h3>{docs.length ? docs.map(doc => <button className="picker-row" key={doc.id} onClick={() => {
          if (compact) open({ type: 'document', id: doc.id })
          else go('knowledge', { item: doc.id })
          setDialog(null)
        }}><Link2 size={14} />{doc.title}</button>) : <p className="muted">None</p>}
      </section>)}
    </Dialog>}
    {pinning && <Dialog title="Pin document" close={() => setPinning(false)}><div className="dialog-list">
      {[{ id: 'dashboard', name: 'Dashboard' }, ...ws.agents].map(scope => <button key={scope.id} className="picker-row" onClick={async () => {
        if (await action(() => api('/pins', 'POST', { scope: scope.id, kind: 'document', targetId: id }))) setPinning(false)
      }}>{scope.name}</button>)}</div></Dialog>}
  </section>
}

function RevisionHistory({ document, close, restored }: { document: Document; close: () => void; restored: (document: Document) => void }) {
  const { action } = useWorkspace()
  const [selected, setSelected] = useState<string>()
  const revisions = useApi<Revision[]>(['revisions', document.id, document.revision], `/documents/${document.id}/revisions`)
  const content = useApi<{ content: string }>(['revision', document.id, selected], `/documents/${document.id}/revisions/${selected}`, Boolean(selected))
  return <Dialog title="Revision history" close={close} className="wide-dialog">
    <div className="revision-layout"><div className="dialog-list">{revisions.data?.map(revision => <button key={revision.id} type="button"
      className={`picker-row ${selected === revision.id ? 'selected' : ''}`} onClick={() => setSelected(revision.id)}>
      <span>{revision.subject}<small>{revision.author} · {displayDate(revision.date)}</small></span></button>)}</div>
      {content.data && <div className="revision-preview"><pre>{content.data.content}</pre>
        <button className="button primary" onClick={async () => {
          const updated = await action(() => api<Document>(`/documents/${document.id}/restore`, 'POST', { revision: document.revision, commit: selected }))
          if (updated) restored(updated)
        }}>Restore revision</button></div>}</div>
  </Dialog>
}

export function KnowledgeGraph({ scope }: { scope?: string }) {
  const { ws, go } = useWorkspace()
  const graph = useApi<{ source: string; target: string }[]>(['graph'], '/knowledge/graph')
  const canvas = useRef<HTMLCanvasElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const docs = ws.documents.filter(doc => !doc.archived && (!scope || doc.repo === scope || doc.repo === 'shared')).slice(0, 60)
  const key = docs.map(doc => doc.id).join(',')
  const positions = useMemo(() => new Map(key.split(',').filter(Boolean).map((id, index, list) => {
    const angle = index * Math.PI * 2 / list.length - Math.PI / 2
    const radius = list.length === 1 ? 0 : 34 + (list.length > 8 ? index % 2 * 8 - 6 : 0)
    return [id, { x: 50 + radius * Math.cos(angle), y: 50 + radius * Math.sin(angle) }]
  })), [key])
  useEffect(() => {
    const target = canvas.current
    const view = container.current
    const context = target?.getContext('2d')
    if (!target || !view || !context) return
    const draw = () => {
      const width = view.clientWidth
      const height = view.clientHeight
      const scale = window.devicePixelRatio || 1
      target.width = width * scale
      target.height = height * scale
      context.scale(scale, scale)
      context.strokeStyle = '#4d5267'
      for (const edge of graph.data ?? []) {
        const from = positions.get(edge.source), through = positions.get(edge.target)
        if (!from || !through) continue
        context.beginPath()
        context.moveTo(width * from.x / 100, height * from.y / 100)
        context.lineTo(width * through.x / 100, height * through.y / 100)
        context.stroke()
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(view)
    draw()
    return () => observer.disconnect()
  }, [graph.data, positions])
  if (!docs.length) return <Empty title="No documents to display" />
  return <section className="knowledge-graph"><h1>Knowledge graph</h1><div className="graph-area" ref={container}>
    <canvas ref={canvas} aria-hidden="true" />
    {docs.map(doc => {
      const point = positions.get(doc.id)!
      return <button type="button" key={doc.id} className="graph-node" style={{ left: `${point.x}%`, top: `${point.y}%` }}
        onClick={() => go('knowledge', { item: doc.id, mode: 'files' })}><span />{doc.title}</button>
    })}
  </div></section>
}
