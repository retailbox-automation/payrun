# How the AI work was directed

Pay Run was built with Claude Code. The build session wrote most of the code itself in small commits and handed two self-contained parts to Claude sub-agents, each on its own git worktree and branch. The briefs those sub-agents received are below, word for word except that local paths and internal tool names were shortened.

| Part | Brief | Branch | Merged in |
|---|---|---|---|
| Live demo page (`web/`) | [brief-demo-page.md](brief-demo-page.md) | [`web/demo-page`](https://github.com/retailbox-automation/payrun/tree/web/demo-page) | merge commit [`1c49739`](https://github.com/retailbox-automation/payrun/commit/1c497394b8d5489116810b6ef8f37862a26e1f24) |
| Read-only MCP server (`server/`) | [brief-mcp-server.md](brief-mcp-server.md) | [`mcp/read-only-server`](https://github.com/retailbox-automation/payrun/tree/mcp/read-only-server) | merge commit [`8e78730`](https://github.com/retailbox-automation/payrun/commit/8e7873015540875df0665c6d8c42edf9be99599c) |

The build session reviewed each result (tests, a live smoke run, screenshots at 390 and 1440 px) before merging, and fixed what broke after the merge ([`d396855`](https://github.com/retailbox-automation/payrun/commit/d396855775ed43b5ad79ffc302d148c060be17a6), [`0e41caf`](https://github.com/retailbox-automation/payrun/commit/0e41caf9b54183db7351fea30f6ccab1a347c681)).

The model inside the product is separate from all of this: at runtime the treasury agent asks `openai/gpt-oss-120b` on Groq for a decision. That prompt is in `src/treasury-model.mjs`.
