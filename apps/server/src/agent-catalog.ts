import { z } from 'zod'
import { catalogId } from '../../../packages/contracts/index.js'
import type { AgentCatalog, CatalogKind, CatalogOption, ModelOption } from '../../../packages/contracts/index.js'
import { AppError, decode, json } from './db.js'
import type { Store } from './db.js'
import type { Config } from './config.js'
import type { Events } from './events.js'

const voices = ['Alba', 'Azelma', 'Cosette', 'Eponine', 'Fantine', 'Javert', 'Jean', 'Marius'].map(name => ({
  id: name.toLowerCase(), name, enabled: true, previewUrl: `/voices/${name.toLowerCase()}.mp3`,
}))
const starterModels = [
  { id: 'openai/gpt-4.1-mini', name: 'GPT-4.1 Mini', enabled: true },
  { id: 'anthropic/claude-sonnet-4.6', name: 'Claude Sonnet 4.6', enabled: true },
  { id: 'google/gemini-3-flash-preview', name: 'Gemini 3 Flash Preview', enabled: true },
]
const providerResponse = z.object({ data: z.array(z.unknown()) })
const providerModel = z.object({
  id: catalogId,
  name: z.string().trim().min(1).max(200),
  architecture: z.object({ input_modalities: z.array(z.string()), output_modalities: z.array(z.string()) }),
  supported_parameters: z.array(z.string()),
  endpoints: z.array(z.string()).optional(),
})
type SavedOption = Omit<CatalogOption, 'previewUrl'> | { id: string; removed: true }
type Preferences = { defaultId: string | null; options: SavedOption[] }

export class AgentCatalogs {
  private openRouterRequest?: { expires: number; models: Promise<ModelOption[]> }

  constructor(private store: Store, private config: Config, private events: Events, private fetcher = fetch) {}

  private preferences(kind: CatalogKind): Preferences {
    const row = this.store.get<{ default_id: string | null; options: string }>(
      'SELECT default_id, options FROM agent_catalog_preferences WHERE kind = ?', kind)
    return row ? { defaultId: row.default_id, options: decode(row.options) } : { defaultId: null, options: [] }
  }

  get(kind: CatalogKind, preferences = this.preferences(kind)): AgentCatalog {
    const options = new Map<string, CatalogOption>((kind === 'voice' ? voices : starterModels).map(item => [item.id, item]))
    const configured = this.config[kind]
    const defaultId = preferences.defaultId ?? configured
    if (!options.has(configured)) options.set(configured, { id: configured, name: configured, enabled: true })
    for (const item of preferences.options) {
      if ('removed' in item) {
        if (item.id !== defaultId) options.delete(item.id)
      }
      else options.set(item.id, { ...options.get(item.id), ...item })
    }
    const defaultOption = options.get(defaultId)!
    options.set(defaultId, { ...defaultOption, enabled: true })
    return { defaultId, options: [...options.values()] }
  }

  private save(kind: CatalogKind, preferences: Preferences, option?: SavedOption) {
    if (option) preferences.options = [...preferences.options.filter(item => item.id !== option.id), option]
    this.store.run(`INSERT INTO agent_catalog_preferences VALUES (?, ?, ?)
      ON CONFLICT(kind) DO UPDATE SET default_id = excluded.default_id, options = excluded.options`,
    kind, preferences.defaultId, json(preferences.options))
    this.events.changed('agent-catalog')
    return this.get(kind, preferences)
  }

  update(kind: CatalogKind, id: string, change: { enabled: boolean } | { makeDefault: true }) {
    const preferences = this.preferences(kind)
    const catalog = this.get(kind, preferences)
    const option = catalog.options.find(item => item.id === id)
    if (!option) throw new AppError(404, 'This option is not in the catalog.')
    if ('makeDefault' in change) {
      if (!option.enabled) throw new AppError(409, 'Enable this option before making it the default.')
      // Keep environment-provided choices available even if the deployment default changes.
      return this.save(kind, { ...preferences, defaultId: id }, { id, name: option.name, enabled: true })
    }
    if (!change.enabled && id === catalog.defaultId) throw new AppError(409, 'Choose another default first.')
    return this.save(kind, preferences, { id, name: option.name, enabled: change.enabled })
  }

  async addModel(id: string) {
    const model = (await this.openRouterModels()).find(item => item.id === id)
    if (!model) throw new AppError(404, 'This model is no longer available in the OpenRouter catalog.')
    return this.save('model', this.preferences('model'), { ...model, enabled: true })
  }

  removeModel(id: string) {
    const preferences = this.preferences('model')
    const catalog = this.get('model', preferences)
    if (id === catalog.defaultId) throw new AppError(409, 'Choose another default before removing this model.')
    if (!catalog.options.some(item => item.id === id)) return catalog
    return this.save('model', preferences, { id, removed: true })
  }

  openRouterModels() {
    if (this.openRouterRequest && this.openRouterRequest.expires > Date.now()) return this.openRouterRequest.models
    const models = this.fetchOpenRouterModels().catch(error => {
      if (this.openRouterRequest?.models === models) this.openRouterRequest = undefined
      throw error
    })
    this.openRouterRequest = { expires: Date.now() + 5 * 60_000, models }
    return models
  }

  private async fetchOpenRouterModels() {
    try {
      const response = await this.fetcher('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(8_000) })
      if (!response.ok) throw new Error('OpenRouter returned an error')
      const { data } = providerResponse.parse(await response.json())
      const models = new Map<string, ModelOption>()
      for (const item of data) {
        const parsed = providerModel.safeParse(item)
        if (!parsed.success) continue
        const { id, name, architecture, supported_parameters, endpoints } = parsed.data
        if (architecture.input_modalities.includes('text') && architecture.output_modalities.includes('text') &&
          supported_parameters.includes('tools') && (!endpoints || endpoints.includes('/api/v1/chat/completions'))) {
          models.set(id, { id, name })
        }
      }
      return [...models.values()]
    } catch {
      throw new AppError(502, 'Could not load the OpenRouter catalog. Try again.')
    }
  }
}
