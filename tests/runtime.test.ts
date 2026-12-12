import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ToolLoopAgent, readUIMessageStream, toUIMessageStream, tool } from 'ai'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { z } from 'zod'
import { defaultBudget, executeModel } from '../apps/server/src/runtime.js'

type Part = Parameters<typeof simulateReadableStream>[0]['chunks'][number]
const usage = { inputTokens: { total: 11, noCache: 11, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 } }
const finish = (unified: 'stop' | 'tool-calls') => ({ type: 'finish' as const, usage, finishReason: { unified, raw: undefined } })
const text = (value: string) => [
  { type: 'text-start' as const, id: 'text' },
  { type: 'text-delta' as const, id: 'text', delta: value },
  { type: 'text-end' as const, id: 'text' },
  finish('stop'),
]
function scripted(...chunks: Part[][]) {
  return new MockLanguageModelV4({ doStream: chunks.map(parts => ({ stream: simulateReadableStream({ chunks: parts as never[], initialDelayInMs: null, chunkDelayInMs: null }) })) })
}

test('ToolLoopAgent discovers a tool, validates structured input, and reports cumulative usage', async () => {
  const model = scripted(
    [{ type: 'tool-call', toolCallId: 'discover', toolName: 'discover', input: '{}' }, finish('tool-calls')],
    [{ type: 'tool-call', toolCallId: 'read', toolName: 'read_note', input: '{"name":"basics"}' }, finish('tool-calls')],
    text('TypeScript'),
  )
  const active = ['discover']
  let answer = ''
  const result = await executeModel({
    model, instructions: 'Small initial context', messages: [{ role: 'user', content: 'Which language?' }],
    tools: {
      discover: tool({ inputSchema: z.object({}), execute: async () => { active.push('read_note'); return { name: 'read_note' } } }),
      read_note: tool({ inputSchema: z.object({ name: z.literal('basics') }), execute: async () => ({ language: 'TypeScript' }) }),
    },
    active: () => active, budget: defaultBudget, signal: new AbortController().signal, pending: () => false,
    onText: delta => { answer += delta }, onStep: () => {},
  })
  assert.equal(answer, 'TypeScript')
  assert.deepEqual(result.usage, { input: 33, output: 15, cost: 0, steps: 3 })
})

test('AI SDK UI represents approval requests separately from displayed text', async () => {
  const model = scripted([
    ...text('Check the draft').slice(0, -1),
    { type: 'tool-call', toolCallId: 'send', toolName: 'external_write', input: '{"draft":"Hello"}' },
    finish('tool-calls'),
  ])
  let executions = 0
  const agent = new ToolLoopAgent({ model, tools: {
    external_write: tool({
      inputSchema: z.object({ draft: z.string() }), needsApproval: true,
      execute: async () => { executions++; return 'sent' },
    }),
  } })
  let last
  const result = await agent.stream({ prompt: 'Draft a reply' })
  for await (const message of readUIMessageStream({ stream: toUIMessageStream({ stream: result.fullStream, tools: agent.tools }) })) last = message
  assert.ok(last?.parts.some(part => part.type === 'text' && part.text === 'Check the draft'))
  assert.ok(last?.parts.some(part => 'state' in part && part.state === 'approval-requested'))
  assert.equal(executions, 0)
})

test('Two runtime instances can run concurrently and abort independently', async () => {
  const controller = new AbortController()
  let other = ''
  const run = (signal: AbortSignal, onText: (delta: string) => void) => executeModel({
    model: scripted(text('answer')), instructions: 'Independent', messages: [{ role: 'user', content: 'Hi' }],
    tools: {}, active: () => [], budget: defaultBudget, signal, pending: () => false, onText, onStep: () => {},
  })
  const aborted = run(controller.signal, () => controller.abort())
  const healthy = run(new AbortController().signal, delta => { other += delta })
  await assert.rejects(aborted, { name: 'AbortError' })
  await healthy
  assert.equal(other, 'answer')
})
