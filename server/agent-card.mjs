import { HEDERA, SERVER_VERSION } from './constants.mjs';
import { PROTOCOL_VERSIONS } from './rpc.mjs';

// A2A-style agent card. Skills come from the same registry descriptors as MCP tools/list.
export function buildAgentCard({ descriptors, publicUrl }) {
  const base = publicUrl.replace(/\/+$/, '');
  return {
    name: 'Pay Run treasury agent',
    description: 'Treasury agent that pays contractors by their ENS names (Sepolia, ENSv2) with Hedera testnet scheduled transactions, '
      + 'cancel windows, owner signatures for risky payouts and an HCS audit log. This endpoint is read-only: it explains runs and decisions '
      + 'and reads live ENS routes and the spending mandate. It cannot pay, sign, schedule or cancel, and it holds no keys.',
    url: `${base}/mcp`,
    version: SERVER_VERSION,
    documentationUrl: `${base}/`,
    capabilities: { readOnly: true, streaming: false, pushNotifications: false, stateTransitionHistory: false },
    mcp: { url: `${base}/mcp`, transport: 'streamable-http', protocolVersions: PROTOCOL_VERSIONS, stateless: true },
    networks: { ens: 'sepolia', hedera: HEDERA.network },
    auditTopic: HEDERA.topic,
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: descriptors.map(d => ({
      id: d.name, name: d.title, description: d.description, tags: ['read-only', 'ens', 'hedera', 'treasury'],
      inputModes: ['application/json'], outputModes: ['application/json'], inputSchema: d.inputSchema,
    })),
  };
}
