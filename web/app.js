/* GachaTEC - frontend (HTML + ethers v6 + MetaMask). Sin build: se sube directo a Vercel. */
const { ethers } = window;
const CFG = window.GACHATEC || { redes: {}, abis: {} };
const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";
const RAREZAS = ["Común", "Raro", "Épico", "Legendario"];
const SEPOLIA_LOGS_RPC = "https://ethereum-sepolia-rpc.publicnode.com";

function elegirRed() {
  const pedida = new URLSearchParams(location.search).get("red");
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  const nombre =
    (pedida && CFG.redes[pedida] && pedida) ||
    (local && CFG.redes.localhost ? "localhost" : CFG.redes.sepolia ? "sepolia" : Object.keys(CFG.redes)[0]);
  return nombre ? { key: nombre, ...CFG.redes[nombre] } : null;
}
const RED = elegirRed();

const state = {
  account: null,
  signer: null,
  isAdmin: false,
  isManager: false,
  isMultisigOwner: false,
  banners: [],
  gchBalance: 0n,
  allowance: 0n,
  rate: 10000n,
  metaCache: {},
};
let lector;
const contratos = {};

// ------------------------------------------------------------ utilidades
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");
const fmt = (wei, unit = "GCH") => `${Number(ethers.formatEther(wei)).toLocaleString("es-MX", { maximumFractionDigits: 4 })} ${unit}`;
const bps = (v) => `${(Number(v) / 100).toFixed(2)}%`;
const toHttp = (uri) => (uri?.startsWith("ipfs://") ? IPFS_GATEWAY + uri.slice(7) : uri);
const linkTx = (hash) => (RED.explorer ? `<a href="${RED.explorer}/tx/${hash}" target="_blank" rel="noopener">ver transacción</a>` : short(hash));
const linkAddr = (a) => (RED.explorer ? `<a href="${RED.explorer}/address/${a}" target="_blank" rel="noopener">${short(a)}</a>` : short(a));
const mismo = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();

function toast(html, tipo = "", ms = 6500) {
  const el = document.createElement("div");
  el.className = `toast ${tipo}`;
  el.innerHTML = html;
  $("#toasts").appendChild(el);
  if (ms) setTimeout(() => el.remove(), ms);
  return el;
}

function mensajeError(e) {
  if (e?.code === "ACTION_REJECTED" || e?.info?.error?.code === 4001) return "Cancelaste la transacción en MetaMask";
  const data = e?.data || e?.info?.error?.data || e?.error?.data;
  if (data && typeof data === "string") {
    for (const c of Object.values(contratos)) {
      try {
        const err = c.interface.parseError(data);
        if (err) return err.name === "Error" ? err.args[0] : err.name;
      } catch {}
    }
  }
  return e?.reason || e?.shortMessage || e?.info?.error?.message || e?.message || String(e);
}

async function enviar(descripcion, fn) {
  if (!state.signer) return toast("Primero conecta MetaMask", "bad");
  const t = toast(`⏳ ${esc(descripcion)}: confirma en MetaMask…`, "", 0);
  try {
    const tx = await fn();
    t.innerHTML = `⛓️ ${esc(descripcion)}: esperando confirmación… ${linkTx(tx.hash)}`;
    const receipt = await tx.wait();
    t.remove();
    toast(`✅ ${esc(descripcion)} ${linkTx(tx.hash)}`, "ok", 8000);
    await refrescar();
    return receipt;
  } catch (e) {
    t.remove();
    toast(`❌ ${esc(mensajeError(e))}`, "bad", 9000);
    return null;
  }
}

// ------------------------------------------------------------ contratos
function crearContratos(runner) {
  for (const nombre of ["GachaMachine", "GachaCoin", "GachaItemNFT", "MultiSignWallet"]) {
    contratos[nombre] = new ethers.Contract(RED.addresses[nombre], CFG.abis[nombre], runner);
  }
}
const G = () => contratos.GachaMachine;
const C = () => contratos.GachaCoin;
const N = () => contratos.GachaItemNFT;
const M = () => contratos.MultiSignWallet;
const escritura = (nombre) => contratos[nombre].connect(state.signer);

// ------------------------------------------------------------ MetaMask
async function conectar() {
  if (!window.ethereum) return mostrarSinMetaMask(true);
  try {
    await window.ethereum.request({ method: "eth_requestAccounts" });
    await asegurarRed();
    await configurarCuenta();
  } catch (e) {
    toast(`❌ ${esc(mensajeError(e))}`, "bad");
  }
}

async function asegurarRed() {
  const hex = "0x" + RED.chainId.toString(16);
  if ((await window.ethereum.request({ method: "eth_chainId" })) === hex) return;
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    if (e.code !== 4902) throw e;
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: hex, chainName: RED.name, rpcUrls: [RED.rpc], nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, blockExplorerUrls: RED.explorer ? [RED.explorer] : [] }],
    });
  }
}

async function configurarCuenta() {
  const provider = new ethers.BrowserProvider(window.ethereum);
  const cuentas = await provider.send("eth_accounts", []);
  const chain = Number(await provider.send("eth_chainId", []));
  if (!cuentas.length) {
    state.account = state.signer = null;
  } else if (chain !== RED.chainId) {
    state.account = state.signer = null;
    aviso(`MetaMask está en otra red. <button class="btn primary" id="btnCambiarRed">Cambiar a ${esc(RED.name)}</button>`);
    $("#btnCambiarRed").onclick = () => asegurarRed().then(configurarCuenta).catch((e) => toast(esc(mensajeError(e)), "bad"));
  } else {
    state.signer = await provider.getSigner();
    state.account = await state.signer.getAddress();
    aviso("");
  }
  await refrescar();
}

function mostrarSinMetaMask(forzar) {
  const enCelular = /Android|iPhone|iPad/i.test(navigator.userAgent);
  const deepLink = `https://metamask.app.link/dapp/${location.host}${location.pathname}${location.search}`;
  if (enCelular) {
    aviso(`Para jugar abre esta página <b>dentro de la app de MetaMask</b>. <a class="btn primary" href="${deepLink}">Abrir en MetaMask</a>`);
  } else if (forzar) {
    aviso(`No se encontró MetaMask. Instala la extensión desde <a href="https://metamask.io/download" target="_blank" rel="noopener">metamask.io</a>.`);
  }
}

function aviso(html) {
  $("#aviso").innerHTML = html;
  $("#aviso").classList.toggle("hidden", !html);
}

// ------------------------------------------------------------ lectura general + backend stats
async function cargarStatsBackend() {
  try {
    const res = await fetch(`/api/stats?red=${RED.key}`);
    if (!res.ok) return;
    const s = await res.json();
    const activeBanners = s.activeBanners ?? state.banners.filter((b) => b.active).length;
    const totalBanners = s.totalBanners ?? s.metricas?.bannersCreados ?? state.banners.length;
    const totalPulls = s.totalPulls ?? s.metricas?.tiradasRecientes ?? 0;
    const totalNFTs = s.totalNFTs ?? s.metricas?.nftsAcunados ?? 0;
    const treasuryETH = s.treasuryETH ?? s.metricas?.ethEnTesoreria ?? 0;

    const bar = $("#statsBar");
    bar.innerHTML = `<span>Banners activos: <b>${activeBanners}/${totalBanners}</b></span>
      <span>Tiradas totales: <b>${totalPulls}</b></span>
      <span>NFTs minteados: <b>${totalNFTs}</b></span>
      <span>Tesorería: <b>${Number(treasuryETH).toFixed(4)} ETH</b></span>`;
    bar.classList.remove("hidden");
  } catch {}
}

async function refrescar() {
  $("#cuenta").classList.toggle("hidden", !state.account);
  $("#saldoGch").classList.toggle("hidden", !state.account);
  $("#btnConectar").classList.toggle("hidden", !!state.account);
  if (state.account) $("#cuenta").innerHTML = linkAddr(state.account);

  try {
    const [banners, rate, adminRole, managerRole] = await Promise.all([
      G().getBanners(),
      C().rate(),
      G().DEFAULT_ADMIN_ROLE(),
      G().BANNER_MANAGER_ROLE(),
    ]);
    state.banners = banners.map((b, id) => ({ id, ...b.toObject() }));
    state.rate = rate;

    if (state.account) {
      const [bal, allow, isAdmin, isManager, isMsOwner] = await Promise.all([
        C().balanceOf(state.account),
        C().allowance(state.account, RED.addresses.GachaMachine),
        G().hasRole(adminRole, state.account),
        G().hasRole(managerRole, state.account),
        M().isOwner(state.account).catch(() => false),
      ]);
      state.gchBalance = bal;
      state.allowance = allow;
      state.isAdmin = isAdmin;
      state.isManager = isManager;
      state.isMultisigOwner = isMsOwner;
      $("#saldoGch").textContent = fmt(bal, "GCH");
    } else {
      state.gchBalance = state.allowance = 0n;
      state.isAdmin = state.isManager = state.isMultisigOwner = false;
    }
  } catch (e) {
    aviso(`No se pudo leer el contrato en ${esc(RED.name)}: ${esc(mensajeError(e))}`);
    return;
  }

  const puedeVerAdmin = state.isAdmin || state.isManager || state.isMultisigOwner;
  $('[data-tab="admin"]').classList.toggle("hidden", !puedeVerAdmin);
  $("#bloqueSuperAdmin").classList.toggle("hidden", !(state.isAdmin || state.isMultisigOwner));
  if ($("#tabs button.active").classList.contains("hidden")) $('[data-tab="banners"]').click();

  $("#infoTasa").textContent = `Tasa actual: 1 ETH = ${state.rate.toString()} GCH (0.005 ETH = ${(state.rate * 5n) / 1000n} GCH).`;
  $("#allowanceActual").textContent = fmt(state.allowance, "GCH");

  await Promise.all([
    pintarBanners(),
    pintarColeccion(),
    puedeVerAdmin ? pintarAdmin() : null,
    cargarStatsBackend(),
  ]);
  if ($("#historial").classList.contains("active")) pintarHistorial();
}

async function metadata(uri) {
  if (!uri) return null;
  if (!(uri in state.metaCache)) {
    state.metaCache[uri] = fetch(toHttp(uri)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }
  return state.metaCache[uri];
}

function poster(nombre, uri) {
  const ini = nombre.split(/\s+/).map((p) => p[0]).join("").slice(0, 3).toUpperCase();
  return `<div class="poster" data-uri="${esc(uri)}">${esc(ini)}</div>`;
}

function cargarPosters(cont) {
  cont.querySelectorAll(".poster[data-uri]").forEach(async (el) => {
    const m = await metadata(el.dataset.uri);
    if (m?.image) {
      el.style.backgroundImage = `url("${toHttp(m.image)}")`;
      el.classList.add("img");
    }
  });
}

// ------------------------------------------------------------ banners
async function pintarBanners() {
  const cont = $("#listaBanners");
  const visibles = state.banners.filter((b) => b.active);
  if (!visibles.length) {
    cont.innerHTML = `<div class="vacio">No hay banners activos todavía.</div>`;
    return;
  }

  const filas = await Promise.all(
    visibles.map(async (b) => {
      const pity = state.account ? Number(await G().pityCounter(b.id, state.account)) : 0;
      return { b, pity };
    })
  );

  cont.innerHTML = filas
    .map(({ b, pity }) => {
      const pct = Math.min(100, Math.round((pity / Number(b.pityThreshold)) * 100));
      const w = b.weights;
      return `<div class="card">
        ${poster(b.name, b.coverUri)}
        <div class="meta"><span class="estado ok">Activo</span><span>${b.totalPulls} tiradas</span></div>
        <h3>${esc(b.name)}</h3>
        <div class="precio">${fmt(b.pullPrice, "GCH")} / tirada</div>
        <div class="rates">
          <span class="rareza-0">Común: ${bps(w[0])}</span>
          <span class="rareza-1">Raro: ${bps(w[1])}</span>
          <span class="rareza-2">Épico: ${bps(w[2])}</span>
          <span class="rareza-3">Legendario: ${bps(w[3])}</span>
        </div>
        <div class="pity-box">
          <span>Pity garantizado: <b>${pity} / ${b.pityThreshold}</b></span>
          <div class="pity-bar"><div class="pity-fill" style="width:${pct}%"></div></div>
        </div>
        <div class="acciones">
          <button class="btn primary" data-pull="${b.id}" data-count="1">Tirar x1</button>
          <button class="btn" data-pull="${b.id}" data-count="5">Tirar x5</button>
        </div>
      </div>`;
    })
    .join("");
  cargarPosters(cont);
}

// ------------------------------------------------------------ mi coleccion
async function pintarColeccion() {
  const cont = $("#listaColeccion");
  if (!state.account) {
    cont.innerHTML = `<div class="vacio">Conecta MetaMask para ver tus NFTs ganados.</div>`;
    return;
  }
  const ids = await N().itemsOf(state.account);
  if (!ids.length) {
    cont.innerHTML = `<div class="vacio">Aún no tienes objetos. Compra GCH y gira en un banner.</div>`;
    return;
  }
  const items = await Promise.all(
    ids.map(async (id) => {
      const [data, uri] = await Promise.all([N().itemData(id), N().tokenURI(id)]);
      return { id, data, uri };
    })
  );
  cont.innerHTML = items
    .reverse()
    .map(({ id, data, uri }) => {
      const r = Number(data.rarity);
      const bannerName = state.banners[Number(data.bannerId)]?.name || `Banner #${data.bannerId}`;
      return `<div class="card r-${r}">
        ${poster(data.name, uri)}
        <div class="meta"><span class="rareza-${r}">${RAREZAS[r]}</span><span>#${id}</span></div>
        <h3>${esc(data.name)}</h3>
        <div class="muted">${esc(bannerName)}</div>
        <div class="acciones">
          <form class="row" data-transfer="${id}">
            <input name="destino" placeholder="0x... transferir NFT" required />
            <button class="btn">Enviar</button>
          </form>
        </div>
      </div>`;
    })
    .join("");
  cargarPosters(cont);
}

// ------------------------------------------------------------ admin + MultiSignWallet
async function pintarMultisig() {
  let panel = $("#panelMultisig");
  if (!panel && $("#btnRetirarTesoreria")) {
    panel = document.createElement("div");
    panel.id = "panelMultisig";
    panel.style.marginTop = "1rem";
    $("#btnRetirarTesoreria").insertAdjacentElement("afterend", panel);
  }
  if (!panel) return;

  try {
    const [owners, reqApprovals, remaining, limit, txs, payees] = await Promise.all([
      M().getOwners(),
      M().requiredApprovals(),
      M().remainingToday(),
      M().dailyLimit(),
      M().getTransactions(),
      M().getPayees().catch(() => []),
    ]);

    const ahora = Math.floor(Date.now() / 1000);
    const filas = await Promise.all(
      txs.map(async (tx, id) => {
        const ejecutada = Boolean(tx.executed);
        const cancelada = Boolean(tx.canceled);
        const expira = Number(tx.expiresAt);
        const expirada = !ejecutada && !cancelada && expira > 0 && expira <= ahora;
        const pendiente = !ejecutada && !cancelada && !expirada;
        const yaAprobo =
          pendiente && state.isMultisigOwner && state.account
            ? await M().approvals(id, state.account).catch(() => false)
            : false;

        let estadoHtml = "";
        let accionesHtml = "";

        if (ejecutada) {
          estadoHtml = `<span class="estado ok">Ejecutada</span>`;
        } else if (cancelada) {
          estadoHtml = `<span class="estado bad">Cancelada</span>`;
        } else if (expirada) {
          estadoHtml = `<span class="estado bad">Expirada</span>`;
        } else {
          estadoHtml = `<span class="estado">Pendiente (${tx.approvalCount}/${reqApprovals} firmas)</span>`;
          if (state.isMultisigOwner) {
            const btns = [];
            if (!yaAprobo) {
              btns.push(`<button class="btn" data-ms-approve="${id}">Aprobar</button>`);
            } else {
              btns.push(`<button class="btn" data-ms-revoke="${id}">Quitar firma</button>`);
            }
            if (BigInt(tx.approvalCount) >= BigInt(reqApprovals)) {
              btns.push(`<button class="btn primary" data-ms-execute="${id}">Ejecutar</button>`);
            }
            if (mismo(tx.proposer, state.account)) {
              btns.push(`<button class="btn danger" data-ms-cancel="${id}">Cancelar</button>`);
            }
            accionesHtml = `<div class="row" style="gap:.4rem;flex-wrap:wrap">${btns.join("")}</div>`;
          }
        }

        return `<tr>
          <td>#${id}</td>
          <td>${linkAddr(tx.to)}</td>
          <td><b>${fmt(tx.amount, "ETH")}</b></td>
          <td>${estadoHtml}</td>
          <td>${accionesHtml || '<span class="muted">—</span>'}</td>
        </tr>`;
      })
    );

    const formProponer = state.isMultisigOwner
      ? `<form id="formMsProponer" class="row" style="margin:.75rem 0;gap:.5rem;flex-wrap:wrap">
          <input name="destino" placeholder="Destino 0x..." required style="min-width:210px" />
          <input name="eth" type="number" step="0.0001" min="0.0001" placeholder="Monto ETH" required style="width:120px" />
          <input name="horas" type="number" step="1" min="1" value="24" title="Vigencia en horas" required style="width:95px" />
          <button class="btn primary">Proponer retiro</button>
          ${payees.length ? `<button type="button" id="btnMsRelease" class="btn">Repartir a beneficiarios</button>` : ""}
        </form>`
      : `<p class="muted" style="margin-top:.5rem">Tu cuenta no está registrada como firmante (owner) en MultiSignWallet.</p>`;

    panel.innerHTML = `
      <hr style="margin:1rem 0;opacity:.2" />
      <div class="muted" style="margin-bottom:.4rem">
        Firmantes: <b>${owners.map(short).join(", ")}</b> · Personas requeridas: <b>${reqApprovals} de ${owners.length}</b> · Límite diario: <b>${limit === 0n ? "Sin límite" : `${fmt(remaining, "ETH")} / ${fmt(limit, "ETH")}`}</b>
      </div>
      ${formProponer}
      ${
        filas.length
          ? `<div class="tabla"><table>
              <tr><th>ID</th><th>Destino</th><th>Monto</th><th>Estado / Firmas</th><th>Acciones</th></tr>
              ${filas.reverse().join("")}
            </table></div>`
          : `<p class="muted">No hay propuestas registradas en MultiSignWallet todavía.</p>`
      }
    `;
  } catch (e) {
    panel.innerHTML = `<p class="estado bad">No se pudo leer MultiSignWallet: ${esc(mensajeError(e))}</p>`;
  }
}

async function pintarAdmin() {
  if (state.isAdmin || state.isMultisigOwner) {
    const [tesoreria, saldoCoin, saldoTes] = await Promise.all([
      C().treasury(),
      lector.getBalance(RED.addresses.GachaCoin),
      lector.getBalance(RED.addresses.MultiSignWallet),
    ]);
    $("#infoTesoreria").innerHTML = `Tesorería: ${linkAddr(tesoreria)} · Saldo tesorería: <b>${fmt(saldoTes, "ETH")}</b> · En GachaCoin: <b>${fmt(saldoCoin, "ETH")}</b>`;
    if ($("#btnRetirarTesoreria")) {
      $("#btnRetirarTesoreria").classList.toggle("hidden", !state.isAdmin);
    }
    await pintarMultisig();
  }

  $("#adminBanners").innerHTML = `<div class="tabla"><table>
    <tr><th>#</th><th>Banner</th><th>Precio / Pity</th><th>Tiradas</th><th>Estado</th><th></th></tr>
    ${state.banners
      .map(
        (b) => `<tr>
          <td>${b.id}</td>
          <td>${esc(b.name)}</td>
          <td>${fmt(b.pullPrice, "GCH")} · Pity ${b.pityThreshold}</td>
          <td>${b.totalPulls}</td>
          <td>${b.active ? '<span class="estado ok">Activo</span>' : '<span class="estado bad">Inactivo</span>'}</td>
          <td><button class="btn ${b.active ? "danger" : "primary"}" data-toggle-banner="${b.id}" data-active="${!b.active}">${b.active ? "Desactivar" : "Activar"}</button></td>
        </tr>`
      )
      .join("")}
  </table></div>`;
}

// ------------------------------------------------------------ IPFS upload
function imagenADataUrl(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const escala = Math.min(1, 1000 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * escala);
      c.height = Math.round(img.height * escala);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => reject(new Error("No se pudo leer la imagen"));
    img.src = URL.createObjectURL(file);
  });
}

async function subirImagen(nombre, descripcion, rarity, file) {
  const t = toast("🖼️ Firma el mensaje en MetaMask para subir a IPFS…", "", 0);
  try {
    const message = `GachaTEC: subir imagen ${Date.now()}`;
    const signature = await state.signer.signMessage(message);
    t.innerHTML = "⏫ Subiendo imagen a Pinata/IPFS…";
    const image = await imagenADataUrl(file);
    const res = await fetch("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: nombre, description: descripcion, rarity, image, message, signature }),
    });
    const datos = await res.json().catch(() => ({ error: `Error HTTP ${res.status}` }));
    if (!res.ok) throw new Error(datos.error);
    toast(`🖼️ Subido a IPFS`, "ok");
    return datos.uri;
  } finally {
    t.remove();
  }
}

// ------------------------------------------------------------ historial general
const DESCRIPCION = {
  BannerCreated: (a) => `Banner #${a.bannerId} creado: ${esc(a.name)} (${fmt(a.pullPrice, "GCH")}, pity ${a.pityThreshold})`,
  BannerStatusChanged: (a) => `Banner #${a.bannerId} ${a.active ? "activado" : "desactivado"}`,
  PrizeAdded: (a) => `Premio agregado al banner #${a.bannerId}: ${esc(a.name)} (<span class="rareza-${a.rarity}">${RAREZAS[Number(a.rarity)]}</span>)`,
  Pulled: (a) =>
    `${linkAddr(a.player)} obtuvo <b>${esc(a.prizeName)}</b> (<span class="rareza-${a.rarity}">${RAREZAS[Number(a.rarity)]}</span>, #${a.tokenId}) en banner #${a.bannerId} · roll ${a.roll}/10000 ${a.pityTriggered ? "🌟 <b>PITY</b>" : ""}`,
  TokensPurchased: (a) =>
    `${linkAddr(a.buyer ?? a[0])} compró <b>${fmt(a.gchAmount ?? a.tokens ?? a[2], "GCH")}</b> por ${fmt(a.ethAmount ?? a.eth ?? a[1], "ETH")}`,
  Transfer: (a) =>
    `${linkAddr(a.from)} transfirió el NFT <b>#${a.tokenId}</b> a ${linkAddr(a.to)}`,
  TransactionSubmitted: (a) =>
    `Propuesta multifirma #${a.txId}: <b>${fmt(a.amount, "ETH")}</b> hacia ${linkAddr(a.to)}`,
  TransactionApproved: (a) =>
    `${linkAddr(a.owner)} aprobó la propuesta multifirma #${a.txId}`,
  ApprovalRevoked: (a) =>
    `${linkAddr(a.owner)} revocó su firma en la propuesta #${a.txId}`,
  TransactionExecuted: (a) =>
    `Propuesta multifirma #${a.txId} ejecutada: <b>${fmt(a.amount, "ETH")}</b> enviados a ${linkAddr(a.to)}`,
  TransactionCanceled: (a) =>
    `Propuesta multifirma #${a.txId} cancelada por ${linkAddr(a.proposer)}`,
  PaymentReleased: (a) =>
    `Pago multifirma liberado: <b>${fmt(a.amount, "ETH")}</b> a ${linkAddr(a.payee)}`,
};

async function pintarHistorial() {
  const cont = $("#listaHistorial");
  cont.innerHTML = `<p class="muted">Leyendo eventos de la blockchain…</p>`;
  try {
    const rpcLogs =
      RED.key === "localhost"
        ? lector
        : new ethers.JsonRpcProvider(SEPOLIA_LOGS_RPC, RED.chainId, { staticNetwork: true });

    const gachaLogs = G().connect(rpcLogs);
    const coinLogs = C().connect(rpcLogs);
    const nftLogs = N().connect(rpcLogs);
    const msLogs = M().connect(rpcLogs);

    const fin = await rpcLogs.getBlockNumber();
    const inicio =
      RED.key === "localhost"
        ? RED.deployBlock || 0
        : Math.max(RED.deployBlock || 0, fin - 45000);

    const rangos = [];
    for (let desde = inicio; desde <= fin; desde += 9000) {
      rangos.push([desde, Math.min(desde + 8999, fin)]);
    }

    const lotes = await Promise.all(
      rangos.map(async ([desde, hasta]) => {
        const [evGacha, evCoin, evNft, evMs] = await Promise.all([
          gachaLogs.queryFilter("*", desde, hasta).catch(() => []),
          coinLogs.queryFilter("*", desde, hasta).catch(() => []),
          nftLogs.queryFilter("*", desde, hasta).catch(() => []),
          msLogs.queryFilter("*", desde, hasta).catch(() => []),
        ]);
        return [...evGacha, ...evCoin, ...evNft, ...evMs];
      })
    );

    const logs = lotes.flat();
    const soloMios = $("#soloMios").checked && state.account;

    const filas = logs
      .filter((l) => l.fragment && DESCRIPCION[l.fragment.name])
      .filter((l) => {
        if (l.fragment.name !== "Transfer") return true;
        return (
          mismo(l.address, RED.addresses.GachaItemNFT) &&
          !mismo(l.args.from, ethers.ZeroAddress)
        );
      })
      .filter((l) => !soloMios || l.args.some((v) => typeof v === "string" && mismo(v, state.account)))
      .sort((a, b) => b.blockNumber - a.blockNumber || b.index - a.index)
      .slice(0, 100);

    cont.innerHTML = filas.length
      ? filas
          .map(
            (l) =>
              `<div class="historial-item"><span class="tipo">${l.fragment.name}</span><span>${DESCRIPCION[l.fragment.name](l.args)} · <span class="muted">bloque ${l.blockNumber}</span> ${linkTx(l.transactionHash)}</span></div>`
          )
          .join("")
      : `<p class="muted">Sin eventos todavía.</p>`;
  } catch (e) {
    cont.innerHTML = `<p class="estado bad">No se pudo leer el historial: ${esc(mensajeError(e))}</p>`;
  }
}

// ------------------------------------------------------------ eventos UI
function conectarUI() {
  $("#btnConectar").onclick = conectar;
  $("#tabs").onclick = (ev) => {
    const b = ev.target.closest("button[data-tab]");
    if (!b) return;
    document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("active", s.id === b.dataset.tab));
    if (b.dataset.tab === "historial") pintarHistorial();
  };
  $("#soloMios").onchange = pintarHistorial;

  document.body.addEventListener("click", async (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    const d = b.dataset;

    if (d.pull !== undefined) {
      const bannerId = Number(d.pull);
      const count = Number(d.count);
      const banner = state.banners[bannerId];
      const costo = banner.pullPrice * BigInt(count);
      if (state.gchBalance < costo) return toast(`Necesitas ${fmt(costo, "GCH")}. Ve a la Tienda GCH.`, "bad");
      if (state.allowance < costo) {
        const okApprove = await enviar(`Aprobar ${fmt(costo, "GCH")}`, () => escritura("GachaCoin").approve(RED.addresses.GachaMachine, costo));
        if (!okApprove) return;
      }
      const receipt = await enviar(
        `Tirar x${count} en ${banner.name}`,
        () => (count === 1 ? escritura("GachaMachine").pull(bannerId) : escritura("GachaMachine").pullMulti(bannerId, count))
      );
      if (receipt) {
        const premios = receipt.logs
          .map((l) => { try { return G().interface.parseLog(l); } catch { return null; } })
          .filter((p) => p?.name === "Pulled")
          .map((p) => `${p.args.prizeName} (${RAREZAS[Number(p.args.rarity)]}${p.args.pityTriggered ? " - PITY" : ""})`);
        if (premios.length) toast(`🎉 Ganaste: <b>${esc(premios.join(", "))}</b>`, "ok", 10000);
      }
    } else if (d.toggleBanner !== undefined) {
      const activo = d.active === "true";
      await enviar(`${activo ? "Activar" : "Desactivar"} banner #${d.toggleBanner}`, () =>
        escritura("GachaMachine").setBannerActive(d.toggleBanner, activo)
      );
    } else if (b.id === "btnRetirarTesoreria") {
      await enviar("Enviar ETH a tesorería", () => escritura("GachaCoin").withdrawToTreasury());
    } else if (d.msApprove !== undefined) {
      await enviar(`Aprobar propuesta #${d.msApprove}`, () =>
        escritura("MultiSignWallet").approveTransaction(d.msApprove)
      );
    } else if (d.msRevoke !== undefined) {
      await enviar(`Revocar firma en propuesta #${d.msRevoke}`, () =>
        escritura("MultiSignWallet").revokeApproval(d.msRevoke)
      );
    } else if (d.msExecute !== undefined) {
      await enviar(`Ejecutar propuesta #${d.msExecute}`, () =>
        escritura("MultiSignWallet").executeTransaction(d.msExecute)
      );
    } else if (d.msCancel !== undefined) {
      await enviar(`Cancelar propuesta #${d.msCancel}`, () =>
        escritura("MultiSignWallet").cancelTransaction(d.msCancel)
      );
    } else if (b.id === "btnMsRelease") {
      await enviar("Repartir fondos a beneficiarios", () =>
        escritura("MultiSignWallet").releasePayments()
      );
    }
  });

  document.body.addEventListener("submit", async (ev) => {
    const f = ev.target;
    if (f.dataset.transfer) {
      ev.preventDefault();
      const destino = f.destino.value.trim();
      if (!ethers.isAddress(destino)) return toast("Dirección inválida", "bad");
      await enviar(`Transferir NFT #${f.dataset.transfer}`, () =>
        escritura("GachaItemNFT").transferFrom(state.account, destino, f.dataset.transfer)
      );
    } else if (f.id === "formMsProponer") {
      ev.preventDefault();
      const destino = f.destino.value.trim();
      const ethStr = f.eth.value.trim();
      const horas = Number(f.horas.value || 24);
      if (!ethers.isAddress(destino)) return toast("Dirección destino inválida", "bad");
      if (!(Number(ethStr) > 0)) return toast("Monto ETH inválido", "bad");
      if (!(horas > 0)) return toast("Vigencia en horas inválida", "bad");
      const monto = ethers.parseEther(ethStr);
      const duracion = BigInt(Math.round(horas * 3600));
      const ok = await enviar(`Proponer retiro de ${ethStr} ETH`, () =>
        escritura("MultiSignWallet").submitTransaction(destino, monto, duracion)
      );
      if (ok) f.reset();
    }
  });

  $("#formComprarGch").onsubmit = async (ev) => {
    ev.preventDefault();
    const valor = ethers.parseEther(ev.target.eth.value);
    await enviar(`Comprar GCH con ${ev.target.eth.value} ETH`, () => escritura("GachaCoin").buyTokens({ value: valor }));
  };

  $("#formApprove").onsubmit = async (ev) => {
    ev.preventDefault();
    const monto = ethers.parseEther(ev.target.gch.value);
    await enviar(`Aprobar ${ev.target.gch.value} GCH`, () => escritura("GachaCoin").approve(RED.addresses.GachaMachine, monto));
  };

  $("#formBanner").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const weights = [f.w0, f.w1, f.w2, f.w3].map((x) => Math.round(Number(x.value) * 100));
    if (weights.reduce((a, b) => a + b, 0) !== 10000) return toast("Las probabilidades deben sumar exactamente 100%", "bad");
    let uri = "";
    if (f.imagen.files[0]) {
      try { uri = await subirImagen(f.nombre.value, "Portada de banner", null, f.imagen.files[0]); }
      catch (e) { if (!confirm(`Error subiendo portada (${mensajeError(e)}). ¿Crear sin imagen?`)) return; }
    }
    const ok = await enviar(`Crear banner ${f.nombre.value}`, () =>
      escritura("GachaMachine").createBanner(f.nombre.value, uri, ethers.parseEther(f.precio.value), f.pity.value, weights)
    );
    if (ok) f.reset();
  };

  $("#formPremio").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    let uri = "";
    if (f.imagen.files[0]) {
      try { uri = await subirImagen(f.nombre.value, `Premio de GachaTEC`, f.rareza.value, f.imagen.files[0]); }
      catch (e) { if (!confirm(`Error subiendo imagen (${mensajeError(e)}). ¿Agregar sin imagen?`)) return; }
    }
    const ok = await enviar(`Agregar premio ${f.nombre.value}`, () =>
      escritura("GachaMachine").addPrize(f.bannerId.value, f.rareza.value, f.nombre.value, uri)
    );
    if (ok) f.nombre.value = "";
  };

  $("#formRol").onsubmit = async (ev) => {
    ev.preventDefault();
    const cuenta = ev.target.cuenta.value.trim();
    if (!ethers.isAddress(cuenta)) return toast("Dirección inválida", "bad");
    const role = await G().BANNER_MANAGER_ROLE();
    const grant = ev.submitter?.dataset.accion === "grant";
    const ok = await enviar(`${grant ? "Otorgar" : "Revocar"} rol a ${short(cuenta)}`, () =>
      grant ? escritura("GachaMachine").grantRole(role, cuenta) : escritura("GachaMachine").revokeRole(role, cuenta)
    );
    if (ok) ev.target.reset();
  };

  if (window.ethereum) {
    window.ethereum.on?.("accountsChanged", configurarCuenta);
    window.ethereum.on?.("chainChanged", configurarCuenta);
  }
}

async function iniciar() {
  if (!RED || !RED.addresses) {
    aviso("No hay contratos configurados. Corre <code>npm run deploy:local</code> o <code>npm run deploy:sepolia</code>.");
    return;
  }
  $("#red").textContent = RED.name;
  $("#pie").innerHTML = `GachaMachine ${linkAddr(RED.addresses.GachaMachine)} · GachaCoin ${linkAddr(RED.addresses.GachaCoin)} · GachaItemNFT ${linkAddr(RED.addresses.GachaItemNFT)} · Tesorería ${linkAddr(RED.addresses.MultiSignWallet)}`;
  lector = new ethers.JsonRpcProvider(RED.rpc, RED.chainId, { staticNetwork: true });
  crearContratos(lector);
  conectarUI();

  if (!window.ethereum) {
    mostrarSinMetaMask(false);
    await refrescar();
    return;
  }
  await configurarCuenta();
}

iniciar();