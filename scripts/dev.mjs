import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { configFromEnv, validateWorkspaceConfig } from '../apps/server/src/config.ts'

if (existsSync('.env')) process.loadEnvFile('.env')
const demo = process.argv.includes('--demo')
const port = process.env.SAGENT_WEB_PORT ?? '5173'
const env = { ...process.env, SAGENT_DEMO: demo ? '1' : '0',
  SAGENT_ORIGIN: process.env.SAGENT_ORIGIN || `http://127.0.0.1:${port}` }
const config = configFromEnv(env)
validateWorkspaceConfig(config)
env.SAGENT_PORT = String(config.port)
const server = spawn(process.execPath, ['--watch', '--import', 'tsx', 'apps/server/src/main.ts'], { env, stdio: 'inherit' })
const web = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', port, '--strictPort'], { env, stdio: 'inherit' })
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  server.kill('SIGTERM')
  web.kill('SIGTERM')
  process.exitCode = code
}
server.on('exit', code => stop(code ?? 0))
web.on('exit', code => stop(code ?? 0))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))
