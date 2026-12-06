import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ConnectClient } from "../dist/client.js";
import { createServer } from "../dist/server.js";

// An MCP client (as Claude would be) talks to the connector, which talks to a fake TRECC Connect API
async function connect(answer) {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : undefined });
    const { status = 200, json } = answer(url, init);
    return new Response(JSON.stringify(json), { status });
  };
  const server = createServer(new ConnectClient("http://trecc.test", "tck_x_y", fakeFetch));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return { client, calls };
}

const account = { usdc: { idle: 480 }, tokens: { weth: { amount: 0.0148 } } };

test("the agent sees the TRECC tools", async () => {
  const { client } = await connect(() => ({ json: {} }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["account", "check_token", "exit", "limits", "move", "supply", "swap", "withdraw"]);
  assert.match(client.getInstructions(), /guardrails/);
});

test("a swap is forwarded with the account's key, and the result links the transaction", async () => {
  const { client, calls } = await connect(() => ({ json: { outcome: "executed", detail: "swap 20 USDC for WETH", txHashes: ["0xabc"], account } }));
  const res = await client.callTool({ name: "swap", arguments: { from: "usdc", to: "weth", amount: 20 } });
  assert.deepEqual(calls[0], { url: "http://trecc.test/api/connect/actions", method: "POST", auth: "Bearer tck_x_y", body: { type: "swap", from: "usdc", to: "weth", amount: 20 } });
  assert.match(res.content[0].text, /^DONE: swap 20 USDC for WETH\nhttps:\/\/sepolia\.etherscan\.io\/tx\/0xabc/);
  assert.notEqual(res.isError, true);
});

test("a blocked action comes back as a readable reason, not a failure", async () => {
  const { client } = await connect(() => ({ json: { outcome: "blocked", detail: "MEME isn't an approved token", txHashes: [], account } }));
  const res = await client.callTool({ name: "swap", arguments: { from: "usdc", to: "meme", amount: 10 } });
  assert.match(res.content[0].text, /^BLOCKED by TRECC's guardrails \(nothing was sent\): MEME isn't an approved token/);
  assert.notEqual(res.isError, true);
});

test("an invalid key or an unreachable TRECC is reported as an error", async () => {
  const { client } = await connect(() => ({ status: 401, json: { error: "Missing or invalid Connect key." } }));
  const res = await client.callTool({ name: "account", arguments: {} });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /invalid Connect key/);
});

test("check_token asks TRECC's risk check about the token and shows what it found", async () => {
  const report = { token: "link", tier: "illiquid", allowed: false, verdict: "Blocked: LINK has a trusted price but not enough liquidity to sell it back." };
  const { client, calls } = await connect(() => ({ json: report }));
  const res = await client.callTool({ name: "check_token", arguments: { token: "link" } });
  assert.deepEqual(calls[0].url, "http://trecc.test/api/connect/tokens/link");
  assert.equal(calls[0].method, "GET");
  assert.match(res.content[0].text, /"tier": "illiquid"/);
});
