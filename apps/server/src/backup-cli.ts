import { configFromEnv } from './config.js'
import { makeBackup, restoreBackup } from './maintenance.js'

process.umask(0o077)
const [command, path] = process.argv.slice(2)
if (!path || !['backup', 'restore'].includes(command)) throw new Error('Specify a backup directory.')
const { dataDir } = configFromEnv()
if (command === 'backup') await makeBackup(dataDir, path)
else restoreBackup(path, dataDir)
console.log(command === 'backup' ? 'Workspace backup created.' : 'Workspace restored.')
