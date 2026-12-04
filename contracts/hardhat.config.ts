import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const accounts = process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 200 } },
  },
  paths: { sources: "src" },
  networks: {
    hardhat: {
      // FORK_SEPOLIA=1 runs against a local copy of Sepolia: the real Uniswap v3 contracts and Chainlink feeds
      ...(process.env.FORK_SEPOLIA && process.env.SEPOLIA_RPC_URL ? { forking: { url: process.env.SEPOLIA_RPC_URL } } : {}),
    },
    ...(process.env.SEPOLIA_RPC_URL ? { sepolia: { url: process.env.SEPOLIA_RPC_URL, accounts } } : {}),
  },
  mocha: { timeout: 120_000 },
};

export default config;
