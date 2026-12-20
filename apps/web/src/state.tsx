import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AgentInput, ConvoDetail, Document, MessagePart, Reference, Workspace, WorkspaceEvent } from '../../../packages/contracts/index.js'
import { useApi } from './api.js'
import { Empty } from './ui.js'

export type Section = 'dashboard' | 'convos' | 'agents' | 'knowledge' | 'settings'
export type PanelType = 'convo' | 'document' | 'task' | 'artifact' | 'approval' | 'live'
export type Side = { type: PanelType; id: string }
export type NavOptions = { item?: string; panel?: Side | null; mode?: string; replace?: boolean }
export type ComposerDraft = { text: string; refs: (Reference & { title: string; excerpt?: string })[] }
export type DocDraft = { content: string; revision: string }
export type AgentDraft = Required<AgentInput>
export const blankComposer: ComposerDraft = { text: '', refs: [] }

type ContextValue = {
  ws: Workspace
  section: Section
  item?: string
  mode?: string
  panel?: Side
  go: (section: Section, options?: NavOptions) => void
  open: (target: Side) => void
  action: <T>(callback: () => Promise<T>, options?: { refresh?: boolean; error?: boolean }) => Promise<T | undefined>
  tell: (message: string) => void
  drafts: Record<string, ComposerDraft>
  setDraft: (id: string, draft: ComposerDraft) => void
  documents: Record<string, DocDraft>
  setDocument: (id: string, document: DocDraft | null) => void
  agentDrafts: Record<string, AgentDraft>
  setAgentDraft: (id: string, update: (previous?: AgentDraft) => AgentDraft | undefined) => void
  connected: boolean
  streams: Record<string, { text: string; length: number }>
  refresh: () => void
}
const WorkspaceContext = createContext<ContextValue | null>(null)
export function useWorkspace() {
  const state = useContext(WorkspaceContext)
  if (!state) throw new Error('Workspace state is missing.')
  return state
}

export function WorkspaceProvider({ route, children }: {
  route: Pick<ContextValue, 'section' | 'item' | 'mode' | 'panel' | 'go'>; children: ReactNode
}) {
  const client = useQueryClient()
  const state = useApi<Workspace>(['workspace'], '/workspace')
  const [notice, setNotice] = useState('')
  const [connected, setConnected] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({})
  const [documents, setDocuments] = useState<Record<string, DocDraft>>({})
  const [agentDrafts, setAgentDrafts] = useState<Record<string, AgentDraft>>({})
  const [streams, setStreams] = useState<Record<string, { text: string; length: number }>>({})
  const streamQueue = useRef<Extract<WorkspaceEvent, { type: 'message.delta' }>[]>([])
  const refresh = useCallback(() => { void client.invalidateQueries({ queryKey: ['workspace'] }) }, [client])
  const action = useCallback(async <T,>(callback: () => Promise<T>, options?: { refresh?: boolean; error?: boolean }) => {
    try {
      const result = await callback()
      if (options?.refresh !== false) refresh()
      return result
    } catch (error) {
      if (options?.error !== false) setNotice(error instanceof Error ? error.message : 'Something went wrong.')
      return undefined
    }
  }, [refresh])

  useEffect(() => {
    const source = new EventSource('/api/events')
    let flush = 0
    const handle = (event: MessageEvent<string>) => {
      const value = JSON.parse(event.data) as WorkspaceEvent
      if (value.type === 'connected') {
        setConnected(true)
        setStreams({})
        streamQueue.current = []
        refresh()
        void client.invalidateQueries({ queryKey: ['convo'] })
        void client.invalidateQueries({ queryKey: ['document'] })
        void client.invalidateQueries({ queryKey: ['live'] })
      } else if (value.type === 'workspace.changed') {
        refresh()
        if (value.scope === 'knowledge') {
          void client.invalidateQueries({ queryKey: value.id ? ['document', value.id] : ['document'] })
          void client.invalidateQueries({ queryKey: ['knowledge-search'] })
          void client.invalidateQueries({ queryKey: ['graph'] })
        }
        if (['mail', 'calendar', 'connections'].includes(value.scope)) void client.invalidateQueries({ queryKey: ['live'] })
      } else if (value.type === 'convo.changed') {
        void client.invalidateQueries({ queryKey: ['convo', value.convoId] })
      } else {
        streamQueue.current.push(value)
        if (!flush) flush = requestAnimationFrame(() => {
          flush = 0
          const queue = streamQueue.current.splice(0)
          setStreams(previous => {
            const next = { ...previous }
            for (const delta of queue) {
              const stream = next[delta.messageId]
              const length = stream?.length ?? 0
              const offset = delta.offset
              const base = stream?.text ?? ''
              if (offset > length) {
                const details = client.getQueryData<ConvoDetail>(['convo', delta.convoId])
                const saved = details?.messages.find(message => message.id === delta.messageId)?.parts.find(part => part.type === 'text')?.text ?? ''
                if (saved.length >= offset) next[delta.messageId] = { text: saved.slice(0, offset) + delta.text, length: offset + delta.text.length }
                else void client.invalidateQueries({ queryKey: ['convo', delta.convoId] })
              } else if (offset + delta.text.length > length) {
                next[delta.messageId] = { text: base.slice(0, offset) + delta.text, length: offset + delta.text.length }
              }
            }
            const ids = Object.keys(next)
            if (ids.length > 36) for (const id of ids.slice(0, ids.length - 36)) delete next[id]
            return next
          })
        })
      }
    }
    source.addEventListener('sagent', handle)
    source.onerror = () => setConnected(false)
    return () => { source.close(); cancelAnimationFrame(flush) }
  }, [client, refresh])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 6500)
    return () => clearTimeout(timer)
  }, [notice])

  if (!state.data) {
    return <Empty title={state.isError ? 'Sagent is unavailable' : 'Opening Sagent…'}>
      {state.isError && <button className="button" onClick={() => void state.refetch()}>Retry</button>}
    </Empty>
  }

  return <WorkspaceContext.Provider value={{
    ...route, ws: state.data, action, drafts, documents, agentDrafts, connected, streams, refresh, tell: setNotice,
    setDraft: (id, draft) => setDrafts(previous => ({ ...previous, [id]: draft })),
    setDocument: (id, document) => setDocuments(previous => {
      const next = { ...previous }
      if (document) next[id] = document
      else delete next[id]
      return next
    }),
    setAgentDraft: (id, update) => setAgentDrafts(previous => {
      const next = { ...previous }
      const draft = update(previous[id])
      if (draft) next[id] = draft
      else delete next[id]
      return next
    }),
    open: target => route.go(route.section, { item: route.item, mode: route.mode, panel: target }),
  }}>
    {children}
    {notice && <div role="status" className="toast"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice('')}>×</button></div>}
  </WorkspaceContext.Provider>
}

export function useConvo(id: string) {
  return useApi<ConvoDetail>(['convo', id], `/convos/${id}`, Boolean(id))
}

export function useDocument(id: string) {
  return useApi<Document>(['document', id], `/documents/${id}`, Boolean(id))
}

export function visualText(parts: MessagePart[]) {
  return parts.filter(part => part.type === 'text').map(part => part.text).join('\n')
}
