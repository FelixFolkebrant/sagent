import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { backup, DatabaseSync } from 'node:sqlite'
import { join, relative, resolve } from 'node:path'

const files = ['workspace.sqlite', 'knowledge', 'attachments'] as const
const database = files[0]

export function lockWorkspace(root: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const handle = openSync(join(root, '.workspace.lock'), 'a', 0o600)
  const lock = spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', handle] })
  if (lock.error || lock.status !== 0) {
    closeSync(handle)
    if (lock.error) throw new Error('The server requires the flock command from util-linux.')
    throw new Error('This workspace is in use. Stop the server before running maintenance.')
  }
  return () => closeSync(handle)
}

function separate(first: string, second: string) {
  const inside = (parent: string, child: string) => {
    const path = relative(parent, child)
    return path === '' || !path.startsWith('..')
  }
  if (inside(first, second) || inside(second, first)) throw new Error('Use distinct directories for the workspace and the backup.')
}

function validate(path: string) {
  const store = new DatabaseSync(path, { readOnly: true })
  try {
    if (store.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('SQLite integrity check failed.')
  } finally { store.close() }
}

export async function makeBackup(source: string, destination: string) {
  source = resolve(source)
  destination = resolve(destination)
  separate(source, destination)
  if (!existsSync(join(source, database))) throw new Error('Workspace database was not found.')
  const unlock = lockWorkspace(source)
  try {
    mkdirSync(destination, { mode: 0o700 })
    const store = new DatabaseSync(join(source, database), { readOnly: true })
    try { await backup(store, join(destination, database)) } finally { store.close() }
    validate(join(destination, database))
    for (const name of files.slice(1)) {
      if (existsSync(join(source, name))) cpSync(join(source, name), join(destination, name), { recursive: true, errorOnExist: true, force: false })
    }
    writeFileSync(join(destination, 'manifest.json'), JSON.stringify({ version: 1, createdAt: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 })
  } finally { unlock() }
}

export function restoreBackup(source: string, destination: string) {
  source = resolve(source)
  destination = resolve(destination)
  separate(source, destination)
  const manifest: { version?: number } = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'))
  if (manifest.version !== 1) throw new Error('Unknown backup format.')
  validate(join(source, database))
  if (existsSync(destination) && readdirSync(destination).length) throw new Error('Restore requires an empty data directory.')
  const unlock = lockWorkspace(destination)
  try {
    if (readdirSync(destination).some(name => name !== '.workspace.lock')) throw new Error('Restore requires an empty data directory.')
    for (const name of files) {
      if (existsSync(join(source, name))) cpSync(join(source, name), join(destination, name), { recursive: true, errorOnExist: true, force: false })
    }
    validate(join(destination, database))
  } finally { unlock() }
}
