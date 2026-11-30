/**
 * POST /api/upload  { name, description, rarity, image, message, signature }
 * Sube imagen + metadata ERC-721 a Pinata/IPFS. Solo acepta firmas de ADMIN_ADDRESSES.
 */
const { verifyMessage } = require("ethers");

const PINATA = "https://api.pinata.cloud/pinning";
const MAX_BYTES = 3 * 1024 * 1024;
const VIGENCIA_MS = 10 * 60 * 1000;
const RAREZAS = ["Común", "Raro", "Épico", "Legendario"];

async function pinata(endpoint, body, jwt) {
  const res = await fetch(`${PINATA}/${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
      ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}),
    },
    body,
  });
  if (!res.ok) throw new Error(`Pinata respondió ${res.status}: ${await res.text()}`);
  return (await res.json()).IpfsHash;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Usa POST" });

  const jwt = (process.env.PINATA_JWT || "").trim().replace(/^["']|["']$/g, "");
  const admins = (process.env.ADMIN_ADDRESSES || "").toLowerCase().match(/0x[0-9a-f]{40}/g) || [];
  if (!jwt || admins.length === 0) {
    return res.status(500).json({ error: "Falta configurar PINATA_JWT o ADMIN_ADDRESSES en las variables de entorno" });
  }

  try {
    const { name = "", description = "", rarity = null, image = "", message = "", signature = "" } = req.body || {};

    const firmante = verifyMessage(message, signature).toLowerCase();
    if (!admins.includes(firmante)) {
      return res.status(403).json({ error: `La cuenta ${firmante} no está autorizada en ADMIN_ADDRESSES` });
    }
    const hora = Number((message.match(/(\d{13})$/) || [])[1]);
    if (!message.startsWith("GachaTEC: subir imagen ") || !hora || Math.abs(Date.now() - hora) > VIGENCIA_MS) {
      return res.status(400).json({ error: "Firma vencida, intenta de nuevo" });
    }

    const m = image.match(/^data:(image\/(png|jpeg|webp|gif));base64,(.+)$/);
    if (!m) return res.status(400).json({ error: "Imagen inválida (png, jpg, webp o gif)" });
    const bytes = Buffer.from(m[3], "base64");
    if (bytes.length > MAX_BYTES) return res.status(413).json({ error: "Imagen mayor a 3 MB" });

    const form = new FormData();
    form.append("file", new Blob([bytes], { type: m[1] }), `item.${m[2] === "jpeg" ? "jpg" : m[2]}`);
    form.append("pinataMetadata", JSON.stringify({ name: `GachaTEC imagen: ${name}`.slice(0, 90) }));
    const imageCid = await pinata("pinFileToIPFS", form, jwt);

    const metadata = {
      name,
      description,
      image: `ipfs://${imageCid}`,
      ...(rarity !== null && RAREZAS[Number(rarity)]
        ? { attributes: [{ trait_type: "Rareza", value: RAREZAS[Number(rarity)] }] }
        : {}),
    };
    const metaCid = await pinata(
      "pinJSONToIPFS",
      JSON.stringify({ pinataContent: metadata, pinataMetadata: { name: `GachaTEC: ${name}`.slice(0, 90) } }),
      jwt
    );

    return res.status(200).json({ uri: `ipfs://${metaCid}`, image: `ipfs://${imageCid}` });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};