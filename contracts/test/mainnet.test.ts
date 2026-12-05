import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

import { ERC20_ABI } from "../scripts/lib/sepolia";
import { MAINNET } from "../scripts/lib/mainnet";
import { eth, setBalance, usdc } from "./helpers";

// The same adapter on a fork of Ethereum mainnet: real USDC, Uniswap's real USDC/WETH pool, real Chainlink prices.
// On Sepolia, TRECC agents hold TRECC's test USDC, so the demo uses a pool we created; this shows nothing else changes.
const { usdc: USDC, weth: WETH } = MAINNET.tokens;

async function deploy() {
  if (process.env.FORK !== "mainnet") throw new Error("This test needs a mainnet fork: run `npm run test:mainnet` with MAINNET_RPC_URL set.");
  const [owner, account] = await ethers.getSigners();
  const adapter = await (await ethers.getContractFactory("TRECCSwapAdapter")).deploy(MAINNET.uniswap.swapRouter02, owner.address);
  await adapter.setPriceFeed(USDC, MAINNET.chainlink.usdcUsd);
  await adapter.setPriceFeed(WETH, MAINNET.chainlink.ethUsd);
  await adapter.setPair(USDC, WETH, true, MAINNET.usdcWethFee);
  await adapter.setPair(WETH, USDC, true, MAINNET.usdcWethFee);
  await adapter.setMaxAmountIn(USDC, usdc(10_000));
  await adapter.setMaxAmountIn(WETH, eth(5));
  await setBalance(USDC, account.address, usdc(10_000));
  await setBalance(WETH, account.address, eth(2));
  return { adapter, account, usdcToken: await ethers.getContractAt(ERC20_ABI, USDC), wethToken: await ethers.getContractAt(ERC20_ABI, WETH) };
}

describe("TRECCSwapAdapter (Ethereum mainnet fork, real Uniswap pool)", function () {
  it("swaps real USDC for WETH in Uniswap's USDC/WETH pool, within the Chainlink price check", async function () {
    const { adapter, account, usdcToken, wethToken } = await loadFixture(deploy);
    const minOut = await adapter.fairMinimumOut(USDC, WETH, usdc(5_000));
    await usdcToken.connect(account).approve(adapter, usdc(5_000));
    const before = await wethToken.balanceOf(account);
    await adapter.connect(account).swap(USDC, WETH, usdc(5_000), minOut);
    expect((await wethToken.balanceOf(account)) - before).to.be.gte(minOut);
    expect(await usdcToken.balanceOf(adapter)).to.equal(0n);
  });

  it("swaps real WETH for USDC", async function () {
    const { adapter, account, usdcToken, wethToken } = await loadFixture(deploy);
    const minOut = await adapter.fairMinimumOut(WETH, USDC, eth(1));
    await wethToken.connect(account).approve(adapter, eth(1));
    await adapter.connect(account).swap(WETH, USDC, eth(1), minOut);
    expect(await usdcToken.balanceOf(account)).to.be.gte(usdc(10_000) + minOut);
  });
});
