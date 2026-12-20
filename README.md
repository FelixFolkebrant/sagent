# Sagent

Sagent is a private agent workspace for conversations, Markdown knowledge, tasks, and everyday tools. A single Node process owns the workspace. The browser and the local voice client connect to the same API.

## Run locally

Use Node 24, pnpm, Git, and `flock` from util-linux. For a fresh checkout, install the locked dependencies and create your local environment file.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
```

Set `SAGENT_TOKEN` in `.env` to a random secret of at least 24 characters. Set `OPENROUTER_API_KEY` to run agents and `SAGENT_MODEL` to choose a different default model. The workspace starts empty and stores your data in `~/.local/share/sagent` by default. Set `SAGENT_DATA_DIR` to use another private directory outside the checkout.

```sh
pnpm dev
```

Sign in with the workspace token and create your first agent. [Local workspace](http://127.0.0.1:5173)

To connect Google, register the web OAuth client described in the [deployment guide](docs/DEPLOYMENT.md), set the client ID and secret, and connect from Settings. Add provider grants per agent in the agent form. Calendar, mail, todos, knowledge, and saved tables stay usable while agents are disabled.

## Optional demo

`pnpm dev:demo` starts the seeded demo with sample conversations and knowledge from Figma, synthetic Google data, and a deterministic model. Demo data stays in `~/.local/share/sagent-demo` by default. Set `SAGENT_DEMO_DATA_DIR` to use another demo directory.

## Production

```sh
pnpm build
pnpm start
```

The development launcher reads `.env`. Supply the production settings through the process environment. The production server listens at [localhost:3000](http://localhost:3000) by default.

The [local voice client](apps/voice/README.md) runs on your computer. The voice button in a convo shows its launch command.

## Verification

```sh
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
pnpm test:browser
cargo test --locked --manifest-path apps/voice/Cargo.toml
```

See the [implementation record](docs/BUILD.md) for what was exercised and the remaining acceptance checks.
