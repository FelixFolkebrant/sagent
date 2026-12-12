import { ToolLoopAgent, isStepCount } from 'ai'
import type { LanguageModel, ModelMessage, ToolSet } from 'ai'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'

export type ModelFactory = (model: string) => LanguageModel

export interface RunBudget {
  maxSteps: number
  maxTokens: number
  maxSeconds: number
  maxCost: number
}

export const defaultBudget: RunBudget = { maxSteps: 8, maxTokens: 24_000, maxSeconds: 90, maxCost: 0.25 }

export function openRouterModel(apiKey?: string): ModelFactory {
  const provider = apiKey && createOpenRouter({ apiKey, appName: 'Sagent' })
  return id => {
    if (!provider) throw new Error('Configure OPENROUTER_API_KEY to run agents.')
    return provider.chat(id, { parallelToolCalls: false })
  }
}

export async function executeModel(input: {
  model: LanguageModel
  instructions: string
  messages: ModelMessage[]
  tools: ToolSet
  active: () => string[]
  budget: RunBudget
  signal: AbortSignal
  pending: () => boolean
  onText: (delta: string) => void
  onStep: (usage: { input: number; output: number; cost: number; steps: number }) => void
}) {
  const { budget } = input
  const usage = { input: 0, output: 0, cost: 0, steps: 0 }
  const tokenOrCostLimit = () => usage.input + usage.output >= budget.maxTokens || usage.cost >= budget.maxCost
  const timeLimit = AbortSignal.timeout(budget.maxSeconds * 1_000)
  const signal = AbortSignal.any([input.signal, timeLimit])
  let stepLimit = false
  let outputLimit = false
  const agent = new ToolLoopAgent({
    model: input.model,
    instructions: input.instructions,
    tools: input.tools,
    toolCallConcurrency: 1,
    maxRetries: 0,
    maxOutputTokens: Math.min(4096, budget.maxTokens),
    stopWhen: [
      isStepCount(budget.maxSteps),
      () => tokenOrCostLimit() || input.pending(),
    ],
    prepareStep: () => ({
      activeTools: input.active(),
      maxOutputTokens: Math.min(4096, Math.max(1, budget.maxTokens - usage.input - usage.output)),
    }),
    onStepFinish: step => {
      usage.input += step.usage.inputTokens ?? 0
      usage.output += step.usage.outputTokens ?? 0
      const provider = step.providerMetadata?.openrouter
      const reported = provider?.usage && typeof provider.usage === 'object' && 'cost' in provider.usage
        ? provider.usage.cost
        : provider?.cost
      if (typeof reported === 'number' && Number.isFinite(reported)) usage.cost += Math.max(0, reported)
      usage.steps += 1
      stepLimit = usage.steps >= budget.maxSteps && step.finishReason === 'tool-calls'
      outputLimit = step.finishReason === 'length'
      input.onStep({ ...usage })
    },
  })
  try {
    const result = await agent.stream({ messages: input.messages, abortSignal: signal })
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') input.onText(part.text)
      if (part.type === 'error') throw part.error
    }
    signal.throwIfAborted()
    return { usage, budgetReached: tokenOrCostLimit() || stepLimit || outputLimit }
  } catch (error) {
    if (timeLimit.aborted && !input.signal.aborted) return { usage, budgetReached: true }
    throw error
  }
}
