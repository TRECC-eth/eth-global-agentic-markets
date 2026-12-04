import { expect } from "chai";
import { ethers, network } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

import { CHAINLINK_ABI, ERC20_ABI, POSITION_MANAGER_ABI, ROUTER_ABI, SEPOLIA } from "../scripts/lib/sepolia";
import { fullRange, sortTokens, sqrtPriceX96 } from "../scripts/lib/pool-math";

// Runs against a fork of Sepolia (npm test sets FORK_SEPOLIA=1): the real Uniswap v3 contracts and Chainlink feeds.
const { usdc: USDC, weth: WETH } = SEPOLIA.tokens;
const FEE = 3000;
const usdc = (n: number) => BigInt(Math.round(n * 1e6));
const eth = (n: number) => ethers.parseEther(String(n));

/** Gives `who` exactly `amount` of `token` by writing its balance slot (finds the slot by trying the usual ones) */
async function setBalance(token: string, who: string, amount: bigint) {
  const erc20 = await ethers.getContractAt(ERC20_ABI, token);
  for (let slot = 0; slot < 20; slot++) {
    const key = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [who, slot]));
    const before = await network.provider.send("eth_getStorageAt", [token, key, "latest"]);
    await network.provider.send("hardhat_setStorageAt", [token, key, ethers.toBeHex(amount, 32)]);
    if ((await erc20.balanceOf(who)) === amount) return;
    await network.provider.send("hardhat_setStorageAt", [token, key, before]);
  }
  throw new Error(`Could not find the balance slot of ${token}`);
}

/** WETH worth `amount` of USDC at the Chainlink prices */
async function wethFor(amount: bigint) {
  const [, ethPrice] = await (await ethers.getContractAt(CHAINLINK_ABI, SEPOLIA.chainlink.ethUsd)).latestRoundData();
  const [, usdPrice] = await (await ethers.getContractAt(CHAINLINK_ABI, SEPOLIA.chainlink.usdcUsd)).latestRoundData();
  return (amount * usdPrice * 10n ** 12n) / ethPrice;
}

async function deploy() {
  if (!process.env.FORK_SEPOLIA) throw new Error("These tests need a Sepolia fork: run `npm test` with SEPOLIA_RPC_URL set.");
  const [owner, account, stranger] = await ethers.getSigners();

  const adapter = await (await ethers.getContractFactory("TRECCSwapAdapter")).deploy(SEPOLIA.uniswap.swapRouter02, owner.address);
  await adapter.setPriceFeed(USDC, SEPOLIA.chainlink.usdcUsd);
  await adapter.setPriceFeed(WETH, SEPOLIA.chainlink.ethUsd);
  await adapter.setPair(USDC, WETH, true, FEE);
  await adapter.setPair(WETH, USDC, true, FEE);
  await adapter.setMaxAmountIn(USDC, usdc(1_000));
  await adapter.setMaxAmountIn(WETH, eth(1));

  // A tUSDC/WETH pool at the Chainlink price, with full-range liquidity
  const [t0, t1, a0, a1] = sortTokens(USDC, WETH, usdc(200_000), await wethFor(usdc(200_000)));
  await setBalance(t0, owner.address, a0);
  await setBalance(t1, owner.address, a1);
  const positions = await ethers.getContractAt(POSITION_MANAGER_ABI, SEPOLIA.uniswap.positionManager);
  await (await ethers.getContractAt(ERC20_ABI, t0)).approve(positions, a0);
  await (await ethers.getContractAt(ERC20_ABI, t1)).approve(positions, a1);
  await positions.createAndInitializePoolIfNecessary(t0, t1, FEE, sqrtPriceX96(a0, a1));
  const [lower, upper] = fullRange(FEE);
  await positions.mint({ token0: t0, token1: t1, fee: FEE, tickLower: lower, tickUpper: upper, amount0Desired: a0, amount1Desired: a1, amount0Min: 0, amount1Min: 0, recipient: owner.address, deadline: (await time.latest()) + 3600 });

  const meme = await (await ethers.getContractFactory("TestToken")).deploy("Meme Coin", "MEME", 18);
  await setBalance(USDC, account.address, usdc(5_000));
  await setBalance(WETH, account.address, eth(2));

  const usdcToken = await ethers.getContractAt(ERC20_ABI, USDC);
  const wethToken = await ethers.getContractAt(ERC20_ABI, WETH);
  return { adapter, meme, owner, account, stranger, usdcToken, wethToken };
}

describe("TRECCSwapAdapter (Sepolia fork)", function () {
  describe("swaps that pass", function () {
    it("sells tUSDC for WETH and pays the account, keeping nothing", async function () {
      const { adapter, account, usdcToken, wethToken } = await loadFixture(deploy);
      const minOut = await adapter.fairMinimumOut(USDC, WETH, usdc(500));
      await usdcToken.connect(account).approve(adapter, usdc(500));
      const before = await wethToken.balanceOf(account);

      await expect(adapter.connect(account).swap(USDC, WETH, usdc(500), minOut)).to.emit(adapter, "Swapped");

      const received = (await wethToken.balanceOf(account)) - before;
      expect(received).to.be.gte(minOut);
      expect(await usdcToken.balanceOf(account)).to.equal(usdc(4_500));
      expect(await usdcToken.balanceOf(adapter)).to.equal(0n);
      expect(await wethToken.balanceOf(adapter)).to.equal(0n);
    });

    it("sells WETH for tUSDC", async function () {
      const { adapter, account, usdcToken, wethToken } = await loadFixture(deploy);
      const minOut = await adapter.fairMinimumOut(WETH, USDC, eth(0.1));
      await wethToken.connect(account).approve(adapter, eth(0.1));
      await adapter.connect(account).swap(WETH, USDC, eth(0.1), minOut);
      expect(await usdcToken.balanceOf(account)).to.be.gte(usdc(5_000) + minOut);
    });

    it("only ever pays whoever calls it: another caller can't reach the account's funds", async function () {
      const { adapter, account, stranger, usdcToken, wethToken } = await loadFixture(deploy);
      await setBalance(USDC, stranger.address, usdc(100));
      await usdcToken.connect(stranger).approve(adapter, usdc(100));
      await adapter.connect(stranger).swap(USDC, WETH, usdc(100), await adapter.fairMinimumOut(USDC, WETH, usdc(100)));
      expect(await wethToken.balanceOf(stranger)).to.be.gt(0n);
      expect(await wethToken.balanceOf(account)).to.equal(eth(2));
      expect(await usdcToken.balanceOf(account)).to.equal(usdc(5_000));
    });
  });

  describe("swaps that are blocked", function () {
    it("blocks a token that isn't approved (a meme coin)", async function () {
      const { adapter, account, meme } = await loadFixture(deploy);
      await expect(adapter.connect(account).swap(USDC, meme, usdc(100), 0))
        .to.be.revertedWithCustomError(adapter, "PairNotAllowed").withArgs(USDC, await meme.getAddress());
    });

    it("blocks a swap over the size limit", async function () {
      const { adapter, account } = await loadFixture(deploy);
      await expect(adapter.connect(account).swap(USDC, WETH, usdc(1_001), 1))
        .to.be.revertedWithCustomError(adapter, "OverSizeLimit").withArgs(usdc(1_001), usdc(1_000));
    });

    it("blocks asking for less than a fair price", async function () {
      const { adapter, account, usdcToken } = await loadFixture(deploy);
      const fair = await adapter.fairMinimumOut(USDC, WETH, usdc(500));
      await usdcToken.connect(account).approve(adapter, usdc(500));
      await expect(adapter.connect(account).swap(USDC, WETH, usdc(500), 0))
        .to.be.revertedWithCustomError(adapter, "BelowFairPrice").withArgs(0, fair);
    });

    it("blocks a swap when the pool price has been pushed away from the oracle, and nothing leaves the account", async function () {
      const { adapter, account, stranger, usdcToken } = await loadFixture(deploy);
      await setBalance(USDC, stranger.address, usdc(150_000));
      await usdcToken.connect(stranger).approve(SEPOLIA.uniswap.swapRouter02, usdc(150_000));
      const router = await ethers.getContractAt(ROUTER_ABI, SEPOLIA.uniswap.swapRouter02);
      await router.connect(stranger).exactInputSingle({ tokenIn: USDC, tokenOut: WETH, fee: FEE, recipient: stranger.address, amountIn: usdc(150_000), amountOutMinimum: 0, sqrtPriceLimitX96: 0 });

      const minOut = await adapter.fairMinimumOut(USDC, WETH, usdc(500));
      await usdcToken.connect(account).approve(adapter, usdc(500));
      await expect(adapter.connect(account).swap(USDC, WETH, usdc(500), minOut)).to.be.reverted; // Uniswap: "Too little received"
      expect(await usdcToken.balanceOf(account)).to.equal(usdc(5_000));
    });

    it("blocks a swap when the oracle price is stale", async function () {
      const { adapter, account } = await loadFixture(deploy);
      await time.increase(27 * 3600);
      await expect(adapter.connect(account).swap(USDC, WETH, usdc(100), 1)).to.be.revertedWithCustomError(adapter, "StalePrice");
    });

    it("blocks a zero amount", async function () {
      const { adapter, account } = await loadFixture(deploy);
      await expect(adapter.connect(account).swap(USDC, WETH, 0, 0)).to.be.revertedWithCustomError(adapter, "ZeroAmount");
    });
  });

  describe("settings", function () {
    it("only the owner can change settings", async function () {
      const { adapter, stranger, meme } = await loadFixture(deploy);
      await expect(adapter.connect(stranger).setPair(USDC, meme, true, FEE)).to.be.revertedWithCustomError(adapter, "NotOwner");
      await expect(adapter.connect(stranger).setMaxAmountIn(USDC, ethers.MaxUint256)).to.be.revertedWithCustomError(adapter, "NotOwner");
      await expect(adapter.connect(stranger).setOwner(stranger)).to.be.revertedWithCustomError(adapter, "NotOwner");
    });

    it("the slippage allowance can never be set above 10%", async function () {
      const { adapter } = await loadFixture(deploy);
      await expect(adapter.setLimits(1_001, 86_400)).to.be.revertedWithCustomError(adapter, "SlippageLimitTooHigh");
      await adapter.setLimits(100, 86_400);
      expect(await adapter.maxSlippageBps()).to.equal(100);
    });
  });
});
