import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Agent, Workspace } from '../packages/contracts/index.js'
import { createWorkspace } from '../apps/server/src/app.js'
import { configFromEnv } from '../apps/server/src/config.js'

test('agent catalog validates OpenRouter additions and persists selection preferences across restarts', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'sagent-catalog-'))
  const token = 'sagent-catalog-test-token-fixed-value'
  const config = configFromEnv({ SAGENT_DATA_DIR: dataDir, SAGENT_TOKEN: token })
  const model = { id: 'vendor/new-chat-model', name: 'New Chat Model' }
  const starter = { id: 'anthropic/claude-sonnet-4.6', name: 'Claude Sonnet 4.6' }
  const chat = {
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['tools'],
    endpoints: ['/api/v1/chat/completions'],
  }
  let upstreamCalls = 0
  const fetchCatalog: typeof fetch = async input => {
    assert.equal(input, 'https://openrouter.ai/api/v1/models')
    if (++upstreamCalls === 1) return new Response(null, { status: 503 })
    return Response.json({ data: [
      { ...model, ...chat },
      { ...starter, ...chat },
      { id: 'vendor/batch-only', name: 'Batch only', ...chat, endpoints: ['/api/v1/batches'] },
      { id: 'vendor/no-tools', name: 'No tools', ...chat, supported_parameters: [] },
    ] })
  }
  let workspace = createWorkspace(config, { fetch: fetchCatalog })
  t.after(() => { workspace.store.sqlite.close(); rmSync(dataDir, { recursive: true, force: true }) })
  function request(path: string, method = 'GET', body?: unknown) {
    return workspace.app.request('/api' + path, { method, headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
    }, body: body === undefined ? undefined : JSON.stringify(body) })
  }
  async function snapshot() { return await (await request('/workspace')).json() as Workspace }
  const remove = (id: string) => request(`/settings/models?id=${encodeURIComponent(id)}`, 'DELETE')

  assert.equal((await workspace.app.request('/api/settings/openrouter-models')).status, 401)
  assert.equal((await request('/settings/openrouter-models')).status, 502)
  assert.deepEqual(await (await request('/settings/openrouter-models')).json(), [model, starter])
  assert.equal((await request('/settings/models', 'POST', { id: 'vendor/no-tools' })).status, 404)
  assert.equal((await request('/settings/models', 'POST', { id: model.id })).status, 200)
  assert.equal((await request('/settings/models', 'POST', { id: model.id })).status, 200)
  assert.equal(upstreamCalls, 2)

  const create = await request('/agents', 'POST', { name: 'Original agent', voice: 'marius', model: model.id })
  assert.equal(create.status, 201)
  const original = await create.json() as Agent
  assert.equal((await request('/settings/catalog/voice', 'PATCH', { id: 'alba', enabled: false })).status, 409)
  assert.equal((await request('/settings/catalog/voice', 'PATCH', { id: 'jean', makeDefault: true })).status, 200)
  assert.equal((await request('/settings/catalog/voice', 'PATCH', { id: 'marius', enabled: false })).status, 200)
  assert.equal((await request('/settings/catalog/model', 'PATCH', { id: model.id, enabled: false })).status, 200)
  assert.equal((await request('/settings/catalog/model', 'PATCH', { id: model.id, makeDefault: true })).status, 409)
  assert.equal((await request('/agents', 'POST', { name: 'Unavailable voice', voice: 'marius' })).status, 400)
  assert.equal((await request('/agents', 'POST', { name: 'Unavailable model', model: model.id })).status, 400)
  assert.equal((await remove(config.model)).status, 409)
  assert.equal((await remove(starter.id)).status, 200)
  assert.equal((await remove(model.id)).status, 200)
  assert.equal((await remove(model.id)).status, 200)

  workspace.store.sqlite.close()
  workspace = createWorkspace(config, { fetch: fetchCatalog })
  const restored = await snapshot()
  assert.equal(restored.voice, 'jean')
  assert.equal(restored.catalogs.voice.options.find(item => item.id === 'marius')?.enabled, false)
  assert.equal(restored.catalogs.model.options.some(item => item.id === model.id || item.id === starter.id), false)
  assert.equal(restored.agents[0].model, model.id)
  assert.equal(restored.agents[0].voice, 'marius')
  assert.equal((await request(`/agents/${original.id}`, 'PUT', { ...original, name: 'Renamed' })).status, 200)
  assert.equal((await request('/agents', 'POST', { name: 'Removed model', model: model.id })).status, 400)
  assert.equal((await request('/settings/models', 'POST', { id: model.id })).status, 200)
  assert.equal((await request('/agents', 'POST', { name: 'Re-added model', model: model.id })).status, 201)
  const next = await request('/agents', 'POST', { name: 'Uses defaults' })
  assert.equal(next.status, 201)
  assert.equal((await next.json() as Agent).voice, 'jean')

  workspace.store.sqlite.close()
  workspace = createWorkspace({ ...config, model: starter.id }, { fetch: fetchCatalog })
  const reconfigured = await snapshot()
  assert.equal(reconfigured.model, starter.id)
  assert.deepEqual(reconfigured.catalogs.model.options.find(item => item.id === starter.id), { ...starter, enabled: true })
})
