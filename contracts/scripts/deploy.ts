import * as fs from "fs";
import * as path from "path";
import { ethers, network } from "hardhat";

import { CHAINLINK_ABI, ERC20_ABI, POSITION_MANAGER_ABI, SEPOLIA, WETH_ABI } from "./lib/sepolia";
import { fullRange, rangeAround, sortTokens, sqrtPriceX96 } from "./lib/pool-math";

// Sets up TRECC Connect's swaps on Sepolia, one step at a time. Every step is recorded in deployments/<network>.json,
// so running it again only does what's left.
//   npm run deploy:rehearse   a dry run on a copy of Sepolia (nothing is sent)
//   npm run deploy:sepolia    the real thing

const { usdc: USDC, weth: WETH } = SEPOLIA.tokens;
const USDC_WETH_FEE = 3000; // 0.3%
const MEME_FEE = 10000; // 1%

/** How much goes into each pool, and the swap limits */
const PLAN = {
  usdcWethPool: { usdc: 2_500n * 10n ** 6n, rangePct: 20 },
  memePool: { usdc: 250n * 10n ** 6n, memePerUsdc: 1_000n }, // MEME at $0.001
  maxSwap: { usdc: 150n * 10n ** 6n, weth: ethers.parseEther("0.1") },
};

type Record_ = Record<string, string>;
const file = path.join(__dirname, "..", "deployments", `${network.name === "hardhat" ? "rehearsal" : network.name}.json`);
const saved: Record_ = fs.existsSync(file) && network.name !== "hardhat" ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const save = (key: string, value: string) => {
  saved[key] = value;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(saved, null, 2) + "\n");
};
const step = (n: string, text: string) => console.log(`\n${n}. ${text}`);
const done = async (tx: { wait: () => Promise<unknown>; hash: string }) => {
  await tx.wait();
  console.log(`   tx ${tx.hash}`);
};

async function main() {
  const [deployer] = await ethers.getSigners();
  const usdc = await ethers.getContractAt(ERC20_ABI, USDC);
  const weth = await ethers.getContractAt(WETH_ABI, WETH);
  const positions = await ethers.getContractAt(POSITION_MANAGER_ABI, SEPOLIA.uniswap.positionManager);
  const factory = await ethers.getContractAt(["function getPool(address,address,uint24) view returns (address)"], SEPOLIA.uniswap.factory);
  const ethUsd = await ethers.getContractAt(CHAINLINK_ABI, SEPOLIA.chainlink.ethUsd);
  const usdUsd = await ethers.getContractAt(CHAINLINK_ABI, SEPOLIA.chainlink.usdcUsd);

  console.log(`${network.name === "hardhat" ? "REHEARSAL on a copy of Sepolia" : "Sepolia"} · deployer ${deployer.address}`);
  console.log(`ETH ${ethers.formatEther(await ethers.provider.getBalance(deployer))} · tUSDC ${Number(await usdc.balanceOf(deployer)) / 1e6}`);

  // ------------------------------------------------------------------ tUSDC/WETH pool
  if (!saved.usdcWethPool) {
    const [, ethPrice] = await ethUsd.latestRoundData();
    const [, usdPrice] = await usdUsd.latestRoundData();
    const wethNeeded = (PLAN.usdcWethPool.usdc * usdPrice * 10n ** 12n) / ethPrice;
    console.log(`\nChainlink: ETH $${Number(ethPrice) / 1e8} · USDC $${Number(usdPrice) / 1e8}`);

    step("1", `Wrap ETH into WETH (need ${ethers.formatEther(wethNeeded)})`);
    const have = await weth.balanceOf(deployer);
    if (have < wethNeeded) await done(await weth.deposit({ value: wethNeeded - have }));
    else console.log("   already have enough WETH");

    step("2", `Create the tUSDC/WETH pool (0.3%) at the Chainlink price, with ±${PLAN.usdcWethPool.rangePct}% liquidity`);
    const [t0, t1, a0, a1] = sortTokens(USDC, WETH, PLAN.usdcWethPool.usdc, wethNeeded);
    const price = sqrtPriceX96(a0, a1);
    await done(await usdc.approve(positions, PLAN.usdcWethPool.usdc));
    await done(await weth.approve(positions, wethNeeded));
    await done(await positions.createAndInitializePoolIfNecessary(t0, t1, USDC_WETH_FEE, price));
    const [lower, upper] = rangeAround(price, PLAN.usdcWethPool.rangePct, USDC_WETH_FEE);
    const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 1800;
    await done(await positions.mint({ token0: t0, token1: t1, fee: USDC_WETH_FEE, tickLower: lower, tickUpper: upper, amount0Desired: a0, amount1Desired: a1, amount0Min: 0, amount1Min: 0, recipient: deployer.address, deadline }));
    save("usdcWethPool", await factory.getPool(USDC, WETH, USDC_WETH_FEE));
    console.log(`   pool ${saved.usdcWethPool} · ticks ${lower} to ${upper}`);
  }

  // ------------------------------------------------------------------ MEME token and its pool (for the "blocked" demo)
  if (!saved.meme) {
    step("3", "Deploy the MEME test token");
    const meme = await (await ethers.getContractFactory("TestToken")).deploy("Meme Coin", "MEME", 18);
    await meme.waitForDeployment();
    save("meme", await meme.getAddress());
    console.log(`   MEME ${saved.meme}`);
  }
  if (!saved.memePool) {
    step("4", "Create the MEME/tUSDC pool (1%), full range");
    const meme = await ethers.getContractAt("TestToken", saved.meme);
    const memeAmount = (PLAN.memePool.usdc / 10n ** 6n) * PLAN.memePool.memePerUsdc * 10n ** 18n;
    await done(await meme.mint(deployer.address, memeAmount));
    const [t0, t1, a0, a1] = sortTokens(USDC, saved.meme, PLAN.memePool.usdc, memeAmount);
    await done(await usdc.approve(positions, PLAN.memePool.usdc));
    await done(await meme.approve(positions, memeAmount));
    await done(await positions.createAndInitializePoolIfNecessary(t0, t1, MEME_FEE, sqrtPriceX96(a0, a1)));
    const [lower, upper] = fullRange(MEME_FEE);
    const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 1800;
    await done(await positions.mint({ token0: t0, token1: t1, fee: MEME_FEE, tickLower: lower, tickUpper: upper, amount0Desired: a0, amount1Desired: a1, amount0Min: 0, amount1Min: 0, recipient: deployer.address, deadline }));
    save("memePool", await factory.getPool(USDC, saved.meme, MEME_FEE));
    console.log(`   pool ${saved.memePool}`);
  }

  // ------------------------------------------------------------------ The adapter
  if (!saved.swapAdapter) {
    step("5", "Deploy TRECCSwapAdapter");
    const adapter = await (await ethers.getContractFactory("TRECCSwapAdapter")).deploy(SEPOLIA.uniswap.swapRouter02, deployer.address);
    await adapter.waitForDeployment();
    save("swapAdapter", await adapter.getAddress());
    console.log(`   adapter ${saved.swapAdapter}`);
  }
  if (!saved.swapAdapterConfigured) {
    step("6", "Set the adapter's prices, pairs and limits (MEME is left out on purpose)");
    const adapter = await ethers.getContractAt("TRECCSwapAdapter", saved.swapAdapter);
    await done(await adapter.setPriceFeed(USDC, SEPOLIA.chainlink.usdcUsd));
    await done(await adapter.setPriceFeed(WETH, SEPOLIA.chainlink.ethUsd));
    await done(await adapter.setPair(USDC, WETH, true, USDC_WETH_FEE));
    await done(await adapter.setPair(WETH, USDC, true, USDC_WETH_FEE));
    await done(await adapter.setMaxAmountIn(USDC, PLAN.maxSwap.usdc));
    await done(await adapter.setMaxAmountIn(WETH, PLAN.maxSwap.weth));
    save("swapAdapterConfigured", "true");
  }

  // ------------------------------------------------------------------ Check: a quote through the adapter's price check
  const adapter = await ethers.getContractAt("TRECCSwapAdapter", saved.swapAdapter);
  const fair = await adapter.fairMinimumOut(USDC, WETH, 100n * 10n ** 6n);
  console.log(`\nDone. 100 tUSDC must get at least ${ethers.formatEther(fair)} WETH through the adapter.`);
  console.log(`Saved to ${path.relative(process.cwd(), file)}`);

  // Rehearsal only: swaps at the size limit, both ways, must pass the price check
  if (network.name === "hardhat") {
    await (await weth.deposit({ value: PLAN.maxSwap.weth })).wait();
    await (await weth.approve(adapter, PLAN.maxSwap.weth)).wait();
    const usdcBefore = await usdc.balanceOf(deployer);
    await (await adapter.swap(WETH, USDC, PLAN.maxSwap.weth, await adapter.fairMinimumOut(WETH, USDC, PLAN.maxSwap.weth))).wait();
    const got = (await usdc.balanceOf(deployer)) - usdcBefore;
    console.log(`Rehearsal swap: ${ethers.formatEther(PLAN.maxSwap.weth)} WETH -> ${Number(got) / 1e6} tUSDC`);
    const sell = got < PLAN.maxSwap.usdc ? got : PLAN.maxSwap.usdc;
    await (await usdc.approve(adapter, sell)).wait();
    const wethBefore = await weth.balanceOf(deployer);
    await (await adapter.swap(USDC, WETH, sell, await adapter.fairMinimumOut(USDC, WETH, sell))).wait();
    console.log(`Rehearsal swap: ${Number(sell) / 1e6} tUSDC -> ${ethers.formatEther((await weth.balanceOf(deployer)) - wethBefore)} WETH`);
    console.log(`Left: ${ethers.formatEther(await ethers.provider.getBalance(deployer))} ETH, ${Number(await usdc.balanceOf(deployer)) / 1e6} tUSDC`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
