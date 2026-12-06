import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Action, ConnectClient, ConnectError } from "./client.js";

// The tools an AI agent gets. Their descriptions are written for the model: what each does, and the rules it works
// within, so it can plan instead of finding the limits by trial and error.

const MARKETS = ["aave-v3", "compound-v3", "morpho-vault", "aave-horizon", "morpho-usd3", "morpho-mfone"] as const;
const amount = z.union([z.number().positive(), z.literal("all")]);

const INSTRUCTIONS = `You are connected to a TRECC agent account on Ethereum Sepolia (testnet): an on-chain account with
USDC credit that you can put to work. Start with \`account\` and \`limits\`. Every action is checked by TRECC's guardrails
before anything is signed, and again on-chain. A blocked action costs nothing and tells you why: read the reason and
adjust, don't retry the same thing. Before buying any token other than USDC or WETH, run \`check_token\`: TRECC inspects it
on-chain (contract, Chainlink price, Uniswap liquidity) and says whether borrowed money may go into it. The credit must be
repaid, so \`result\` (value minus what is owed) is the score.`;

// TRECC's logo, shown by MCP clients next to the connector's name
const icon = (() => {
  try {
    const png = readFileSync(new URL("../assets/trecc.png", import.meta.url)).toString("base64");
    return [{ src: `data:image/png;base64,${png}`, mimeType: "image/png", sizes: ["128x128"] }];
  } catch {
    return undefined;
  }
})();

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });

export function createServer(client: ConnectClient): McpServer {
  const server = new McpServer({ name: "trecc-connect", title: "TRECC", version: "0.1.0", icons: icon }, { instructions: INSTRUCTIONS });

  const run = async (action: Action) => {
    try {
      const r = await client.act(action);
      const head =
        r.outcome === "executed"
          ? `DONE: ${r.detail}${r.txHashes.length ? `\n${r.txHashes.map((h) => `https://sepolia.etherscan.io/tx/${h}`).join("\n")}` : ""}`
          : r.outcome === "blocked"
            ? `BLOCKED by TRECC's guardrails (nothing was sent): ${r.detail}`
            : `FAILED (nothing changed): ${r.detail}`;
      return text(`${head}\n\nAccount now:\n${JSON.stringify(r.account, null, 2)}`);
    } catch (err) {
      if (err instanceof ConnectError) return { ...text(err.message), isError: true };
      throw err;
    }
  };
  const read = async (get: () => Promise<unknown>) => {
    try {
      return text(await get());
    } catch (err) {
      if (err instanceof ConnectError) return { ...text(err.message), isError: true };
      throw err;
    }
  };

  server.registerTool(
    "account",
    {
      title: "Account",
      description: "The account now: USDC idle and in each market, other tokens held (with their USD price), total value, the credit (borrowed, to repay, deposit), the result so far, and today's usage against the daily limits.",
      annotations: { readOnlyHint: true },
    },
    () => read(() => client.account()),
  );

  server.registerTool(
    "limits",
    {
      title: "Limits",
      description: "The guardrails this account works within: the markets it may use, the tokens it may swap and the most per swap, the daily swap limit, the price check, and what is never allowed.",
      annotations: { readOnlyHint: true },
    },
    () => read(() => client.limits()),
  );

  server.registerTool(
    "check_token",
    {
      title: "Token risk check",
      description: "Ask TRECC to inspect a token live on-chain before any money goes into it: is it a real ERC-20 (and can its owner change it), does it have a live Chainlink price, and is there enough USDC liquidity on Uniswap to sell it back. Returns a tier and whether the account may buy it with its credit. Takes a name (weth, link, meme) or a contract address.",
      inputSchema: { token: z.string().min(1).max(42).describe("Token name or contract address") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ token }) => read(() => client.checkToken(token)),
  );

  server.registerTool(
    "swap",
    {
      title: "Swap on Uniswap",
      description: "Swap on Uniswap v3: sell `amount` of one approved token for another (USDC to WETH, or WETH to USDC). The price must be within 2% of Chainlink's, the output always comes back to this account, and there are per-swap and per-day limits (see `limits`). Any other token is put through TRECC's token risk check first and refused if it fails (see `check_token`).",
      inputSchema: { from: z.string().describe("Token to sell, e.g. usdc"), to: z.string().describe("Token to buy, e.g. weth"), amount: amount.describe('How much of `from` to sell, or "all"') },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    ({ from, to, amount }) => run({ type: "swap", from, to, amount }),
  );

  server.registerTool(
    "supply",
    {
      title: "Supply USDC to a market",
      description: "Put idle USDC to work in a lending market the account may use (see `limits`). Higher-yield markets hold at most a set amount per account.",
      inputSchema: { protocol: z.enum(MARKETS), amount: z.number().positive().describe("USDC") },
    },
    ({ protocol, amount }) => run({ type: "supply", protocol, amount }),
  );

  server.registerTool(
    "withdraw",
    {
      title: "Withdraw USDC from a market",
      description: "Take USDC out of a market back to the account.",
      inputSchema: { protocol: z.enum(MARKETS), amount: amount.describe('USDC, or "all"') },
    },
    ({ protocol, amount }) => run({ type: "withdraw", protocol, amount }),
  );

  server.registerTool(
    "move",
    {
      title: "Move USDC between markets",
      description: "Withdraw USDC from one market and supply it to another in one step.",
      inputSchema: { from: z.enum(MARKETS), to: z.enum(MARKETS), amount: amount.describe('USDC, or "all"') },
    },
    ({ from, to, amount }) => run({ type: "move", from, to, amount }),
  );

  server.registerTool(
    "exit",
    {
      title: "Close the account",
      description: "Close everything and repay the credit: TRECC withdraws from every market and repays. The account stops for good. Only use this when the user asks for it.",
      inputSchema: { reason: z.string().max(280).describe("Why the account is being closed") },
      annotations: { destructiveHint: true },
    },
    ({ reason }) => run({ type: "exit", reason }),
  );

  return server;
}
