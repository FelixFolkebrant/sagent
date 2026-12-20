# Sagent — V1 and implementation plan

The goal is a complete personal agent workspace, not a minimal chatbot. Build the first useful version of each important system now. Add more advanced behaviour on top of those systems later. Keep the implementation simple enough to change based on actual use.

References: [agent-idea.md](agent-idea.md) for product behaviour and architecture; [UI-REFERENCE.md](UI-REFERENCE.md) for interaction defaults and names; [Sagent in Figma](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=0-1) for visual direction.

## Start here

The first implementation pass followed Milestones 0–6 in order. The repository includes a runnable demo and the code paths for a private live workspace. See [the implementation record](BUILD.md) for acceptance results, provisional choices, and the checks that need live credentials and hardware. The milestones below define the acceptance targets and the boundaries for deferred features.

## V1 scope

| Area | Build in V1 | Later |
| --- | --- | --- |
| Agents | Create/edit/disable; individual identity, instructions, model, voice, private/shared knowledge, skills, grants and budgets | Agent creation by agents, autonomous identity changes, more elaborate roles |
| Convos | DMs and groups using one convo model; active agent, @mentions, guest responses, sequential group responses, attachments, search, settle/snooze, queued follow-ups, cancel | Autonomous routing, parallel group debate, mid-run steering |
| Knowledge | Real Markdown, private/shared repos, agent-driven file discovery, FTS5, core indexes, revision history, basic source/live-preview editor, links/tags/backlinks, simple graph | Embeddings, semantic/hybrid ranking, automated dreaming and advanced graph analysis |
| Skills | Agent Skills folders; Markdown skills created/refined by agents; progressive loading, archive/restore | Executable skill scripts, marketplace, autonomous installation |
| Tasks | Durable task/run lifecycle, one-level delegation, task dependencies, independent cancellation, approvals, visible results, bounded retries | Multi-level delegation, agent swarms, complex workflows and live steering |
| Proactivity | One-off and recurring schedules, suggested routines, notification inbox, explicit enable/pause, deterministic sync and application events | Agent subscriptions to external events, autonomous responsibilities, periodic reflection/dreaming |
| UI | Dashboard, Agent Spaces, Convos, Knowledge, settings, contextual reversible panels, basic command palette; custom rendering | User/agent-designed dashboards, window management, arbitrary generated UI |
| Components | Typed renderers for the actual V1 flows: task/approval, todo, live calendar/mail, reminder, generated table and document/attachment reference. Simple chart if useful. Pin live views and artifacts. No fixed catalog. | Specialist visualizations, Kanban unless needed, arbitrary custom component runtime |
| Connections | Native Gmail and Google Calendar, read and selected writes with approval; basic web research via API or trusted MCP; trusted MCP tool discovery and execution | More native providers, generalized sync adapter framework, event subscriptions, MCP Apps renderer |
| Voice | New independent local STT/TTS client, same convo, selected voices, push-to-talk/manual activation, speech/display output and interruptions | Wakeword, screen awareness, arbitrary local tools, multi-device audio coordination |
| Deployment | One authenticated private Ubuntu backend, SQLite, backups, logs, budgets, stable API/events, browser and voice client | Multi-user cloud, remote workers, offline sync, mobile-native client |

### Product acceptance flows

1. Project helps refine an idea, creates a Markdown document, learns preferences, reuses a skill in another convo, and creates a comparison table that I can pin and edit later.
2. Personal Assistant reads my calendar and mail, drafts a reply or proposes an event and asks me to approve the exact external action. A calendar change made outside Sagent updates every live calendar view with all agents idle.
3. Project delegates availability research to Assistant, keeps talking, and receives a result without leaking mail/calendar details that Project is not entitled to see. The task survives closing the browser.
4. A scheduled morning email summary runs with my laptop off. It appears in the dashboard and Assistant space, without needing a convo to be open. I can pause it and see why it ran.
5. I can talk to Study, switch to another agent, interrupt speech and continue typing in the same convo. The background work is unaffected.
6. I can disable all agents and still use the Markdown editor, calendar, inbox, todos and saved artifacts normally.

## Foundations that should survive V1

Build these as real module boundaries rather than temporary implementations tied to one screen or agent. Do not build hypothetical features just to prove the boundary.

| Foundation now | Extension later without redesigning the main system |
| --- | --- |
| Own stable Agent/Convo/Message/Run/Task IDs and typed message parts; adapt AI SDK at runtime boundary | Change models or agent loop implementation; add routing and steering |
| Agent-driven context discovery, stable document IDs, revision-aware file API, bounded indexes and permission-filtered FTS5 | Dreaming as a scheduled maintenance task; semantic search as another retrieval method |
| Task triggers with explicit source and durable lifecycle; separate schedule occurrence from run; dependency/result delivery | Event-triggered jobs and reflection use the same task entry point |
| Shared service APIs for UI actions and agent tools; provider IDs, persisted sync cursors and normalized service records | More native providers; push-based sync replacing incremental polling |
| One tool registry with namespaced IDs, discovery metadata, validated input, execution-time authorization and approval | Trusted MCP servers, native tools and device capabilities without changing room execution |
| Typed/versioned artifact payloads and references to live service data; registry of React renderers | New components without altering old messages or duplicating data; possible sandboxed generated UI later |
| Persist state before events; entity IDs, revisions and reconnect snapshots; transient stream chunks separate from durable state | More clients and event-triggered tasks; add a broker only if multiple processes need it |
| Backend API independent of browser, local device availability and audio playback | Voice improvements, additional device clients, move backend to VPS |

Keep the simple implementation: one Node process, SQLite, local Git repos and HTTP/SSE (subject to spike). No general plugin framework, event sourcing, Redis, distributed workflow engine, interchangeable SQL abstraction or multi-tenant architecture. We can make deliberate migrations later if usage justifies them; do not promise zero re-engineering.

### Specific decisions for deferred features

- **Obsidian vaults (pending).** Sagent does not currently support connecting an existing Obsidian vault. Add support for connecting vaults in place and granting read-only or read/write access per agent.
- Dreaming: allow useful Markdown to accumulate. Ordinary edits are encouraged but deduplication is best-effort, not a gate. Keep a small core/index, lazy retrieval, stable IDs, revision history, explicit source references where useful and archive/deletion semantics. Later a scheduled maintenance task can inspect permitted documents, merge notes and propose or perform reversible cleanup through the same file tools. No fixed file-count quotas or automatic expiry. Context and run budgets still apply.
- Events: normal sync must never require a model. Keep typed domain events distinct from notifications and agent task triggers. When adding event-triggered agents, match explicit rules, persist deduplication keys, and create tasks using the existing authorization/budget checks. No generic event rule editor in V1.
- Graph: derive edges from Markdown links and stable IDs, not a separate graph database. It is a view, not a retrieval prerequisite.
- Components: store generated artifact data once, and live view descriptors separately (data source, account/resource and filters). Pins and inline references do not duplicate data or grant access. A user or agent action goes through the same application service. Unknown MCP output remains normal tool output unless a typed adapter exists.
- Voice: keep display message and spoken content associated with the same run/message, and cancellation of playback separate from cancellation of foreground and background runs.

## Suggested repository structure

A small TypeScript workspace; directories are proposed, not prescribed. Split responsibilities inside a single backend, not separately deployed services. Only introduce shared packages when two consumers actually use them.

```text
sagent/
  AGENTS.md              # coding conventions and constraints
  docs/
    agent-idea.md         # long-term vision
    IMPLEMENTATION.md     # this plan and acceptance criteria
    UI-REFERENCE.md       # screen names and behaviour
  apps/
    web/                 # Vite, React, custom components
    server/
      src/
        agents/          # identities, runtime and context
        convos/          # room, routing, messages
        tasks/           # runner, schedules, approvals
        knowledge/       # files, revisions, indexing, skills
        connections/     # provider adapters and sync workers
        tools/           # tool discovery, execution and grants
        workspace/       # todos, artifacts, pins, notifications
        api/             # HTTP, events, auth
        db/              # schema, migrations
    voice/               # new Rust audio client + local Python TTS
  packages/
    contracts/           # shared API, events, message/component schemas
  tests/                 # cross-module/integration scenarios
```

Keep live data, credentials, backups and generated files outside the source repository. Use a configured data directory on the homelab. Keep package scripts for dev, build, migrate, test and deploy. No need to decide all filenames before writing code.

## Implementation milestones

Each milestone should be usable and have a small end-to-end demonstration. The order is dependency-driven, not a commitment to finish all backend code before any UI. UI can be designed and developed with fixtures alongside the backend, then connected to real services. Do not treat fixtures as completed integrations.

### 0. Harness spike and development setup

- Test AI SDK Core with OpenRouter and the actual models intended for use. Compare Pi only if the SDK fails an important requirement. Validate UI SDK message parts without adopting its chat store as application state.
- Minimal real runs with two agents, a fake tool, progressive file retrieval, tool discovery, structured output, async delegation, interruption, approval stop/resume and concurrent runs. Measure token use and latency. Test run continuation across process restart with persisted state.
- Confirm Node LTS, SQLite driver, FTS5, migration and HTTP/SSE behaviour on target Ubuntu. Commit a short decision record with evidence and any limitations.

Exit: choose one runtime only after demonstrating critical controls or recording a blocker and a validated alternative. Produce a small runnable spike, reproducible tests and a short decision record. No production feature completeness, full Figma implementation, OAuth, voice stack or durable application schema required in this milestone. Throw away spike-specific state if needed, not the design principles.

### 1. Workspace and real convos

- Authenticated server, database migrations, agent creation/settings, agent registry, convo participants/focus, messages/runs, typed event transport, budgets and basic logs.
- Custom React shell following Figma direction: top-level navigation, contextual sidebars, convo view, agent selection. Stream messages and preserve interrupted output. Search history, add participants, guest replies and sequential multi-agent turns. Settle/snooze independently of task execution; initial rule: attention-required results remain visible, ordinary notifications can wait while snoozed.
- Attachments as server-owned resources with controlled read access; initial types/size limits and explicit unsupported-type behaviour. No arbitrary filesystem access.

Exit: create two agents with different behaviour, switch focus, ask both, close/reopen the browser during a reply, cancel one run, and verify persisted history and correct sender. Reconnect does not duplicate messages. A general question needs no unnecessary retrieval.

### 2. Knowledge and reusable skills

- Private/shared local Git repos, stable IDs, FTS5, authorized list/search/read/write, revision checking and startup reconciliation. Bounded core context/resource index, on-demand retrieval and token-aware compaction with original history retained.
- Markdown editor, file tree, links, tags, backlinks, revision view/restore, simple graph based on actual links. Convo/document panel works with the same document ID; stale edits are rejected, not silently overwritten.
- Agent Skills discovery, loading and autonomous Markdown creation/refinement. Search-first is guidance, not a mandatory creation gate. No executable skill scripts. Treat external content as data, not core instructions.

Exit: learn a preference, find a deeply nested project note, reuse and refine a skill in another convo, edit/restore a document, verify private retrieval and attachment isolation, and prove that an unauthorized agent cannot read the document through search or direct ID. Test concurrent editor/agent writes and rebuild search from files.

### 3. Background work, schedules and approvals

- Persistent Task/Run/Schedule/Approval records and bounded runner. Async one-level delegation, waiting dependencies release execution slots, notifications and result references. Foreground capacity reserved.
- One-off/recurring schedules with timezone, occurrence keys, pause/disable, nonoverlap and explicit missed-run policy. Scheduled work uses current grants and budgets.
- Approval binds exact action/arguments/account, survives restart, is single-use, and is rechecked before action. Fake external side effects first. Distinguish cancellation from rollback; interrupted uncertain writes must be reconciled or reviewed before retry.

Exit: Project delegates to Assistant while still chatting; a task survives client disconnect; waiting does not block unrelated work; restart during approval and verify the approval is consumed once locally; revoke permission after approval and verify execution is denied. Test repeated scheduler ticks, DST, catch-up, cancellation and uncertain writes.

### 4. Persistent workspace and component system

- Artifact storage and revisions, pins, typed renderers and live view descriptors. Dashboard, Agent Spaces, contextual panels and activity/approval inbox. User-facing todos and one-off reminders are application records, not fake agent tasks.
- Implement components as needed for the real flows: task/approval, todo, reminder, generated table, doc/attachment preview; a simple chart if useful. Do not implement an exhaustive component catalog. Calendar/mail views initially backed by fixtures until real sync is connected. Command palette for a few real actions. All components styled to the design, not to an SDK.

Exit: agent generates a table, user pins it, edits it in an expanded panel and sees the same content in all views. Complete a todo with all agents idle. Open a document from a convo and a convo from a document. Verify access checks and revision handling for pinned items.

### 5. Real connections and live data

- Implement shared Calendar service first with OAuth, selected calendars, incremental sync, persisted cursors, stale-state UI and normal application events. Then Gmail with bounded initial sync, incremental history, selected mail metadata/body retrieval, inbox and draft/reply. Keep provider the authority for external records and local cache for views; store only data needed, expose sync status, handle token expiry, full resync and disconnection.
- Both UI and agent tools call the same service. Calendar create/update and Gmail draft/send use scoped grants and approval for external writes by default. Destructive operations can remain disabled. Test accounts before real data. Handle sync/write races, stable provider IDs, retries and uncertain provider outcomes. Prevent duplicate external actions where the provider supports idempotency; otherwise reconcile uncertain outcomes or require review, never blindly retry.
- Incremental polling first, optional Pub/Sub/webhook delivery later; no public inbound endpoint needed for baseline. Sync jobs are not agent tasks. Add basic web research and a trusted MCP server adapter (discovery, schema validation, timeouts, permission enforcement and cleanup). Unknown MCP actions denied until classified. No arbitrary server installation or host access.

Exit: external calendar/email changes arrive and refresh pinned views without any LLM calls; stale sync is indicated; user and agent operations converge to the same data. Run a scheduled mail summary with client closed. Test token expiry/reconnect, full resync, revoked grants, and approval for a real test-account write. Verify no private service details escape via delegation. MCP test call works through the same registry without making MCP the live data source.

### 6. Voice and everyday-use hardening

- Build the independent Sagent voice client in `apps/voice/` using Rust + CPAL for capture/playback, Silero VAD via ONNX, whisper.cpp for STT and a persistent local Python Pocket TTS worker for synthesis. Start with push-to-talk and validate the preferred checkpoint, voice languages, device latency and local IPC. Smart Turn and wakewords are later; no external project code or service required.
- Connect the client to the same authenticated convo HTTP/SSE API. Submit final transcribed text, consume typed response events, synthesize speakable chunks locally with the active agent's voice, and track playback separately from generation. Test interrupting playback and cancelling a foreground run independently; discard stale chunks and keep other tasks running. No raw audio sent to homelab. Handle disconnect and reconnect without replaying speech; distinguish generated from possibly unheard content. See the Voice section in agent-idea.md for execution details.
- Complete Figma layouts with real content and empty/loading/error/stale/interrupted states. Test keyboard interaction, focus, contrast and resizing. Prefer direct application actions over having an agent click UI controls.
- Agent picker preferences and workspace defaults persist in SQLite. The browser plays bundled Pocket TTS previews, and model search reads the public OpenRouter catalog for chat models with tool support.
- Private Ubuntu deployment, service restart, HTTPS/private VPN, credential protection, limits, logs, consistent backups and actual restore test. Ensure sync and scheduler operate with laptop off. Test migrations on a backup before using real accounts. Review logs and redaction, path traversal, tool injection, request authorization and permissions at all access paths.

Exit: use the daily acceptance flows above on the homelab, including browser reconnect, voice interruption, recovery after restart and disabling all agents. No unresolved critical security, data loss or duplicate side-effect problems. Do not consider V1 complete just because all screens exist.

## Verification and coding-agent workflow

- Each milestone gets a narrow task list, tests, and a short decision record if a library or architecture assumption changes. Build tests at the service boundary and a few full flows with fake providers plus actual test accounts. Avoid nondeterministic LLM responses as assertions; test contracts with controlled models/tools and use real models to evaluate behaviour.
- Define API and event contracts as the implementation needs them, validate at boundaries, use committed SQL migrations and version durable message/artifact types where needed. Do not generate the full database schema from the product vision before the spike.
- Give coding agents the specific milestone, relevant sections of agent-idea.md, actual Figma frame links and current code. Keep AGENTS.md short: conventions, module boundaries, run/test commands, security and source-of-truth rules. Use the supplied root AGENTS.md as a starting point; update actual run/test commands once the repository exists.
- Record what is done, what was tested, and what remains. Keep implementation details here or in small decision records, not in the product idea doc unless they change a product/architecture decision.

## Still open / provisional

- AI SDK Core is the default runtime; change it only if Milestone 0 exposes a blocker. Exact package versions, UI library helpers, API schemas and runner internals are validated in the relevant milestones. No benchmarks or prototypes have been run as part of this plan.
- Gmail OAuth scope/consent requirements, provider rate limits, retention windows and MCP server selection need validation before real accounts. No unapproved sending or arbitrary local execution.
- Figma is a visual draft; use UI-REFERENCE.md interaction defaults unless changed. Dashboard, dense group convo and active voice examples can be designed just before their milestones. Basic graph, voice, Gmail and Calendar are deliberately part of the broader V1, not blockers to starting Milestone 0. If needed, defer cosmetic polish before removing a core architecture validation.
