// JSON-RPC 2.0 dispatch for the MCP Streamable HTTP endpoint (spec 2025-06-18), stateless: every POST is one
// message, answered with plain application/json. handleRpc never throws and never returns a stack trace.
import { ToolInputError } from './tools.mjs';
import { SERVER_VERSION } from './constants.mjs';

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'payrun-treasury', title: 'Pay Run treasury agent (read-only)', version: SERVER_VERSION };
export const INSTRUCTIONS = 'Pay Run is a treasury agent that pays contractors by their ENS names (Sepolia, ENSv2): each payee subname has its own resolver, and the contractor\'s agent key may edit only its own payout address and payment preference. Payouts are Hedera testnet scheduled transactions, logged to an HCS audit topic. This server is read-only and testnet-only: it exposes tools to list runs, explain a payout decision, read a payee\'s live ENS route and read the treasury\'s live spending mandate. It cannot pay, sign, schedule, cancel or change anything, and it holds no keys.';

export const ERR = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603, rateLimited: -32029 };

export const rpcError = (id, code, message, data) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data === undefined ? {} : { data }) } });
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });

const clean = value => String(value ?? '').split('\n')[0].slice(0, 220);
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${ms / 1000}s waiting for an upstream read`)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const toolResult = (object, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(object) }],
  structuredContent: object,
  ...(isError ? { isError: true } : {}),
});
const toolFailure = message => ({ content: [{ type: 'text', text: JSON.stringify({ error: message }) }], isError: true });

async function callTool(registry, params, toolTimeoutMs) {
  try {
    return toolResult(await withTimeout(registry.call(params.name, params.arguments), toolTimeoutMs));
  } catch (error) {
    if (error instanceof ToolInputError) return toolFailure(clean(error.message));
    return toolFailure(`upstream read failed: ${clean(error?.message)}`);
  }
}

export async function handleRpc(message, { registry, toolTimeoutMs = 25_000 }) {
  if (Array.isArray(message)) return { status: 400, body: rpcError(null, ERR.invalidRequest, 'Batch requests are not supported; send one JSON-RPC message per POST') };
  if (!isPlainObject(message) || message.jsonrpc !== '2.0') return { status: 400, body: rpcError(null, ERR.invalidRequest, 'Not a JSON-RPC 2.0 message') };
  const hasId = Object.hasOwn(message, 'id');
  const id = message.id;
  if (typeof message.method !== 'string') {
    // a response to a server request, or garbage; we send no requests, so just acknowledge well-formed responses
    return Object.hasOwn(message, 'result') || Object.hasOwn(message, 'error')
      ? { status: 202, body: null } : { status: 400, body: rpcError(null, ERR.invalidRequest, 'Missing method') };
  }
  if (!hasId) return { status: 202, body: null }; // notification, e.g. notifications/initialized
  if (typeof id !== 'string' && typeof id !== 'number') return { status: 400, body: rpcError(null, ERR.invalidRequest, 'id must be a string or a number') };
  const params = message.params;
  if (params !== undefined && !isPlainObject(params)) return { status: 200, body: rpcError(id, ERR.invalidParams, 'params must be an object') };

  switch (message.method) {
    case 'initialize': {
      if (!params || typeof params.protocolVersion !== 'string') return { status: 200, body: rpcError(id, ERR.invalidParams, 'initialize needs params.protocolVersion') };
      const protocolVersion = PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0];
      return { status: 200, body: ok(id, { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS }) };
    }
    case 'ping':
      return { status: 200, body: ok(id, {}) };
    case 'tools/list':
      return { status: 200, body: ok(id, { tools: registry.descriptors() }) };
    case 'tools/call': {
      if (!params || typeof params.name !== 'string') return { status: 200, body: rpcError(id, ERR.invalidParams, 'tools/call needs params.name') };
      if (!registry.has(params.name)) return { status: 200, body: rpcError(id, ERR.invalidParams, `Unknown tool: ${clean(params.name).slice(0, 60)}`) };
      return { status: 200, body: ok(id, await callTool(registry, params, toolTimeoutMs)) };
    }
    default:
      return { status: 200, body: rpcError(id, ERR.methodNotFound, `Method not found: ${clean(message.method).slice(0, 60)}`) };
  }
}
