import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Plus, Trash2 } from 'lucide-react'
import type { AgentCatalog, CatalogKind, ModelOption, Workspace } from '../../../packages/contracts/index.js'
import { api, useApi } from './api.js'
import { matchesCatalogOption, useVoicePreview, VoicePreviewButton } from './agent-pickers.js'
import { useWorkspace } from './state.js'
import { Card, DesignIcon, Dialog, IconButton, SearchInput } from './ui.js'

export function CatalogSettings({ kind }: { kind: CatalogKind }) {
  const { ws } = useWorkspace()
  const client = useQueryClient()
  const [browse, setBrowse] = useState(false)
  const [pending, setPending] = useState<{ id: string; enabled?: boolean }>()
  const [error, setError] = useState('')
  const addButton = useRef<HTMLButtonElement>(null)
  const preview = useVoicePreview()
  const isVoice = kind === 'voice'
  const catalog = ws.catalogs[kind]
  const enabled = catalog.options.filter(option => option.enabled).length

  async function save(id: string, change: { enabled: boolean } | { makeDefault: true } | 'add' | 'remove') {
    if (pending) return
    setPending({ id, enabled: typeof change === 'object' && 'enabled' in change ? change.enabled : undefined })
    setError('')
    try {
      const updated = change === 'add' ? await api<AgentCatalog>('/settings/models', 'POST', { id })
        : change === 'remove' ? await api<AgentCatalog>(`/settings/models?id=${encodeURIComponent(id)}`, 'DELETE')
        : await api<AgentCatalog>(`/settings/catalog/${kind}`, 'PATCH', { id, ...change })
      client.setQueryData<Workspace>(['workspace'], previous => previous && ({
        ...previous, [kind]: updated.defaultId, catalogs: { ...previous.catalogs, [kind]: updated },
      }))
      if (change === 'remove') addButton.current?.focus()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save your changes.')
    } finally {
      setPending(undefined)
    }
  }

  return <>
    <Card title={isVoice ? 'Voices' : 'AI models'} className={isVoice ? 'catalog-card' : 'catalog-card catalog-models'} actions={isVoice ? undefined :
      <button type="button" ref={addButton} className="button small" onClick={() => { setError(''); setBrowse(true) }}>
        <Plus size={15} aria-hidden="true" /> Add model
      </button>}>
      <p className="catalog-intro">Choose the {isVoice ? 'Pocket TTS voices' : 'AI models'} available in the agent picker.</p>
      <div className="catalog-summary"><span>{enabled} enabled</span><span>In picker</span></div>
      <ul className="catalog-list" aria-label={isVoice ? 'Voices' : 'AI models'}>
        {catalog.options.map(option => {
          const isDefault = option.id === catalog.defaultId
          return <li className="catalog-row" key={option.id}>
            <span className="catalog-row-icon"><DesignIcon name={isVoice ? 'wave' : 'model'} /></span>
            <div className="catalog-row-name">
              <strong>{option.name}</strong>
              {!isVoice && option.name !== option.id && <small>{option.id}</small>}
            </div>
            {isVoice && <VoicePreviewButton option={option} preview={preview} />}
            <div className="catalog-default">
              {isDefault ? <span className="status">Default</span> : option.enabled &&
                <button type="button" className="text-button" aria-label={`Make ${option.name} default`} disabled={Boolean(pending)}
                  onClick={() => void save(option.id, { makeDefault: true })}>Make default</button>}
            </div>
            <label className="catalog-switch" title={isDefault ? 'Choose another default to turn this off' : undefined}>
              <input type="checkbox" role="switch" aria-label={`Make ${option.name} available`}
                checked={pending?.id === option.id ? pending.enabled ?? option.enabled : option.enabled}
                disabled={isDefault} aria-disabled={pending ? true : undefined}
                onChange={event => void save(option.id, { enabled: event.target.checked })} />
              <span aria-hidden="true" />
            </label>
            {!isVoice && <IconButton label={`Remove ${option.name}`} disabled={isDefault || Boolean(pending)}
              title={isDefault ? 'Choose another default before removing this model' : `Remove ${option.name}`}
              onClick={() => void save(option.id, 'remove')}>
              <Trash2 size={15} aria-hidden="true" />
            </IconButton>}
          </li>
        })}
      </ul>
      {!browse && (error || preview.error) && <p className="catalog-message stale-state" role="alert">{error || preview.error}</p>}
    </Card>
    {browse && <ModelBrowser catalog={catalog} busy={pending?.id} error={error}
      close={() => { setBrowse(false); setError('') }} add={(id, exists) => void save(id, exists ? { enabled: true } : 'add')} />}
  </>
}

function ModelBrowser({ catalog, busy, error, close, add }: {
  catalog: AgentCatalog; busy?: string; error: string; close: () => void; add: (id: string, exists: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const models = useApi<ModelOption[]>(['openrouter-catalog'], '/settings/openrouter-models')
  const matches = models.data?.filter(option => matchesCatalogOption(option, query)) ?? []
  const workspaceOptions = new Map(catalog.options.map(option => [option.id, option]))
  return <Dialog title="Add an OpenRouter model" className="model-browser" close={close}>
    <SearchInput className="catalog-search" label="Search OpenRouter models" value={query} onChange={setQuery} autoFocus />
    {models.isPending && <p className="catalog-message muted" role="status">Loading OpenRouter models…</p>}
    {models.isError && <div className="catalog-load-error">
      <p className="stale-state" role="alert">{models.error.message}</p>
      <button type="button" className="button small" onClick={() => void models.refetch()} disabled={models.isFetching}>Retry</button>
    </div>}
    {error && <p className="stale-state" role="alert">{error}</p>}
    {models.data && (matches.length ? <ul className="catalog-list model-results" aria-label="OpenRouter models">
      {matches.map(model => {
        const existing = workspaceOptions.get(model.id)
        return <li key={model.id} className="catalog-row">
          <span className="catalog-row-icon"><DesignIcon name="model" /></span>
          <div className="catalog-row-name"><strong>{model.name}</strong><small>{model.id}</small></div>
          {existing?.enabled ? <span className="model-added"><Check size={14} aria-hidden="true" /> Added</span> :
            <button type="button" className="button small model-add" aria-label={`${existing ? 'Enable' : 'Add'} ${model.name}`}
              onClick={() => add(model.id, Boolean(existing))} disabled={Boolean(busy)}>
              {busy === model.id ? 'Saving…' : existing ? 'Enable' : 'Add'}
            </button>}
        </li>
      })}
    </ul> : <p className="catalog-message muted" role="status">No models match your search.</p>)}
  </Dialog>
}
