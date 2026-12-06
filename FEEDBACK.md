# Builder feedback: Bloxchain on Sepolia

Mikhail, author of Pay Run (ETHGlobal Agentic Markets, December 2026).

For Pay Run I used a separate governed account to control one ENSv2 resolver, `gov.payrun.eth`. The payee agent can request an address-writing permission there; it cannot approve the request. The owner approved it after the 24-hour delay, and the resolver now reports the permission. The Hedera payout flow is separate and does not depend on this. You can re-check everything below without keys: `node scripts/bloxchain/verify.mjs`.

## What I verified

- The official `createx-v1.1.0` Sepolia factory [minted the governed account](https://eth-sepolia.blockscout.com/tx/0x1769fe5cf2b802b31ecc20d0875f05d1da86b7466da88c6d7e613c3dfc3a3774) `0xd328a57225c2132B36cF3764C33858345b3A4a4a`. It used 76,738,279 gas. The account returned an 86,400-second delay and the expected owner and broadcaster.
- [Guard configuration](https://eth-sepolia.blockscout.com/tx/0x8321b3b7a8bbf57de102859c538727fda23b39682d32057933f082d8ace40bce) whitelisted exactly one resolver. [Role configuration](https://eth-sepolia.blockscout.com/tx/0xc621a60cea2d13991020006076955bd8c73ad2f36b938ecde06266afc2d4257e) granted request to the agent and direct approval/cancellation to the owner. It did not grant meta-approval for this operation.
- [Request #4](https://eth-sepolia.blockscout.com/tx/0xef2cf641c40d4302e1bbf163902086e1c362137b8d261615a2cadb1cc28d8b23) entered PENDING on December 5 at 11:07:12 UTC. Two RPCs independently showed release time 11:07:12 UTC the next day and `hasRoles=false` at the resolver.
- The owner was [rejected before release with BeforeReleaseTime](https://eth-sepolia.blockscout.com/tx/0x57e39ccb1f0071a2d148321261c01003a12caa046281dd680a7942a5b6e023fa). The payee agent was [rejected with NoPermission](https://eth-sepolia.blockscout.com/tx/0x145f322e0f27c464635b3765ea9ef27910bb5c7f51490bf803f257b36d82f5b7). Both receipts were reverted; after each, the request record was unchanged.
- On December 6 the owner [approved after release](https://eth-sepolia.blockscout.com/tx/0x2d73f38c4ea4cca9cd4c422e1d8c99a43187a2ccf03c5bf3612eb77d50cc2948) (block 12282560). Two RPCs returned `COMPLETED` and `hasRoles=true`. The official SDK 2.0.2 read the same `COMPLETED` record using the same account and catalogue.

## Where setup was difficult

PublicNode alternated between an estimate near 77.35M and `OperationFailed`. Tenderly returned a usable estimate but did not accept the broadcast; estimating there and sending through PublicNode worked. I would put this split-endpoint setup and current observed gas limits beside the first Sepolia example. I would also show the checks to do before rebroadcasting: chain ID, expected account template, nonce and receipt on an independent provider.

The first guard batch had a successful outer receipt but an inner FAILED status and empty returndata. Raising its internal gas allowance from 1M to 3M produced a COMPLETED operation with the exact expected whitelist. The role batch used a 5M internal allowance. A new builder needs to see both the inner status and the effective role checked in the first example, before reading about optional flows.

The SDK 2.0.2 and contracts 2.0.0 packages were published on December 2. My npm setup refuses packages younger than three days, so during the build I minted and configured the account through the official ABI and catalogue addresses, and used the SDK for read-back once it installed. A note in the docs on which SDK release matches the current official catalogue would help builders who pin or delay new packages.

Re-reading the rejected transactions a day later, one replay on the public RPC came back without revert bytes, and the same replay on a second endpoint returned them; the read-only check now falls back to a second endpoint for that and for pruned history. The SDK's `decodeRevert` then named both errors from the raw bytes without extra ABI work.

I would like one Sepolia recipe for an agent that can request but cannot approve: configure an isolated target, grant a single request permission, and show an authorised human approval after the delay. An example should state which methods actually wait for the delay and separate readiness from the eventual action.
