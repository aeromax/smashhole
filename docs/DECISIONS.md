# Decisions

Log every choice that deviates from docs/SPEC.md or settles a [builder's call]: date, decision, why.

- 2026-12-01 · Hosting is one Coolify application (self-hosted at deploy.morker.dev, project "smashhole") at https://smashhole.morker.dev instead of a VPS running Docker Compose with Caddy. Dockerfile build pack, branch `main`, auto-deploy on every push with no CI gate, health check `GET /healthz` on `$PORT`. Coolify's proxy (behind Cloudflare) handles HTTPS, so there is no Caddy. No staging/production split. Why: the owner already runs Coolify; one app keeps it simple. Until Milestone 1 merges, `apps/server/placeholder.mjs` serves a placeholder page.
- 2026-12-01 · Voice uses LiveKit Cloud, not a self-hosted LiveKit container (spec option B). Why: LiveKit can't share the app container, and self-hosting it would mean forwarding TCP 7881 and a UDP range to the Coolify host. LiveKit Cloud provides TURN and needs no open ports, and its free tier covers 8 players. Not built yet; Milestone 5 wires it up (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` as Coolify env vars).
