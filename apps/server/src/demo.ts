import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import type { LanguageModel } from 'ai'
import { googleScopes } from './google.js'
import { json, now } from './db.js'
import type { Services } from './tools.js'

const demoAccount = 'google-demo'
export function seedDemo(services: Services) {
  const { store, agents, knowledge, convos, tasks, components } = services
  if (agents.list().length) return
  store.run('INSERT INTO connection VALUES (?, ?, ?)', demoAccount, 'Demo account', json(Object.values(googleScopes)))
  const seed = [
    { id: 'personal-assistant', name: 'Personal Assistant', avatar: 'assistant' as const,
      instructions: 'Keep replies concise and help with mail and calendar.', shared: 'read' as const,
      grants: { calendar: 'edit' as const, mail: 'edit' as const, web: false, mcp: false }, allowAvailability: true },
    { id: 'project-manager', name: 'Project Manager', avatar: 'project' as const,
      instructions: 'Help refine projects and record decisions in Markdown.', shared: 'edit' as const },
    { id: 'university-assistant', name: 'University Assistant', avatar: 'study' as const,
      instructions: 'Explain concepts carefully and offer an example.' },
    { id: 'outreach-agent', name: 'Outreach Agent', avatar: 'outreach' as const,
      instructions: 'Help plan and write thoughtful outreach.' },
  ]
  for (const data of seed) {
    agents.save(data, undefined, data.id)
    knowledge.ensureAgent(data.id)
  }
  knowledge.create(null, { repo: 'shared', path: 'projects/Voice control 2.md',
    content: '# Main idea\n\nIdea:\nAgents are own individuals that can be proactive. They have their own voice, behaviour and permissions.\n\n> None of the ideas are very revolutionizing. The main moat is the execution and connection of all of the ideas in a coherent application\n' },
  'voice-control')
  const gifts = convos.create({ title: 'Order Christmas gifts', agentId: 'project-manager' }, 'order-gifts')
  convos.insertMessage(gifts.id, null, [{ type: 'text', text: 'Can you help me make a gift list?' }])
  convos.insertMessage(gifts.id, 'project-manager', [{ type: 'text', text: 'Let’s start with who you’re shopping for and the budget for each person.' }])
  convos.update(gifts.id, { participantId: 'personal-assistant' })
  const idea = convos.create({ title: 'Continuing idea “Voice control 2”', agentId: 'personal-assistant', documentId: 'voice-control' }, 'continue-idea')
  convos.insertMessage(idea.id, null, [{ type: 'text', text: 'Can we keep on building on this idea?' }])
  convos.insertMessage(idea.id, 'personal-assistant', [{ type: 'text', text: 'Of course. The base of the idea looks good however lets define the following...' }])
  convos.update(idea.id, { settled: true })
  const meeting = convos.create({ title: 'Plan new meeting', agentId: 'project-manager' }, 'plan-meeting')
  convos.insertMessage(meeting.id, null, [{ type: 'text', text: 'Help me plan the next project meeting.' }])
  convos.insertMessage(meeting.id, 'project-manager', [{ type: 'text', text: 'What’s the main decision you want to make in the meeting?' }])
  const mail = convos.create({ title: 'Update calendar based on mails', agentId: 'personal-assistant' }, 'update-calendar')
  convos.insertMessage(mail.id, null, [{ type: 'text', text: 'Can you update my calendar based on my emails?' }])
  convos.insertMessage(mail.id, 'personal-assistant', [{ type: 'text', text: 'I can help. Which emails should I use to update your calendar?' }])
  convos.update(mail.id, { participantId: 'outreach-agent' })
  const yesterday = new Date(Date.now() - 14 * 3600_000).toISOString()
  store.run('UPDATE convos SET updated_at = ? WHERE id IN (?, ?)', yesterday, meeting.id, gifts.id)
  store.run('UPDATE documents SET updated_at = ? WHERE id = ?', yesterday, 'voice-control')

  for (const title of ['Finalize idea', 'Start agents to work on it']) {
    components.saveTodo({ title, project: 'Voice Control 2', agentId: 'project-manager', done: false, dueAt: null })
  }
  const time = now()
  const day = new Date(Date.now() + 86400_000)
  day.setUTCHours(13, 0, 0, 0)
  const start = day.toISOString()
  const end = new Date(day.getTime() + 45 * 60_000).toISOString()
  store.run('INSERT INTO calendars VALUES (?, ?, ?, 1, 1)', demoAccount, 'primary', 'Personal')
  store.run('INSERT INTO calendar_events VALUES (?, ?, ?, ?, ?, ?)', demoAccount, 'primary', 'demo-review', start, end,
    json({ id: 'demo-review', calendarId: 'primary', title: 'Project review', start, end, allDay: false, location: '', revision: 'demo-v1', url: '' }))
  const messages = [
    { id: 'demo-mail-1', subject: 'Time for the project review?', from: 'Alex Morgan <alex@example.com>',
      snippet: 'Could we use tomorrow’s review to go over the first version and decide what to ship?' },
    { id: 'demo-mail-2', subject: 'Notes for our next session', from: 'Jamie Lee <jamie@example.com>',
      snippet: 'I added the draft notes. Bring one question about the next milestone.' },
  ]
  for (const message of messages) {
    store.run('INSERT INTO mail VALUES (?, ?, ?, ?)', demoAccount, message.id, time,
      json({ ...message, to: 'Demo <demo@example.com>', threadId: message.id, receivedAt: time, unread: true }))
  }
  for (const service of ['calendar', 'mail'] as const) {
    store.run("INSERT INTO sync_state VALUES (?, ?, '@summary', NULL, ?, NULL)", demoAccount, service, time)
    components.view(service, demoAccount)
  }
  const waiting = tasks.newTask({ agentId: 'personal-assistant', title: 'Review the calendar suggestion',
    request: 'Summarize the calendar review proposal and its approval outcome.' })
  store.run("UPDATE tasks SET status = 'waiting', convo_id = ?, reason = 'Approval pending' WHERE id = ?", mail.id, waiting.id)
  const approval = tasks.propose({ type: 'calendar.create', title: 'Project planning', calendarId: 'primary',
    start: new Date(day.getTime() + 3600_000).toISOString(), end: new Date(day.getTime() + 5400_000).toISOString() }, demoAccount)
  store.run('UPDATE approvals SET task_id = ?, agent_id = ?, convo_id = ? WHERE id = ?', waiting.id, 'personal-assistant', mail.id, approval.id)
  store.run('UPDATE notifications SET agent_id = ? WHERE target_id = ?', 'personal-assistant', approval.id)
}

export function demoModel(model: string): LanguageModel {
  return new MockLanguageModelV4({
    modelId: model, provider: 'sagent-demo',
    async doStream(options) {
      const current = options.prompt.filter(message => message.role === 'user').at(-1)?.content
      const request = typeof current === 'string' ? current : current?.map(part => part.type === 'text' ? part.text : '').join(' ') ?? ''
      const previous = options.prompt.filter(message => message.role === 'tool').length
      const lower = request.toLowerCase()
      const wanted = /table|compar/.test(lower) ? 'workspace_table'
        : /remember|preference|create.*note|save.*markdown/.test(lower) ? 'knowledge_create'
          : /calendar|meeting|schedule/.test(lower) ? 'calendar_list'
            : /mail|inbox/.test(lower) ? 'mail_inbox'
              : /todo|to-do/.test(lower) ? 'workspace_todo' : ''
      const present = options.tools?.some(item => item.name === wanted)
      const step = (toolName: string, input: unknown) => ({
        type: 'tool-call' as const, toolName, toolCallId: `demo-${previous}-${toolName}`, input: JSON.stringify(input),
      })
      const usage = { inputTokens: { total: 70, noCache: 70, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 20, text: 20, reasoning: 0 } }
      const finish = (unified: 'stop' | 'tool-calls') => ({ type: 'finish' as const, usage, finishReason: { unified, raw: undefined } })
      if (wanted && previous === 0 && !present) return {
        stream: simulateReadableStream({ chunks: [step('discover_tools', { query: wanted.split('_')[0] }), finish('tool-calls')], initialDelayInMs: 120 }),
      }
      if (wanted && present && previous < 2) {
        const input = {
          workspace_table: { title: 'Project comparison', columns: ['Option', 'Best for', 'Trade-off'],
            rows: [['Small prototype', 'Early feedback', 'Fewer workflows'], ['Persistent workspace', 'Daily use', 'More setup']] },
          knowledge_create: { shared: false, path: `preferences/note-${Date.now()}.md`, content: '# Preference\n\n' + request },
          calendar_list: { from: now(), through: new Date(Date.now() + 7 * 86400_000).toISOString() },
          mail_inbox: { limit: 5 },
          workspace_todo: { title: request.slice(0, 180), project: '', dueAt: null },
        }[wanted]
        return { stream: simulateReadableStream({ chunks: [step(wanted, input), finish('tool-calls')], initialDelayInMs: 140 }) }
      }
      const instructions = options.prompt.find(message => message.role === 'system')?.content ?? ''
      const project = instructions.includes('Project Manager')
      const study = instructions.includes('University Assistant')
      const reply = /approval is|previous approval/i.test(request)
        ? 'The workspace recorded the approval outcome. You can see the exact action and result in Notifications.'
        : wanted && present && previous >= 2
          ? 'I’ve added the result below. You can open it in the workspace and keep working on it there.'
          : study ? 'Let’s work through one example first, then use it to identify the rule. Which part would you like to start with?'
            : project ? 'Let’s make this concrete. What is the smallest version you would use yourself, and how would you know it was ready?'
              : 'I can help with that. Tell me the context you want me to use, or ask me to look at the demo calendar or inbox.'
      return { stream: simulateReadableStream({ initialDelayInMs: 220, chunkDelayInMs: 36, chunks: [
        { type: 'text-start', id: 'reply' }, ...(reply.match(/\S+\s*/g) ?? []).map(delta => ({ type: 'text-delta' as const, id: 'reply', delta })),
        { type: 'text-end', id: 'reply' }, finish('stop'),
      ] }) }
    },
  })
}
