// Entry point: one Node service that serves web/ and the read-only MCP endpoint /mcp.
// Env: PORT (8080), HOST (0.0.0.0), PAYRUN_MCP_RPM (120), PAYRUN_PUBLIC_URL, PAYRUN_TRUST_PROXY (1), PAYRUN_CSP. No secrets are read.
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createToolRegistry } from './tools.mjs';
import { createRateLimiter } from './rate-limit.mjs';
import { createApp, DEFAULT_CSP } from './app.mjs';
import { liveDeps } from './live.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

export function buildServer({ deps = liveDeps, env = process.env, rootDir = root, now = Date.now, log = msg => console.error(msg) } = {}) {
  const rpm = Number(env.PAYRUN_MCP_RPM ?? 120);
  if (!Number.isInteger(rpm) || rpm < 1) throw new RangeError('PAYRUN_MCP_RPM must be a positive integer');
  const registry = createToolRegistry({ root: rootDir, deps, now });
  const app = createApp({
    root: rootDir, registry, limiter: createRateLimiter({ limit: rpm, now }),
    publicUrl: env.PAYRUN_PUBLIC_URL || 'https://payrun.retailbox-automation.com',
    trustProxy: env.PAYRUN_TRUST_PROXY !== '0', csp: env.PAYRUN_CSP || DEFAULT_CSP, log,
  });
  const server = createServer(app);
  server.requestTimeout = 20_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

export function listen(server, { port, host = '0.0.0.0' }) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server.address().port));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = buildServer();
  const host = process.env.HOST || '0.0.0.0';
  const port = await listen(server, { port: Number(process.env.PORT) || 8080, host });
  console.error(`payrun read-only server listening on ${host}:${port} (testnet only, no keys)`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
}
