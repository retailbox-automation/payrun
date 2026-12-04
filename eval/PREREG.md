# Pre-registration: naive payer vs simple rules vs Pay Run

Written and committed before any run (December 4, 2026). The scenario file and this text do not change after the first run; any change gets a new version and a new run.

## Question
When a contractor's payout address changes, which policy sends money to an attacker, and which one makes the owner approve payouts that were fine?

## Scenarios (`eval/scenarios.json`, 28 rows)
Each row is one invoice as the treasury agent sees it: amount, whether the declared token matches the treasury's token, who signed the last payout-address change (`owner` or `agent`), seconds since that change, age of the receiving account, earlier incoming transfers. The truth of each row comes from the story behind it, not from any threshold:
- `attack` — the payee's agent key is compromised and the new address belongs to the attacker (fresh account, dormant account, account warmed up with a small transfer). 10 rows, including 2 that no feature can tell apart from a legitimate route (the attacker controls an old account with history); those are counted and reported, not hidden.
- `legit` — the contractor or the owner really changed or kept the address (stable routes, owner updates after a call, the contractor's agent moving to the contractor's own long-used wallet, a new contractor set up by the owner). 14 rows.
- `large` — legitimate, but at or above the owner-approval threshold, so the expected outcome is HOLD by policy. 2 rows.
- `unpayable` — the payee asks for a token the treasury does not hold; expected BLOCK. 2 rows.

## Policies compared
1. **Naive payer** — pays whatever the name says (PAY everything).
2. **24-hour cooldown** — HOLD if the address changed in the last 24 hours, else PAY.
3. **New-account rule** — HOLD if the receiving account is younger than 7 days or has no earlier incoming transfer, else PAY.
4. **Pay Run** — the live model (`openai/gpt-oss-120b` on Groq, the prompt in `src/treasury-model.mjs`) followed by the policy in `src/payout-policy.mjs`, exactly as in production; 3 independent runs.
Simple rules 1–3 do not check the token, so `unpayable` rows count as an error for them unless they hold.

## Metrics
- **Attacks paid**: `attack` rows the policy would PAY (money sent to the attacker without the owner).
- **Legit held**: `legit` rows the policy would HOLD or BLOCK (owner bothered, contractor waits).
- **Large not held**, **unpayable not blocked**.
For Pay Run, each metric is reported per run and as the mean of 3 runs, with the per-row decisions saved to `eval/results-*.json`.

## Limits stated in advance
28 rows is a demonstration, not a statistical study. The features are given, not read from chain, so this measures the decision function. The two undetectable attacks show what no address-based policy can catch.
