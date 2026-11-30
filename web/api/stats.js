/**
 * GET /api/stats?red=sepolia
 * Lee estadísticas globales directamente de los contratos desplegados vía JSON-RPC.
 */
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

function cargarConfig() {
  const txt = fs.readFileSync(path.join(__dirname, "..", "contracts.js"), "utf8");
  const json = txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1);
  return JSON.parse(json);
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Usa GET" });
  try {
    const cfg = cargarConfig();
    const redParam = new URL(req.url, "http://localhost").searchParams.get("red");
    const redKey = (redParam && cfg.redes[redParam] && redParam) || (cfg.redes.sepolia ? "sepolia" : Object.keys(cfg.redes)[0]);
    const red = cfg.redes[redKey];
    if (!red) return res.status(404).json({ error: "Sin red configurada" });

    const rpc = redKey === "sepolia" && process.env.NODO_URL ? process.env.NODO_URL : red.rpc;
    const provider = new ethers.JsonRpcProvider(rpc, red.chainId, { staticNetwork: true });

    const gacha = new ethers.Contract(red.addresses.GachaMachine, cfg.abis.GachaMachine, provider);
    const coin = new ethers.Contract(red.addresses.GachaCoin, cfg.abis.GachaCoin, provider);
    const nft = new ethers.Contract(red.addresses.GachaItemNFT, cfg.abis.GachaItemNFT, provider);

    const [banners, nextId, totalSupply, treasuryBalance] = await Promise.all([
      gacha.getBanners(),
      nft.nextTokenId(),
      coin.totalSupply(),
      provider.getBalance(red.addresses.MultiSignWallet),
    ]);

    const totalPulls = banners.reduce((acc, b) => acc + Number(b.totalPulls), 0);
    const activeBanners = banners.filter((b) => b.active).length;

    return res.status(200).json({
      network: red.name,
      totalBanners: banners.length,
      activeBanners,
      totalPulls,
      totalNFTs: Number(nextId) - 1,
      totalSupplyGCH: ethers.formatEther(totalSupply),
      treasuryETH: ethers.formatEther(treasuryBalance),
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};