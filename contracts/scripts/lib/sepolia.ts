/** Uniswap v3, Chainlink and token addresses on Sepolia */
export const SEPOLIA = {
  uniswap: {
    factory: "0x0227628f3F023bb0B980b67D528571c95c6DaC1c",
    positionManager: "0x1238536071E1c677A632429e3655c799b22cDA52",
    swapRouter02: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
    quoterV2: "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3",
  },
  chainlink: {
    ethUsd: "0x694AA1769357215DE4FAC081bf1f309aDC325306",
    usdcUsd: "0xA2F78ab2355fe2f984D808B5CeE7FD0A93D5270E",
  },
  tokens: {
    weth: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
    /** TRECC test USDC (6 decimals) */
    usdc: "0x5Bc3ccFc46f9faEf5F772789b476a8aBf874b6A7",
  },
} as const;

export const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
];

export const CHAINLINK_ABI = ["function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)", "function decimals() view returns (uint8)"];

export const POSITION_MANAGER_ABI = [
  "function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)",
  "function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)",
];

export const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)",
];

export const WETH_ABI = [...ERC20_ABI, "function deposit() payable"];
