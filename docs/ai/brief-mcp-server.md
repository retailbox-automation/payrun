# Brief given to the sub-agent that built the read-only MCP server (December 4, 2026)

Model: Claude Sonnet, writing in its own git worktree. Local paths and internal tool names are shortened; the text is otherwise unchanged.

---

You are a writing lane for the hackathon entry "Pay Run" (ETHGlobal Agentic Markets; ENS + Hedera prizes). Build a small READ-ONLY server that (1) serves the static demo page folder `web/` and (2) exposes an MCP endpoint at `/mcp` so other AI agents can discover and query the treasury agent. It will be deployed later as one Node service at https://payrun.retailbox-automation.com (do NOT deploy, push, publish, add remotes, or post anywhere).

Work ONLY inside the git worktree `code/payrun-wt-mcp` (branch `mcp/read-only-server`, from build/payrun at ce249e1).
Small meaningful commits (judges read the history; never squash or amend). Do not edit `src/` or `spike/` or `scripts/` files that exist (another session edits them); you add `server/**` and tests, and you may edit `package.json` (add `"scripts": {"start": "node server/index.mjs", "test": "node --test"}`, `"engines": {"node": ">=22"}`, `"type": "module"` only if needed — check that existing tests still pass). Dependencies: create a symlink `node_modules -> ../payrun/node_modules` in the worktree root (it is gitignored as `node_modules/`; if git shows the symlink as untracked, add a line `node_modules` to .gitignore — never commit the link). No new npm dependencies: implement the MCP Streamable HTTP transport by hand with `node:http` (stateless JSON responses are fine).

Context to read first: `docs/RUN-RECORD.md` (public run record schema), `config/payees.json` (payee registry), `web/data/runs/*.json` (real run records), `src/ens-evidence.mjs` (`observeName` — live ENS read on Sepolia), `src/treasury-model.mjs` (`observeAccount` — Hedera mirror facts), `src/hedera-actions.mjs` (`readMandate` — live allowance). These modules are read-only helpers; NEVER call `makeHederaActions` or anything that signs or sends a transaction. The deployed server has no keys at all; if any code path needs an env secret, it is wrong.

## What Pay Run does (for tool descriptions)
A treasury agent pays contractors by their ENS names (Sepolia, ENSv2). Each contractor subname (design/dev/ops .payrun.eth) has its own resolver; the contractor's agent key may edit only its payout address (coinType 2147483944, Hedera testnet) and ENSIP-31 `payment-preference`. Payouts are Hedera testnet scheduled transactions: PAY executes after a cancel window; HOLD needs the owner's signature (HIP-755) or expires with INVALID_SIGNATURE; BLOCK is never scheduled. A watcher cancels a PAY if the payee's route changes inside the window. The swap on SaucerSwap is sized from PAY rows only. Decisions are logged to HCS topic 0.0.11717624. Spending limit = the owner's live token allowance to the treasury (network-enforced).

## MCP endpoint `/mcp` (protocol per MCP spec 2025-06-18 Streamable HTTP; JSON-RPC 2.0 over POST)
- `initialize` → `{protocolVersion, capabilities:{tools:{}}, serverInfo:{name:"payrun-treasury", version}}`, `instructions` text: one paragraph on what the agent does and that it is read-only, testnet-only.
- `notifications/initialized` → HTTP 202, no body. `ping` → `{}`. GET /mcp → 405 with a short JSON explanation. Unknown method → JSON-RPC error -32601. Batch requests may be rejected with -32600.
- `tools/list` and `tools/call` with these read-only tools (each with a JSON Schema `inputSchema`, `annotations: {readOnlyHint: true, openWorldHint: true}`; results as `content:[{type:"text",text:<JSON string>}]` plus `structuredContent` with the same object):
  1. `list_runs` → newest-first run ids with started/finished time, counts by disposition, swap units.
  2. `get_run {runId}` → the run record plus LIVE status of each schedule from the mirror (derive exactly as in docs/RUN-RECORD.md: deleted → cancelled; executed → look up `/transactions?timestamp=<executed_timestamp>` row with `scheduled:true` → SUCCESS paid / INVALID_SIGNATURE expired-unsigned / other code as is; else waiting with seconds left).
  3. `explain_decision {invoiceId}` → the row, its reason, the payee evidence at decision time, and verification links (Sepolia Etherscan tx, HashScan schedule/transaction, HCS topic).
  4. `get_payee {name}` → LIVE ENS read via `observeName` (address, payment-preference, tokenMatches, who signed the last address change, seconds since) + Hedera account facts via `observeAccount`. Only names in config/payees.json are accepted.
  5. `get_mandate` → live remaining allowance owner→treasury on token 0.0.5449 (`readMandate`), with units and decimals (6).
  No tool may pay, sign, schedule, cancel or write anything. Validate every argument (types, max lengths, allow-lists) and return MCP tool errors (`isError: true`) for bad input, never stack traces.
- Also serve `GET /.well-known/agent.json` — a minimal A2A-style agent card (name, description, url of /mcp, `capabilities` read-only, skills = the five tools) built from the same tool registry as tools/list (single source).

## Static + hardening
- Serve `web/` (index.html at `/`) with correct MIME types, `Cache-Control` short for `web/data/**`, path traversal blocked (normalize, stay inside web/), only GET/HEAD for static, 404 page as JSON or tiny HTML. If `web/index.html` does not exist on this branch yet (the page lives on another branch), serve a tiny placeholder page that says so — do not build the page here.
- Security headers: `Content-Security-Policy` allowing self + connect-src to https://testnet.mirrornode.hedera.com and https://ethereum-sepolia-rpc.publicnode.com, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.
- In-memory per-IP rate limit for /mcp (e.g. 120 requests/min, configurable via env `PAYRUN_MCP_RPM`; respect the first `X-Forwarded-For` hop since it runs behind a proxy where judges may share one NAT). 429 with JSON-RPC error. Request body limit 64 KB. Upstream calls with timeouts; cache live reads for ~10 s to protect the public RPC.
- `PORT` env with fallback 8080; listen on 0.0.0.0. `GET /healthz` → `{ok:true}`.

## Tests (must pass, print counts)
`node --test server/**/*.test.mjs` with pure-function tests (JSON-RPC dispatch, tools/list shape, argument validation, schedule-status derivation with real mirror fixtures — fetch once with curl: `https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.11733842` (signed HOLD → SUCCESS), `0.0.11733908` (deleted), `0.0.11733790` (expired unsigned) and their `/transactions?timestamp=…` rows — save as fixtures), rate limiter, path traversal. And the existing suite `node --test src/*.test.mjs spike/*.test.mjs scripts/*.test.mjs` must still pass.
Then a live smoke: start the server locally on a free port 8800–8899 bound to 127.0.0.1 (with a timeout; stop it when done), and with curl: initialize, tools/list, tools/call for each tool against the real testnet (get_run on the newest run id from web/data/runs/index.json), a bad-argument call, GET /, GET /.well-known/agent.json, GET /../config/payees.json (must be 404). Write a reusable `server/smoke.mjs <baseUrl>` that does these checks and prints PASS/FAIL per check and exits non-zero on any FAIL; also assert that no tool name contains pay|send|sign|cancel|schedule|transfer.

## Return (your final message is data for the lead session)
Commits (hash + subject), files, test commands with their printed pass/fail counts, the smoke output, what is live vs from files, known gaps. If blocked, say exactly where and stop — never fake data.
