import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import type { ModelFactory } from '../apps/server/src/runtime.js'

export const engineFixtureModel: ModelFactory = modelId => new MockLanguageModelV4({
  modelId, provider: 'workspace-test',
  doStream: async () => ({
    stream: simulateReadableStream({ initialDelayInMs: 30, chunkDelayInMs: 35, chunks: [
      { type: 'text-start', id: 'test' },
      { type: 'text-delta', id: 'test', delta: 'A consistent ' },
      { type: 'text-delta', id: 'test', delta: 'fixture response.' },
      { type: 'text-end', id: 'test' },
      { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: {
        inputTokens: { total: 14, noCache: 14, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 10, text: 10, reasoning: 0 },
      } },
    ] }),
  }),
})
