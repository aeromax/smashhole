# Smashhole

A private, browser-based multiplayer car-wrecking game for idiots. Main event: the Idiot Rally.

The full spec and architecture live in [docs/SPEC.md](docs/SPEC.md). Build it milestone by milestone, exactly as the spec says. Log any deviation in `docs/DECISIONS.md`.

## Run the first milestone

With Node 24, pnpm and Docker running, use `pnpm install` and then `pnpm dev`.
The browser opens The Pit at http://127.0.0.1:5173. Drag to orbit the oval or scroll to zoom.
“Room connected” means the browser joined a Colyseus room. The server prints the session and room IDs.
Ctrl-C stops Vite and Colyseus. Use `pnpm dev:down` to stop the LiveKit dev container.

For the arena and room server alone, use `pnpm dev:web` and open the URL above.
Run `pnpm lint`, `pnpm test`, and `pnpm build` for static checks, config tests, and the production client build.
Run `pnpm exec playwright install chromium` and `pnpm test:browser` to exercise the rendered scene and real server together.
