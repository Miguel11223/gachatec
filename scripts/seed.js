/**
 * Crea 2 banners de ejemplo con premios en las 4 rarezas y los activa.
 *   npm run seed:local
 *   npm run seed:sepolia
 */
const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

async function main() {
  const dep = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "deployments", `${network.name}.json`), "utf8"));
  const gacha = await ethers.getContractAt("GachaMachine", dep.addresses.GachaMachine);

  // Banner 0: Estandar (60 % Comun, 25 % Raro, 12 % Epico, 3 % Legendario | Pity = 10 | 10 GCH)
  await (await gacha.createBanner("Guerreros Cibernéticos", "", ethers.parseEther("10"), 10, [6000, 2500, 1200, 300])).wait();
  const premios0 = [
    [0, "Dron Explorador"],
    [0, "Módulo de Energía"],
    [1, "Rifle de Pulsos"],
    [1, "Escudo Holográfico"],
    [2, "Ciber-Samurái Kaito"],
    [3, "Mecha Titán Omega"],
  ];
  for (const [rareza, nombre] of premios0) {
    await (await gacha.addPrize(0, rareza, nombre, "")).wait();
  }
  await (await gacha.setBannerActive(0, true)).wait();
  console.log("✔ Banner #0: Guerreros Cibernéticos activado");

  // Banner 1: Pity Rapido para demo en vivo (50 % Comun, 30 % Raro, 15 % Epico, 5 % Legendario | Pity = 5 | 5 GCH)
  await (await gacha.createBanner("Reliquias del TEC (Demo Pity 5)", "", ethers.parseEther("5"), 5, [5000, 3000, 1500, 500])).wait();
  const premios1 = [
    [0, "Poción de Café"],
    [1, "Teclado Mecánico RGB"],
    [2, "Servidor Cuántico"],
    [3, "Llave Maestra Génesis"],
  ];
  for (const [rareza, nombre] of premios1) {
    await (await gacha.addPrize(1, rareza, nombre, "")).wait();
  }
  await (await gacha.setBannerActive(1, true)).wait();
  console.log("✔ Banner #1: Reliquias del TEC activado");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});