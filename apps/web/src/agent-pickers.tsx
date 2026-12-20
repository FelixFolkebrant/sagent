import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Check, Play, Square } from 'lucide-react'
import type { AgentCatalog, CatalogKind, CatalogOption, ModelOption } from '../../../packages/contracts/index.js'
import { useWorkspace } from './state.js'
import { DesignIcon, IconButton, SearchInput } from './ui.js'

export function matchesCatalogOption(option: ModelOption, query: string) {
  const text = `${option.name} ${option.id}`.toLowerCase()
  return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word))
}

export function useVoicePreview() {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState<string>()
  const [error, setError] = useState('')
  const stop = useCallback(() => {
    audio.current?.pause()
    audio.current = null
    setPlaying(undefined)
    setError('')
  }, [])
  useEffect(() => () => { audio.current?.pause(); audio.current = null }, [])

  function toggle(option: CatalogOption) {
    if (!option.previewUrl) return
    const wasPlaying = playing === option.id
    stop()
    if (wasPlaying) return
    const clip = new Audio(option.previewUrl)
    audio.current = clip
    setPlaying(option.id)
    clip.onended = () => { if (audio.current === clip) stop() }
    const failed = () => {
      if (audio.current !== clip) return
      stop()
      setError(`Could not play the ${option.name} preview. Try again.`)
    }
    clip.onerror = failed
    void clip.play().catch(failed)
  }

  return { playing, error, stop, toggle }
}

export function VoicePreviewButton({ option, preview }: { option: CatalogOption; preview: ReturnType<typeof useVoicePreview> }) {
  if (!option.previewUrl) return null
  const playing = preview.playing === option.id
  return <IconButton className="voice-preview-button" label={`${playing ? 'Stop' : 'Play'} ${option.name} preview`} onClick={() => preview.toggle(option)}>
    {playing ? <Square size={13} fill="currentColor" /> : <Play size={14} />}
  </IconButton>
}

type SelectorProps = { value: string; onChange: (value: string) => void; catalog: AgentCatalog }
export function VoiceSelector(props: SelectorProps) { return <AgentPicker kind="voice" {...props} /> }
export function ModelSelector(props: SelectorProps) { return <AgentPicker kind="model" {...props} /> }

function AgentPicker({ kind, value, onChange, catalog }: SelectorProps & { kind: CatalogKind }) {
  const { go } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const anchor = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const id = useId()
  const preview = useVoicePreview()
  const { stop } = preview
  const label = kind === 'voice' ? 'Voice' : 'Model'
  const icon = kind === 'voice' ? 'wave' : 'model'
  const selectedId = value || catalog.defaultId
  const selected = catalog.options.find(option => option.id === selectedId)
  const options = catalog.options.filter(option => option.enabled && matchesCatalogOption(option, query))
  const unavailable = Boolean(value && !selected?.enabled)

  const close = useCallback((restoreFocus = false) => {
    setOpen(false)
    setQuery('')
    stop()
    if (restoreFocus) trigger.current?.focus()
  }, [stop])
  useEffect(() => {
    if (!open) return
    const panel = popup.current
    const focus = panel?.querySelector<HTMLElement>('input, [data-choice][aria-pressed="true"]')
      ?? panel?.querySelector<HTMLElement>('[data-choice], button')
    focus?.focus({ preventScroll: true })
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) close()
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open, close])

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close(true)
    }
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault()
      popup.current?.querySelector<HTMLButtonElement>('[data-choice]')?.click()
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const buttons = [...(popup.current?.querySelectorAll<HTMLButtonElement>('[data-choice]') ?? [])]
      if (!buttons.length) return
      const current = buttons.findIndex(button => button === document.activeElement)
      const next = event.key === 'ArrowDown' ? current + 1 : current === -1 ? buttons.length - 1 : current - 1
      buttons[(next + buttons.length) % buttons.length]?.focus()
    }
  }

  return <div ref={anchor} className="agent-picker" onKeyDown={keyboard}
    onBlur={event => { if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close() }}>
    <button ref={trigger} type="button" className="agent-picker-trigger" aria-label={`${label}: ${selected?.name ?? selectedId}`}
      aria-controls={open ? id : undefined} aria-expanded={open} title={selected?.name ?? selectedId}
      onClick={() => open ? close() : setOpen(true)}
      onKeyDown={event => {
        if (!open && event.key === 'ArrowDown') { event.preventDefault(); setOpen(true) }
      }}>
      <DesignIcon name={icon} />
      <span>{selected?.name ?? selectedId}</span>
      <DesignIcon name="down" className="agent-picker-chevron" />
    </button>
    {open && <div ref={popup} id={id} role="group" aria-label={`${label} options`} className="popover agent-picker-menu">
      {kind === 'model' && <SearchInput className="catalog-search" label="Search enabled models" value={query} onChange={setQuery} />}
      <div className="agent-picker-options">
        {unavailable && !query && <div className="agent-picker-option">
          <div className="agent-picker-current"><span>{selected?.name ?? selectedId}<small>Current · unavailable for new selections</small></span><Check size={15} /></div>
          {selected && <VoicePreviewButton option={selected} preview={preview} />}
        </div>}
        {options.map(option => <div key={option.id} className="agent-picker-option">
          <button type="button" data-choice className="agent-picker-choice" aria-pressed={option.id === selectedId}
            onClick={() => { onChange(option.id); close(true) }}>
            <span>{option.name}
              {option.id === catalog.defaultId && <small>Default</small>}
            </span>
            {option.id === selectedId && <Check size={15} aria-hidden="true" />}
          </button>
          {kind === 'voice' && <VoicePreviewButton option={option} preview={preview} />}
        </div>)}
        {!options.length && <p className="catalog-message" role="status">No matching {kind === 'voice' ? 'voices' : 'models'}.</p>}
      </div>
      {preview.error && <p className="catalog-message stale-state" role="alert">{preview.error}</p>}
      <button type="button" className="agent-picker-settings" onClick={() => go('settings', { mode: kind === 'voice' ? 'voices' : 'models', panel: null })}>
        Manage {kind === 'voice' ? 'voices' : 'models'}
      </button>
    </div>}
  </div>
}
