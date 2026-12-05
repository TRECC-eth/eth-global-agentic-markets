import { ethers, network } from "hardhat";

import { CHAINLINK_ABI, ERC20_ABI } from "../scripts/lib/sepolia";

export const usdc = (n: number) => BigInt(Math.round(n * 1e6));
export const eth = (n: number) => ethers.parseEther(String(n));

/** Gives `who` exactly `amount` of `token` by writing its balance slot (finds the slot by trying the usual ones) */
export async function setBalance(token: string, who: string, amount: bigint) {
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

/** Token amount worth `amount` of USDC (6 decimals) at the Chainlink prices, for a token with `decimals` */
export async function worthOf(amount: bigint, usdFeed: string, tokenFeed: string, decimals = 18) {
  const [, usd] = await (await ethers.getContractAt(CHAINLINK_ABI, usdFeed)).latestRoundData();
  const [, price] = await (await ethers.getContractAt(CHAINLINK_ABI, tokenFeed)).latestRoundData();
  return (amount * usd * 10n ** BigInt(decimals - 6)) / price;
}
