// Placeholder until Milestone 1 lands: the real apps/server serves the built client and /healthz.
import { createServer } from "node:http";

const page = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Smashhole</title>
<body style="font-family:system-ui;background:#111;color:#eee;display:grid;place-items:center;min-height:100vh;margin:0">
<main><h1>Smashhole</h1><p>The derby is being built. Check back soon.</p></main></body></html>`;

createServer((req, res) => {
  if (req.url === "/healthz") return res.writeHead(200, { "content-type": "text/plain" }).end("ok");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
}).listen(Number(process.env.PORT) || 3000); // no host: dual-stack, so Coolify's `wget localhost` (::1) reaches it
