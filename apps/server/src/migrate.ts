import { join } from 'node:path'
import { configFromEnv } from './config.js'
import { lockWorkspace } from './maintenance.js'
import { Store } from './db.js'

process.umask(0o077)
const config = configFromEnv()
const unlock = lockWorkspace(config.dataDir)
const store = new Store(join(config.dataDir, 'workspace.sqlite'), config.migrations)
store.sqlite.close()
unlock()
console.log('Workspace migrations applied.')
