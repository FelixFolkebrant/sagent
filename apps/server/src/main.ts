import { serve } from '@hono/node-server'
import { configFromEnv } from './config.js'
import { lockWorkspace } from './maintenance.js'
import { createWorkspace } from './app.js'

process.umask(0o077)
const config = configFromEnv()
const unlock = lockWorkspace(config.dataDir)
const workspace = createWorkspace(config)
workspace.engine.start()
const sync = setInterval(() => { void workspace.services.connections.sync() }, 60_000)
sync.unref()
const server = serve({ fetch: workspace.app.fetch, hostname: config.host, port: config.port }, address => {
  console.log(`Sagent ${config.demo ? 'demo ' : ''}listening on ${address.address}:${address.port}`)
})
void workspace.services.connections.sync()
let closing = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (closing) return
    closing = true
    clearInterval(sync)
    server.close()
    const deadline = setTimeout(() => process.exit(1), 22_000)
    deadline.unref()
    void Promise.allSettled([workspace.engine.stop(), workspace.services.connections.stop()]).then(() => {
      workspace.store.sqlite.close()
      unlock()
      process.exit(0)
    })
  })
}
