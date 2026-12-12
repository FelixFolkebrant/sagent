import { readFileSync } from 'node:fs'
import { createMCPClient } from '@ai-sdk/mcp'
import { Ajv } from 'ajv'
import { z } from 'zod'
import { AppError } from './db.js'

const settings = z.array(z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  url: z.string().url(),
  tokenEnv: z.string().regex(/^[A-Z_][A-Z_0-9]*$/).optional(),
  readTools: z.record(z.string().regex(/^[a-zA-Z0-9_.-]{1,60}$/), z.string().max(250)),
})).max(12)

export class TrustedMcp {
  private servers: z.infer<typeof settings>
  private validator = new Ajv({ strict: false })

  constructor(configFile?: string) {
    this.servers = configFile ? settings.parse(JSON.parse(readFileSync(configFile, 'utf8'))) : []
    for (const server of this.servers) {
      const url = new URL(server.url)
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
        throw new Error('Trusted MCP endpoints require HTTPS or local loopback HTTP.')
      }
      if (url.username || url.password) throw new Error('Use tokenEnv for MCP credentials.')
    }
  }

  list() {
    return this.servers.flatMap(server => Object.entries(server.readTools).map(([name, description]) => ({
      id: `${server.name}/${name}`, description,
    })))
  }

  private resolve(key: string) {
    const [alias, name] = key.split('/')
    const target = this.servers.find(item => item.name === alias)
    if (!target || !Object.hasOwn(target.readTools, name) || key !== `${alias}/${name}`) throw new AppError(403, 'This MCP tool has no configured read grant.')
    return { target, name }
  }

  private async withTool<T>(key: string, signal: AbortSignal, use: (
    client: Awaited<ReturnType<typeof createMCPClient>>, definition: Awaited<ReturnType<Awaited<ReturnType<typeof createMCPClient>>['listTools']>>['tools'][number],
  ) => Promise<T>) {
    const { target, name } = this.resolve(key)
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(15_000)])
    const token = target.tokenEnv ? process.env[target.tokenEnv] : undefined
    const client = await createMCPClient({
      transport: {
        type: 'http', url: target.url, headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        fetch: (url, init) => fetch(url, { ...init, redirect: 'error', signal: timeout }),
      },
    })
    try {
      let cursor: string | undefined
      for (let page = 0; page < 8; page++) {
        const tools = await client.listTools({ params: cursor ? { cursor } : undefined, options: { signal: timeout, timeout: 10_000 } })
        const definition = tools.tools.find(item => item.name === name)
        if (definition) return await use(client, definition)
        cursor = tools.nextCursor
        if (!cursor) break
      }
      throw new AppError(404, 'The trusted MCP server no longer exposes this tool.')
    } finally {
      await client.close().catch(() => {})
    }
  }

  describe(key: string, signal: AbortSignal) {
    return this.withTool(key, signal, async (_client, definition) => ({
      id: key, inputSchema: definition.inputSchema,
    }))
  }

  call(key: string, input: Record<string, unknown>, signal: AbortSignal, authorize: () => void) {
    return this.withTool(key, signal, async (client, definition) => {
      if (!this.validator.validate(definition.inputSchema, input)) throw new AppError(400, 'The MCP input does not match the discovered schema.')
      authorize()
      const result = await client.callTool({ name: definition.name, arguments: input, options: { signal, timeout: 12_000 } })
      authorize()
      return JSON.stringify(result).slice(0, 8000)
    })
  }
}
