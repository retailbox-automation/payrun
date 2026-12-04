# Run record — `payrun.run/1`

Every live run of the treasury agent writes one public JSON file to `web/data/runs/<runId>.json`
and puts its id first in `web/data/runs/index.json` (newest first). The demo page and the read-only MCP server use these
files only as an index: every status they show is re-read live from Sepolia and the Hedera mirror node.
A run record never contains keys, seeds, API tokens or personal data — only public testnet identifiers.

Amounts are strings of the token's smallest unit (token `0.0.5449`, 6 decimals). Hedera timestamps are
`seconds.nanos` strings as the mirror node prints them. `null` means "not recorded", never "zero".

```jsonc
{
  "schema": "payrun.run/1",
  "runId": "string",                     // unique, also the invoice-id prefix
  "startedAt": "ISO-8601 Z", "finishedAt": "ISO-8601 Z | null",
  "ens": {
    "chainId": 11155111,
    "rpc": "https://ethereum-sepolia-rpc.publicnode.com",
    "universalResolver": "0xeeeeeeee14d718c2b47d9923deab1335e144eeee",
    "parent": "payrun.eth"
  },
  "hedera": {
    "network": "testnet",
    "mirror": "https://testnet.mirrornode.hedera.com/api/v1",
    "token": "0.0.5449", "tokenDecimals": 6,
    "owner": "0.0.11713633", "treasury": "0.0.11713644", "topic": "0.0.11717624"
  },
  "limits": { "fundingCap": "500000", "approvalThreshold": "200000", "freshSeconds": 900 },
  "payees": [{
    "name": "design.payrun.eth",
    "resolver": "0x…", "owner": "0x…", "agent": "0x…",   // agent = key allowed to edit this name's payout records
    "address": "0x…",                                     // current ENSIP-11 address, coinType 2147483944
    "accountId": "0.0.…",                                 // Hedera account behind that EVM address
    "preference": "0x…",                                  // ENSIP-31 payment-preference bytes (ERC-7930)
    "tokenMatches": true,
    "changeAuthor": "agent | owner | unknown",            // who signed the last AddressUpdated
    "changeTx": "0x… | null",                             // Sepolia tx of the last AddressUpdated
    "changeBlockTime": "ISO-8601 Z | null",
    "secondsSinceChange": 0, "accountAgeSeconds": 0, "priorTransfers": 0
  }],
  "rows": [{
    "id": "string", "name": "design.payrun.eth", "required": "50000",
    "modelDecision": "PAY | HOLD | BLOCK | null",          // what the model proposed
    "disposition": "PAY | HOLD | BLOCK",                  // what the policy allowed
    "reason": "string",
    "payout": null | {
      "mode": "allowance | owner",                        // allowance = PAY after cancel window; owner = HOLD, needs owner signature
      "scheduleId": "0.0.…", "txId": "0.0.…-seconds-nanos", "scheduledTxId": "0.0.…-seconds-nanos",
      "expiry": "seconds.nanos"
    },
    "audit": null | { "topic": "0.0.…", "sequence": 0, "consensusTimestamp": "seconds.nanos" }
  }],
  "swap": null | { "units": "…", "txId": "…", "maxInputTinybar": "…", "fundingTx": "…" },
  "actions": [                                             // later human/agent actions on this run
    { "type": "cancel", "scheduleId": "0.0.…", "txId": "…", "at": "ISO-8601 Z" },
    { "type": "owner-sign", "scheduleId": "0.0.…", "evmTx": "0x…", "at": "ISO-8601 Z" },
    { "type": "agent-rotate", "name": "…", "sepoliaTx": "0x…", "at": "ISO-8601 Z" }
  ]
}
```

## How a schedule's live status is derived (mirror node)
- `GET /schedules/{id}`: `deleted: true` → **cancelled in window**.
- `executed_timestamp: null` and now < `expiration_time` → **waiting** (PAY: "goes in mm:ss"; HOLD: "needs owner signature").
- `executed_timestamp` set → `GET /transactions?timestamp={executed_timestamp}` (the row with `scheduled: true`):
  `SUCCESS` → **paid** (show the token transfer to the payee); `INVALID_SIGNATURE` → **expired, owner did not sign**;
  anything else → show the result code as is.
- `executed_timestamp` is only the attempt time — never treat it as success on its own.
