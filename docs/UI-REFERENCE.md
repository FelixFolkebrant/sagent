# Sagent — UI reference

[Current Figma project](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=0-1). Reviewed seven desktop frames and the Navbar examples. Figma is the visual reference; [agent-idea.md](agent-idea.md) and [IMPLEMENTATION.md](IMPLEMENTATION.md) describe the product and implementation. The interactions below are provisional implementation defaults where the static design does not specify behaviour. They are sufficient to start; change them when actual use or Figma demonstrates a better approach. Scope and timing come from IMPLEMENTATION.md. No requirement to design every component, rename Figma layers now or complete all screens before coding.

## Frame names

| Current frame | Suggested Figma name | Purpose |
| --- | --- | --- |
| [Desktop - 1](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=1-2) | Convos / Default | Full-width convo with conversation list |
| [Desktop - 4](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=11-183) | Convos / Document context | Convo beside a document, selected text attached to composer |
| [Desktop - 2](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=1-142) | Knowledge / Document | Search/navigation sidebar and Markdown editor |
| [Desktop - 3](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=7-104) | Knowledge / Convo context | Primary document, compact related convo on right |
| [Desktop - 5](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=15-252) | Agents / Overview | Agent directory and selected Agent Space |
| [Desktop - 6](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=39-2) | Agents / Create / Connections expanded | New agent form with expanded connection details |
| [Desktop - 7](https://www.figma.com/design/4u339PESBZ0jquWfBeqDmW/Control?node-id=46-139) | Agents / Create / Connections collapsed | Same form, compact connection summary |
| Navbar | Shell / Navbar | Global navigation, active section variants |
| Icons | Foundations / Icons | Icon reference |

## Shared shell

- Navbar: Dashboard, Convos, Agents, Knowledge; settings and profile. Preserve last useful selection per section. Use a single shared shell.
- Sidebar: section-specific navigation, search and creation. Collapsible where useful. Convo sidebar and agent sidebar have their own content; do not make a giant universal sidebar component.
- MainView: primary content. ContextPanel: optional secondary content, e.g. document, convo, task or artifact. Both reuse the same underlying views. Closing a panel does not cancel a run or delete anything. Opening a secondary view in full navigates to the same entity, preserving its draft and references where applicable. Independent scrolling; reasonable minimum widths; resize or collapse when space is limited.
- ViewToolbar: actions for the main entity; PanelHeader: secondary panel title, close/collapse and open in main view. Keep the global Navbar separate.

## Convos

The convos are heavily inspired by the way https://t3.codes/ does chat management. Chats can be active, working, settled or snoozed. That is the main idea that we take from t3 code and t3 code can be viewed for inspiration for how that specific thing works.

Default: left list has recent convos, overlapping participant avatars, timestamp, Snooze and settle/check action, Settled and Working groups. Main area has user bubbles, agent messages and composer with attachment plus and green call button when empty. Proposed behaviour: plus opens a new-convo/agent picker (sidebar) or attachment/reference menu (composer); text changes call button to Send; Enter sends and Shift+Enter adds a line; voice uses the current convo. Show active agent in composer/header, names beside replies when multiple agents are involved; @mention changes focus explicitly. Participant avatars identify membership, not active speaker.

Settle hides from active list, not deletes; reopen via Settled, search or new user message. Snooze until chosen time, suppress routine notifications, not work. Working is derived from actual running work and may overlap with settled/snoozed state. Important approvals and failures remain discoverable. Avoid duplicate rows unless there is a clear reason for the Working section to be a shortcut. These lifecycle details are V1 defaults, not confirmed prototype transitions. Do not reopen settled convos merely for ordinary background results; surface approvals/failures separately.

Document context: right pane displays the same Markdown document as Knowledge. Selection highlighted, Selected text chip in composer. Proposed behaviour: selecting text offers attach to convo; chip previews/removes selection; store quoted excerpt plus document ID/revision/range if available, keep quote stable and retrieve latest file on demand. No automatic sending of selected text. Attachment is subject to agent access; check the target agent before injecting the excerpt or resolving the source. It must not bypass private knowledge permissions. Opening/closing the panel does not make a new convo. The calendar convo and project document in the mockup are illustrative, not necessarily related.

## Knowledge

Document: left sidebar has search, folder and graph controls, new item and collapse. Main toolbar has navigation history, breadcrumb, revision-like icon, new-convo-like icon, panel toggle. Editor uses title and live Markdown display. Proposed behaviour: Search shows matching authorized files; folder shows private/shared file tree; graph shows actual links and opens nodes; plus creates note/folder; breadcrumb navigates; back/forward restore document history; history shows revisions, authors and restore. Autosave with revision checks and visible conflict state; no silent overwrites between user and agent. Exact icon actions need confirmation.

Convo context: same editor main, compact related ConvoView on right with title, expand icon and composer. Start/select a convo with a document reference; choose agent if not specified. Link to the actual convo, not a separate embedded chat history. Expand opens same convo in Convos; close leaves it running. Agent reads authorized file on demand. User can continue editing; update rendered document after accepted saves, show conflicts when revisions differ.

## Agents

Overview: left AgentList, selected Project Manager, presence dot on Assistant; bottom Notifications and Scheduled. Main header has avatar/name. Current projects, Status, Recent conversations, Todo and Knowledge cards. Proposed behaviour: recent convos open existing convo (plus starts one with this agent); todos toggle/add via shared service; knowledge file opens same editor, folder/graph icons navigate to scoped Knowledge, plus creates authorized note; current work/status link to task details. Do not equate todos with agent runs. Status should reflect real tasks and waiting reasons. Notification count and scheduled scope need explicit labels; suggested global totals on sidebar, filtered views inside Agent Space. Agent settings/edit reachable from header/menu. Cards are initial examples, not required fixed sizes or a final widget catalog.

Create expanded/collapsed: same AgentForm, new-agent selection in sidebar. Editable identity/name/avatar, instructions, voice/model selectors, Connections with Google Calendar and Gmail, Read/Edit dropdown and remove, Add connection, knowledge folder preview including shared notes. Create validates and persists agent and creates its private folder; Cancel discards form. Use the same form for edit. Core identity/instructions are user-controlled; agents can suggest changes but not overwrite them through ordinary Markdown tools. Existing account grants are distinct from account connection/disconnection. Removing a connection here revokes/drops this agent's grant, not workspace account. Read/Edit is a coarse label; action-level allowed/ask-first/denied enforced by backend. Private folder preview before creation; shared notes access explicit. Model/voice names shown are illustrative. Expanded shows rows, collapsed shows icons and add action; preserve form state. Reuse form for Edit Agent (Save instead of Create), with disable action in appropriate menu.

The agent form voice and model rows open anchored pickers. Voice previews play from a separate button in each voice row. Settings → Voices and Settings → AI models manage availability and the workspace defaults. Model settings can add compatible chat models from the OpenRouter catalog and remove entries from the workspace catalog. Choose another default before removing the default model. Returning from Settings restores the current agent draft. Removing a choice from the pickers preserves assignments on existing agents.

## Naming

Use `Section / View / State` for Figma screen frames, `Category / Component` for reusable components, and simple semantic layer names. Match code names by removing slashes and using PascalCase. Keep `expanded`, `collapsed`, `selected`, `disabled`, `empty`, `loading` as variants/properties rather than separate unrelated components. Avoid `Group 5`, `Rectangle 8`, `Left panel 2`. Avoid names tied to a specific agent or temporary content.

| Category | Suggested component names |
| --- | --- |
| Shell | AppShell, Navbar, NavItem, Sidebar, SidebarHeader, SidebarFooter, MainView, ContextPanel, PanelHeader, ViewToolbar, PanelResizeHandle |
| Convos | ConvoSidebar, ConvoList, ConvoListItem, ConvoGroup, ParticipantAvatars, ConvoView, MessageList, UserMessage, AgentMessage, ConvoComposer, ContextChip, AttachmentMenu, AgentPicker, VoiceButton, SendButton |
| Knowledge | KnowledgeSidebar, KnowledgeModeSwitcher, KnowledgeSearch, FileTree, FileTreeItem, DocumentView, DocumentToolbar, Breadcrumbs, MarkdownEditor, RevisionHistory, KnowledgeGraph |
| Agents | AgentSidebar, AgentListItem, AgentAvatar, AgentStatusIndicator, AgentSpace, AgentHeader, AgentForm, AgentInstructions, VoiceSelector, ModelSelector, ConnectionSection, ConnectionRow, PermissionSelector, KnowledgeAccessTree |
| Workspace | WorkspaceCard, CardHeader, TaskCard, ApprovalCard, TodoList, RecentConvos, KnowledgeList, NotificationList, ScheduleList, ArtifactView, LiveDataView |
| Common | IconButton, Button, SearchInput, Dropdown, Tooltip, EmptyState, StatusIndicator, Dialog |

Do not create all listed components up front. Extract when reused. WorkspaceCard is a visual container; Task/Todo/Artifact are distinct data. A document shown in ContextPanel uses DocumentView, not a separately maintained editor. A compact ConvoView shares messages, composer and state with the full view. Figma screen names can remain descriptive while the actual code is reusable.

## Design work to do only when needed

1. Dashboard (Milestone 4): one realistic populated overview with current work, attention needed, and upcoming items. Do not decide a full card catalog.
2. Multi-agent convo (Milestone 1; task/approval state can be added in Milestone 3): one dense example with explicit active agent, @mention/participant picker, one running task and one approval. Show the difference between stop generation and cancel task. Could be a state of the existing Convo frame.
3. Voice active (Milestone 6): one compact state with listening/speaking, mute/end and active agent. If it persists on navigation, show where. Can wait until voice milestone.

Settings, connection onboarding, empty/error/loading states, schedule creation and revision conflict handling can be designed just before implementing those features. No need for every persistent element, mobile screen or pixel-perfect graph now. Graph is still in V1; it can be implemented with the existing Knowledge shell.

## Defaults to verify during implementation (not blockers)

- Confirm settle/snooze semantics and whether Working is a filter, shortcut or separate group.
- Confirm target agent selection and group membership flow; call button behaviour and global voice session visibility.
- Confirm selected-text attachment trigger, document reference scope and concurrent edits.
- Confirm panel close/expand/resize, draft preservation and navigation restoration.
- Confirm agent create/edit/grant behaviour and meaning/scope of status dots, Notifications and Scheduled.

These are inferred interaction defaults from the seven static frames, not tested prototype transitions. If a detail is not defined, use the simplest consistent behaviour and record meaningful deviations. Later UI features (arbitrary generated UI, custom dashboards, native mobile, advanced panel management) are deferred by IMPLEMENTATION.md. No Figma changes have been made.
