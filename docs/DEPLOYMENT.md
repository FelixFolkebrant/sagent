# Private deployment

Sagent needs Node 24, pnpm, Git, and util-linux on the server. Use the same checkout for the build and service so the running process can load the SQL migrations and static web files. Set a private data directory outside the checkout. The process creates the SQLite database, knowledge repositories, and attachment directory there.

1. Copy the application to `/opt/sagent` and run `pnpm install --frozen-lockfile` and `pnpm build` there.
2. Create `/etc/sagent.env` with permissions `0600`. Set `SAGENT_TOKEN`, `SAGENT_ORIGIN`, and the provider variables you intend to use. Generate the token with a cryptographically secure generator such as `openssl rand -hex 32`.
3. Install [the systemd unit](../deploy/sagent.service). The supplied unit uses `/var/lib/sagent` and binds to loopback. Reload systemd and enable the service.
4. Terminate HTTPS at a reverse proxy reachable over your private VPN. Set `SAGENT_ORIGIN` to that exact HTTPS origin. Forward to `127.0.0.1:3000` and allow unbuffered SSE responses. Use the same URL with the browser and the voice client.
5. Check the service journal and sign in. Start a test convo and confirm the response persists after closing the browser.

## Google Calendar and Gmail

Enable Calendar and Gmail for a Google Cloud project and create a Web application OAuth client. Register the exact redirect URI `$SAGENT_ORIGIN/api/google/callback`. Put `SAGENT_GOOGLE_CLIENT_ID` and `SAGENT_GOOGLE_CLIENT_SECRET` in the service environment. If the consent screen is in testing mode, add your test Google account.

In Settings, authorize Calendar and select the calendars to sync. Authorize Gmail separately. Choose **Request edit access** if you want to propose updates, events, or draft/send actions. In the agent form, choose Read or Read/Edit for each connected service. Allow availability sharing on the receiving agent to delegate a free/busy check. The approval screen shows the resolved action for each external write. For an action under review, check Google before making another attempt.

The sync worker polls every minute. It keeps Calendar cursor state and an inbox of up to 100 message headers. The message body is retrieved when opened. You can trigger a full resync in Settings. If account access fails, the UI shows the last sync failure and retained data. Refer to the [Google OAuth instructions](https://developers.google.com/identity/protocols/oauth2/web-server), [Calendar sync guide](https://developers.google.com/workspace/calendar/api/guides/sync), and [Gmail sync guide](https://developers.google.com/workspace/gmail/api/guides/sync).

## Web and trusted MCP

Set `BRAVE_SEARCH_API_KEY` for public web research and grant the agent access. Trusted MCP is configured via a private JSON file specified by `SAGENT_MCP_CONFIG`. Each entry names an operator-approved HTTPS endpoint, or an HTTP endpoint on loopback, and the specific read tools the agent can discover.

```json
[
  {
    "name": "reference",
    "url": "https://reference.example/mcp",
    "tokenEnv": "REFERENCE_MCP_TOKEN",
    "readTools": { "lookup": "Read an entry by its reference key" }
  }
]
```

Grant MCP access per agent. Tool input is validated against the server's declared schema. Configure only tools you have verified are read-only. [AI SDK MCP client](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools)

## Maintenance

Stop Sagent before backing up, restoring, or running migrations. The workspace lock prevents maintenance while the service owns that data directory.

```sh
SAGENT_DATA_DIR=/path/to/data pnpm run backup /path/to/new-backup
SAGENT_DATA_DIR=/path/to/empty-restore pnpm run restore /path/to/new-backup
SAGENT_DATA_DIR=/path/to/empty-restore pnpm migrate
```

Run commands under an account that can access the workspace data. The backup contains consistent SQLite state, Markdown Git repositories, and attachment bytes. Keep it private. OAuth credentials and environment secrets are managed separately, so reconnect Google after restoring to a new machine. Verify the restore by signing in against the restored directory and opening a conversation, a Markdown revision, and an attachment before switching the service to it.
