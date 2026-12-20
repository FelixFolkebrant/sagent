import { useEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, FormEvent, ReactNode } from 'react'
import type { Agent } from '../../../packages/contracts/index.js'

export function DesignIcon({ name, className = '' }: { name: string; className?: string }) {
  return <img className={`design-icon ${className}`} src={`/design/${name}.svg`} alt="" aria-hidden="true" draggable={false} />
}

export function IconButton({ label, children, icon, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string; icon?: string
}) {
  return <button type="button" className={`icon-button ${className}`} title={label} aria-label={label} {...props}>
    {icon && <DesignIcon name={icon} />}{children}
  </button>
}

export function Avatar({ agent, large = false, message = false, muted = false }: {
  agent?: Pick<Agent, 'avatar' | 'name'>; large?: boolean; message?: boolean; muted?: boolean
}) {
  const avatar = agent?.avatar ?? 'assistant'
  if (message && avatar === 'assistant') return <span className="agent-avatar assistant-message-avatar">
    <DesignIcon name="assistant-mark" />
  </span>
  const icon = avatar === 'project'
    ? large ? 'project-large' : muted ? 'project-muted' : 'project'
    : avatar === 'outreach' ? 'study' : avatar
  return <span className={`agent-avatar ${large ? 'large-avatar' : ''}`} aria-hidden="true">
    <DesignIcon name={icon} className={large && avatar !== 'project' ? 'enlarge-avatar' : ''} />
  </span>
}

export function ParticipantAvatars({ count }: { count: number }) {
  return <span className="participant-avatars" aria-label={`${count} participants`}>
    {Array.from({ length: Math.min(count, 3) }, (_, index) => <span className={`participant participant-${index}`} key={index} />)}
  </span>
}

export function GoogleIcon({ service, small = false }: { service: 'calendar' | 'mail'; small?: boolean }) {
  if (service === 'mail') return <DesignIcon name={small ? 'gmail-small' : 'gmail'} />
  const prefix = small ? 'calendar-small' : 'calendar'
  return <span className={`google-calendar-icon ${small ? 'small' : ''}`} aria-hidden="true">
    <DesignIcon name={`${prefix}-top`} className="calendar-top" />
    <DesignIcon name={`${prefix}-base`} className="calendar-base" />
    <span className="calendar-mask-bottom"><DesignIcon name={`${prefix}-bottom`} /></span>
    <span className="calendar-mask-light"><DesignIcon name={`${prefix}-light`} /></span>
    <DesignIcon name={`${prefix}-date`} className="calendar-date" />
  </span>
}

export function SearchInput({ value, onChange, label = 'Search', className = '', autoFocus = false }: {
  value: string; onChange: (value: string) => void; label?: string; className?: string; autoFocus?: boolean
}) {
  return <label className={`search-input ${className}`}>
    <DesignIcon name="search" />
    <input type="search" aria-label={label} placeholder="Search" value={value} autoFocus={autoFocus} onChange={event => onChange(event.target.value)} />
  </label>
}

export function Card({ title, actions, children, className = '' }: {
  title: string; actions?: ReactNode; children?: ReactNode; className?: string
}) {
  return <section className={`card ${className}`}>
    <header className="card-header"><h2>{title}</h2><div className="card-actions">{actions}</div></header>
    {children}
  </section>
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h2>{title}</h2>{children}</div>
}

export function Dialog({ title, close, children, className = '' }: {
  title: string; close: () => void; children: ReactNode; className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => { if (element?.open) element.close() }
  }, [])
  return <dialog ref={dialog} className={`dialog ${className}`} aria-label={title} onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === dialog.current) close() }}>
    <div className="dialog-inner">
      <header className="dialog-header"><h2>{title}</h2><IconButton label="Close dialog" icon="remove" onClick={close} /></header>
      {children}
    </div>
  </dialog>
}

export function DialogForm({ submit, children, label = 'Save', busy = false, cancel }: {
  submit: (event: FormEvent<HTMLFormElement>) => void; children: ReactNode; label?: string; busy?: boolean; cancel: () => void
}) {
  return <form className="dialog-form" onSubmit={submit}>
    {children}
    <footer><button type="button" className="button ghost" onClick={cancel}>Cancel</button>
      <button className="button primary" disabled={busy}>{label}</button></footer>
  </form>
}

export function Status({ value }: { value: string }) {
  return <span className={`status status-${value.replaceAll(' ', '-').toLowerCase()}`}>{value.replaceAll('_', ' ')}</span>
}

export function shortTime(value: string) {
  const hours = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 3600_000))
  if (hours < 1) return 'Now'
  if (hours < 24) return `${hours}h`
  if (hours < 24 * 7) return `${Math.floor(hours / 24)}d`
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export const displayDate = (time: string) => new Date(time).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

export const localInputDate = (time: string) => {
  const date = new Date(time)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
