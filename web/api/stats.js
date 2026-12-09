const { ethers } = require("ethers");

const FALLBACK_SEPOLIA = {
  rpc: "https://ethereum-sepolia-rpc.publicnode.com",
  addresses: {
    GachaMachine: "0x0777Ab67972c3b288C68CfB331EBF49240aB79ec",
    GachaCoin: "0xf6c69BF8F879596CBd1BC478d235BE47A93D5A92",
    GachaItemNFT: "0x8dff0247fac8391283c9128FC542caA2A8aA955c",
    MultiSignWallet: "0xf2dBd9DA9D4E04c65aeccAC9D8824c45082E90F1",
  },
};

const MINIMAL_ABIS = {
  GachaMachine: [
    "function totalBanners() view returns (uint256)",
    "event Pulled(address indexed user, uint256 indexed bannerId, uint256 indexed tokenId, uint8 rarity, uint256 prizeIndex, bool isPity)",
  ],
  GachaCoin: [
    "function totalSupply() view returns (uint256)",
    "function tokensPerEth() view returns (uint256)",
  ],
  GachaItemNFT: [
    "function totalSupply() view returns (uint256)",
  ],
};

function cargarConfigRed(red) {
  try {
    const mod = require("../contracts.js");
    const mapa = mod.CONTRACTS || mod;
    if (mapa && mapa[red]) {
      return mapa[red];
    }
  } catch {
    // Si contracts.js aún no se exporta como módulo o no existe, usa el respaldo
  }
  return FALLBACK_SEPOLIA;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Método no permitido" });
  }

  const red = (req.query.red || "sepolia").toLowerCase();
  const cfg = cargarConfigRed(red);

  const rpcUrl =
    red === "localhost"
      ? "http://127.0.0.1:8545"
      : process.env.NODO_URL || cfg.rpc || FALLBACK_SEPOLIA.rpc;

  try {
    const provider = new ethers.JsonRpcProvider(rpcUrl);

    const gachaAddr = cfg.addresses?.GachaMachine || FALLBACK_SEPOLIA.addresses.GachaMachine;
    const coinAddr = cfg.addresses?.GachaCoin || FALLBACK_SEPOLIA.addresses.GachaCoin;
    const nftAddr = cfg.addresses?.GachaItemNFT || FALLBACK_SEPOLIA.addresses.GachaItemNFT;
    const treasuryAddr = cfg.addresses?.MultiSignWallet || FALLBACK_SEPOLIA.addresses.MultiSignWallet;

    const gacha = new ethers.Contract(
      gachaAddr,
      cfg.abis?.GachaMachine || MINIMAL_ABIS.GachaMachine,
      provider
    );
    const coin = new ethers.Contract(
      coinAddr,
      cfg.abis?.GachaCoin || MINIMAL_ABIS.GachaCoin,
      provider
    );
    const nft = new ethers.Contract(
      nftAddr,
      cfg.abis?.GachaItemNFT || MINIMAL_ABIS.GachaItemNFT,
      provider
    );

    const [totalBanners, gchSupplyWei, nftsEmitidos, balanceCoinWei, balanceTreasuryWei] =
      await Promise.all([
        gacha.totalBanners().catch(() => 0n),
        coin.totalSupply().catch(() => 0n),
        nft.totalSupply().catch(() => 0n),
        provider.getBalance(coinAddr).catch(() => 0n),
        provider.getBalance(treasuryAddr).catch(() => 0n),
      ]);

    // Consulta de eventos acotada a los últimos 9,000 bloques para evitar límite de eth_getLogs
    let tiradasRecientes = 0;
    try {
      const rpcLogs =
        red === "localhost"
          ? provider
          : new ethers.JsonRpcProvider(FALLBACK_SEPOLIA.rpc);
      const gachaLogs = new ethers.Contract(gachaAddr, MINIMAL_ABIS.GachaMachine, rpcLogs);
      const bloqueActual = await rpcLogs.getBlockNumber();
      const desdeBloque = Math.max(0, bloqueActual - 9000);
      const eventos = await gachaLogs.queryFilter(
        gachaLogs.filters.Pulled(),
        desdeBloque,
        bloqueActual
      );
      tiradasRecientes = eventos.length;
    } catch {
      tiradasRecientes = 0;
    }

    return res.status(200).json({
      ok: true,
      red,
      contratos: {
        GachaMachine: gachaAddr,
        GachaCoin: coinAddr,
        GachaItemNFT: nftAddr,
        MultiSignWallet: treasuryAddr,
      },
      metricas: {
        bannersCreados: Number(totalBanners),
        nftsAcunados: Number(nftsEmitidos),
        tiradasRecientes,
        gchEnCirculacion: ethers.formatEther(gchSupplyWei),
        ethEnGachaCoin: ethers.formatEther(balanceCoinWei),
        ethEnTesoreria: ethers.formatEther(balanceTreasuryWei),
      },
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: "No se pudieron consultar las métricas en la blockchain",
      detalle: error.message,
    });
  }
};