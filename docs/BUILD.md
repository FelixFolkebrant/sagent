# Implementation record

The first pass followed the runtime spike, persistent workspace, knowledge, tasks, component system, integrations, and local voice in that order. The demo uses its own database and synthetic data. Live workspaces start empty.

## Runtime decisions

- AI SDK Core `ToolLoopAgent` 7.1.5 and the OpenRouter AI SDK provider 3.1.0 form the single production model runtime. Workspace-owned messages and runs are persisted in SQLite and sent over typed SSE. The spike exercised progressive tool discovery, schema validation, independent cancellation, usage accounting, and AI SDK UI approval parts. Fixture requests consumed 33 input and 15 output tokens across three tool-loop steps. Provider cost and latency need a live-model run. [ToolLoopAgent](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent) · [OpenRouter](https://openrouter.ai/docs/quickstart)
- Node 24.24.0 provided SQLite 3.54.1 and FTS5 on the development machine. The stable Drizzle release at implementation time did not include its `node:sqlite` adapter. This implementation uses native `node:sqlite` with checked-in migrations and parameterized SQL. [Node SQLite API](https://nodejs.org/api/sqlite.html) · [Drizzle Node SQLite adapter](https://orm.drizzle.team/docs/get-started/node-sqlite-new)
- Approvals persist the exact account and arguments, recheck current grants, and continue the agent in a fresh run. The runner restores queued work after a restart and preserves partial replies from interrupted runs. Uncertain external writes wait for review. Calendar creation supplies a stable event identifier. Gmail creates a stable Message-ID for review and avoids automatic replay. [Gmail messages](https://developers.google.com/workspace/gmail/api/guides/sending)
- Delegated agent work uses structured calendar availability. The recipient must be explicitly permitted to share it. The requester can see intervals and status. User-created background tasks support arbitrary authorized requests, saved results, dependencies, and cancellation. The first release uses one shared knowledge repository alongside private repositories, and one Google account for Calendar and Gmail.
- The seven desktop frames supplied the shell, typography, spacing, and original SVG artwork. The user-editable fields show actual model and voice values. Counts and activity come from the workspace. Dashboard, Settings, mobile layouts, and task, approval, and live-data views extend the same styles. [Sagent Figma](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=0-1)
- Voice runs as a manual local terminal client. It uses CPAL, Silero ONNX, whisper.cpp, and a persistent Pocket TTS worker. The English Pocket TTS configuration pins the pretrained checkpoint through its upstream package. Audio interruption uses a playback generation counter separate from the server's cancellation signal. [whisper.cpp models](https://huggingface.co/ggerganov/whisper.cpp) · [Pocket TTS](https://github.com/kyutai-labs/pocket-tts)

## Verified locally

- The production build and TypeScript checks passed. Four browser scenarios passed against the built app, covering the Figma shell and excerpt selection, reload and cancellation during streaming, agent form states, idle todos, and edits through pinned table references.
- Fourteen Node tests passed on Node 24, including queued-turn recovery, scoped knowledge and attachments, Markdown revision restoration, approval recovery, DST catch-up, mocked Google sync and write recovery, and a real local MCP protocol exchange. The offline restore test reopened SQLite, Git history, and the original attachment bytes.
- Both Rust unit tests passed. A separate local fixture synthesized English speech with Pocket TTS Alba, detected it with Silero ONNX, and transcribed it with the multilingual whisper.cpp tiny checkpoint. The first cold Pocket TTS fixture produced 24 kHz PCM in about 13 seconds, including model initialization and public weight retrieval. The queued code and table rendering paths use typed message references.
- The seven desktop states were rendered at 1440 × 880 for comparison with Figma. The application preserves the layout at that size and uses responsive sidebars and panels at smaller widths. The production bundler reports a JavaScript chunk above its default size threshold.

## Checks that require the target environment

Run a live-model turn with each intended OpenRouter model. Connect Google test accounts and verify consent, OAuth expiry, a calendar change made outside Sagent, and an approved draft or calendar write. The integration tests use mock Google endpoints. They exercise expired cursors, refresh, independent sync, grant revocation, and uncertain-write recovery.

Install the service on the private Ubuntu host and run the daily acceptance flows in the implementation plan. The checked-in systemd unit and local backup/restore test establish the deployment path. Verify HTTPS, VPN access, and scheduled execution with the client computer offline on that host.

Run the voice client with the intended microphone and speaker. Validate live device latency, interruption, and language quality there. The voice fixture uses synthesized English audio.
