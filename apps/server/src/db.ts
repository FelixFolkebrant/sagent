import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue } from 'node:sqlite'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export const id = (): string => randomUUID()
export const now = () => new Date().toISOString()
export const json = (value: unknown) => JSON.stringify(value)
export const decode = <T>(value: string) => JSON.parse(value) as T

export class AppError extends Error {
  constructor(public readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 502 | 503, message: string) {
    super(message)
  }
}

export class Store {
  readonly sqlite: DatabaseSync

  constructor(path: string, migrations: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.sqlite = new DatabaseSync(path)
    this.sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000')
    this.sqlite.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)')
    for (const name of readdirSync(migrations).filter(file => /^\d+.*\.sql$/.test(file)).sort()) {
      if (this.get('SELECT 1 FROM migrations WHERE name = ?', name)) continue
      this.transaction(() => {
        this.sqlite.exec(readFileSync(join(migrations, name), 'utf8'))
        this.run('INSERT INTO migrations VALUES (?, ?)', name, now())
      })
    }
  }

  get<T>(sql: string, ...args: SQLInputValue[]) {
    return this.sqlite.prepare(sql).get(...args) as T | undefined
  }

  require<T>(sql: string, ...args: SQLInputValue[]) {
    const row = this.get<T>(sql, ...args)
    if (!row) throw new AppError(404, 'This item could not be found.')
    return row
  }

  all<T>(sql: string, ...args: SQLInputValue[]) {
    return this.sqlite.prepare(sql).all(...args) as T[]
  }

  run(sql: string, ...args: SQLInputValue[]) {
    return this.sqlite.prepare(sql).run(...args)
  }

  transaction<T>(callback: () => T): T {
    this.sqlite.exec('BEGIN IMMEDIATE')
    try {
      const result = callback()
      this.sqlite.exec('COMMIT')
      return result
    } catch (error) {
      this.sqlite.exec('ROLLBACK')
      throw error
    }
  }
}

export function ftsQuery(input: string) {
  return (input.match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, 12).map(word => `"${word}"*`).join(' AND ')
}
