import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppError } from './db.js'
import type { Config } from './config.js'

export const googleScopes = {
  calendarList: 'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  calendar: 'https://www.googleapis.com/auth/calendar.events.readonly',
  calendarWrite: 'https://www.googleapis.com/auth/calendar.events',
  mail: 'https://www.googleapis.com/auth/gmail.readonly',
  mailWrite: 'https://www.googleapis.com/auth/gmail.compose',
}

export class GoogleError extends Error {
  constructor(public readonly status: number) { super(`Google returned HTTP ${status}.`) }
}

type Credentials = { accountId: string; access: string; refresh: string; expires: number; scopes: string[] }
type Tokens = { access_token: string; refresh_token?: string; expires_in: number; scope: string }

export class Google {
  private states = new Map<string, { verifier: string; expires: number }>()
  private keyPath: string
  private refresh: Promise<Credentials> | null = null

  constructor(private config: Config, private request: typeof fetch = fetch) {
    this.keyPath = join(config.dataDir, 'google-credentials.json')
  }

  private read(): Credentials | null {
    if (!existsSync(this.keyPath)) return null
    return JSON.parse(readFileSync(this.keyPath, 'utf8')) as Credentials
  }

  private persist(credentials: Credentials) {
    const temporary = this.keyPath + '.tmp'
    writeFileSync(temporary, JSON.stringify(credentials), { mode: 0o600 })
    renameSync(temporary, this.keyPath)
  }

  start(service: 'calendar' | 'mail', write: boolean) {
    if (!this.config.googleId || !this.config.googleSecret) throw new AppError(503, 'Configure Google OAuth on the server.')
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(48).toString('base64url')
    for (const [key, request] of this.states) if (request.expires < Date.now()) this.states.delete(key)
    if (this.states.size >= 24) throw new AppError(429, 'Too many Google sign-in attempts.')
    this.states.set(state, { verifier, expires: Date.now() + 10 * 60_000 })
    const scopes = service === 'calendar'
      ? [googleScopes.calendarList, write ? googleScopes.calendarWrite : googleScopes.calendar]
      : [googleScopes.mail, ...(write ? [googleScopes.mailWrite] : [])]
    const parameters = new URLSearchParams({
      client_id: this.config.googleId, state, redirect_uri: `${this.config.origin}/api/google/callback`,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      response_type: 'code', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
      scope: ['openid', 'email', ...scopes].join(' '),
    })
    return `https://accounts.google.com/o/oauth2/v2/auth?${parameters}`
  }

  private async tokens(fields: Record<string, string>) {
    const response = await this.request('https://oauth2.googleapis.com/token', {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({ client_id: this.config.googleId!, client_secret: this.config.googleSecret!, ...fields }),
    })
    if (!response.ok) throw new GoogleError(response.status)
    return await response.json() as Tokens
  }

  async connect(state: string, code: string, existingAccount?: string, beforeSave: () => void = () => {}) {
    const pending = this.states.get(state)
    this.states.delete(state)
    if (!pending || pending.expires < Date.now()) throw new AppError(400, 'This Google connection request expired.')
    const tokens = await this.tokens({
      code, code_verifier: pending.verifier, grant_type: 'authorization_code', redirect_uri: `${this.config.origin}/api/google/callback`,
    })
    const profileResponse = await this.request('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15_000),
    })
    if (!profileResponse.ok) throw new GoogleError(profileResponse.status)
    const profile = await profileResponse.json() as { sub: string; email: string }
    const accountId = `google-${createHash('sha256').update(profile.sub).digest('hex').slice(0, 24)}`
    if (existingAccount && accountId !== existingAccount) throw new AppError(409, 'Select the connected Google account, or disconnect it before switching.')
    const previous = this.read()
    const refresh = tokens.refresh_token ?? (previous?.accountId === accountId ? previous.refresh : null)
    if (!refresh) throw new AppError(409, 'Google did not provide offline access. Reconnect and grant access.')
    const scopes = tokens.scope.split(/\s+/)
    beforeSave()
    this.persist({ accountId, access: tokens.access_token, refresh, expires: Date.now() + tokens.expires_in * 1000, scopes })
    return { id: accountId, label: profile.email, scopes }
  }

  disconnect() {
    this.states.clear()
    if (existsSync(this.keyPath)) unlinkSync(this.keyPath)
  }

  private async credentials(account: string) {
    const saved = this.read()
    if (saved?.accountId !== account) throw new AppError(403, 'Reconnect the Google account.')
    if (saved.expires > Date.now() + 60_000) return saved
    this.refresh ??= this.tokens({ grant_type: 'refresh_token', refresh_token: saved.refresh }).then(tokens => {
      const current = this.read()
      if (current?.refresh !== saved.refresh || current.access !== saved.access) throw new AppError(403, 'The Google connection changed.')
      const updated = { ...saved, access: tokens.access_token, refresh: tokens.refresh_token ?? saved.refresh,
        expires: Date.now() + tokens.expires_in * 1000, scopes: tokens.scope?.split(/\s+/) ?? saved.scopes }
      this.persist(updated)
      return updated
    }).finally(() => { this.refresh = null })
    return this.refresh
  }

  async call<T>(account: string, service: 'calendar' | 'mail', path: string, options: {
    query?: URLSearchParams | Record<string, string>; json?: unknown; method?: 'POST' | 'PATCH'
    match?: string; beforeSend?: () => void; signal?: AbortSignal
  } = {}): Promise<T> {
    const credentials = await this.credentials(account)
    options.signal?.throwIfAborted()
    options.beforeSend?.()
    const base = service === 'calendar' ? 'https://www.googleapis.com/calendar/v3' : 'https://gmail.googleapis.com/gmail/v1'
    const url = new URL(base + path)
    if (options.query) url.search = new URLSearchParams(options.query).toString()
    const headers: Record<string, string> = { Authorization: `Bearer ${credentials.access}` }
    if (options.json) headers['Content-Type'] = 'application/json'
    if (options.match) headers['If-Match'] = options.match
    const timeout = AbortSignal.timeout(18_000)
    const response = await this.request(url, {
      method: options.method, headers, signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      body: options.json ? JSON.stringify(options.json) : undefined,
    })
    if (!response.ok) {
      if (response.status === 401 && this.read()?.access === credentials.access) this.persist({ ...credentials, expires: 0 })
      throw new GoogleError(response.status)
    }
    return await response.json() as T
  }
}
