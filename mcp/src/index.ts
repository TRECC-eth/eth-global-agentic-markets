#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConnectClient } from "./client.js";
import { createServer } from "./server.js";

// TRECC Connect for any MCP client (Claude Desktop, Claude Code, or your own agent), over stdio.
//   TRECC_CONNECT_KEY   the account's Connect key (tck_...)
//   TRECC_CONNECT_URL   the TRECC backend (defaults to TRECC's)

const key = process.env.TRECC_CONNECT_KEY?.trim();
const url = process.env.TRECC_CONNECT_URL?.trim() || "https://api.trecc.finance";
if (!key) {
  console.error("Set TRECC_CONNECT_KEY to your account's Connect key.");
  process.exit(1);
}

await createServer(new ConnectClient(url, key)).connect(new StdioServerTransport());
console.error(`TRECC Connect ready (${url})`);
