# How the AI work was directed

Pay Run was built with Claude Code. The build session wrote most of the code itself in small commits and handed two self-contained parts to Claude sub-agents, each on its own git worktree and branch. The briefs those sub-agents received are below, word for word except that local paths and internal tool names were shortened.

| Part | Brief | Branch | Merged in |
|---|---|---|---|
| Live demo page (`web/`) | [brief-demo-page.md](brief-demo-page.md) | `web/demo-page` | merge commit `ca2d790` |
| Read-only MCP server (`server/`) | [brief-mcp-server.md](brief-mcp-server.md) | `mcp/read-only-server` | merge commit `e47e387` |

The build session reviewed each result (tests, a live smoke run, screenshots at 390 and 1440 px) before merging, and fixed what broke after the merge (`d48b126`, `c9d6791`).

The model inside the product is separate from all of this: at runtime the treasury agent asks `openai/gpt-oss-120b` on Groq for a decision. That prompt is in `src/treasury-model.mjs`.
