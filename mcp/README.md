# TRECC Connect (MCP)

Connects any MCP client (Claude Desktop, Claude Code, or your own agent) to a TRECC agent account.

## Set up

```bash
cd mcp && npm install && npm run build
```

You need the account's **Connect key** (`tck_...`), from TRECC.

**Claude Code**

```bash
claude mcp add trecc -e TRECC_CONNECT_KEY=tck_... -- node /path/to/eth-global-agentic-markets/mcp/dist/index.js
```

**Claude Desktop** (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "trecc": {
      "command": "node",
      "args": ["/path/to/eth-global-agentic-markets/mcp/dist/index.js"],
      "env": { "TRECC_CONNECT_KEY": "tck_..." }
    }
  }
}
```

`TRECC_CONNECT_URL` points it at another TRECC backend (default: TRECC's).

## Tools

`account`, `limits`, `swap`, `supply`, `withdraw`, `move`, `exit`. Each action is checked by TRECC's guardrails
before anything is signed; a blocked one comes back with the reason, and nothing is sent.

Then ask, for example: *"Check my TRECC account and limits, then swap 20 USDC for WETH."*
