import * as fs from "fs";
import * as path from "path";
import { ethers, network } from "hardhat";

import { CHAINLINK_ABI, ERC20_ABI, POSITION_MANAGER_ABI, ROUTER_ABI, SEPOLIA } from "./lib/sepolia";
import { rangeAround, sqrtPriceX96 } from "./lib/pool-math";

// Brings the tUSDC/WETH pool back to the Chainlink price. On mainnet, arbitrage bots do this all the time; on Sepolia
// nobody trades our pool, so its price stays where it was while ETH moves, and the swap adapter (rightly) refuses
// swaps once the pool is more than 2% off the oracle. This is our own arbitrage bot:
//   1. take our liquidity out, leaving a sliver so the pool still has a price to move
//   2. a small swap pushes the pool's price to Chainlink's (the price limit stops it exactly there)
//   3. put the liquidity back, ±20% around the new price
//
//   npm run rebalance:rehearse   on a copy of Sepolia (nothing is sent)
//   npm run rebalance:sepolia    the real thing

const { usdc: USDC, weth: WETH } = SEPOLIA.tokens;
const FEE = 3000;
const RANGE_PCT = 20;
const KEEP_PER_MILLE = 1n; // liquidity left in the old position while the price moves

const POSITIONS_ABI = [
  ...POSITION_MANAGER_ABI,
  "function balanceOf(address) view returns (uint256)",
  "function tokenOfOwnerByIndex(address, uint256) view returns (uint256)",
  "function positions(uint256) view returns (uint96, address, address token0, address token1, uint24 fee, int24, int24, uint128 liquidity, uint256, uint256, uint128, uint128)",
  "function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline)) payable returns (uint256, uint256)",
  "function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max)) payable returns (uint256, uint256)",
];
const POOL_ABI = ["function slot0() view returns (uint160 sqrtPriceX96, int24, uint16, uint16, uint16, uint8, bool)", "function liquidity() view returns (uint128)"];
const MAX_U128 = (1n << 128n) - 1n;

/** ETH price in USD from a pool's sqrtPriceX96 (token0 = tUSDC, 6 decimals; token1 = WETH, 18) */
const ethPrice = (sqrtP: bigint) => 1e12 / (Number(sqrtP) / 2 ** 96) ** 2;

async function main() {
  const [me] = await ethers.getSigners();
  const deployments = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "deployments", "sepolia.json"), "utf8"));
  const pool = await ethers.getContractAt(POOL_ABI, deployments.usdcWethPool);
  const positions = await ethers.getContractAt(POSITIONS_ABI, SEPOLIA.uniswap.positionManager);
  const router = await ethers.getContractAt(ROUTER_ABI, SEPOLIA.uniswap.swapRouter02);
  const usdc = await ethers.getContractAt(ERC20_ABI, USDC);
  const weth = await ethers.getContractAt(ERC20_ABI, WETH);
  const deadline = async () => (await ethers.provider.getBlock("latest"))!.timestamp + 1800;
  const send = async (label: string, tx: Promise<{ wait: () => Promise<unknown>; hash: string }>) => {
    const t = await tx;
    await t.wait();
    console.log(`   ${label}: ${t.hash}`);
  };

  // Where Chainlink says the pool should be
  const [, eth] = await (await ethers.getContractAt(CHAINLINK_ABI, SEPOLIA.chainlink.ethUsd)).latestRoundData();
  const [, usd] = await (await ethers.getContractAt(CHAINLINK_ABI, SEPOLIA.chainlink.usdcUsd)).latestRoundData();
  const target = sqrtPriceX96(1_000_000n * 10n ** 6n, (1_000_000n * usd * 10n ** 18n) / eth);
  const [before] = await pool.slot0();
  const off = (ethPrice(before) / ethPrice(target) - 1) * 100;
  console.log(`${network.name === "hardhat" ? "REHEARSAL on a copy of Sepolia" : "Sepolia"} · ${me.address}`);
  console.log(`Pool: ETH $${ethPrice(before).toFixed(2)} · Chainlink: $${ethPrice(target).toFixed(2)} · ${off >= 0 ? "+" : ""}${off.toFixed(2)}%`);
  if (Math.abs(off) < 0.3) {
    console.log("Already within 0.3% of Chainlink: nothing to do.");
    return;
  }

  // 1. Our positions in this pool
  const ids: bigint[] = [];
  for (let i = 0n; i < (await positions.balanceOf(me)); i++) {
    const id = await positions.tokenOfOwnerByIndex(me, i);
    const p = await positions.positions(id);
    if (p.token0.toLowerCase() === USDC.toLowerCase() && p.token1.toLowerCase() === WETH.toLowerCase() && p.fee === BigInt(FEE) && p.liquidity > 0n) ids.push(id);
  }
  if (ids.length === 0) throw new Error("No liquidity of ours in the tUSDC/WETH pool.");
  console.log(`\n1. Take out the liquidity (positions ${ids.join(", ")})`);
  for (const id of ids) {
    const { liquidity } = await positions.positions(id);
    const out = liquidity - (liquidity * KEEP_PER_MILLE) / 1000n;
    await send(`decrease #${id}`, positions.decreaseLiquidity({ tokenId: id, liquidity: out, amount0Min: 0, amount1Min: 0, deadline: await deadline() }));
    await send(`collect #${id}`, positions.collect({ tokenId: id, recipient: me.address, amount0Max: MAX_U128, amount1Max: MAX_U128 }));
  }

  // 2. Move the price: selling WETH raises the pool's WETH-per-USDC price (cheaper ETH), selling tUSDC lowers it
  const sellWeth = target > before;
  const [tokenIn, tokenOut] = sellWeth ? [weth, usdc] : [usdc, weth];
  const balance = await tokenIn.balanceOf(me);
  console.log(`\n2. Move the pool to the Chainlink price (selling ${sellWeth ? "WETH" : "tUSDC"}, stops at the price)`);
  await send("approve", tokenIn.approve(router, balance));
  await send(
    "swap",
    router.exactInputSingle({ tokenIn: await tokenIn.getAddress(), tokenOut: await tokenOut.getAddress(), fee: FEE, recipient: me.address, amountIn: balance, amountOutMinimum: 0, sqrtPriceLimitX96: target }),
  );
  const [moved] = await pool.slot0();
  console.log(`   pool now: ETH $${ethPrice(moved).toFixed(2)}`);

  // 3. Liquidity back in, around the new price
  const a0 = await usdc.balanceOf(me);
  const a1 = await weth.balanceOf(me);
  const [lower, upper] = rangeAround(moved, RANGE_PCT, FEE);
  console.log(`\n3. Put ${Number(a0) / 1e6} tUSDC + ${ethers.formatEther(a1)} WETH back, ±${RANGE_PCT}%`);
  await send("approve tUSDC", usdc.approve(positions, a0));
  await send("approve WETH", weth.approve(positions, a1));
  await send("mint", positions.mint({ token0: USDC, token1: WETH, fee: FEE, tickLower: lower, tickUpper: upper, amount0Desired: a0, amount1Desired: a1, amount0Min: 0, amount1Min: 0, recipient: me.address, deadline: await deadline() }));

  const [after] = await pool.slot0();
  console.log(`\nDone. Pool: ETH $${ethPrice(after).toFixed(2)} · Chainlink: $${ethPrice(target).toFixed(2)} · liquidity ${await pool.liquidity()}`);
  console.log(`Left in the wallet: ${Number(await usdc.balanceOf(me)) / 1e6} tUSDC, ${ethers.formatEther(await weth.balanceOf(me))} WETH`);

  // Rehearsal only: a 20 tUSDC swap through the adapter must now pass the price check
  if (network.name === "hardhat") {
    const adapter = await ethers.getContractAt("TRECCSwapAdapter", deployments.swapAdapter);
    const fund = await ethers.getImpersonatedSigner("0xf1A29300bA36E03cD5bCe9068014b90950AaA8B2");
    await (await me.sendTransaction({ to: fund.address, value: ethers.parseEther("0.05") })).wait();
    await (await usdc.connect(fund).transfer(me.address, 20_000_000n)).wait();
    await (await usdc.approve(adapter, 20_000_000n)).wait();
    const got = await weth.balanceOf(me);
    await (await adapter.swap(USDC, WETH, 20_000_000n, await adapter.fairMinimumOut(USDC, WETH, 20_000_000n))).wait();
    console.log(`Rehearsal: 20 tUSDC -> ${ethers.formatEther((await weth.balanceOf(me)) - got)} WETH through the adapter`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
