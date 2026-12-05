/** Uniswap v3, Chainlink and token addresses on Ethereum mainnet (used by the mainnet fork test) */
export const MAINNET = {
  uniswap: { swapRouter02: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45" },
  chainlink: {
    ethUsd: "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419",
    usdcUsd: "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6",
  },
  tokens: {
    weth: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  },
  /** Uniswap's deepest USDC/WETH pool is the 0.05% one */
  usdcWethFee: 500,
} as const;
