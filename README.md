# Sagent

Sagent is a private agent workspace for conversations, Markdown knowledge, tasks, and everyday tools. A single Node process owns the workspace. The browser and the local voice client connect to the same API.

## Run locally

Use Node 24, Git, and `flock` from util-linux.

```sh
npm ci
npm run dev
```

Open [the demo workspace](http://localhost:5173). The demo includes the sample conversations and knowledge from Figma, synthetic Google data, and a deterministic model. It stores changes in `~/.local/share/sagent-demo` by default.

## Run with your own data

Set `SAGENT_TOKEN` to a random secret of at least 24 characters. Set `OPENROUTER_API_KEY` for model runs. Use `SAGENT_MODEL` to choose another default OpenRouter model. Set `SAGENT_DATA_DIR` to a private directory outside the checkout, or use the default at `~/.local/share/sagent`.

```sh
npm run build
npm start
```

The server listens on loopback at port 3000 by default. Sign in with the workspace token. For Vite development against your own workspace, use `npm run dev:live`. An optional `.env` file is loaded by the development launcher. The production process reads its environment directly.

To connect Google, register the web OAuth client described in the [deployment guide](docs/DEPLOYMENT.md), set the client ID and secret, and connect from Settings. Add provider grants per agent in the agent form. Calendar, mail, todos, knowledge, and saved tables stay usable while agents are disabled.

The [local voice client](apps/voice/README.md) runs on your computer. The voice button in a convo shows its launch command.

## Verification

```sh
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
cargo test --locked --manifest-path apps/voice/Cargo.toml
```

See the [implementation record](docs/BUILD.md) for what was exercised and the remaining acceptance checks.
