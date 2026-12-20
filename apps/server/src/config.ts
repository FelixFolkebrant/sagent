import { homedir } from 'node:os'
import { resolve, join } from 'node:path'

export interface Config {
  dataDir: string
  demo: boolean
  host: string
  port: number
  origin: string
  token?: string
  model: string
  voice: string
  openRouterKey?: string
  googleId?: string
  googleSecret?: string
  braveKey?: string
  mcpFile?: string
  webDir: string
  migrations: string
}

export function configFromEnv(env = process.env): Config {
  const demo = env.SAGENT_DEMO === '1'
  const port = Number(env.SAGENT_PORT || 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Set SAGENT_PORT to a valid port.')
  const origin = new URL(env.SAGENT_ORIGIN || `http://localhost:${port}`).origin
  const configuredDataDir = demo ? env.SAGENT_DEMO_DATA_DIR : env.SAGENT_DATA_DIR
  const dataDir = resolve(configuredDataDir || join(homedir(), '.local', 'share', demo ? 'sagent-demo' : 'sagent'))
  return {
    demo,
    dataDir,
    port,
    origin,
    host: env.SAGENT_HOST || '127.0.0.1',
    token: env.SAGENT_TOKEN,
    model: env.SAGENT_MODEL || 'openai/gpt-4.1-mini',
    voice: env.SAGENT_VOICE || 'alba',
    openRouterKey: demo ? undefined : env.OPENROUTER_API_KEY,
    googleId: demo ? undefined : env.SAGENT_GOOGLE_CLIENT_ID,
    googleSecret: demo ? undefined : env.SAGENT_GOOGLE_CLIENT_SECRET,
    braveKey: demo ? undefined : env.BRAVE_SEARCH_API_KEY,
    mcpFile: demo ? undefined : env.SAGENT_MCP_CONFIG || undefined,
    webDir: resolve('dist/web'),
    migrations: resolve('apps/server/migrations'),
  }
}

export function validateWorkspaceConfig(config: Config) {
  if (!config.demo && (!config.token || config.token.length < 24)) throw new Error('Set SAGENT_TOKEN to at least 24 characters.')
  if (config.demo && !['127.0.0.1', '::1', 'localhost'].includes(config.host)) throw new Error('Demo mode must bind to loopback.')
}
