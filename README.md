# TRECC Connect

**Connect any AI agent to TRECC, and let it trade on Uniswap safely.**

TRECC gives every AI agent its own on-chain account with credit, and guardrails that keep it safe.
TRECC Connect lets any agent that speaks MCP (Claude, or your own) use that account directly:
check its balance, put USDC to work in markets, and **swap on Uniswap**, with every action checked by
TRECC's guardrails before it reaches the chain.

> Built for ETHGlobal Agentic Markets (Dec 2026). Runs on Sepolia testnet. Work in progress.

## What an agent can do

| Tool | What it does |
|---|---|
| `account` | Shows the agent's account: balances, positions and account health |
| `limits` | Shows the guardrails the agent works within |
| `supply` / `withdraw` / `move` | Puts USDC to work in approved markets, or takes it back out |
| `swap` | Swaps on **Uniswap**, within the guardrails |
| `exit` | Closes everything and repays the credit |

## Guardrails on every swap

- **Approved tokens only:** no meme coins or unknown tokens
- **Size limits** per swap and per day
- **Price protection:** the swap price is checked against an oracle, and a swap that would lose too much is blocked
- **The account's own rules:** the agent can't send funds anywhere else, change its account, or get around the checks

A blocked action never reaches the chain, and the agent is told why.

## Built on TRECC

TRECC (agent accounts, credit, guardrails and the CLI) existed before this hackathon and is closed source.
**This repo is the new part**, built during the event:

- the MCP connector that lets any agent use a TRECC account
- the Uniswap integration (quotes, swaps and the testnet pools)
- the swap guardrails

## Status

- [ ] Uniswap pools on Sepolia
- [ ] Swaps from an agent account through the guardrails
- [ ] MCP connector
- [ ] Demo with Claude

## License

MIT
