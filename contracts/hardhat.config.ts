import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const accounts = process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [];

// FORK=sepolia or FORK=mainnet runs the local network on a copy of that chain (real Uniswap v3 + Chainlink)
const forkUrl =
  process.env.FORK === "mainnet" ? process.env.MAINNET_RPC_URL : process.env.FORK === "sepolia" ? process.env.SEPOLIA_RPC_URL : undefined;

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 200 } },
  },
  paths: { sources: "src" },
  networks: {
    hardhat: {
      ...(forkUrl ? { forking: { url: forkUrl } } : {}),
      // On a fork, the deploy wallet keeps its real token balances (and 2 ETH, as on Sepolia), so a deploy can be rehearsed before sending it for real
      ...(forkUrl && process.env.PRIVATE_KEY
        ? { accounts: [{ privateKey: process.env.PRIVATE_KEY, balance: "2000000000000000000" }, ...testAccounts()] }
        : {}),
    },
    ...(process.env.SEPOLIA_RPC_URL ? { sepolia: { url: process.env.SEPOLIA_RPC_URL, accounts } } : {}),
  },
  etherscan: { apiKey: process.env.ETHERSCAN_API_KEY ?? "" },
  sourcify: { enabled: false },
  mocha: { timeout: 180_000 },
};

/** A few funded accounts for tests (well-known Hardhat test keys, never used on a real network) */
function testAccounts() {
  return [
    "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
    "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  ].map((privateKey) => ({ privateKey, balance: "10000000000000000000000" }));
}

export default config;
