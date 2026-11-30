/**
 * Despliega GachaTEC completo:
 *   1. MultiSignWallet (tesoreria)
 *   2. GachaCoin (ERC-20)
 *   3. GachaItemNFT (ERC-721)
 *   4. GachaMachine (probabilidades + pity + AccessControl)
 *   5. nft.setMinter(gacha)
 *
 *   npm run deploy:local
 *   npm run deploy:sepolia
 */
const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");
const { generar } = require("./web-config");

async function main() {
  const [deployer] = await ethers.getSigners();
  const deployBlock = await ethers.provider.getBlockNumber();
  console.log(`Red: ${network.name}   Cuenta: ${deployer.address}`);
  console.log(`Saldo: ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH\n`);

  const walletArgs = [[deployer.address], 1, [deployer.address], [100], 0];
  const treasury = await ethers.deployContract("MultiSignWallet", walletArgs);
  await treasury.waitForDeployment();
  console.log(`MultiSignWallet: ${treasury.target}`);

  const coinArgs = [treasury.target, 500]; // 500 GCH iniciales al admin
  const coin = await ethers.deployContract("GachaCoin", coinArgs);
  await coin.waitForDeployment();
  console.log(`GachaCoin:       ${coin.target}`);

  const nft = await ethers.deployContract("GachaItemNFT");
  await nft.waitForDeployment();
  console.log(`GachaItemNFT:    ${nft.target}`);

  const gachaArgs = [coin.target, nft.target];
  const gacha = await ethers.deployContract("GachaMachine", gachaArgs);
  await gacha.waitForDeployment();
  console.log(`GachaMachine:    ${gacha.target}`);

  await (await nft.setMinter(gacha.target)).wait();
  console.log("nft.setMinter(gacha) listo\n");

  const datos = {
    network: network.name,
    chainId: Number(network.config.chainId || 31337),
    deployer: deployer.address,
    deployBlock,
    addresses: {
      GachaMachine: gacha.target,
      GachaCoin: coin.target,
      GachaItemNFT: nft.target,
      MultiSignWallet: treasury.target,
    },
    args: {
      GachaMachine: gachaArgs,
      GachaCoin: coinArgs,
      GachaItemNFT: [],
      MultiSignWallet: walletArgs,
    },
  };

  const dir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${network.name}.json`), JSON.stringify(datos, null, 2));
  console.log(`deployments/${network.name}.json guardado`);
  generar();

  if (network.name === "sepolia") {
    console.log("\nSiguiente: npm run verify:sepolia   (y luego: npm run seed:sepolia)");
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});