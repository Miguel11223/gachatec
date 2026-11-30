const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const PULL_PRICE = ethers.parseEther("10"); // 10 GCH por tirada
const WEIGHTS = [6000, 2500, 1200, 300];    // 60 % Comun, 25 % Raro, 12 % Epico, 3 % Legendario

describe("GachaTEC", function () {
  async function deployFixture() {
    const [admin, manager, alice, bob] = await ethers.getSigners();

    const Wallet = await ethers.getContractFactory("MultiSignWallet");
    const treasury = await Wallet.deploy([admin.address], 1, [admin.address], [100], 0);

    const coin = await ethers.deployContract("GachaCoin", [treasury.target, 1000]);
    const nft = await ethers.deployContract("GachaItemNFT");
    const gacha = await ethers.deployContract("GachaMachine", [coin.target, nft.target]);
    await nft.setMinter(gacha.target);

    // Banner 0 configurado y activo con pity = 5
    await gacha.createBanner("Héroes del TEC", "ipfs://cover0", PULL_PRICE, 5, WEIGHTS);
    await gacha.addPrize(0, 0, "Escudo de Madera", "ipfs://comun0");
    await gacha.addPrize(0, 1, "Espada de Acero", "ipfs://raro0");
    await gacha.addPrize(0, 2, "Armadura de Plasma", "ipfs://epico0");
    await gacha.addPrize(0, 3, "Dragón Cuántico", "ipfs://legendario0");
    await gacha.setBannerActive(0, true);

    return { admin, manager, alice, bob, treasury, coin, nft, gacha };
  }

  async function withCoinsFixture() {
    const f = await deployFixture();
    // Alice compra 0.01 ETH * 10000 = 100 GCH y aprueba a GachaMachine
    await f.coin.connect(f.alice).buyTokens({ value: ethers.parseEther("0.01") });
    await f.coin.connect(f.alice).approve(f.gacha.target, ethers.parseEther("100"));
    return f;
  }

  describe("Despliegue y conexiones", function () {
    it("conecta GachaMachine, GachaCoin, GachaItemNFT y MultiSignWallet", async function () {
      const { admin, treasury, coin, nft, gacha } = await loadFixture(deployFixture);
      expect(await coin.treasury()).to.equal(treasury.target);
      expect(await coin.balanceOf(admin.address)).to.equal(ethers.parseEther("1000"));
      expect(await nft.minter()).to.equal(gacha.target);
      expect(await gacha.coin()).to.equal(coin.target);
      expect(await gacha.nft()).to.equal(nft.target);
    });

    it("rechaza direcciones cero en constructores y setters", async function () {
      const { coin, nft } = await loadFixture(deployFixture);
      const Coin = await ethers.getContractFactory("GachaCoin");
      const Gacha = await ethers.getContractFactory("GachaMachine");
      await expect(Coin.deploy(ethers.ZeroAddress, 0)).to.be.revertedWith("Tesoreria invalida");
      await expect(Gacha.deploy(ethers.ZeroAddress, nft.target)).to.be.revertedWith("Direccion invalida");
      await expect(Gacha.deploy(coin.target, ethers.ZeroAddress)).to.be.revertedWith("Direccion invalida");
      await expect(nft.setMinter(ethers.ZeroAddress)).to.be.revertedWith("Minter invalido");
    });
  });

  describe("GachaCoin (ERC-20)", function () {
    it("compra GCH con buyTokens y mediante envio directo (receive)", async function () {
      const { coin, alice, bob } = await loadFixture(deployFixture);
      const pago = ethers.parseEther("0.005"); // 50 GCH
      await expect(coin.connect(alice).buyTokens({ value: pago }))
        .to.emit(coin, "TokensPurchased")
        .withArgs(alice.address, pago, ethers.parseEther("50"));
      expect(await coin.balanceOf(alice.address)).to.equal(ethers.parseEther("50"));

      await bob.sendTransaction({ to: coin.target, value: pago });
      expect(await coin.balanceOf(bob.address)).to.equal(ethers.parseEther("50"));
    });

    it("rechaza compras con 0 ETH", async function () {
      const { coin, alice } = await loadFixture(deployFixture);
      await expect(coin.connect(alice).buyTokens({ value: 0 })).to.be.revertedWith("Envia ETH para comprar GCH");
    });

    it("solo el owner puede mintear, cambiar tasa, tesoreria y retirar ETH", async function () {
      const { coin, alice, bob, treasury } = await loadFixture(withCoinsFixture);
      await expect(coin.connect(alice).mint(alice.address, 1)).to.be.revertedWithCustomError(coin, "OwnableUnauthorizedAccount");
      await expect(coin.connect(alice).setRate(5000)).to.be.revertedWithCustomError(coin, "OwnableUnauthorizedAccount");
      await expect(coin.connect(alice).setTreasury(alice.address)).to.be.revertedWithCustomError(coin, "OwnableUnauthorizedAccount");
      await expect(coin.connect(alice).withdrawToTreasury()).to.be.revertedWithCustomError(coin, "OwnableUnauthorizedAccount");

      await expect(coin.mint(ethers.ZeroAddress, 1)).to.be.revertedWith("Direccion invalida");
      await expect(coin.mint(bob.address, 0)).to.be.revertedWith("Monto debe ser > 0");
      await coin.mint(bob.address, ethers.parseEther("20"));
      expect(await coin.balanceOf(bob.address)).to.equal(ethers.parseEther("20"));

      await expect(coin.setRate(0)).to.be.revertedWith("Tasa debe ser > 0");
      await expect(coin.setRate(20000)).to.emit(coin, "RateChanged").withArgs(20000);
      await expect(coin.setTreasury(ethers.ZeroAddress)).to.be.revertedWith("Tesoreria invalida");

      const ethBalance = await ethers.provider.getBalance(coin.target);
      const beforeTreasury = await ethers.provider.getBalance(treasury.target);
      await expect(coin.withdrawToTreasury())
        .to.emit(coin, "SentToTreasury")
        .withArgs(treasury.target, ethBalance);
      expect(await ethers.provider.getBalance(treasury.target)).to.equal(beforeTreasury + ethBalance);
      await expect(coin.withdrawToTreasury()).to.be.revertedWith("Sin ETH para retirar");
    });

    it("permite cambiar la tesoreria", async function () {
      const { coin, bob } = await loadFixture(deployFixture);
      await expect(coin.setTreasury(bob.address)).to.emit(coin, "TreasuryChanged").withArgs(bob.address);
      expect(await coin.treasury()).to.equal(bob.address);
    });
  });

  describe("GachaItemNFT (ERC-721)", function () {
    it("solo GachaMachine puede mintear y solo owner cambia minter", async function () {
      const { nft, alice } = await loadFixture(deployFixture);
      await expect(nft.connect(alice).mintItem(alice.address, 0, 0, "X", "ipfs://x")).to.be.revertedWith("Solo la maquina gacha");
      await expect(nft.connect(alice).setMinter(alice.address)).to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
    });

    it("los jugadores pueden transferir sus NFTs libremente y consultar metadata", async function () {
      const { gacha, nft, alice, bob } = await loadFixture(withCoinsFixture);
      await gacha.connect(alice).pull(0);
      expect(await nft.itemsOf(alice.address)).to.deep.equal([1n]);
      expect(await nft.tokenURI(1)).to.include("ipfs://");
      expect(await nft.supportsInterface("0x80ac58cd")).to.equal(true); // ERC721

      await nft.connect(alice).transferFrom(alice.address, bob.address, 1);
      expect(await nft.ownerOf(1)).to.equal(bob.address);
      expect(await nft.itemsOf(bob.address)).to.deep.equal([1n]);
    });
  });

  describe("Roles y AccessControl", function () {
    it("una cuenta sin rol es rechazada al crear banners, agregar premios o activar", async function () {
      const { gacha, alice } = await loadFixture(deployFixture);
      const role = await gacha.BANNER_MANAGER_ROLE();
      await expect(gacha.connect(alice).createBanner("X", "", PULL_PRICE, 5, WEIGHTS))
        .to.be.revertedWithCustomError(gacha, "AccessControlUnauthorizedAccount")
        .withArgs(alice.address, role);
      await expect(gacha.connect(alice).addPrize(0, 0, "X", ""))
        .to.be.revertedWithCustomError(gacha, "AccessControlUnauthorizedAccount")
        .withArgs(alice.address, role);
      await expect(gacha.connect(alice).setBannerActive(0, false))
        .to.be.revertedWithCustomError(gacha, "AccessControlUnauthorizedAccount")
        .withArgs(alice.address, role);
    });

    it("el admin puede otorgar y revocar BANNER_MANAGER_ROLE", async function () {
      const { gacha, manager } = await loadFixture(deployFixture);
      const role = await gacha.BANNER_MANAGER_ROLE();
      await gacha.grantRole(role, manager.address);
      await expect(gacha.connect(manager).createBanner("Banner Staff", "", PULL_PRICE, 10, WEIGHTS))
        .to.emit(gacha, "BannerCreated");

      await gacha.revokeRole(role, manager.address);
      await expect(gacha.connect(manager).setBannerActive(0, false))
        .to.be.revertedWithCustomError(gacha, "AccessControlUnauthorizedAccount");
    });
  });

  describe("Banners y probabilidades", function () {
    it("valida parametros al crear banners y agregar premios", async function () {
      const { gacha } = await loadFixture(deployFixture);
      await expect(gacha.createBanner("", "", PULL_PRICE, 5, WEIGHTS)).to.be.revertedWith("Nombre vacio");
      await expect(gacha.createBanner("X", "", 0, 5, WEIGHTS)).to.be.revertedWith("Precio debe ser > 0");
      await expect(gacha.createBanner("X", "", PULL_PRICE, 1, WEIGHTS)).to.be.revertedWith("Pity entre 2 y 100");
      await expect(gacha.createBanner("X", "", PULL_PRICE, 101, WEIGHTS)).to.be.revertedWith("Pity entre 2 y 100");
      await expect(gacha.createBanner("X", "", PULL_PRICE, 5, [7000, 2000, 1000, 0])).to.be.revertedWith("Probabilidad Legendario debe ser > 0");
      await expect(gacha.createBanner("X", "", PULL_PRICE, 5, [5000, 2000, 1000, 500])).to.be.revertedWith("Pesos deben sumar 10000");

      await expect(gacha.addPrize(99, 0, "X", "")).to.be.revertedWith("Banner inexistente");
      await expect(gacha.addPrize(0, 4, "X", "")).to.be.revertedWith("Rareza invalida");
      await expect(gacha.addPrize(0, 0, "", "")).to.be.revertedWith("Nombre vacio");
    });

    it("no permite activar un banner si falta algun premio en una rareza con peso > 0", async function () {
      const { gacha } = await loadFixture(deployFixture);
      await gacha.createBanner("Incompleto", "", PULL_PRICE, 5, WEIGHTS);
      await gacha.addPrize(1, 0, "Solo Comun", "");
      await expect(gacha.setBannerActive(1, true)).to.be.revertedWith("Faltan premios en una rareza");
    });

    it("permite consultar banners, premios y conteo", async function () {
      const { gacha } = await loadFixture(deployFixture);
      expect(await gacha.bannerCount()).to.equal(1);
      expect((await gacha.getBanners()).length).to.equal(1);
      expect((await gacha.getBanner(0)).name).to.equal("Héroes del TEC");
      expect((await gacha.getPrizes(0, 3))[0].name).to.equal("Dragón Cuántico");
      await expect(gacha.getPrizes(0, 4)).to.be.revertedWith("Rareza invalida");
      await expect(gacha.getBanner(5)).to.be.revertedWith("Banner inexistente");
    });
  });

  describe("Tiradas y sistema Pity", function () {
    it("una tirada quema GCH, mintea NFT y emite Pulled", async function () {
      const { gacha, coin, nft, alice } = await loadFixture(withCoinsFixture);
      const before = await coin.balanceOf(alice.address);
      await expect(gacha.connect(alice).pull(0)).to.emit(gacha, "Pulled");
      expect(await coin.balanceOf(alice.address)).to.equal(before - PULL_PRICE);
      expect(await nft.balanceOf(alice.address)).to.equal(1);
      const data = await nft.itemData(1);
      expect(data.bannerId).to.equal(0);
    });

    it("revierte si el jugador no aprobo GCH o no tiene saldo", async function () {
      const { gacha, coin, bob } = await loadFixture(deployFixture);
      await expect(gacha.connect(bob).pull(0)).to.be.revertedWithCustomError(
        coin,
        "ERC20InsufficientAllowance"
      );
    });

    it("revierte si el banner esta inactivo o la cantidad en pullMulti es invalida", async function () {
      const { gacha, alice } = await loadFixture(withCoinsFixture);
      await expect(gacha.connect(alice).pullMulti(0, 0)).to.be.revertedWith("Cantidad entre 1 y 10");
      await expect(gacha.connect(alice).pullMulti(0, 11)).to.be.revertedWith("Cantidad entre 1 y 10");
      await gacha.setBannerActive(0, false);
      await expect(gacha.connect(alice).pull(0)).to.be.revertedWith("Banner inactivo");
      await expect(gacha.connect(alice).pullMulti(0, 2)).to.be.revertedWith("Banner inactivo");
    });

    it("garantiza un Legendario al alcanzar pityThreshold y reinicia el contador", async function () {
      const { gacha, nft, alice } = await loadFixture(withCoinsFixture);
      // Banner 1 con 99.99 % Comun y 0.01 % Legendario, pity = 3
      await gacha.createBanner("Prueba Pity", "", PULL_PRICE, 3, [9999, 0, 0, 1]);
      await gacha.addPrize(1, 0, "Piedra", "ipfs://piedra");
      await gacha.addPrize(1, 3, "Gema Suprema", "ipfs://gema");
      await gacha.setBannerActive(1, true);

      // Hacemos 3 tiradas en lote: por pity = 3, al menos 1 DEBE ser Legendario (rareza 3)
      await gacha.connect(alice).pullMulti(1, 3);
      const ids = await nft.itemsOf(alice.address);
      expect(ids.length).to.equal(3);

      let tieneLegendario = false;
      for (const id of ids) {
        const info = await nft.itemData(id);
        if (info.rarity === 3n) tieneLegendario = true;
      }
      expect(tieneLegendario).to.equal(true);

      const [pityActual, threshold] = await gacha.getPity(1, alice.address);
      expect(threshold).to.equal(3);
      expect(pityActual).to.be.lessThan(3);
    });
  });
});