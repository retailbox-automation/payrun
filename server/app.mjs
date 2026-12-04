// HTTP layer: /mcp, /.well-known/agent.json, /healthz and the static demo page. No state except the rate limiter and live-read cache.
import { join } from 'node:path';
import { handleRpc, rpcError, ERR, PROTOCOL_VERSIONS } from './rpc.mjs';
import { buildAgentCard } from './agent-card.mjs';
import { clientKey } from './rate-limit.mjs';
import { serveStatic } from './static.mjs';

export const BODY_LIMIT_BYTES = 64 * 1024;
export const DEFAULT_CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
  'connect-src \'self\' https://testnet.mirrornode.hedera.com https://ethereum-sepolia-rpc.publicnode.com',
  "font-src 'self'", "base-uri 'self'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS = csp => ({
  'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
});
// Public read-only data and no cookies or credentials: any origin may call the API from a browser.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Max-Age': '600',
};

function sendJson(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

// Reads at most `limit` bytes. Resolves null when the body is too large.
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) return resolve(null);
    const chunks = []; let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { chunks.length = 0; req.removeAllListeners('data'); req.resume(); resolve(null); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createApp({ root, registry, limiter, publicUrl, trustProxy = true, csp = DEFAULT_CSP, toolTimeoutMs = 25_000, log = () => {} }) {
  const webRoot = join(root, 'web');
  const card = buildAgentCard({ descriptors: registry.descriptors(), publicUrl });
  const notFound = (res, status, message) => sendJson(res, status, { error: message });

  async function handleMcp(req, res) {
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
    const verdict = limiter.check(clientKey(req, { trustProxy }));
    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(verdict.retryAfterSeconds));
      return sendJson(res, 429, rpcError(null, ERR.rateLimited, `Rate limit exceeded; retry in ${verdict.retryAfterSeconds}s`));
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      return sendJson(res, 405, { error: 'This MCP server is stateless and has no server-to-client stream: send JSON-RPC 2.0 messages with POST /mcp.',
        agentCard: `${publicUrl.replace(/\/+$/, '')}/.well-known/agent.json` });
    }
    const version = req.headers['mcp-protocol-version'];
    if (version !== undefined && !PROTOCOL_VERSIONS.includes(version)) {
      return sendJson(res, 400, rpcError(null, ERR.invalidRequest, `Unsupported MCP-Protocol-Version; supported: ${PROTOCOL_VERSIONS.join(', ')}`));
    }
    const text = await readBody(req, BODY_LIMIT_BYTES);
    if (text === null) {
      res.setHeader('Connection', 'close');
      return sendJson(res, 413, rpcError(null, ERR.invalidRequest, `Request body larger than ${BODY_LIMIT_BYTES} bytes`));
    }
    let message;
    try { message = JSON.parse(text); } catch { return sendJson(res, 400, rpcError(null, ERR.parse, 'Parse error: body is not valid JSON')); }
    const { status, body } = await handleRpc(message, { registry, toolTimeoutMs });
    if (body === null) { res.writeHead(status); return res.end(); }
    return sendJson(res, status, body);
  }

  return async function app(req, res) {
    for (const [k, v] of Object.entries(SECURITY_HEADERS(csp))) res.setHeader(k, v);
    try {
      const pathname = new URL(req.url, 'http://x').pathname;
      if (pathname === '/mcp') return await handleMcp(req, res);
      if (pathname === '/healthz') return sendJson(res, 200, { ok: true });
      if (pathname === '/.well-known/agent.json') {
        for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
        if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD, OPTIONS'); return notFound(res, 405, 'method not allowed'); }
        return sendJson(res, 200, card, { 'Cache-Control': 'public, max-age=60' });
      }
      return await serveStatic(req, res, { webRoot, notFound });
    } catch (error) {
      log(`request failed: ${String(error?.message).split('\n')[0]}`);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
      else res.destroy();
    }
  };
}
