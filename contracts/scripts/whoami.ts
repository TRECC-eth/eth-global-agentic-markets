import { ethers } from "hardhat";

async function main() {
  const [signer] = await ethers.getSigners();
  console.log("deployer", signer.address, "ETH", ethers.formatEther(await ethers.provider.getBalance(signer)));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
