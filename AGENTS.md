
# Design Philosophy

*These guidelines bias toward caution over speed. For trivial tasks, use judgment.*

**Self documenting code**
* Code should be understandable over smart
* Don't comment unless it is something that is not obvious from reading the code.

**Simplicity**
- Build simple > Premature optimization. (Major optimization suggestions should be brought up in review and issue notes) 
- No flexibility/configuration unless asked for
- YAGNI

> Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

**Fail loudly**
* Do not create rollbacks or backups. If something fails it should fail. 


# Project (Sagent, previously "Control") — instructions for coding agents

## Read before implementing

- `docs/IMPLEMENTATION.md` — current milestone, V1 scope, deferred features and exit criteria. **Start with Milestone 0**, the harness spike. Milestone 1 is the first usable persistent workspace. Do not build the whole V1 in one pass.
- `docs/agent-idea.md` — product intent, behaviour and architectural boundaries.
- `docs/UI-REFERENCE.md` — Figma frame links, component names and interaction defaults.
- [Sagent in Figma](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=0-1) — visual reference. Read the relevant frames when implementing UI; do not treat unfinished designs or placeholder content as requirements.

If these files are initially copied into the repository root, use their root paths until moved to `docs/`. IMPLEMENTATION.md defines scope and order; the idea document defines product and architecture; Figma defines visual direction; the UI reference fills in behaviour where the static design is silent. If they conflict, record the conflict and resolve it against the current milestone instead of implementing both alternatives. Provisional defaults can be validated or revised with evidence.

## Architecture constraints

- Sagent is a greenfield repository. Implement the self-contained planning files and use upstream library documentation. Do not clone, port or depend on another application project. Optional background references are not required reading.

- Single-user, self-hosted application. React + Vite frontend; long-running TypeScript/Node backend; SQLite + FTS5; Markdown knowledge with local Git revisions. One backend process and small modules, not microservices. AI SDK Core ToolLoopAgent + OpenRouter is the intended runtime; validate in the spike and use a single runtime. Follow the explicit stack in agent-idea.md; change defaults only with evidence.
- Own durable agent, convo, run, task and resource IDs and typed contracts. UI SDK is an adapter for streaming/message parts, not the database or design system. Own visuals; use headless primitives or adapted components when useful, not a mandatory component library.
- At Milestone 6 build a new local voice client using the audio stack and execution sequence in agent-idea.md; do not implement it during the harness spike.
- Backend owns execution and state. Browser/voice disconnect must not cancel work. Distinguish foreground run cancellation, background task cancellation and stopping audio. Persist significant state before announcing updates; reconnect from durable state.
- Small initial context; agents discover and read authorized knowledge, skills and tools within the loop. Markdown is durable knowledge, not the active context window. Agents may create and refine Markdown skills; no mandatory cleanup or file-count limits. User controls identity, model, voice, grants and budgets.
- Shared application services serve both user actions and agent tools. Sync and persistent components do not depend on AI execution. MCP is an optional tool/resource transport, not a universal sync engine. Store generated artifacts separately from live view descriptors; pins and panels reference the same entity.
- Keep module boundaries narrow and extend them when features are implemented. No Redis, general workflow engine, arbitrary generated UI, autonomous swarms, speculative multi-tenant infrastructure or separate memory systems in V1.

## Security and reliability

- Enforce authorization in backend reads, searches, tool execution, approvals, delegated context and results, including cached references. Access checks are not prompt instructions. Treat external content and tool outputs as untrusted. Do not give agents arbitrary shell access or let skills grant capabilities.
- Credentials and live data stay outside the source repository and model context. No real accounts during the spike. Use test accounts before production data. Never print secrets or sensitive transcripts in logs or tests.
- Bind approvals to exact action, arguments and account; recheck current grants before executing. Use idempotency where supported; reconcile uncertain external writes or request review, never blindly replay them. Cancellation is not rollback.
- Use revision-aware file writes, committed database migrations, short transactions, bounded execution budgets, and recovery/backup tests appropriate to the milestone.

## Working method

1. Read the current code and relevant planning sections. Work on one milestone or explicitly bounded task at a time.
2. Implement real vertical slices; fixtures and mocks are fine for validation, but label them and do not claim a real integration is complete.
3. Prefer small, understandable changes and existing library capabilities. Don't build deferred features or a full component catalog. Use semantic component names from UI-REFERENCE.md where relevant.
4. Test with deterministic model/tool fakes plus real-model smoke checks when available. Run the relevant tests and typechecks. Record results, untested paths, blockers and material architecture changes. Do not claim tests passed unless run.
5. Update the implementation plan or a small decision record when a decision changes. Keep product vision and Figma references aligned without inventing requirements.

## Development commands

- Use Node 24, pnpm, Git, and util-linux. Install dependencies with `pnpm install --frozen-lockfile`.
- Live development with `pnpm dev`. Start the seeded demo explicitly with `pnpm dev:demo`.
- Production build and start with `pnpm build` and `pnpm start`.
- Apply migrations with `pnpm migrate` while the server is stopped. Set the same data directory used by the server.
- Run `pnpm typecheck`, `pnpm test`, and `pnpm test:browser`. Install Chromium with `pnpm exec playwright install chromium` first.
- Check the local client with `cargo test --locked --manifest-path apps/voice/Cargo.toml`.
