import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, posix } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import type { Document, DocumentSummary, Revision } from '../../../packages/contracts/index.js'
import { identifier } from '../../../packages/contracts/index.js'
import { AppError, decode, ftsQuery, id, json, now } from './db.js'
import type { Store } from './db.js'
import type { Agents } from './agents.js'
import type { Events } from './events.js'

type DocRow = {
  id: string; repo: string; path: string; title: string; revision: string; updated_at: string
  tags: string; skill: number; archived: number; description: string | null
}

const metadataKey = /^sagent-id:\s+([a-zA-Z0-9-]+)\s*$/m
const frontmatter = /^(---\r?\n)([\s\S]*?)(^---[ \t]*(?:\r?\n|$))/m
function split(content: string) {
  const match = frontmatter.exec(content)
  if (match?.index !== 0) return { body: content, meta: '', opening: '', closing: '', tail: content }
  const meta = match[2].replace(/^sagent-id:[^\r\n]*(?:\r?\n|$)/m, '')
  const tail = content.slice(match[0].length)
  return {
    key: metadataKey.exec(match[2])?.[1], meta, opening: match[1], closing: match[3], tail,
    body: meta.trim() ? match[1] + meta + match[3] + tail : tail,
  }
}

function withId(content: string, key: string) {
  const parts = split(content)
  const newline = parts.opening.includes('\r\n') ? '\r\n' : '\n'
  return (parts.opening || '---\n') + `sagent-id: ${key}${newline}` + parts.meta + (parts.closing || '---\n') + parts.tail
}

function pathFor(path: string) {
  const normalized = path.toLowerCase().endsWith('.md') ? path : `${path}.md`
  if (normalized.length > 240 || normalized.split('/').some(part => !part || part.startsWith('.') || /[\\:\u0000-\u001f]/u.test(part))) {
    throw new AppError(400, 'Use a relative Markdown path, such as projects/idea.md.')
  }
  return normalized
}

const skillPath = /^skills\/([a-z0-9]+(?:-[a-z0-9]+)*)\/SKILL\.md$/
const titleFromPath = (path: string) => basename(path, '.md').replace(/[-_]/g, ' ')
const hash = (content: string) => createHash('sha256').update(content).digest('hex')

function markdownMetadata(content: string) {
  try {
    const parsed: unknown = parseYaml(split(content).meta, { uniqueKeys: true, maxAliasCount: 0 })
    return z.record(z.string(), z.unknown()).catch({}).parse(parsed)
  } catch {
    return {}
  }
}

function info(row: DocRow): DocumentSummary {
  return {
    id: row.id, repo: row.repo, path: row.path, title: row.title, revision: row.revision, updatedAt: row.updated_at,
    tags: decode(row.tags), skill: Boolean(row.skill), archived: Boolean(row.archived), description: row.description ?? undefined,
  }
}

export class Knowledge {
  private gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' }
  private indexed = new Map<string, { mtime: number; size: number; key: string }>()

  constructor(private store: Store, private agents: Agents, private events: Events, private root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
  }

  allowed(agentId: string | null, repo: string, write = false) {
    if (!agentId) return true
    const agent = this.agents.active(agentId)
    return repo === agentId || (repo === 'shared' && (agent.shared === 'edit' || (!write && agent.shared === 'read')))
  }

  private assertAccess(actor: string | null, repo: string, write = false) {
    if (!this.allowed(actor, repo, write)) throw new AppError(403, 'This agent does not have access to that knowledge.')
  }

  private repo(repo: string) {
    if (repo !== 'shared') this.agents.get(identifier.parse(repo))
    return join(this.root, repo)
  }

  private git(repo: string, args: string[], author = 'Sagent'): string {
    return execFileSync('git', ['--literal-pathspecs', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false',
      '-c', `user.name=${author.replace(/[<>\n\r]/g, '') || 'Sagent'}`, '-c', 'user.email=sagent@localhost', ...args], {
      cwd: this.repo(repo), env: this.gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024,
    })
  }

  ensure(repo: string) {
    const absolute = this.repo(repo)
    mkdirSync(absolute, { recursive: true, mode: 0o700 })
    if (lstatSync(absolute).isSymbolicLink()) throw new AppError(400, 'Knowledge repositories must use local directories.')
    const gitDir = join(absolute, '.git')
    if (!existsSync(gitDir)) this.git(repo, ['init', '-q'])
    if (!lstatSync(gitDir).isDirectory()) throw new AppError(400, 'Knowledge requires a standalone local Git repository.')
  }

  ensureAgent(agent: string) {
    this.ensure(agent)
    const path = join(this.repo(agent), 'MEMORY.md')
    if (!existsSync(path) && !this.store.get('SELECT 1 FROM documents WHERE repo = ? AND path = ?', agent, 'MEMORY.md')) {
      this.create(null, { repo: agent, path: 'MEMORY.md', content: '# Memory\n\n' })
    }
  }

  private safeFile(repo: string, path: string, makeDirs = false) {
    let current = this.repo(repo)
    for (const part of pathFor(path).split('/')) {
      if (makeDirs && !existsSync(current)) mkdirSync(current, { mode: 0o700 })
      current = join(current, part)
      if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new AppError(400, 'Symbolic links are unavailable in Knowledge.')
    }
    return current
  }

  private writeFile(file: string, content: string) {
    const temporary = join(dirname(file), `.sagent-${id()}.tmp`)
    writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    renameSync(temporary, file)
  }

  private index(repo: string, path: string, key: string, raw: string) {
    const content = split(raw).body
    const meta = markdownMetadata(raw)
    const skill = skillPath.exec(path)
    const title = typeof meta.title === 'string' ? meta.title.slice(0, 180) : skill ? skill[1] : titleFromPath(path)
    const description = typeof meta.description === 'string' ? meta.description.slice(0, 1024) : null
    const revision = hash(raw)
    const tags = Array.from(new Set([
      ...(Array.isArray(meta.tags) ? meta.tags.filter((tag): tag is string => typeof tag === 'string') : []),
      ...Array.from(content.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu), match => match[1]),
    ])).slice(0, 60)
    const links = Array.from(content.matchAll(/\[\[([^\]|#]+)(?:[^\]]*)\]\]|\[[^\]]+\]\(([^\s)#]+)(?:#[^\s)]+)?\)/g),
      match => match[1] || match[2]).filter(link => !/^(?:[a-z]+:|\/)/i.test(link)).slice(0, 200)
    const owner = this.store.get<{ repo: string }>('SELECT repo FROM documents WHERE id = ?', key)
    if (owner && owner.repo !== repo) throw new AppError(409, 'A knowledge ID belongs to another repository.')
    this.store.transaction(() => {
      this.store.run('UPDATE documents SET present = 0 WHERE repo = ? AND path = ? AND id <> ?', repo, path, key)
      this.store.run(`INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT (id) DO UPDATE SET path = excluded.path, title = excluded.title, revision = excluded.revision,
        updated_at = CASE WHEN documents.revision = excluded.revision AND documents.path = excluded.path
          THEN documents.updated_at ELSE excluded.updated_at END,
        tags = excluded.tags, skill = excluded.skill, archived = excluded.archived,
        description = excluded.description, present = 1`, key, repo, path, title, revision, now(), json(tags),
      Number(Boolean(skill)), Number(meta.archived === true), description)
      this.store.run('DELETE FROM knowledge_search WHERE id = ? OR (path = ? AND id IN (SELECT id FROM documents WHERE repo = ? AND present = 0))', key, path, repo)
      this.store.run('INSERT INTO knowledge_search VALUES (?, ?, ?, ?)', key, path, title, content)
      this.store.run('DELETE FROM document_links WHERE source_id = ?', key)
      for (const link of links) this.store.run('INSERT OR IGNORE INTO document_links VALUES (?, ?)', key, link)
    })
    const properties = lstatSync(this.safeFile(repo, path))
    this.indexed.set(`${repo}/${path}`, { mtime: properties.mtimeMs, size: properties.size, key })
    return this.store.require<DocRow>('SELECT * FROM documents WHERE id = ?', key)
  }

  reconcile(repo: string) {
    this.ensure(repo)
    const disk = new Set<string>()
    const identities = new Set<string>()
    const visit = (directory: string) => {
      for (const entry of readdirSync(join(this.repo(repo), directory), { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
        const path = posix.join(directory, entry.name)
        if (entry.isDirectory()) { visit(path); continue }
        if (!entry.isFile() || !path.toLowerCase().endsWith('.md')) continue
        const absolute = this.safeFile(repo, path)
        const stat = lstatSync(absolute)
        if (stat.size > 800_000) continue
        disk.add(path)
        const previous = this.indexed.get(`${repo}/${path}`)
        if (previous?.mtime === stat.mtimeMs && previous.size === stat.size) {
          if (identities.has(previous.key)) throw new AppError(409, 'Two Markdown files carry the same document ID.')
          identities.add(previous.key)
          continue
        }
        let raw = readFileSync(absolute, 'utf8')
        let key = split(raw).key
        if (!key) {
          key = this.store.get<DocRow>('SELECT * FROM documents WHERE repo = ? AND path = ? AND present = 1', repo, path)?.id ?? id()
          raw = withId(raw, key)
          this.writeFile(absolute, raw)
        }
        if (identities.has(key)) throw new AppError(409, 'Two Markdown files carry the same document ID.')
        identities.add(key)
        this.index(repo, path, key, raw)
      }
    }
    visit('')
    for (const row of this.store.all<DocRow>('SELECT * FROM documents WHERE repo = ? AND present = 1', repo)) {
      if (disk.has(row.path)) continue
      this.indexed.delete(`${repo}/${row.path}`)
      this.store.transaction(() => {
        this.store.run('UPDATE documents SET present = 0 WHERE id = ?', row.id)
        this.store.run('DELETE FROM knowledge_search WHERE id = ?', row.id)
      })
    }
    const candidates = [...new Set([...disk, ...this.git(repo, ['ls-files', '-z']).split('\0').filter(path => /\.md$/i.test(path))])]
    const changes = candidates.length ? this.git(repo, ['status', '--porcelain', '--untracked-files=all', '--', ...candidates]) : ''
    if (changes) {
      this.git(repo, ['add', '-A', '--', ...candidates])
      this.git(repo, ['commit', '-qm', 'Reconcile local knowledge changes', '--', ...candidates])
    }
  }

  private repos(actor: string | null) {
    if (!actor) return ['shared', ...this.agents.list().map(agent => agent.id)]
    return this.allowed(actor, 'shared') ? [actor, 'shared'] : [actor]
  }

  list(actor: string | null = null, includeArchived = true) {
    const repos = this.repos(actor)
    for (const repo of repos) this.reconcile(repo)
    return this.store.all<DocRow>('SELECT * FROM documents WHERE present = 1 ORDER BY path COLLATE NOCASE')
      .filter(row => repos.includes(row.repo) && (includeArchived || !row.archived)).map(info)
  }

  search(actor: string | null, query: string, skills = false) {
    const repos = this.repos(actor)
    for (const repo of repos) this.reconcile(repo)
    const term = ftsQuery(query)
    if (!term) return []
    return this.store.all<DocRow>(`SELECT documents.* FROM knowledge_search
      JOIN documents ON documents.id = knowledge_search.id
      WHERE knowledge_search MATCH ? AND documents.present = 1
        AND documents.repo IN (${repos.map(() => '?').join(', ')})
        AND (? = 0 OR documents.skill = 1)
      ORDER BY bm25(knowledge_search) LIMIT 40`, term, ...repos, Number(skills)).map(info)
  }

  private read(actor: string | null, key: string) {
    const row = this.store.require<DocRow>('SELECT * FROM documents WHERE id = ?', key)
    this.assertAccess(actor, row.repo)
    this.reconcile(row.repo)
    const fresh = this.store.require<DocRow>('SELECT * FROM documents WHERE id = ? AND present = 1', key)
    return { row: fresh, raw: readFileSync(this.safeFile(fresh.repo, fresh.path), 'utf8') }
  }

  get(actor: string | null, key: string, related = true): Document {
    const { row, raw } = this.read(actor, key)
    const doc = { ...info(row), content: split(raw).body }
    const convoIds = related ? this.store.all<{ convo_id: string }>('SELECT convo_id FROM document_convos WHERE document_id = ?', key).map(link => link.convo_id) : []
    if (!related) return { ...doc, links: [], backlinks: [], convoIds }
    const allowed = this.store.all<DocRow>('SELECT * FROM documents WHERE present = 1').filter(item => this.allowed(actor, item.repo))
    const edges = this.edges(allowed.map(info))
    return { ...doc, links: allowed.filter(item => edges.some(edge => edge.source === key && edge.target === item.id)).map(info),
      backlinks: allowed.filter(item => edges.some(edge => edge.source === item.id && edge.target === key)).map(info), convoIds }
  }

  edges(documents: DocumentSummary[] = this.list()) {
    const byId = new Map(documents.map(doc => [doc.id, doc]))
    const edges: { source: string; target: string }[] = []
    for (const link of this.store.all<{ source_id: string; target: string }>('SELECT * FROM document_links')) {
      const source = byId.get(link.source_id)
      if (!source) continue
      let target = link.target
      try { target = decodeURIComponent(target) } catch { continue }
      const relative = posix.normalize(posix.join(posix.dirname(source.path), target))
      const candidates = documents.filter(doc => doc.repo === source.repo)
      const match = byId.get(target) ?? candidates.find(doc => doc.path === relative || doc.path === `${relative}.md`) ??
        candidates.find(doc => doc.title.toLowerCase() === target.toLowerCase() || doc.path === target || doc.path === `${target}.md`)
      if (match && match.id !== source.id) edges.push({ source: source.id, target: match.id })
    }
    return edges
  }

  private verifySkill(path: string, content: string) {
    const match = skillPath.exec(path)
    if (!match) return
    const meta = markdownMetadata(content)
    if (match[1].length > 64 || meta.name !== match[1] || typeof meta.description !== 'string' || !meta.description.trim() || meta.description.length > 1024) {
      throw new AppError(400, 'Skill frontmatter needs a name matching its folder and a description.')
    }
  }

  create(actor: string | null, data: { repo: string; path: string; content: string }, fixtureId?: string) {
    const path = pathFor(data.path)
    this.assertAccess(actor, data.repo, true)
    this.verifySkill(path, data.content)
    this.reconcile(data.repo)
    const absolute = this.safeFile(data.repo, path, true)
    if (existsSync(absolute)) throw new AppError(409, 'That Markdown path already exists.')
    return this.saveFile(actor, data.repo, path, fixtureId ?? id(), data.content, 'Create')
  }

  update(actor: string | null, key: string, revision: string, content: string) {
    const { row } = this.read(actor, key)
    this.assertAccess(actor, row.repo, true)
    if (row.revision !== revision) throw new AppError(409, 'This note changed since you opened it. Load the latest revision to continue.')
    this.verifySkill(row.path, content)
    return this.saveFile(actor, row.repo, row.path, key, content, 'Edit')
  }

  archive(actor: string | null, key: string, revision: string, archived: boolean) {
    const document = this.get(actor, key, false)
    const parts = split(document.content)
    const meta = parts.meta.replace(/^archived:[^\r\n]*(?:\r?\n|$)/m, '')
    return this.update(actor, key, revision, `---\n${meta}archived: ${archived}\n---\n${parts.tail}`)
  }

  private saveFile(actor: string | null, repo: string, path: string, key: string, content: string, verb: string) {
    const raw = withId(content, key)
    const file = this.safeFile(repo, path, true)
    if (existsSync(file) && readFileSync(file, 'utf8') === raw) return this.get(actor, key, false)
    this.writeFile(file, raw)
    this.git(repo, ['add', '--', path])
    this.git(repo, ['commit', '-qm', `${verb} ${path}`, '--', path], actor ? this.agents.get(actor).name : 'Workspace owner')
    const row = this.index(repo, path, key, raw)
    this.events.changed('knowledge', row.id)
    return this.get(actor, row.id, false)
  }

  revisions(key: string): Revision[] {
    const { row } = this.read(null, key)
    return this.git(row.repo, ['log', '--follow', '-60', '--format=%H%x00%an%x00%aI%x00%s', '--', row.path])
      .trim().split('\n').filter(Boolean).map(line => {
        const [id, author, date, subject] = line.split('\0')
        return { id, author, date, subject }
      })
  }

  revisionContent(key: string, revision: string) {
    const { row } = this.read(null, key)
    if (!this.revisions(key).some(item => item.id === revision)) throw new AppError(404, 'This revision is unavailable.')
    let raw: string
    try {
      raw = this.git(row.repo, ['show', `${revision}:${row.path}`])
    } catch {
      const matches = this.git(row.repo, ['grep', '-lz', '-F', `sagent-id: ${key}`, revision, '--']).split('\0')
      const match = matches.find(path => path.endsWith('.md'))
      if (!match) throw new AppError(404, 'This Markdown revision is unavailable.')
      raw = this.git(row.repo, ['show', match])
    }
    if (split(raw).key !== key) throw new AppError(404, 'This revision belongs to another document.')
    return split(raw).body
  }

  restore(key: string, expected: string, revision: string) {
    return this.update(null, key, expected, this.revisionContent(key, revision))
  }

  core(agent: string) {
    const row = this.store.get<DocRow>('SELECT * FROM documents WHERE repo = ? AND path = ? AND present = 1', agent, 'MEMORY.md')
    return row && this.get(agent, row.id, false).content.slice(0, 1800)
  }
}
