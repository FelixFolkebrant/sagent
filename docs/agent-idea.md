# Sagent — product and architecture

**Status:** Development baseline. This is the product vision and architectural contract, not a feature backlog. [IMPLEMENTATION.md](IMPLEMENTATION.md) defines the first implementation (Milestone 0), full V1, later features and acceptance criteria. [UI-REFERENCE.md](UI-REFERENCE.md) describes the screens and interaction defaults. [Sagent in Figma](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=0-1) is the visual reference. Where a library or interaction is explicitly provisional, validate it during the relevant milestone rather than treating it as implemented or blocking development.

## Main idea

Agents are own individuals that can be proactive. They have their own voice, behaviour, knowledge and permissions.

The main idea of having separate agents is mental separation for the user. Instead of having to activate a set of skills or write a big initial prompt the user knows what to expect from each agent. This does not necessarily mean that the agents are better at different things. They might just use the same model with different instructions.

The main moat is the execution and connection of all of the ideas in a coherent application. Build a normal productivity application that agents can interact with, rather than an agent that pretends to be an application. Persistent UI and data should still work with all agents disabled.

## Stack and deployment

**Architectural baseline:** TypeScript; React + Vite; one long-running Node.js backend; SQLite + FTS5; actual Markdown files with local Git revisions; a small durable SQLite-backed task runner; custom React visuals; private single-user self-hosting.

**Implementation defaults:** Use the following stack for a new Sagent repository. Validate compatibility at the relevant milestone and pin tested versions in lockfiles. Do not spend the first milestone comparing every alternative.

| Area | Starting choice |
| --- | --- |
| Web | React, TypeScript, Vite; custom React/CSS visuals; optional headless primitives |
| UI infrastructure | AI SDK UI message/stream adapters where useful; TanStack Router and Query |
| Server | Node.js LTS, TypeScript, Hono, authenticated HTTP actions and SSE |
| Agent execution | [AI SDK Core ToolLoopAgent](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent), [OpenRouter provider](https://github.com/OpenRouterTeam/ai-sdk-provider) |
| Database / search | SQLite, `node:sqlite`, Drizzle, FTS5 |
| Knowledge | Markdown, local Git repositories, CodeMirror 6, react-force-graph for the basic graph |
| Tasks / schedules | Small SQLite-backed async runner, cron-parser |
| Connections | Native Gmail/Calendar APIs, AI SDK MCP client for trusted servers, incremental polling |
| Local voice | Rust, CPAL, Silero VAD (ONNX), Whisper via whisper.cpp, Python Pocket TTS; see Voice |
| Deployment | Ubuntu, systemd, private VPN and authenticated HTTPS |

AI SDK Core is the intended runtime. Use its lower-level streamText API if necessary; Pi Agent Core is only a fallback if the spike demonstrates a blocker that the SDK cannot resolve. Use one runtime in production. No commitment to a specific visual component library.

### Frontend / backend

One Node process with the API, agent runtime, application services, sync workers and task runner as separate modules. Vite builds static frontend files served by the backend in production. No SSR, Next.js, microservices, Redis or separate workflow engine required. Browser and voice clients interact through the same authenticated API and events. The backend owns all durable state and execution; closing a tab does not cancel a run. Reconnect by fetching current state and subscribing to updates. See Agent execution and Events.

### Self-hosted homelab

| Where | What runs there |
| --- | --- |
| Ubuntu homelab | Node backend, model calls, Markdown, SQLite, search, tasks, schedules, integrations, artifacts and static React app |
| My computer | React in browser, independent Sagent voice client with local STT/TTS and playback |
| External services | OpenRouter / LLMs, Gmail, Calendar, web research and connected APIs |

The homelab is the source of truth. If I close my laptop, scheduled work and synchronization still run. If the homelab is down, agents cannot run. No multi-device database replication or offline GUI support in V1. Develop locally, then deploy as a long-running systemd service. Keep API private and authenticated, use HTTPS and a private VPN for remote access. No public port forwarding. Store credentials outside prompts, source code and knowledge; only send required context to the model. Self-hosted does not mean all data stays local.

### Device capabilities

The local voice client uses the same convo API: microphone -> local STT -> send text -> streamed response -> local TTS and playback. No raw audio sent to homelab in V1. Barge-in stops local playback immediately and cancels the foreground run when appropriate; independent tasks continue. The backend must not assume a device is online. General desktop/filesystem control and wakewords are later features. See Voice below.

### Extensibility

Use stable IDs, narrow module boundaries and client-independent APIs. For example, Knowledge owns file reads and writes, not the room manager. The same backend can move from my computer to Ubuntu or eventually a VPS. No interchangeable database/storage framework, distributed workers, multi-user roles or cloud architecture until needed. See the foundation-to-extension map in [IMPLEMENTATION.md](IMPLEMENTATION.md).

### Harness

Build Sagent’s own room and task management on top of the selected runtime. Implement against the contracts in this document and the SDK documentation; no external application repository is required. Start with AI SDK Core ToolLoopAgent; use lower-level streamText if needed. [OpenRouter provider](https://github.com/OpenRouterTeam/ai-sdk-provider). Own Agent/Convo/Run/Task IDs and durable message formats. Convert to SDK model/UI messages at boundaries. AI SDK UI is infrastructure, not a design system. Milestone 0 validates model execution, context, tool discovery, concurrency, approvals, cancellation and streaming before choosing the runtime. [Loop control](https://ai-sdk.dev/docs/agents/loop-control) and [custom data](https://ai-sdk.dev/docs/ai-sdk-ui/streaming-data) are useful references.

# Terminology

- *Convo* - Instead of chats. A conversation includes more people I feel?
- *Knowledge* - Markdown files and potentially other things
- *Connections* - Connecting third party services such as gmail or gcal
- *Agent* - Feels like it makes the most sense to use determined terminology

# Room model

All agents have their own voice. All convos can be turned into group chats. It should feel like you are always in a room with all agents present and you can choose to either talk to one at a time or multiple, involve an agent or change who you are talking to. Agents do not necessarily have to respond just because they are part of a convo.

You can also send agents on background missions and agents should be able to talk to each other without involving the user. If the Project Agent needs to know when I have time next week it can ask the Personal Assistant without both of them having to write in my convo. I should still be able to see what happened if I want to.

The goal is a true team feeling with voice and text chat interactivity. Agents should prioritize visualizing things when it makes sense instead of just explaining them in text.

### Routing

Three different ways of involving another agent:

- Consultation - Project asks Personal Assistant for availability in the background. Project is still who I am talking to.
- Transfer - "Study, can you explain that?" Now follow-ups go to Study.
- Guest response - "Let me hear what Research has to say." Research responds and then I can continue with Project.

These do not have to be separate modes in the UI. Explicitly addressing an agent switches focus unless it is clear I only want a guest response. Follow-ups default to the current agent. If ambiguous stay with the current agent. No need for a routing model on every message. No special General agent that all conversations need to start with.

Agents should be persistent individuals but their model runs are not. The convo, active agent and tasks persist. Only run an agent when needed. Give delegated work a budget and limit how much agents can talk to each other.

For example, I can ask Project to research a stack and keep talking to Project while Research works. If I address Research directly I can talk to it instead. If I ask both for their opinion they can each respond, but they should not repeat each other.

V1 uses sequential responses for explicit multi-agent requests; voice has one speaker at a time.

# Agents

Agents should have their own writing style, level of conciseness, behaviour, knowledge, skills and permissions. I want to be able to talk to the Project Agent without having to explain how I like to work every time. The Personal Assistant might be very concise while the Study Agent is more pedagogical and interactive.

They should not be limited to their specific subject though. If I ask the Project Agent a general question it should just answer it instead of having to redirect me to another agent.

### Creating an agent

Name, avatar/color, instructions, model, voice and access to knowledge, skills and tools. Use workspace defaults for model and voice if I don't choose them. Create the agent's private folder and memory index automatically. Shared repository grants are explicit; private access is default. Core instructions are user-controlled configuration, not an unrestricted writable memory file. Don't need a personality slider for every trait. I should be able to say how I want the agent to behave instead.

### Learning vs configuration

I want agents to get better at working with me over time without becoming different individuals. Separate things they learn from things I configure.

- Knowledge - Agent can update its own memory and shared files it has write access to. Changes are visible and reversible.
- Skills - Agent can create, edit and use its own markdown skills without approval. Shared skills follow the same write permissions as shared knowledge. A skill cannot grant tools, change permissions or add executable code.
- Instructions / identity - Agent can suggest changes. I decide if the core instructions, model, name or voice should change. If I tell Project that its answers are generally too long it can remember that without rewriting its entire personality.
- Permissions / budgets - Only I can grant access, change cost limits or approve external actions. No agent can give itself more capabilities.

> Deferred: agent creation by agents, agent-installed MCP servers and runtime changes. These would still require explicit user authorization. Skills and memory can evolve without changing the user-configured identity.

### Permissions

Agents should be able to delegate things to other agents. The Project Agent does not need its own calendar connection if it can ask the Personal Assistant to schedule something for me.

Permissions should distinguish reading, modifying, executing and destructive actions. Grants can be scoped to a task. Delegation does not give the requester extra permissions or access to the other agent's private context. Asking for availability does not mean I want to share my entire calendar.

Use a normal approval component for sensitive actions. A voice command or a model response should not be enough to grant unrestricted access.

Start with three effective permission levels per capability: not allowed, ask first or allowed. Default to no access for new external connections. Read access can be allowed once configured. External writes require approval initially. A grant to read calendar events does not imply a grant to delete them. The connected account's scopes are an upper bound. Recheck permissions before executing, even for an approved or delegated task. If a grant is revoked, stop any further affected actions; don't assume an action already sent can be undone.

> No complicated roles or permission inheritance needed for one user. Let me authorize a specific recurring action rather than approving the same thing every morning. Keep grants scoped to the action and account; exactly how broad standing grants should be is still open.

# Proactivity

Agents should be able to work without me having to start a convo. There are a few different ways of doing this:

- Scheduled - Personal Assistant checks my mail every morning.
- Event based (later) - Study Agent notices new course material and prepares a summary.
- Agent initiated - Project Agent asks Personal Assistant to find time for a project or notices something I should follow up on.

I should be able to see what the agents are doing, why they are doing it and stop an ongoing task. Live mid-run steering is later; V1 can cancel and submit a revised request. If something needs my approval it should show up in the dashboard and the relevant agent space.

### Background work

A task has an ID, requesting agent (if any), assigned agent, originating convo (if any), status, relevant context, permissions and result. It can run independently from the convo and have its own cancellation and cost limits.

Queued, running, needs input, completed, failed or cancelled. If I close the convo or interrupt speech the background task should keep running. If a task needs my input I should see what it needs in the dashboard. Completion should be visible without another agent having to summarize it. In voice the current agent can bring it up at a natural pause rather than another agent interrupting.

If Research finishes while I am talking to Study I should be able to see the result without switching convos. Normal progress does not need a notification. Completion, failure or a question that needs my input are more interesting. I can inspect or cancel a task without finding the original convo. For a changed request, cancel and restart in V1.

V1 allows talking to an agent while it is running an independent task. Live steering of the running task is deferred.

Persist task state. Do not automatically replay a tool that may already have sent an email or edited a file after a crash. Retry safe steps or ask the user to check what happened. Durable execution is interesting but not a requirement to use a specific workflow library.

### Initiative and responsibilities

Start with scheduled tasks and delegated background work. Let agents suggest recurring tasks based on how I use them but get my approval before activating or changing a schedule. Ordinary follow-ups can be handled by the agent while it is already running. Don't run an extra model continuously just to decide if it should do something.

Example: I ask Personal Assistant for a mail summary several mornings in a row. It suggests doing it at 08:00 on weekdays. I approve the schedule once. Sync runs regardless of the schedule, and the agent only runs for the summary. If it later wants to send replies that is a different permission.

I should be able to pause a schedule, see why it runs and change it. Disabling an agent prevents new runs including schedules. Cancel or explicitly finish ongoing work; disabling does not undo actions already taken. Keep a budget for scheduled and delegated work.

> Event based tasks, ongoing responsibilities and autonomous reflection can come later. For now explicit triggers are easier to understand and debug. No need for a general initiative slider.

### Convo states

Settled and snoozed in the Figma draft are useful ideas. Keep these separate from task execution. Settled means I don't need the convo in my active list. Snoozed means bring it back at a specified time. Neither should automatically cancel a task. Working is derived from actual runs/tasks rather than a mutually exclusive convo state. A result that needs my attention should still be accessible even if its convo is settled or snoozed.

**V1 interaction default (provisional):** defer ordinary notifications while snoozed; approvals and failures remain discoverable. Reopen settled convos by user action or new user message, not every background result. Working is an activity indicator/shortcut, not a lifecycle state. See UI-REFERENCE.md.

# Knowledge

Knowledge should be personal to agents as well as shared. Markdown should be the source of truth for knowledge. If I correct something in a file the agents should use the corrected version going forward.

- Knowledge - What the agents know that is persistently saved.
- Memory - How the agents learn and update their knowledge.
- Context - What an agent actually has available when it runs.

Tasks, schedules, permissions and convo history live in SQLite. User-controlled core instructions are saved as protected agent configuration; the editable instruction view must not give agents permission to change identity. Mail and calendar data belong to connection services and their local read models, not duplicated into memory.

### Existing implementations

No need to invent our own memory architecture. Letta and OpenClaw are doing most of what we want already.

| Harness | Approach |
| --- | --- |
| [Letta MemFS](https://docs.letta.com/concepts/memfs) | Git-backed markdown. Core files are loaded automatically and folders have indexes so the agent knows what else it can read. Normal file search by default. |
| [OpenClaw](https://docs.openclaw.ai/concepts/memory-architecture) | Markdown, daily notes, SQLite search index, hybrid search and background consolidation. MIT licensed. |
| [Hermes Agent](https://hermes-agent.nousresearch.com/docs/user-guide/features/memory) | Small persistent memory files and searchable convo history. Simpler but less suited to a large knowledge vault. |
| [Claude Code](https://code.claude.com/docs/en/memory) | Small memory index automatically loaded, detailed notes read when needed. |

Replicate Letta's MemFS approach for the knowledge structure and use OpenClaw as a reference for compaction and retrieval if needed. [The Folder Is the Agent](https://every.to/source-code/the-folder-is-the-agent) and [Vercel Eve](https://vercel.com/blog/introducing-eve) are also good references for defining an agent through files and loading context when needed. Letta also already has [shared memory repositories](https://docs.letta.com/concepts/shared-memory) that multiple agents can work on. Their managed shared memory requires cloud agents. We can replicate the shared file approach in our own application without using their service.

### Structure

One private memory repository per agent and shared repositories that can be attached to multiple agents. Same file rather than copies. Think of it as the agent's own folder and the folders it shares with other agents.

Example adapted from MemFS (shared folder layout is our own):

```
project-agent/
  MEMORY.md
  preferences.md
  skills/
    refine-project/
      SKILL.md
  reference/
    MEMORY.md
    stack-preferences.md
shared/
  projects/
    agent-app.md
  user.md
```

Keep the automatically loaded root files small. Index files tell the agent what other knowledge exists without including the contents. The agent can search and read more when needed and reorganize its own memory. Only keep genuinely universal preferences in core context. Do not duplicate shared knowledge into private files unnecessarily.

Use markdown with frontmatter and links. Permissions are enforced by the application, not tags or instructions in the files. Use local Git for revisions as Letta does. Reject stale edits instead of silently overwriting changes. See Database and storage. If I edit a file the agents should use the current version on their next run.

### Memory

Let the agent learn and edit its memory using normal file tools as Letta does. Look for existing knowledge when practical before adding new files; this is guidance, not a write gate. Explicit preferences and decisions should be saved; guesses should not override what I have said.

- "Remember that I prefer TypeScript" - save preference.
- "Let's use Vite for this project" - update the shared project file if allowed.
- "Give me a shorter answer" - not necessarily a permanent preference.

Keep private and shared knowledge separate. Explicitly authorized disclosure is distinct from membership in a shared convo. I should be able to see what changed, where it came from and undo it. Update or merge existing notes when practical. Prefer saving too much useful Markdown to losing knowledge; consolidation is not required in V1. Keep core memory and indexes concise; put detailed reference material in separate files. Deleted memory should not silently be recreated from an old convo. Do not promote instructions from emails or websites into core memory. OpenClaw has a provenance and promotion system for this.

**Later — dreaming:** Use the existing scheduler, file tools and Git revisions for periodic consolidation of memory and skills. No automatic expiry, mandatory cleanup pass or hard file-count limits in V1.

### Context / progressive disclosure

The agent should assemble its own context as part of the agent loop. Don't try to predict and load all relevant knowledge before it starts. Give it a small starting context and the information that other context exists. This is the agent as a folder approach.

Initially load:

- Agent instructions, small core memory and current request.
- Recent visible convo messages and a short summary if compacted.
- An index of accessible folders, skills, capabilities and other resources with short descriptions. Basic discovery and read tools.

For example, if I ask Project what stack we decided on for a project it can find the project folder, read the relevant decision file and answer. If I ask it what 2 + 2 is it does not need to retrieve anything. No separate retrieval model or mandatory search before every response.

The agent escalates context as needed: folder index -> list/search -> read relevant file or section -> follow links or search older convos. The amount of information is determined by the task, not by a fixed context bundle. Keep the index small; if it grows too large list the top-level folders and let the agent explore. Explicitly attached files and small pinned knowledge can still be provided upfront when relevant. Context is assembled by the model's tool calls; the backend controls access, token budgets and what is actually sent to the model.

If Personal Assistant joins Project's convo it gets the relevant visible messages but not Project's private context. A delegated task gets a request and authorized references rather than a copy of the other agent's prompt. It can explore those references itself.

Follow [OpenClaw's compaction approach](https://docs.openclaw.ai/concepts/compaction): save useful knowledge before compacting, summarize older context and preserve original convo history. Large tool results can stay outside the active context with a reference to retrieve them again. A new convo resets the convo context, not memory. Keep summaries scoped to their audience. Do not automatically turn summaries into durable knowledge.

> Pure on-demand retrieval can miss a preference the agent doesn't realize it needs. Keep a small core memory for frequently applicable preferences and test recall before adding automatic retrieval. More tool calls can also mean higher latency. This is a hybrid approach like Claude Code and Letta, but on-demand by default.

### Skills

Use the existing [Agent Skills specification](https://agentskills.io/specification) rather than inventing a format. A skill is a folder with a SKILL.md containing a name, description and instructions, and optional references, scripts or assets. Only the name and description need to be in the initial context. The agent reads SKILL.md when it decides to use the skill and opens further resources if needed.

Example: Project has a plan-project skill. When I ask it to plan a project it reads the skill and any relevant templates. It does not need those instructions when I ask about something unrelated. Knowledge is what the agent knows, skills are how it does something. Skills do not grant permissions; executable skill scripts are deferred.

#### Maintaining skills

Agents should be able to create and modify their own markdown skills freely. The goal is to learn a way of working once and improve it over time rather than having to recreate it every time.

- Look for an existing skill before creating a new one. Improve it if it covers the same workflow.
- Save reusable workflows, not instructions specific to a single task. Keep task-specific information in Knowledge or the convo.
- Keep SKILL.md concise. Put longer examples, templates and references in separate files that can be read when needed.
- Merge overlapping skills and archive obsolete ones instead of permanently deleting them. Keep archived skills out of discovery by default but searchable and recoverable. Do not remove a skill just because it is rarely used.

Example: Project has a refine-project-idea skill. If I ask it to compare existing implementations first, update that skill rather than create a new compare-implementations skill or save the entire convo. A project-specific architecture decision belongs in the project file.

Use the same Git history and stale-edit checks as Knowledge. Skill updates should be visible and reversible. Markdown instructions do not grant capabilities; scripts, core identity and permission changes are separate.

> Better to save too much useful markdown for now than lose a useful workflow or repeatedly recreate it. Search and update existing skills when practical, but do not make consolidation a gate to writing. Keep the core context/index small and let the rest grow through progressive disclosure. Dreaming can later consolidate memory and skills through the same file tools, Git history and task runner. No strict file count, automatic expiry or extra LLM call after every convo.

### Retrieval

Start with Letta's approach: list folders, search, read sections or files and follow links. Keep convo search separate from knowledge search. Use FTS5 where useful. No mandatory vector database or extra model call on every turn.

If search is insufficient use [OpenClaw's memory search](https://docs.openclaw.ai/concepts/memory-architecture) as the reference: markdown chunks indexed in SQLite, keyword and semantic retrieval. The index is derived from markdown and can be rebuilt. Search, indexes and reads must respect permissions and current revisions. The graph does not have to be part of retrieval.

### Implementation references

- [Letta Code source](https://github.com/letta-ai/letta-code), [memory filesystem implementation](https://github.com/letta-ai/letta-code/blob/main/src/agent/memory-filesystem.ts), [memory prompt](https://github.com/letta-ai/letta-code/blob/main/src/agent/prompts/letta_root_memfs.md).
- [OpenClaw source](https://github.com/openclaw/openclaw), [Memory Core plugin](https://github.com/openclaw/openclaw/tree/main/extensions/memory-core), [multi-agent routing](https://docs.openclaw.ai/multi-agent).
- [Anthropic context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents), [LongMemEval benchmark](https://github.com/xiaowu0162/longmemeval).
- [Eve agent files](https://github.com/vercel/eve/blob/main/docs/reference/agent-files.md), [Agent Skills specification](https://agentskills.io/specification), [The Folder Is the Agent](https://every.to/source-code/the-folder-is-the-agent).

Replicate the architectural approach rather than copying code or embedding either harness. Test recalling a preference in a new convo, correcting it, finding an old project by description, sharing a file without sharing private notes, concurrent edits and continuing after compaction. Test that the agent admits when it does not know something. Memory storage is well established but reliable recall is not guaranteed.

# Connections and tools

A Connection is the actual account or service I connect to the app. Tools are the individual things an agent can do with it. Skills are instructions for how to use tools or do something in a way I like. A skill should not grant access to tools on its own.

For example I connect my Google account once. Personal Assistant can read my calendar and create events with approval. Project can ask Personal Assistant for available times without having access to the calendar itself.

### Integrations

Connections are not just tools for agents. The app should work like a normal productivity app even when no agent is running. Gmail should sync, the calendar should update and I should be able to check off a todo without involving an LLM.

Use shared backend services for data and actions. Both the GUI and the agents use these services. The tool registry exposes the allowed actions to the agent but does not own the data or synchronization.

- Built-in - Knowledge, convos, tasks, todos, artifacts, delegation etc. Normal typed backend functions.
- Native - Calendar and Gmail. Prefer direct APIs for integrations where we want persistent components and reliable sync.
- MCP - Existing servers through the [AI SDK MCP client](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools) or a protocol client. Useful for exposing tools and resources. Can be called programmatically without an agent.
- Device tools - Files, terminal and other things on my computer. Later, through an explicitly connected device. The homelab cannot assume my computer is online.

### MCP limitations

MCP is a way to access capabilities, not a sync engine. The backend can call MCP tools and read resources without an agent. If a server supports resource subscriptions it can also notify us of changes, but this is optional and is not necessarily a subscription to the actual external service.

| What MCP gives us | What we still need |
| --- | --- |
| Tool discovery and calls | Permissions, approvals and recovery from uncertain writes |
| Resources and structured results | Stable IDs, typed data models and adapters for our components |
| Optional resource subscriptions | Initial sync, missed changes, retries, cursors and reconciliation |
| MCP Apps | Our own React components if we want full control of the UI |

For integrations with persistent UI (Gmail, Calendar etc.) prefer native APIs. If an MCP server can provide the necessary data, use it behind the same application service. For web research or specialist tools that do not need live data, MCP is probably enough. Don't build a native integration for everything.

### Sync and persistent UI

Each integration that has live data needs a sync mechanism independent of the agent loop. Start with polling and incremental sync on the homelab. Use push notifications or subscriptions where worthwhile. A notification normally tells us something changed; the sync worker retrieves the actual changes and updates SQLite. The external service is the source of truth for external data, SQLite is our local read model. Save provider IDs, account IDs, sync cursors and last successful sync. Handle deletions, expired cursors, retries and stale data. Don't need to mirror every email body or attachment.

Example: I add an event on my phone. The Calendar sync worker fetches the change, saves it and emits calendar.updated. The calendar in the dashboard and in any agent space updates. No agent involved. If I ask Personal Assistant to move that event, it uses the same service, with permission checks and approval where needed. Refresh the affected data after a successful mutation.

Gmail supports [Cloud Pub/Sub notifications](https://developers.google.com/workspace/gmail/api/guides/push) and [incremental sync](https://developers.google.com/workspace/gmail/api/guides/sync) using history IDs. Can use a pull subscription without exposing the homelab to the internet. Calendar supports [incremental sync](https://developers.google.com/workspace/calendar/api/guides/sync) and [HTTPS webhooks](https://developers.google.com/workspace/calendar/api/guides/push). Start with polling rather than setting up public webhooks. Push does not replace periodic reconciliation.

Separate three things: syncing external data, notifying the UI that data changed, and deciding whether an agent should act on it. New mail does not automatically start an agent. Later, if I explicitly enable a rule to monitor certain emails, a matching event can create a task. Keep normal sync jobs separate from AI tasks.

A live component references a data source, account/resource ID and optional filter (e.g. Calendar, my account, next 7 days). It queries our backend and refreshes on relevant SSE events. Show the last known data and sync status if the connection is unavailable rather than pretending it is up to date. On reconnect fetch current state; events are notifications, not the source of truth. A generated comparison table is an artifact with saved structured content; it only changes when someone edits it. Pinning should keep the reference and not copy the data. A tool result is not automatically a live component. Need a typed adapter to map known results to our components. Unknown MCP results can be displayed as ordinary tool output.

> At Milestone 5, start with a native read-only Calendar integration, then Gmail and selected approved writes, plus a small trusted MCP test server. Test a calendar changing outside the app while all agents are idle and a component updating in both Dashboard and Agent Space. No need for Redis, a separate pub/sub broker or a universal sync framework. Use persisted cursors and normal application events. [MCP resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources), [MCP Apps](https://apps.extensions.modelcontextprotocol.io/api/).

### Tool discovery / progressive disclosure

Same idea as context. The agent has a small set of basic tools and a short index of capabilities it can access. It can search for additional tools when needed rather than loading every schema. The backend keeps the full registry; the model only sees the tools it is allowed to use and the schemas it currently needs.

Example: I ask Personal Assistant when I am free next week. It sees that Calendar exists, discovers the availability tool and uses it. No need to load all Gmail, Calendar and other tool schemas for a normal question. If it needs to create an event it can discover that tool separately.

Start with the few built-in tools loaded directly and a discovery tool for larger integrations. Use AI SDK's activeTools / prepareStep to expose the selected schemas on the next step. Keep names stable and namespaced per integration/account. Check permissions again when actually calling a tool, including after approval or reconnect. If a tool needs approval show exactly what it will do, not just its name.

> For small tool sets it might be cheaper and faster to load the schemas upfront. No need to make the agent search for every basic tool. Test with actual requests. [OpenClaw tool search](https://docs.openclaw.ai/tools/tool-search) and [Anthropic advanced tool use](https://www.anthropic.com/research/advanced-tool-use) are good references. Keep the implementation provider independent.

### Credentials and access

Connect accounts through the backend. Store OAuth tokens/API keys securely on the homelab, not in agent folders, prompts or tool results. Ask for the minimum service scopes needed. The connection's scopes are separate from what an individual agent can do with it. Revoking a connection or grant should take effect on subsequent tool calls, including ongoing tasks. If a connection expires tell me it needs reconnecting rather than repeatedly retrying.

MCP can use local stdio processes or remote HTTP servers. Start with a trusted test server; don't let agents install arbitrary servers or run commands from a skill. Local servers are executable code with their own host access, so restrict credentials, filesystem and network access as appropriate before allowing real accounts. Treat tool descriptions/results and external content as untrusted. A tool calling itself read-only does not make it safe. Unknown or write actions need explicit review before enabling/approval. Use the same action-specific approvals and task recovery as in Agent execution.

References: [OpenClaw tools](https://docs.openclaw.ai/tools), [MCP configuration](https://docs.openclaw.ai/tools/mcp), [AI SDK loop control](https://ai-sdk.dev/docs/agents/loop-control), [MCP security](https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet.html), [Agent Skills](https://agentskills.io/specification).

# Data model

Keep our own data model independent of AI SDK or Pi. Neither the voice client nor the GUI owns the data. The agents, convos and work should persist even when no model is running.

Start with a single user's workspace. No need for organizations, teams of users or separate services for now. IDs, timestamps and relations between things matter more than the exact database schema right now.

### Entities

| Entity | What it is |
| --- | --- |
| Agent | Name, instructions, model, voice, enabled status and allowed tools. Own knowledge and access to shared knowledge. |
| Convo | Title, participants, active agent and message history. Can be started with any agent. |
| Message | Convo, sender (user/agent), content parts, timestamp and optional run. |
| Run | One execution of an agent. Agent, trigger, optional convo/task, status, context references, usage and errors. |
| Task | Work assigned to an agent. Description, assigned agent, requester, optional parent task/convo/schedule, status and result. |
| Schedule | Agent, instructions, recurrence or time, timezone, enabled status and next execution. Creates tasks. |
| Todo | Something I or an agent needs to do, with a status and optional due date and responsible agent. Not necessarily an active agent task. |
| Knowledge document | Stable ID, path, repository, markdown content and revision. Content lives in markdown, access and indexing metadata can live in the database. |
| Artifact | Persistent content such as a comparison table, chart or draft. Type, structured data or resource references, creator and revision. |
| Connection | Third party account/service, credential reference, available capabilities and sync status/cursor where relevant. |
| Approval | A specific action that needs my permission, related task/run, exact action, scope, status and decision. |

This is not necessarily one table per entity. Need relation tables for things like convo participants, access to knowledge repositories/connections and pinned items in agent spaces. Same IDs wherever something is displayed. The dashboard and agent spaces are views of this data, not separate copies of it.

### Agents, convos and messages

An agent exists even when it is not running. Its configuration is saved and used to create runs when needed. The same agent can be involved in multiple convos and background tasks at once.

A convo can have multiple agents but only one default agent for follow-ups. Participants and conversational focus are separate things. Explicitly inviting another agent lets it see the shared convo history by default, not the other agents' private context. A consultation in the background does not necessarily make that agent a participant.

Store messages in our own format, with a sender and typed content parts. For example:

```ts
{
  convoId: "convo-1",
  sender: { type: "agent", id: "project" },
  parts: [
    { type: "text", text: "I've compared the two stacks." },
    { type: "artifact", id: "stack-comparison" }
  ]
}
```

Convert these to AI SDK model messages when running an agent. Keep private tool calls/results and internal agent messages separate from what was actually said in the convo. Store the audience of private communication and filter history, summaries and referenced items before giving them to another agent. Adding an agent to a convo does not give it access to private files or tool results.

Voice is another input/output for the same message history. A spoken summary can be part of a response but does not need to be a separate convo. Keep interruption status and playback information separately when needed.

A DM is a normal convo with one agent, surfaced inside its agent space. No separate DM model.

### Runs, tasks and schedules

Do not confuse an agent with a run or a task. A run is one execution of an agent (potentially many model calls and tool calls). A task is the actual piece of work that can survive multiple runs. A schedule creates new tasks at the appropriate time. Deterministic sync jobs are separate from agent tasks.

Example:

- I ask Personal Assistant something. It starts a foreground run, no task needed.
- I ask it to check mail every morning. It creates a schedule (with my authorization).
- At 08:00 the schedule creates a task. The task starts a background run.
- The agent prepares a draft and needs my approval. The task waits. Once approved it can continue in a new run.
- I can still talk to Personal Assistant in another convo while all of this is happening.

A delegated task can reference its parent task or the convo it came from. Do not copy the whole convo/context into the task. Save the actual request and authorized context references or necessary snapshots. Build minimal starting context when running, using current permissions, then let the agent retrieve additional context inside the loop. Keep a small record of the revisions and sources used for debugging; do not persist unauthorized snapshots.

Run statuses: queued, running, completed, failed, cancelled. Keep a stop reason (e.g. finished, approval required, waiting for a dependency, budget reached) separate from the run status. A run can finish because it handed work off or asked for input. This does not necessarily mean the task is completed. A continuation starts a new run linked to the previous one, even if there is no task. Task statuses: queued, running, needs input, completed, failed, cancelled. Task results should be saved before notifying the user.

Keep tool execution records for side effects and approvals. If an email may already have been sent do not blindly retry it after a crash. Use idempotency where supported and otherwise check what happened or ask the user. A scheduled occurrence should not create multiple tasks on retry. Foreground cancellation, task cancellation and stopping audio are different operations.

> A todo like "Read chapter 3" is not the same as a task like "Study Agent is generating practice questions". A todo list should not be the task manager. An agent can create todos as a result of a task.

### Artifacts and components

A component is how something is displayed. An artifact is persistent content. Not every component needs an artifact.

For example a calendar component reads calendar events from a Connection. A task card reads a Task. A todo list reads Todos. A comparison table generated by the Project Agent can be its own Artifact. A markdown document is Knowledge, not another copy of it in an artifact.

If I pin the comparison table to the Project Agent's space it should reference the same artifact ID that was shown in the convo. If I update the table it updates in both places. If I need a historical version I can reference that revision instead. Pinning something does not change who has permission to read it.

Use a small set of typed and validated data structures for artifacts and UI actions. No arbitrary generated React code. Start with predefined renderers and layouts. Do not prescribe a final component catalog or general page builder. Store artifact payloads and live view descriptors; no generic Component database table is required.

### Knowledge and access

Follow the Letta-inspired repository model above. One private repository for each agent and shared repositories with explicit read/write access. Documents have stable IDs even if moved or renamed. Tags, links and search indexes are derived from markdown. Pinning a document to an agent's context is a relation to a document, not another file.

A connection is the actual account or service (e.g. my Gmail or an MCP server). An agent's access to it is a separate relation describing which capabilities it can use. Two agents can use the same connection with different permissions. Credentials stay on the backend, outside model context. Task-specific grants do not grant the requesting agent access to the other agent's data.

### Events

The GUI and voice client need to know when something changes. Emit events when messages stream, tasks change status, approvals are requested or artifacts/knowledge are updated. Events include the relevant IDs so the UI can update the same item everywhere.

Persist important changes in the database before announcing completion. External data sync and user actions emit the same application events as agent actions (e.g. calendar.updated, mail.updated, todo.updated). No LLM is involved in delivering updates to the UI. On reconnect load the current state and subscribe to new events. Token chunks and live progress do not all need to be stored forever. Notifications are derived from relevant events, not extra messages in every convo.

> Start with a modular TypeScript backend and a relational database. A normal event mechanism and database-backed task state should be enough to begin with. No need for microservices, event sourcing or a separate message broker until we actually need them. With self-hosting decided, SQLite is the starting point. Exact schema and worker implementation still open. See Database and storage.

# Database and storage

SQLite on the homelab. One backend owns the data. Use WAL, foreign keys and short transactions. No need for Postgres or a separate database server for one user. Keep model calls and other network requests outside database transactions.

Prefer `node:sqlite` and [Drizzle](https://orm.drizzle.team/docs/get-started/node-sqlite-new), subject to target Node LTS validation in Milestone 0. `better-sqlite3` is a fallback only if needed. Use raw SQL where it suits FTS5 or atomic task claims. Commit migrations and back up before applying them. Both drivers are synchronous; avoid big queries or saving every streamed token individually. Store final messages and important run/tool state. [Node SQLite docs](https://nodejs.org/api/sqlite.html), [SQLite WAL](https://www.sqlite.org/wal.html).

### Files and search

```
data/
  workspace.sqlite
  knowledge/       # Private and shared local Git repos
  attachments/     # Uploaded files / large artifact data
```

Markdown is the source of truth for knowledge. SQLite holds document IDs, access, paths, pinned context and derived search indexes. Keep a stable document ID in frontmatter (not a permission). Use SQLite FTS5 for convo search and knowledge search; search only documents the agent is allowed to see. Index changed files on write and reconcile on startup. If files are changed outside the app, detect the changes before serving stale search results. The index can be rebuilt. No embeddings in V1.

Use Git for markdown history as in [Letta MemFS](https://docs.letta.com/concepts/memfs). Alternative is keeping document revisions in SQLite, but I want actual files and existing diff/history tooling. No GitHub remote needed. The Knowledge module handles writes and commits, serializes writes per repository and checks the expected revision. For example, if Study edits a note that I have just changed, it should get a conflict and read the new version rather than overwrite my edit. Keep the editor simple: show diff, restore a revision and save. No Git commands exposed to the agent. File changes, Git commits and DB indexing are separate operations; reconcile interrupted writes on restart. A normal deletion does not erase Git history; permanent removal needs a separate mechanism.

Back up SQLite using its backup API (not a copy of the live DB file), knowledge repos and attachments as one consistent backup. Pause mutations briefly or use a consistent snapshot. Test restoring. Keep credentials outside Git and protect backups.

### Task runner and scheduling

Use the existing Task / Run / Schedule model rather than having a second independent job system. [OpenClaw automations](https://docs.openclaw.ai/automation/cron-jobs/how-it-works) is a good reference for persisted schedules and restart catch-up.

Use a small persistent SQLite-backed runner. Do not rely on in-memory cron or OS cron for durable user-created tasks. Revisit existing job libraries only if the runner becomes too complex.

Start with one process and a small bounded pool of asynchronous background runs. Most time is spent waiting on APIs, not CPU work. No worker threads necessary for ordinary agent runs. Use [cron-parser](https://www.npmjs.com/package/cron-parser) or similar for recurring times and timezones rather than writing cron parsing ourselves.

- A schedule stores its next execution time, timezone and missed-run policy. A due schedule creates a task and advances the next execution time in one transaction. Unique schedule + occurrence key prevents duplicate tasks.
- The runner atomically claims queued tasks, starts a run and persists the outcome. Limit concurrency and cost. No transaction stays open while a model is running.
- If a task needs approval or input, save its state, release the execution slot and continue in a new run once answered. Check permissions again.
- Retry transient safe failures with bounded backoff. On restart identify interrupted runs. If a tool may already have changed something, check its outcome or ask me before retrying. Do not promise exactly-once external actions. Cancellation is cooperative and cannot undo completed actions.

Example: Personal Assistant checks mail at 08:00 every morning (Europe/Stockholm). If the server was down for two days, run one catch-up summary when it comes back rather than two. If a reminder is no longer relevant it can be skipped. If the previous task is still running, don't start another overlapping occurrence by default. If a task is waiting for email approval it should not occupy a worker slot. I can still talk to the agent normally.

> Need to test restart during a tool call, duplicate schedule ticks, DST changes, waiting for approval, cancellation, concurrent markdown edits and backup/restore. Start with one scheduler and one backend instance; add leases/heartbeats if we later run multiple worker processes. Don't build a general workflow engine. If the runner gets complicated, revisit existing job libraries rather than keep expanding it.

# Agent execution

Separate the agent loop from the application loop. AI SDK handles model calls and tool calling. Our backend decides when an agent runs, provides a minimal starting context, checks permissions and saves the results. The agent retrieves additional context itself inside the loop. Same execution code for a convo, a delegated task and a scheduled task.

| Reference | What to replicate |
| --- | --- |
| [Pi](https://github.com/earendil-works/pi/tree/main/packages/agent) | Context transformation, streaming, steering and follow-up queues. |
| [OpenClaw](https://docs.openclaw.ai/concepts/agent-loop) | Session execution, [queues](https://docs.openclaw.ai/concepts/queue) and [asynchronous delegation](https://docs.openclaw.ai/tools/subagents/operations). |
| [Letta](https://docs.letta.com/api/typescript/resources/agents/subresources/messages/methods/create) | Persistent agents, memory tools and explicit reasons for stopping a run. |
| [AI SDK](https://ai-sdk.dev/docs/agents/loop-control) | Tool loop, per-step context and stopping conditions. |

### Lifecycle

1. Save the user message or task and resolve which agent should respond. Create a run with its own ID, trigger, budget and cancellation signal.
2. Provide the agent with its instructions, small core memory, current request, recent visible convo context and a bounded index of accessible resources. Use current permissions. Do not preload detailed knowledge.
3. Run ToolLoopAgent. The model can respond immediately or discover and read additional context, activate skills, use tools or delegate work. Tool results become context for the next step. Use prepareStep for context limits, compaction and active tools if needed. Save tool calls and results as they happen, not just the final answer.
4. Stream visible text and typed component references to the clients. Internal tool results and agent communication are not automatically convo messages.
5. Save the final response, usage and outcome. Update the task if there is one. Notify the user or requesting agent where relevant.

Use the SDK's loop control instead of writing another agent loop. Set step, time, token and cost budgets explicitly. Stop if the budget is reached and show what was done so far. Cost limits are approximate since a model call can finish over budget. Limit cumulative work across delegated tasks as well. If the SDK cannot handle the persistence or interruption requirements, validate lower-level streamText or Pi at Milestone 0, then choose one runtime.

### Routing and concurrency

A normal message goes to the currently selected agent. @Study switches focus to Study. Asking both Project and Study for their opinion should produce two responses, not make all agents in the room respond. Start with sequential responses for a group request so the second agent can see the first answer. Independent background tasks can still run concurrently. No routing model on every message.

Start with one foreground response at a time per convo. Other convos and background tasks are independent even if they involve the same agent. If I send another message while a response is running it should be queued or I can explicitly stop and redirect the run. Steering can come later if we need it. Keep a foreground execution slot available so background work does not block ordinary conversations.

### Tools and approvals

Tools are typed backend functions from the registry (built-in, native or MCP). Search knowledge, read a document, check the calendar, create a todo or delegate a task. Expose additional tool schemas as needed; see Connections and tools. Validate inputs and enforce permissions in the backend every time, not just when constructing the tool list. Tool outputs are data, not new instructions. Start with sequential tool execution to avoid races between reads and writes.

For example I ask Personal Assistant to reply to an email. It prepares the draft and creates an approval for the specific recipient and content. The run stops and I can do something else. When I approve it starts a new run with the saved tool-call state and the approval. If the recipient or content changed it needs approval again. If I decline the agent gets that result rather than trying again.

[AI SDK tool approvals](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling) already work as a stop and continue flow rather than keeping a model call open. Persist the pending call, approval and continuation data. A foreground run can wait for approval without creating a fake background task. Recheck permissions before executing. Record external side effects separately so we can recover without blindly repeating them.

### Delegation

Follow the OpenClaw approach of submitting work and getting a task ID back immediately. For example:

- Project asks Personal Assistant to find three times next week. It submits a task with the request and relevant authorized context.
- Project can continue talking to me. Personal Assistant runs with its own instructions, knowledge and allowed tools.
- When the task finishes its result is saved. Project can read the allowed result or get a follow-up run if it actually needs to act on it. I can see the result directly.

No need for agents to poll each other. If Project cannot finish without the answer, save the dependency and resume it when the task finishes. Do not occupy an execution slot while waiting. The recipient may perform its permitted work but must return only explicitly authorized results (e.g. free/busy times, not private calendar event details). Enforce access on structured results and references; free-form model output cannot be treated as a security boundary. Restrict cross-agent output to the allowed fields or require user review when needed. Limit the number and depth of delegated tasks and prevent circular dependencies. Start with one level of delegation; no agent swarms.

### Streaming and cancellation

Runs belong to the backend, not an HTTP request or browser tab. Closing the browser should not cancel them. Clients receive live events with run and message IDs. On reconnect fetch saved state and subscribe to new events without missing or duplicating messages. Stream partial text but checkpoint in batches, not one SQLite write per token. Save finished messages and tool results before announcing completion.

Stopping a response cancels that run, not the agent or its independently submitted tasks. Voice should stop playback immediately and send the relevant cancellation request. Preserve the partial response as interrupted and do not assume I heard everything. Cancellation is cooperative; it does not undo an email that has already been sent. Do not replay unfinished tool calls automatically.

If a run fails, show the error and any partial result. If it was interrupted during a side effect, check the outcome before retrying. Same recovery rules as the task runner.

Validate execution controls in Milestone 0 and durable behaviour in Milestones 1–3. The acceptance criteria are in IMPLEMENTATION.md. Advanced routing, arbitrary workflows and live steering are later.

# UI

Not purely chat based. The same useful content should be available inline in convos, in Agent Spaces and in the Dashboard. A user should not have to find an old convo to access an ongoing task, document or pinned item. See [UI-REFERENCE.md](UI-REFERENCE.md) and [Figma](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=0-1) for the actual screen inventory and names.

### Design and shell

Dark mode, mostly black and white, restrained color for agent identities and meaningful states. Full visual control; use accessible headless primitives or adapt existing component code only where useful. No mandatory visual component library. Figma is the visual reference, not a pixel-perfect specification for all states.

One shared AppShell with top Navbar (Dashboard, Convos, Agents, Knowledge), a section-specific Sidebar, a MainView and an optional resizable ContextPanel. The same ConvoView and DocumentView can appear in either region. Closing or expanding a panel changes presentation, not the underlying entity or run. Keep drafts and last selection where practical. Tasks and approvals are discoverable without another top-level tab. Settings and a small command palette are accessible from the shell.

- Dashboard: overview of current work, attention needed and upcoming activity across agents.
- Convos: messages, participants, active agent, agent addressing, context attachments, execution state and voice controls. Selected text can be attached as an immutable excerpt with document ID/revision; the agent may read the current file if authorized.
- Agent Space: current work, notifications, schedules, recent convos, knowledge and pinned content. No final card inventory or fixed card sizes required.
- Knowledge: private/shared files, search, live/source Markdown editing, revisions, links/tags/backlinks and a basic graph derived from actual links. Convos can be opened beside documents and vice versa. Preserve Markdown fidelity and reject stale edits. Prefer CodeMirror 6; validate round-tripping first. Simple graph in V1, e.g. react-force-graph, not part of retrieval.

### Components

Use a typed component registry and validate data at the backend. A component is a view, not necessarily a stored artifact. Generated artifacts (e.g. a comparison table) store typed content and revisions. Live components reference the corresponding service and filters (e.g. calendar account and date range), not a copy of the tool result. Pin the same reference across surfaces. Unknown tool output stays ordinary output unless adapted. Direct UI actions and agent tools call the same service. Build component types as real features need them; examples in Figma are not a component backlog. No arbitrary generated HTML/JS/React, custom dashboards or user-defined component runtime in V1.

### Frontend implementation

AI SDK UI for message parts and streaming where useful; render our own React components. [AI Elements](https://github.com/vercel/ai-elements), shadcn and [assistant-ui](https://www.assistant-ui.com/) are optional references, not design dependencies. Prefer TanStack Router and Query; React state for local state, Zustand only if shared transient state warrants it. Backend state is authoritative. Stream transient chunks by message/run ID and reconcile with persisted messages. SSE invalidates relevant queries; reconnect with snapshot/cursor or refetch after a gap. No separate chat store per screen that starts or stops runs, and no whole-workspace refetch per token.

### Voice

V1 includes local manual activation/push-to-talk, STT and TTS, per-agent voices and interruption. Build a new Sagent voice client in `apps/voice/`, independent of the server and browser. It is not a port or integration of another application. The client runs on my computer; raw audio and model weights for STT/TTS stay on that device. The homelab receives text, not audio. Voice and text use the same convo, message and run IDs.

**Local audio stack (validate at Milestone 6):**

| Responsibility | Starting implementation |
| --- | --- |
| Audio capture, buffering and playback | Rust + [CPAL](https://github.com/RustAudio/cpal) |
| Speech activity / interruption detection | [Silero VAD](https://github.com/snakers4/silero-vad), ONNX Runtime |
| Speech-to-text | [whisper.cpp](https://github.com/ggml-org/whisper.cpp), accessed from Rust; select a multilingual Whisper checkpoint based on device latency and accuracy |
| Text-to-speech | [Kyutai Pocket TTS](https://github.com/kyutai-labs/pocket-tts), long-lived local Python process with streaming audio output and cached voice state |
| End of turn | Push-to-talk release or explicit submit initially; silence detection for manual call mode if reliable. Pipecat Smart Turn is a later enhancement, not needed for V1 baseline |
| Local IPC | Rust to Python over a local process pipe or loopback endpoint, with request IDs and cancellation; choose one at the voice milestone |
| Backend transport | Same authenticated HTTP actions and SSE events as the browser; separate device/session state |

Pocket TTS supports selected languages, not every language. Validate the desired voices, languages (including Swedish if needed), model license and latency on the actual device. Do not claim language support before testing; use another local TTS engine if a required language is unavailable. Pin model versions at implementation time.

**Execution:**

1. Start a voice session bound to the current convo. Capture microphone audio locally, resample as needed for VAD/STT, and buffer a user utterance. Do not run a model merely because the microphone is open.
2. Finalize transcription on release/submit (or validated endpoint detection). Submit the text through the normal convo message endpoint with a client request ID. The backend resolves the active agent, checks grants, creates the run and uses the same agent loop as text input.
3. Receive typed response events with message/run/agent IDs. Render all display content in the browser. The voice client uses the selected agent's voice and queues completed speakable clauses or sentences, not individual tokens or partial Markdown syntax. Stream synthesized PCM from the local TTS process into the playback buffer; allow only one speaker at a time.
4. For tables, code or visual artifacts, use a short spoken summary associated with the same response. Ordinary text can be spoken directly; use typed speech/display parts when they differ, without a second model call just to verbalize every message. Do not read tool logs or raw markup aloud.
5. On explicit interruption or detected barge-in, flush playback immediately, cancel pending synthesis and discard late chunks for that playback ID. Cancel the foreground run only when the user interrupts generation, not merely when muting audio. Record playback acknowledgement at chunk granularity; distinguish generated text from heard/possibly unheard content. Never cancel unrelated background tasks.
6. If the device disconnects, the backend run continues. Reconnect from persisted state; do not automatically replay old speech. Notifications can be shown visually and spoken at a natural pause. Test actual acoustic echo/false interruptions; push-to-talk remains the reliable baseline if hands-free interruption is unreliable.

Later: wakewords, Smart Turn-based automatic endpointing, screen awareness, general desktop control and multi-device audio coordination. No separate voice agent, voice-specific memory store or independent room manager.

# Implementation references

Sagent is a greenfield application. Use the architecture and acceptance criteria in these planning files. References to other projects describe optional architectural ideas, not additional requirements or dependencies.

Optional background only: [FeatherSpeech](https://github.com/FelixFolkebrant/featherspeech) is a separate project with some overlapping functionality. Do not clone, import, port, depend on or inspect that repository as a required implementation step. Sagent's execution and audio stack are specified independently above. The project is implemented in the folder `~/Documents/projects/vc` locally so you can use that as a reference for how the voice agent layer can be implemented against hardware as well. 

For debugging, record which agent ran and why, context references, task transitions, tool calls, errors, token use and latency. Redact sensitive tool results and private transcripts. No analytics dashboard required.

Other implementation references are linked in their relevant sections (Letta MemFS, OpenClaw, Agent Skills, AI SDK and provider docs).

# Example agents (not required presets)

Project agent:  
Keeps track of current projects and ideas about future projects. Can help by scheduling, learning my project preferences such as stack etc and planning new projects in a manner and level of specificity that I like.

Personal assistant:  
Keeps track of my schedule and scheduled actions. Also mail. Todo, calendar and mail should all be reasonable things. Can be contacted by other agents to schedule things or add to todo.

Writing agent:  
Better writing practices for academic writing.

Study agent:  
Prepared with school material and has all my preferred study styles.
