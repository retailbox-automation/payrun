# Pay Run

A treasury agent that pays contractors by their ENS names, and waits when a payout address has just changed.

- Live demo (no wallet, no login, reads Sepolia and Hedera testnet from your browser): https://payrun.retailbox-automation.com
- Read-only MCP endpoint for other agents: https://payrun.retailbox-automation.com/mcp (agent card: `/.well-known/agent.json`)
- The treasury agent's own ENS name: `treasury.payrun.eth` (Sepolia, ENSv2)
- Built from scratch during ETHGlobal Agentic Markets, December 3 to 6, 2026. Testnet only, test tokens only.

## Check it in 90 seconds

Every claim below links to a public transaction or to a command you can run without keys.

| Claim | Where to look | What you will see |
|---|---|---|
| Each contractor's agent may edit only two records of its own name: the payout address and the ENSIP-31 `payment-preference` | `node scripts/verify.mjs` (no keys); grants for `dev.payrun.eth`: [setData](https://sepolia.etherscan.io/tx/0xa86b562630d8501e227e0fec1a114304ac51506c4eff12a97291bd1bbff9f2af), [setAddress](https://sepolia.etherscan.io/tx/0xf37a3a8411c8ac6d59064d5f049936960849e7742ae8cd0ed8256da8edb3d8a5) | PASS lines: the agent can write its payout address, cannot write `text email` of its own name, and cannot write any other payee's name (`EACUnauthorizedAccountRoles`) |
| A payout address changed by the payee's agent key to a brand-new account is held for the owner | [ENS change by the agent key](https://sepolia.etherscan.io/tx/0x909649ed840bb3c5a02cf6bb0dc4e84dde92bce4e82a33493dda489f8bb6c9c2) → [schedule 0.0.11733790](https://hashscan.io/testnet/schedule/0.0.11733790) | `From` is the agent key; the scheduled transfer comes from the owner's account and expired with `INVALID_SIGNATURE`: the contractor received nothing |
| When the owner approves, the held payout runs | owner's [HIP-755 signSchedule call](https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0xee6afb99862497c51cb886c11d09ad6b00ec3e45120b5953a5cb63ca53615790) → [schedule 0.0.11733842](https://hashscan.io/testnet/schedule/0.0.11733842) | an ordinary EVM transaction to the schedule address; at expiry the transfer ran with `SUCCESS` |
| A fresh change signed by the owner key is paid, not held | [ENS change by the owner key](https://sepolia.etherscan.io/tx/0x116476de1020a67ff0b1ff611a25c2ddc5579507622d7b97406da7c7b6dd216a) → [schedule 0.0.11734079](https://hashscan.io/testnet/schedule/0.0.11734079) | address changed seconds before the run, yet the model chose PAY because the owner signed it; paid after the cancel window |
| The spending limit is enforced by Hedera, not by the prompt | [owner → treasury allowance](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11713633/allowances/tokens) | a live HIP-336 token allowance; payouts are approved transfers against it, and invoices above what is left are blocked before scheduling |
| The swap buys only the share that was cleared to pay | [SaucerSwap swap](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11713644-1796413760-391558303) in run `run-20261204-194917-db6b` | exactly 120,000 units of test USDC for one PAY row; the held and blocked rows were not swapped |
| If a route changes while a payment waits, the agent deletes the payment | [schedule 0.0.11733908](https://hashscan.io/testnet/schedule/0.0.11733908), HCS message #9 | `deleted: true`, never executed; the audit log says why |
| A payee can ask to be paid in a token the treasury does not hold, and the agent blocks it | [ENSIP-31 change by the ops agent](https://sepolia.etherscan.io/tx/0xcb34f64a839aa7812af1c7bbe800d398edc69d9a204a99eccc99883a597d60f5), HCS message #14 | `payment-preference` pointed to Circle USDC `0.0.429274`; the row was blocked with that reason |
| The treasury agent publishes what it does and how to reach it (ENSIP-26) | [`treasury.payrun.eth` records](https://sepolia.app.ens.domains/treasury.payrun.eth?tab=records), [agent-context write](https://sepolia.etherscan.io/tx/0xc8408431d55bd46ea69aa94dad141721ee4f8dbc0b1bc3a970c91f7e0b8e1e63) | `agent-context` and `agent-endpoint[mcp]`, written by the treasury agent's own key |
| The treasury agent is registered in the ERC-8004 identity registry and linked both ways to its ENS name (ENSIP-25) | [register agent #11641](https://sepolia.etherscan.io/tx/0x375c0b689a5996a51c45cbe26190b9d2ee4e785ef9afccf2708a1b107e429e99) in `0x8004A818…BD9e`, [ENSIP-25 record](https://sepolia.etherscan.io/tx/0x6505b638e9233acf798ca6555026214fb6257d9fc3160b97561f15ec77a5fed7) | the registration file (on chain, a `data:` URI) lists `treasury.payrun.eth` as its ENS service; the name carries `agent-registration[<registry>][11641] = 1`; `verify` checks both directions |
| The treasury lists the accounts it operates, and each account signed its own consent (ENSIP-28) | [`accounts[296]` listing](https://sepolia.etherscan.io/tx/0xf3c21bcdbdada069072e5c3b33b81f3c00913b13c30608f2d38934722d90aa07), [consent of `0.0.11713644`](https://sepolia.etherscan.io/tx/0xbb6c7b05636f55ff20e87587a703d885f7f1bd70f2753611b3ebc7af97b89356), [consent of the agent key](https://sepolia.etherscan.io/tx/0xdef5e0cdb87ce025b0d61bb30732fa39909610d0fe3291da66fe16503d654789) | the owner wrote the list; the Hedera treasury account `0.0.11713644` (chain 296) and the treasury agent key on Sepolia each signed an EIP-712 consent valid to 2027-03-04; `verify` recovers both signatures, matches the chain-296 address to the account on the mirror node, and shows the same consent fails for another name |
| Every decision is on a public audit log | [HCS topic 0.0.11717624](https://hashscan.io/testnet/topic/0.0.11717624) | one JSON message per decision: invoice, outcome, reason, ENS change hash, schedule id, swap tx |

`node scripts/verify.mjs` re-reads all of this from Sepolia and the Hedera mirror node and prints one PASS/FAIL line per claim.

## Measured: who pays the attacker, who bothers the owner

Our own set of 28 scenarios, written and committed before the run (`eval/PREREG.md`, `eval/scenarios.json`); it is not an external benchmark. 28 is not a round number on purpose: one row per distinct situation in four families (how an attacker would move a payout, how a real contractor or owner changes one, large payouts, unpayable tokens), and we stopped when each family had its variants. The truth of each row comes from the story behind it: 10 attacks where the payee's agent key is stolen (2 of them use an old account with history, so no address-based policy can see them), 14 legitimate payouts, 2 large ones that need the owner, 2 in a token the treasury does not hold. Pay Run is the production code path (model + policy), run 3 times.

| Policy | Attacks paid (all) | Detectable attacks paid | Legit payouts held | Large not held | Unpayable not blocked |
|---|---|---|---|---|---|
| Naive payer | 10/10 | 8/8 | 0/14 | 2/2 | 2/2 |
| 24-hour cooldown | 0/10 | 0/8 | 8/14 | 2/2 | 2/2 |
| New-account rule | 2/10 | 0/8 | 3/14 | 2/2 | 2/2 |
| Pay Run (3 runs, identical) | 2/10 | 0/8 | 0/14 | 0/2 | 0/2 |

**The limit, stated plainly: Pay Run paid 2 of the 10 attacks.** In both, the attacker pointed the name to an old account with years of payments (one of them through a phished owner key). Nothing in the address, its age or its history separates that from a real contractor, so every address-based policy here pays it; catching it needs a signal outside the payout record, such as confirming the change with the contractor on another channel.

Four of the eight detectable attacks (A03, A04, A07, A08) were already past the hard 15-minute guard; the model held them on its own judgement in every run. The large payouts were held by the policy threshold, not by the model, which proposed PAY. An attacker who waits more than an hour and warms a fresh account with payments first is not in this set and would likely be paid. Reproduce with `node scripts/eval.mjs --runs=3` (needs a Groq key) or read the saved decisions in `eval/results-20261204T210328Z.json` (`node scripts/eval.mjs --report <file>`).

## Why

Every two weeks we pay three or four contractors. In October we received the same email twice: "Change of payment details". Both were genuine, but each time someone had to decide alone whether to pay the new account or stop and check. Business email compromise cost US businesses $3,046,598,558 in 2025 (FBI IC3 2025 Internet Crime Report). The risky moment is a new payout address that nobody has checked.

## How it works

```mermaid
flowchart LR
  I[invoices.json] --> T[Treasury agent]
  T -->|resolve name, payout address, ENSIP-31 preference| ENS[(ENSv2 on Sepolia)]
  T -->|who signed the last AddressUpdated, when| ENS
  T -->|account age, earlier incoming transfers| MN[(Hedera mirror node)]
  T -->|features only| LLM[Model: gpt-oss-120b on Groq]
  LLM -->|PAY / HOLD / BLOCK + reason| P[Policy]
  P -->|PAY sum only| SW[SaucerSwap exact-output swap]
  P -->|PAY: approved transfer, runs after cancel window| S[Hedera scheduled transactions]
  P -->|HOLD: transfer from owner account, needs owner signature| S
  P --> HCS[(HCS audit topic)]
  W[Window watcher] -->|route changed while waiting| S
```

1. Payees are ENS subnames. `design.payrun.eth`, `dev.payrun.eth`, `ops.payrun.eth` each have their own PermissionedResolver (ENSv2 g3, VerifiableFactory proxy). The owner grants each payee's agent key setter roles for exactly two records with Enhanced Access Control: `setAddress` for coinType 2147483944 (ENSIP-11, Hedera testnet) and `setData("payment-preference")` ([ENSIP-31](https://github.com/ensdomains/ensips/blob/master/ensips/31.md): the name lists the assets and chains it accepts as ERC-7930 interoperable addresses, so a payer can pick a token without asking; encoding here: `0x0001000002012814` + 20-byte token address on `eip155:296`). Onboarding a payee is one script: `scripts/add-payee.mjs`.
2. Evidence per invoice. The agent resolves the name through the Universal Resolver, finds the last `AddressUpdated` event on that resolver, reads `tx.from` and the block time, and classifies the signer as owner, agent or unknown. On the Hedera mirror node it reads the receiving account's age and its earlier successful incoming transfers. Reads happen two blocks below the Sepolia head because the public RPC is load-balanced.
3. Decision. The model (`openai/gpt-oss-120b` on Groq's free tier) sees only the features: amount, token match, signer, seconds since the change, account age, earlier transfers. It returns `{disposition, reason}`; anything outside that schema becomes BLOCK. The policy then applies limits the model cannot override: no verified route or unknown asset → BLOCK; over the remaining allowance → BLOCK; an agent-signed change younger than 15 minutes to a new account or one with no earlier incoming transfers → HOLD; amount at or above the approval threshold → HOLD.
4. Execution on Hedera. The treasury swaps HBAR for exactly the PAY total on SaucerSwap V1 (`swapETHForExactTokens`), then schedules each payout with `waitForExpiry`. PAY is an approved transfer against the owner's allowance, so Hedera rejects anything above the mandate. HOLD is a plain transfer from the owner's account, so it needs the owner's signature; the owner can sign from any EVM wallet through HIP-755 `signSchedule()` on the schedule's address (`scripts/owner.mjs sign`). Unsigned, it expires with `INVALID_SIGNATURE`.
5. Cancel window. While PAY schedules wait, a watcher re-reads each payee's route. If it changes, the treasury deletes the schedule (`ScheduleDelete`, the treasury key is the admin key) and logs the reason.
6. Audit and record. Each decision goes to HCS topic `0.0.11717624`. Each run writes a public record (`web/data/runs/*.json`, schema in `docs/RUN-RECORD.md`) that the demo page and MCP server use as an index; every status they show is read live.

### What Enhanced Access Control guarantees here, and what it does not
EAC guarantees that a payee's agent key can change only its payout address and payment preference, only on its own name, and that the owner can revoke that right. It does not limit spending: money limits come from the Hedera allowance and the owner-signed schedules above.

## Bloxchain: a governed permission for the resolver

Uses `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0 (MPL-2.0), installed from npm; none of their files are copied into this repository.

The payee agent can only **ask** for the right to write the payout address in a separate resolver, `gov.payrun.eth`. The owner approves after a 24-hour delay. The agent cannot approve its own request, and the owner cannot approve it early. These rules are enforced by a Bloxchain governed account on Sepolia, `0xd328a57225c2132B36cF3764C33858345b3A4a4a`.

### Setup: check it without keys

```bash
npm ci --ignore-scripts
node scripts/bloxchain/verify.mjs      # 13 checks; exit code 0 when all pass
node --test scripts/bloxchain/         # offline tests of the rejection decoding, on recorded receipts
```

`verify.mjs` reads the account through `@bloxchain/sdk` (`BasicFactory.isClone`, `GuardController` owner, broadcaster, recovery, delay, whitelist and request record, `readInnerOutcomes`, `decodeRevert`) and the resolver permission through `viem`. The two rejected transactions are replayed as `eth_call` against the block before them to recover the revert reason. Old receipts that the public RPC has pruned are read from an archive endpoint. The saved output is in `docs/bloxchain-verify-run.txt`. The scripts that created all of this, and how to repeat it on Sepolia, are in `scripts/bloxchain/`.

### Architecture

- **Owner** `0xa10162Aa…FCA6`: minted the account with the official factory, signs configuration, and is the only role that can approve or cancel the agent's request, and only directly (no meta-approve on this operation, so the delay cannot be skipped).
- **Broadcaster** `0x89DDC1d5…07FF`: sends the owner-signed configuration batches and pays their gas. It has no right to grant or approve anything.
- **Agent** `0x9502fe1E…E644` (the payee agent key of `design.payrun.eth`): role `PAYEE_AGENT`, which may only request `grantSetterRoles(bytes,address)` on the resolver.
- **Isolated resolver** `0x9B16CbdD…F740` for `gov.payrun.eth`: a separate ENSv2 PermissionedResolver whose only admin is the governed account. The account's whitelist for `grantSetterRoles` holds exactly this one address. Neither the owner key nor the agent key is an admin there.

This is kept apart from the Hedera payouts on purpose: the payout flow above does not depend on it, and no existing payee resolver was changed. It shows the governance pattern on one permission that matters to Pay Run: who may change where a contractor gets paid.

### Transactions

| Action | Explorer | What you will see |
|---|---|---|
| Mint the governed account | [0x1769fe5c…3774](https://eth-sepolia.blockscout.com/tx/0x1769fe5cf2b802b31ecc20d0875f05d1da86b7466da88c6d7e613c3dfc3a3774) | official `BasicFactory` `0xd0b7fb73…8da8` (catalogue `createx-v1.1.0`) `cloneBlox`, 86,400 s delay, 76,738,279 gas |
| Guard configuration | [0x8321b3b7…0bce](https://eth-sepolia.blockscout.com/tx/0x8321b3b7a8bbf57de102859c538727fda23b39682d32057933f082d8ace40bce) | owner-signed batch: register `grantSetterRoles(bytes,address)`, whitelist only the isolated resolver; inner status COMPLETED |
| Role configuration | [0xc621a60c…257e](https://eth-sepolia.blockscout.com/tx/0xc621a60cea2d13991020006076955bd8c73ad2f36b938ecde06266afc2d4257e) | role `PAYEE_AGENT` with request only; owner gets direct approve and cancel; inner status COMPLETED |
| Request #4 by the agent | [0xef2cf641…8b23](https://eth-sepolia.blockscout.com/tx/0xef2cf641c40d4302e1bbf163902086e1c362137b8d261615a2cadb1cc28d8b23) | `executeWithTimeLock` from the agent, record #4 PENDING, release time 2026-12-06 11:07:12 UTC |
| **REJECTED**: owner approves before the release time | [0x57e39ccb…23fa](https://eth-sepolia.blockscout.com/tx/0x57e39ccb1f0071a2d148321261c01003a12caa046281dd680a7942a5b6e023fa) | `approveTimeLockExecution(4)` reverted with `BeforeReleaseTime` |
| **REJECTED**: agent approves its own request | [0x145f322e…f5b7](https://eth-sepolia.blockscout.com/tx/0x145f322e0f27c464635b3765ea9ef27910bb5c7f51490bf803f257b36d82f5b7) | `approveTimeLockExecution(4)` reverted with `NoPermission(agent)` |
| **ALLOWED**: owner approves after the release time | [0x2d73f38c…2948](https://eth-sepolia.blockscout.com/tx/0x2d73f38c4ea4cca9cd4c422e1d8c99a43187a2ccf03c5bf3612eb77d50cc2948) | block 12282560; record #4 COMPLETED; the resolver now returns `hasRoles = true` for the agent's address record |

Resolver set-up: [deploy](https://eth-sepolia.blockscout.com/tx/0xc231b0dde1cf48ac65c19b586b5b2004d4f8e3f08666265f0b08e4e38d19c995), [register `gov.payrun.eth`](https://eth-sepolia.blockscout.com/tx/0x7a2eb46289b8c30f847ae10e7c508003b4f56741a975a3f981b60057b0cfa2bd).

How the SDK was used, stated plainly: the account was minted through the official factory at the official catalogue address by ABI with `viem`, because the npm package-age guard on our machine was still holding back SDK 2.0.2 and contracts 2.0.0 at that time (they were published on December 2). The configuration and request scripts also call the account by its official ABI. `@bloxchain/sdk` 2.0.2 is used in the read-only check (`scripts/bloxchain/verify.mjs`), as it was when request #4 was first read back as COMPLETED.

## Verify it yourself

```bash
npm ci --ignore-scripts
node scripts/verify.mjs          # ENS roles, isolation, every recorded run against the mirror node; no keys
node scripts/bloxchain/verify.mjs  # Bloxchain governed account, request #4 and the two rejections; no keys
npm test                         # unit tests (node --test)
npm start                        # the demo page and /mcp on http://localhost:8080, read-only
```

## For AI agents

Find the treasury by name: `treasury.payrun.eth` → `agent-context` (what it does) and `agent-endpoint[mcp]` ([ENSIP-26](https://github.com/ensdomains/ensips/blob/master/ensips/26.md)). The MCP server is stateless JSON-RPC over HTTP POST and read-only. Tools: `list_runs`, `get_run` (live schedule status), `explain_decision`, `get_payee` (live ENS and Hedera facts), `get_mandate` (live allowance). There is no tool that pays, signs, schedules or cancels.

The accounts the treasury operates are listed on its name with each account's signed consent ([ENSIP-28](https://github.com/ensdomains/ensips/blob/master/ensips/28.md)): `accounts-chains`, `accounts[296]` (the Hedera account that pays) and `accounts[11155111]` (the key that writes its agent records). Check a proof with `verifyProof` in `scripts/add-owned-accounts.mjs`.

```bash
curl -s https://payrun.retailbox-automation.com/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_payee","arguments":{"name":"design.payrun.eth"}}}'
```

## Running a pay run (testnet keys needed)

```bash
# env: GROQ_API_KEY_PERSONAL, HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY
node src/payrun.mjs config/invoices.demo.json                          # read-only: evidence, decision, plan
node src/payrun.mjs config/invoices.demo.json --execute-hedera-testnet # swap, schedules, HCS, cancel-window watch, run record
node scripts/owner.mjs sign <scheduleId> --write                       # owner approves a held payout (HIP-755)
node scripts/route-change.mjs design agent --new-account --write       # the payee agent changes its route
```

## Platform findings

ENSv2 on Sepolia (v1.0.1, g3):
- The `contracts/deployments/sepolia` folder on `main` of `ensdomains/contracts-v2` lists older addresses than the `v1.0.1` tag; we used the tag.
- EAC roles are per resolver, so isolating agents from each other means one PermissionedResolver per payee.
- A direct `data(bytes32,string)` call on a PermissionedResolver proxy reverted for us; the same read through the Universal Resolver `resolve()` works.
- A Sepolia transaction sent with a legacy gas price stalled below the rising base fee; replacing it with an EIP-1559 transaction at the same nonce cleared it.

Hedera testnet (SDK `@hiero-ledger/sdk` 2.91.0):
- A schedule's `executed_timestamp` is the attempt time, not success. The result is on the scheduled transaction (`/transactions?timestamp=<executed_timestamp>`, row with `scheduled: true`).
- `setExpirationTime` needs `Timestamp.fromDate(...)`; `addHbarTransfer` numbers are HBAR, so use `Hbar.fromTinybars` for tinybars.
- HIP-755 `signSchedule()` from an EVM key works for an ECDSA-aliased owner, so a held payout can be approved from any EVM wallet.
- SaucerSwap V1 accepted the recipient's EVM alias where the long-zero address failed with `Safe token transfer failed!`.
- Fees are priced in USD, so in HBAR they move with the rate: creating an account cost more than 1 HBAR on December 4, and a 1 HBAR fee ceiling returned `INSUFFICIENT_TX_FEE`.
- The portal faucet gives 10 HBAR per address per day.

ERC-8004 on Sepolia:
- Registering with a fully on-chain `data:` URI is priced by its length: an 845-character registration file used 3,037,402 gas (about 3,600 gas per character), so keep the file short or host it.

Bloxchain on Sepolia:
- The official BasicFactory mint [used 76,738,279 gas](https://sepolia.etherscan.io/tx/0x1769fe5cf2b802b31ecc20d0875f05d1da86b7466da88c6d7e613c3dfc3a3774). PublicNode sometimes returned `OperationFailed` during estimation; Tenderly gave a usable estimate but refused the broadcast. Estimating on Tenderly and broadcasting on PublicNode worked after checking chain ID and nonce on both.
- The isolated resolver for `gov.payrun.eth` accepted a [request to grant one address-writing permission](https://eth-sepolia.blockscout.com/tx/0xef2cf641c40d4302e1bbf163902086e1c362137b8d261615a2cadb1cc28d8b23) (request #4, released on 06 Dec 2026 at 11:07:12 UTC). An early approval by the owner was rejected with `BeforeReleaseTime` and an approval by the agent with `NoPermission`; the owner's [approval after the release time](https://eth-sepolia.blockscout.com/tx/0x2d73f38c4ea4cca9cd4c422e1d8c99a43187a2ccf03c5bf3612eb77d50cc2948) completed and the permission now exists. See "Bloxchain: a governed permission for the resolver" above.
- A configuration batch can succeed outside and fail inside: the guard batch with a 1M internal gas allowance had a successful receipt and an inner `FAILED` record; 3M completed. Read the inner status (`readInnerOutcomes`), not only the receipt.

## Before the start and what is new

Planning documents (vision, design, spike checklist) were written before the hackathon started; no code, designs or assets existed before December 3, 2026 17:00 UTC. The first commit adds only the MIT license. Everything in this repository was written during the event. We did not reuse code from our earlier projects; we used their lessons about Hedera only as notes.

Libraries and references: `viem` 2.58.8 (MIT), `@hiero-ledger/sdk` 2.91.0 (Apache-2.0), `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0 (MPL-2.0, unmodified, from npm), ABI fragments of `ensdomains/contracts-v2` tag `v1.0.1` (MIT), the SaucerSwap V1 router interface, Groq's OpenAI-compatible API.

## How AI was used

Mikhail, the author, chose the concept, the sponsor tracks and the demo scenario. Payout execution uses test tokens only, and the model cannot override the policy or network controls. On December 3–4 we used Claude Opus in Claude Code to plan, write and test the core, check it on chain and draft the documentation. The demo page (`web/`, branch `web/demo-page`) and read-only MCP server (`server/`, branch `mcp/read-only-server`) were built by subagents on separate branches and merged after review. On December 5 we used ChatGPT (GPT-6.2 Sol) in the same coding environment to implement and validate the Bloxchain testnet integration and prepare the submission. On December 6 we used Claude Opus in Claude Code to move the Bloxchain scripts into this repository and write the read-only check `scripts/bloxchain/verify.mjs`. Planning documents and subagent briefs are in `docs/planning/` and `docs/ai/`. At runtime the treasury agent's decisions come from `openai/gpt-oss-120b` on Groq. The prompt is in `src/treasury-model.mjs`.

## Limits and things not solved

- Testnet only. "Test USDC" is the SaucerSwap testnet token `0.0.5449`, not money.
- A held payout is paid from the owner's own balance once signed; the swap covers only PAY rows.
- The swap and the schedules are separate transactions. If scheduling fails after the swap, the swapped test tokens stay with the owner and are used by the next run.
- Reads two blocks below the Sepolia head mean an ENS change becomes visible to the agent about 25 seconds later.
- The free Groq tier allows about 1,000 requests a day; the model is one input, and the policy and the network make the final call.

## License

MIT
