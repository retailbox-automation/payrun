# Bloxchain scripts (Sepolia)

These are the scripts that set up the governed permission for `gov.payrun.eth`. They use `viem` and the official `@bloxchain/contracts` catalogue and ABI. `verify.mjs` also reads through `@bloxchain/sdk`.

## Check the deployed demo (no keys)

```bash
npm ci --ignore-scripts
node scripts/bloxchain/verify.mjs          # 13 PASS/FAIL lines, exit code 0 when all pass
node --test scripts/bloxchain/             # offline tests on recorded receipts
```

Optional: `SEPOLIA_RPC_URL` (default PublicNode) and `SEPOLIA_ARCHIVE_RPC_URL` (default Tenderly gateway). The second one is used when the first returns `pruned history unavailable` for old receipts or logs, and when a revert replay gets no revert bytes back. A saved run is in `docs/bloxchain-verify-run.txt`.

## Repeat it on Sepolia with your own keys

You need four separate Sepolia keys (owner, broadcaster, recovery, agent), a little Sepolia ETH on the owner and the broadcaster, and an ENSv2 Sepolia name you own (we used `payrun.eth`). The scripts check chain ID 11155111 before every write.

| Variable | Role |
|---|---|
| `SEPOLIA_OWNER_PRIVATE_KEY` | account owner: mints, signs meta-transactions, approves after the delay |
| `BLOX_SEPOLIA_BROADCASTER_PRIVATE_KEY` | sends the owner-signed configuration batches and pays their gas |
| `BLOX_SEPOLIA_RECOVERY_PRIVATE_KEY` | recovery role, only needed at mint |
| `SEPOLIA_AGENT_DESIGN_PRIVATE_KEY` | the agent: may only request the permission |

Run each step without `--write-sepolia` first; that only reads and simulates.

1. `node scripts/bloxchain/mint.cjs --read-only`, then `--write-sepolia`: official `BasicFactory.cloneBlox(owner, broadcaster, recovery, 86400)`. The account address comes from the `BloxCloned` event.
2. `node scripts/bloxchain/resolver.mjs --write-sepolia`: a new PermissionedResolver proxy for `gov.<your name>`. Its only admin is the governed account.
3. `node scripts/bloxchain/pending.mjs guard --write-sepolia`: registers `grantSetterRoles(bytes,address)` and whitelists only that resolver.
4. `node scripts/bloxchain/pending.mjs roles --write-sepolia`: role `PAYEE_AGENT` with request only; owner gets direct approve and cancel; no meta-approve on this selector.
5. `node scripts/bloxchain/pending.mjs request --write-sepolia`: the agent's time-locked request (PENDING for 24 hours).
6. After the release time: `node scripts/bloxchain/pending.mjs approve --write-sepolia` (`BLOX_REQUEST_ID`, default 4).

The account address, resolver and the broadcaster/recovery addresses of our demo are constants at the top of `resolver.mjs`, `pending.mjs` and `verify.mjs`; change them to yours.

Notes from our run:
- Steps 1 and 3–4 were estimated on the Tenderly gateway and broadcast through PublicNode; PublicNode estimates alternated with `OperationFailed`, and Tenderly refused the broadcast.
- The configuration batches carry their own internal gas allowance. The guard batch at 1M had a successful outer receipt and an inner `FAILED` record; 3M completed. The role batch used 5M. Read the inner status, not only the receipt.
- The `approve` step was added to this script for the repository, from the transaction that approved request #4 (`approveTimeLockExecution(4)` sent by the owner). This copy has not been run against the network.
