"use strict";
/* ============================================================
   Spotify Boutons — code de l'application
   ============================================================ */

const REDIRECT_URI = location.origin + location.pathname;
const DEFAULT_CLIENT_ID = "5cfe9401dbde4246af2c5875653e23ca";
if (!localStorage.getItem("clientId")) localStorage.setItem("clientId", DEFAULT_CLIENT_ID);
const SCOPES = [
  "user-modify-playback-state", "user-read-playback-state", "user-read-currently-playing",
  "playlist-read-private", "playlist-read-collaborative",
  "user-library-read", "user-library-modify",
].join(" ");
const RESERVED_KEYS = ["n", "p", "m", "f", "+", "-", " "];

const $ = id => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const svgIcon = name => `<svg><use href="#i-${name}"/></svg>`;
const fmt = ms => { const s = Math.max(0, Math.floor((ms || 0) / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const TYPES = { track: "Titre", playlist: "Playlist", album: "Album", artist: "Artiste", episode: "Épisode", show: "Podcast" };

// ---------- Notification en bas de l'écran ----------
let toastTimer;
function status(msg) {
  const t = $("toast"), isErr = msg.startsWith("❌");
  t.textContent = msg.replace(/^❌\s*/, "");
  t.className = "show" + (isErr ? " error" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.className = isErr ? "error" : "", isErr ? 5000 : 2200);
}

/* ============================================================
   Connexion Spotify (OAuth PKCE, sans serveur)
   ============================================================ */
function randomString(n) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), x => chars[x % chars.length]).join("");
}
async function sha256b64url(str) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
async function login() {
  const verifier = randomString(64);
  localStorage.setItem("verifier", verifier);
  const params = new URLSearchParams({
    client_id: localStorage.getItem("clientId"), response_type: "code", redirect_uri: REDIRECT_URI,
    scope: SCOPES, code_challenge_method: "S256", code_challenge: await sha256b64url(verifier),
  });
  location.href = "https://accounts.spotify.com/authorize?" + params;
}
async function tokenRequest(body) {
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: localStorage.getItem("clientId"), ...body }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error);
  localStorage.setItem("access_token", data.access_token);
  if (data.refresh_token) localStorage.setItem("refresh_token", data.refresh_token);
  localStorage.setItem("expires_at", Date.now() + data.expires_in * 1000);
  if (data.scope) localStorage.setItem("granted_scope", data.scope);
}
let refreshing = null;
async function getToken() {
  if (Date.now() > Number(localStorage.getItem("expires_at")) - 60000) {
    refreshing = refreshing || tokenRequest({ grant_type: "refresh_token", refresh_token: localStorage.getItem("refresh_token") })
      .finally(() => refreshing = null);
    await refreshing;
  }
  return localStorage.getItem("access_token");
}
const hasScope = s => (localStorage.getItem("granted_scope") || "").split(" ").includes(s);

/* ============================================================
   Appels à l'API Spotify
   ============================================================ */
async function api(method, path, body) {
  return fetch("https://api.spotify.com/v1" + path, {
    method,
    headers: { Authorization: "Bearer " + await getToken(), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}
// Commande de lecture : lève une erreur lisible si ça ne marche pas
async function cmd(method, path, body) {
  const res = await api(method, path, body);
  if (res.status === 404) throw new Error("Aucun appareil actif. Lance d'abord une musique ou ouvre Spotify.");
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || "Erreur " + res.status + (res.status === 403 ? " (il faut Spotify Premium)" : ""));
  }
  return res;
}

async function play(uri) {
  // Un titre → "uris", une playlist/album/artiste → "context_uri"
  const body = /^spotify:(track|episode):/.test(uri) ? { uris: [uri] } : { context_uri: uri };
  activeUri = uri; updateActiveStates();
  let res = await api("PUT", "/me/player/play", body);
  if (res.status === 404) {
    // Aucun appareil actif : on prend le premier appareil disponible
    const { devices } = await (await api("GET", "/me/player/devices")).json();
    if (!devices.length) throw new Error("Aucun appareil Spotify trouvé. Ouvre Spotify sur ton téléphone ou ordi.");
    res = await api("PUT", "/me/player/play?device_id=" + devices[0].id, body);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || "Erreur " + res.status + " (il faut Spotify Premium)");
  }
  setPlaying(true);
  refreshPlayerSoon();
}
async function playNamed(uri, name) {
  try { await play(uri); status("▶ " + name); }
  catch (e) { status("❌ " + e.message); }
}

/* ============================================================
   Mes boutons (avec dossiers, réorganisation et touches)
   ============================================================ */
let buttons = JSON.parse(localStorage.getItem("buttons") || "null") || [
  { name: "Exemple : Never Gonna Give You Up", uri: "spotify:track:4PTG3Z6ehGkBFwjybzWkR8" },
];
let currentGroup = localStorage.getItem("group") || "";
let activeUri = "";
let keyMap = new Map(); // index du bouton → touche
let dragIdx = null;
const saveButtons = () => localStorage.setItem("buttons", JSON.stringify(buttons));

// Transforme un lien https://open.spotify.com/track/ID?... en spotify:track:ID
function toUri(link) {
  link = link.trim();
  if (link.startsWith("spotify:")) return link;
  const m = link.match(/open\.spotify\.com\/(?:intl-[\w-]+\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/);
  return m ? `spotify:${m[1]}:${m[2]}` : null;
}
const groups = () => [...new Set(buttons.map(b => b.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
const visibleIdx = () => buttons.map((_, i) => i).filter(i => !currentGroup || buttons[i].group === currentGroup);

// Touches : les touches perso marchent partout ; les chiffres 1…9 puis 0 suivent l'ordre du dossier affiché
function computeKeys() {
  keyMap = new Map();
  buttons.forEach((b, i) => b.key && keyMap.set(i, b.key.toLowerCase()));
  let n = 0;
  for (const i of visibleIdx()) {
    if (buttons[i].key || n >= 10) continue;
    keyMap.set(i, n < 9 ? String(n + 1) : "0");
    n++;
  }
}
function indexForKey(key) {
  for (const [i, k] of keyMap) if (k === key) return i;
  return -1;
}
// Couleur stable pour chaque bouton, calculée à partir de son nom
function hueOf(str) { let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

function renderTabs() {
  const gs = groups(), tabs = $("groupTabs");
  if (currentGroup && !gs.includes(currentGroup)) { currentGroup = ""; localStorage.setItem("group", ""); }
  tabs.hidden = !gs.length;
  tabs.innerHTML = "";
  [["", "Tous", buttons.length], ...gs.map(g => [g, g, buttons.filter(b => b.group === g).length])].forEach(([val, label, n]) => {
    const t = el("button", "tab" + (val === currentGroup ? " active" : ""), label);
    t.appendChild(el("span", "n", String(n)));
    t.onclick = () => { currentGroup = val; localStorage.setItem("group", val); render(); };
    // On peut aussi déposer un bouton sur un dossier pour l'y ranger
    t.ondragover = e => { if (dragIdx != null) e.preventDefault(); };
    t.ondrop = e => {
      e.preventDefault();
      if (dragIdx == null) return;
      buttons[dragIdx].group = val || undefined; saveButtons(); render();
      status(val ? "📁 Rangé dans « " + val + " »" : "📁 Retiré du dossier");
    };
    tabs.appendChild(t);
  });
  $("groupList").innerHTML = "";
  gs.forEach(g => { const o = document.createElement("option"); o.value = g; $("groupList").appendChild(o); });
}

function render() {
  renderTabs();
  computeKeys();
  const pads = $("pads");
  pads.innerHTML = "";
  for (const i of visibleIdx()) {
    const b = buttons[i];
    const pad = el("div", "pad");
    pad.tabIndex = 0;
    pad.dataset.uri = b.uri;
    pad.style.setProperty("--h", hueOf(b.name));
    pad.draggable = true;

    if (b.image) { const a = el("img", "art"); a.src = b.image; a.alt = ""; pad.appendChild(a); }
    const k = keyMap.get(i);
    if (k) pad.appendChild(el("span", "key", k.toUpperCase()));
    if (b.group && !currentGroup) pad.appendChild(el("span", "folder", b.group));
    pad.appendChild(el("div", "type", TYPES[b.uri.split(":")[1]] || ""));
    pad.appendChild(el("div", "name", b.name));
    const eq = el("div", "eq"); eq.innerHTML = "<i></i><i></i><i></i>"; pad.appendChild(eq);

    const tools = el("div", "tools");
    const edit = el("button", "", "✎"); edit.title = "Modifier";
    edit.onclick = e => { e.stopPropagation(); openDialog(i); };
    const del = el("button", "del", "✕"); del.title = "Supprimer";
    del.onclick = e => {
      e.stopPropagation();
      const [removed] = buttons.splice(i, 1);
      saveButtons(); render();
      status("🗑 « " + removed.name + " » supprimé");
    };
    tools.append(edit, del);
    pad.appendChild(tools);

    pad.onclick = () => playButton(i);
    pad.onkeydown = e => { if (e.key === "Enter") { e.stopPropagation(); playButton(i); } };

    // Glisser-déposer pour réorganiser
    pad.ondragstart = e => { dragIdx = i; pad.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); };
    pad.ondragend = () => { dragIdx = null; document.querySelectorAll(".pad").forEach(p => p.classList.remove("dragging", "drop")); };
    pad.ondragover = e => { if (dragIdx == null || dragIdx === i) return; e.preventDefault(); pad.classList.add("drop"); };
    pad.ondragleave = () => pad.classList.remove("drop");
    pad.ondrop = e => {
      e.preventDefault();
      if (dragIdx == null || dragIdx === i) return;
      const [moved] = buttons.splice(dragIdx, 1);
      buttons.splice(i, 0, moved);
      dragIdx = null; saveButtons(); render();
    };
    pads.appendChild(pad);
  }
  const add = el("button", "pad-add");
  add.innerHTML = "<b>+</b>Ajouter un bouton";
  add.onclick = () => openDialog();
  pads.appendChild(add);
  updateActiveStates();
}

function playButton(i) { playNamed(buttons[i].uri, buttons[i].name); }

function addButton({ name, uri, image }) {
  if (buttons.some(b => b.uri === uri)) return status("C'est déjà un bouton.");
  buttons.push({ name, uri, image: image || undefined, group: currentGroup || undefined });
  saveButtons(); render();
  status("✅ « " + name + " » ajouté aux boutons");
}

// Met en avant ce qui joue (boutons, cartes, lignes)
function updateActiveStates() {
  const uris = [activeUri, state.contextUri, state.item?.uri].filter(Boolean);
  document.querySelectorAll("[data-uri]").forEach(x => {
    const on = uris.includes(x.dataset.uri);
    x.classList.toggle(x.classList.contains("pad") ? "active" : "playing", on);
    x.classList.toggle("paused", !state.isPlaying);
  });
}

// ---------- Fenêtre d'ajout / modification ----------
let editing = null;
function openDialog(i = null) {
  editing = i;
  const b = i != null ? buttons[i] : null;
  $("dlgTitle").textContent = b ? "Modifier le bouton" : "Nouveau bouton";
  $("add").textContent = b ? "Enregistrer" : "Ajouter";
  $("newLink").value = b ? b.uri : "";
  $("newName").value = b ? b.name : "";
  $("newGroup").value = b ? (b.group || "") : currentGroup;
  $("newKey").value = b ? (b.key || "") : "";
  $("addDialog").showModal();
  (b ? $("newName") : $("newLink")).focus();
}
function closeDialog() { $("addDialog").close(); editing = null; }
function saveDialog() {
  const uri = toUri($("newLink").value);
  if (!uri) return status("❌ Lien Spotify invalide.");
  const key = $("newKey").value.trim().toLowerCase();
  if (key && RESERVED_KEYS.includes(key)) return status("❌ « " + key + " » est réservée (musique / muet / plein écran / volume).");
  if (key && buttons.some((b, idx) => idx !== editing && (b.key || "").toLowerCase() === key)) return status("❌ La touche « " + key + " » est déjà utilisée.");
  const data = {
    name: $("newName").value.trim() || TYPES[uri.split(":")[1]] || uri,
    uri, key: key || undefined, group: $("newGroup").value.trim() || undefined,
  };
  if (editing != null) {
    const old = buttons[editing];
    buttons[editing] = { ...old, ...data, image: old.uri === uri ? old.image : undefined };
    status("✅ Bouton modifié");
  } else {
    buttons.push(data);
    status("✅ Bouton ajouté");
  }
  saveButtons(); closeDialog(); render();
}

/* ============================================================
   Lecteur : ce qui joue en ce moment
   ============================================================ */
const state = {
  isPlaying: false, progressMs: 0, durationMs: 0, syncedAt: 0,
  item: null, device: null, contextUri: "", shuffle: false, repeat: "off", liked: false,
};
const progressNow = () => Math.min(state.durationMs || Infinity, state.progressMs + (state.isPlaying ? performance.now() - state.syncedAt : 0));

function setPlaying(p) {
  if (p && !state.isPlaying) state.syncedAt = performance.now();
  if (!p && state.isPlaying) { state.progressMs = progressNow(); state.syncedAt = performance.now(); }
  state.isPlaying = p;
  document.querySelectorAll(".ppIcon").forEach(u => u.setAttribute("href", p ? "#i-pause" : "#i-play"));
  updateActiveStates();
}

let refreshTimer;
async function refreshPlayer() {
  try {
    const res = await api("GET", "/me/player?additional_types=episode");
    if (res.status !== 200) { setPlaying(false); return; }
    const d = await res.json();
    state.progressMs = d.progress_ms || 0;
    state.syncedAt = performance.now();
    state.shuffle = !!d.shuffle_state;
    state.repeat = d.repeat_state || "off";
    state.device = d.device || null;
    state.contextUri = d.context?.uri || "";
    activeUri = ""; // Spotify dit maintenant ce qui joue vraiment
    state.durationMs = d.item?.duration_ms || 0;
    const changed = d.item && d.item.uri !== state.item?.uri;
    if (d.item) state.item = d.item;
    setPlaying(!!d.is_playing);
    if (changed) onTrackChange();
    renderPlayerState();
  } catch { /* pas grave, on réessaiera */ }
}
function refreshPlayerSoon(delay = 700) { clearTimeout(refreshTimer); refreshTimer = setTimeout(refreshPlayer, delay); }

function renderPlayerState() {
  ["shuffleBtn", "fsShuffle"].forEach(id => $(id).classList.toggle("on", state.shuffle));
  $("repeatBtn").classList.toggle("on", state.repeat !== "off");
  $("repeatBtn").querySelector(".repeatIcon").setAttribute("href", state.repeat === "track" ? "#i-repeat-one" : "#i-repeat");
  $("repeatBtn").title = { off: "Répéter : non", context: "Répéter : toute la liste", track: "Répéter : ce titre" }[state.repeat];
  $("devicesBtn").title = "Appareil : " + (state.device?.name || "aucun");
  if (state.device) {
    $("vol").disabled = state.device.supports_volume === false;
    $("vol").title = $("vol").disabled ? "Cet appareil ne permet pas de régler le volume" : "Volume (↑ ↓)";
    if (!volDragging && Date.now() - lastVolChange > 3000 && state.device.volume_percent != null) showVolume(state.device.volume_percent);
  }
  updateActiveStates();
}

function onTrackChange() {
  const item = state.item;
  const artists = (item.artists || []).map(a => a.name).join(", ") || item.show?.name || "";
  $("npTitle").textContent = $("fsTitle").textContent = item.name;
  $("npArtist").textContent = $("fsArtist").textContent = artists;
  document.title = item.name + " · " + artists;
  const art = (item.album?.images || item.images || [])[0]?.url || "";
  if (art) {
    $("npArt").src = $("fsArt").src = art;
    $("bgArt").style.backgroundImage = $("fsBg").style.backgroundImage = `url("${art}")`;
    $("bgArt").classList.add("on");
    applyAccentFrom(art);
  }
  checkLiked();
  if (!$("fs").hidden) loadLyrics();
  if (!$("queueDrawer").hidden) loadQueue();
}

// Mise à jour fluide de la barre de progression et des paroles
function tick() {
  const p = progressNow(), d = state.durationMs;
  if (!seekDragging) {
    const v = d ? Math.round(p / d * 1000) : 0;
    for (const id of ["seek", "fsSeek"]) { $(id).value = v; $(id).style.setProperty("--v", v / 10 + "%"); }
    $("timeCur").textContent = $("fsTimeCur").textContent = fmt(p);
  }
  $("timeDur").textContent = $("fsTimeDur").textContent = fmt(d);
  if (!$("fs").hidden) highlightLyrics(p);
  if (state.isPlaying && d && p >= d) refreshPlayerSoon(900); // la musique est finie : on regarde la suivante
  sleepTick();
}

// ---------- Commandes ----------
async function togglePause() {
  try {
    const wasPlaying = state.isPlaying;
    await cmd("PUT", wasPlaying ? "/me/player/pause" : "/me/player/play");
    setPlaying(!wasPlaying);
    refreshPlayerSoon();
  } catch (e) { status("❌ " + e.message); }
}
// Suivant / précédent = musique suivante / précédente dans la playlist en cours
async function skip(dir) {
  try {
    await cmd("POST", "/me/player/" + (dir > 0 ? "next" : "previous"));
    setPlaying(true);
    refreshPlayerSoon(500);
  } catch (e) { status("❌ " + e.message); }
}
const next = () => skip(1);
const prev = () => skip(-1);

async function toggleShuffle() {
  try {
    await cmd("PUT", "/me/player/shuffle?state=" + !state.shuffle);
    state.shuffle = !state.shuffle; renderPlayerState();
    status(state.shuffle ? "🔀 Lecture aléatoire activée" : "🔀 Lecture aléatoire désactivée");
  } catch (e) { status("❌ " + e.message); }
}
async function cycleRepeat() {
  const nextMode = { off: "context", context: "track", track: "off" }[state.repeat] || "off";
  try {
    await cmd("PUT", "/me/player/repeat?state=" + nextMode);
    state.repeat = nextMode; renderPlayerState();
    status({ off: "🔁 Répétition désactivée", context: "🔁 Répète toute la liste", track: "🔂 Répète ce titre" }[nextMode]);
  } catch (e) { status("❌ " + e.message); }
}

// ---------- Barre de progression cliquable ----------
let seekDragging = false;
function bindSeek(id) {
  const s = $(id);
  s.oninput = () => {
    seekDragging = true;
    const ms = s.value / 1000 * state.durationMs;
    s.style.setProperty("--v", s.value / 10 + "%");
    $("timeCur").textContent = $("fsTimeCur").textContent = fmt(ms);
  };
  s.onchange = async () => {
    const ms = Math.round(s.value / 1000 * state.durationMs);
    seekDragging = false;
    s.blur();
    await seekTo(ms);
  };
}
async function seekTo(ms) {
  state.progressMs = ms; state.syncedAt = performance.now();
  try { await cmd("PUT", "/me/player/seek?position_ms=" + ms); }
  catch (e) { status("❌ " + e.message); }
}

/* ============================================================
   Volume
   ============================================================ */
let volume = 50, volumeBeforeMute = 50, volDragging = false, lastVolChange = 0, volTimer;
function showVolume(v) {
  volume = Math.max(0, Math.min(100, Math.round(v)));
  $("vol").value = volume;
  $("vol").style.setProperty("--v", volume + "%");
  $("volPct").textContent = volume + "%";
  $("volIcon").setAttribute("href", volume === 0 ? "#i-mute" : volume < 50 ? "#i-vol-low" : "#i-vol");
}
// Envoie le volume à Spotify (regroupé pour ne pas envoyer 50 requêtes en bougeant le curseur)
function setVolume(v, toast) {
  showVolume(v);
  lastVolChange = Date.now();
  clearTimeout(volTimer);
  volTimer = setTimeout(async () => {
    try {
      const res = await api("PUT", "/me/player/volume?volume_percent=" + volume);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error?.message || "Impossible de changer le volume (erreur " + res.status + ")");
      }
      if (toast) status("🔊 Volume " + volume + "%");
    } catch (e) { status("❌ " + e.message); }
  }, 150);
}
function toggleMute() {
  if (volume > 0) { volumeBeforeMute = volume; setVolume(0, true); }
  else setVolume(volumeBeforeMute || 50, true);
}

/* ============================================================
   J'aime (titres likés)
   ============================================================ */
// Spotify a changé cette partie de son API : on essaie la nouvelle adresse, puis l'ancienne
async function libraryCall(method, item, check) {
  let res = await api(method, "/me/library" + (check ? "/contains" : "") + "?uris=" + encodeURIComponent(item.uri));
  if (!res.ok && res.status !== 401) {
    const type = item.type === "episode" ? "episodes" : "tracks";
    res = await api(method, `/me/${type}${check ? "/contains" : ""}?ids=${item.id}`);
  }
  return res;
}
async function checkLiked() {
  const item = state.item;
  if (!item?.id || !hasScope("user-library-read")) return renderLiked(false);
  try {
    const res = await libraryCall("GET", item, true);
    if (res.ok && state.item?.uri === item.uri) renderLiked(!!(await res.json())[0]);
  } catch { /* ignore */ }
}
function renderLiked(on) {
  state.liked = on;
  for (const id of ["likeBtn", "fsLike"]) {
    $(id).classList.toggle("liked", on);
    $(id).querySelector("use").setAttribute("href", on ? "#i-heart-fill" : "#i-heart");
    $(id).title = on ? "Retirer de mes titres likés" : "Ajouter à mes titres likés";
  }
}
async function toggleLike() {
  const item = state.item;
  if (!item) return status("❌ Rien en lecture.");
  if (!hasScope("user-library-modify")) return status("❌ Reconnecte-toi pour activer les favoris (bandeau en haut).");
  const on = !state.liked;
  renderLiked(on);
  try {
    const res = await libraryCall(on ? "PUT" : "DELETE", item);
    if (!res.ok) throw new Error("Erreur " + res.status);
    status(on ? "💚 Ajouté à tes titres likés" : "Retiré de tes titres likés");
  } catch (e) { renderLiked(!on); status("❌ " + e.message); }
}

/* ============================================================
   Petits menus (appareils, minuteur, réglages)
   ============================================================ */
let popoverAnchor = null;
function openPopover(anchor, build) {
  const pop = $("popover");
  if (!pop.hidden && popoverAnchor === anchor) return closePopover();
  pop.innerHTML = "";
  build(pop);
  pop.hidden = false;
  popoverAnchor = anchor;
  // Placement : au-dessus si le bouton est en bas de l'écran, sinon en dessous
  const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
  const left = Math.max(10, Math.min(window.innerWidth - pw - 10, r.right - pw));
  const top = r.top > window.innerHeight / 2 ? r.top - ph - 10 : r.bottom + 10;
  pop.style.left = left + "px";
  pop.style.top = Math.max(10, top) + "px";
}
function closePopover() { $("popover").hidden = true; popoverAnchor = null; }
function menuItem(icon, label, onClick, extra) {
  const b = el("button", "menu-item");
  b.appendChild(el("span", "ico", icon));
  const g = el("span", "grow", label); b.appendChild(g);
  if (extra) b.appendChild(el("small", "", extra));
  b.onclick = e => { e.stopPropagation(); closePopover(); onClick(); };
  return b;
}
document.addEventListener("click", e => {
  if (!$("popover").hidden && !$("popover").contains(e.target) && !popoverAnchor?.contains(e.target)) closePopover();
});

// ---------- Choisir l'appareil ----------
const DEVICE_ICONS = { computer: "💻", smartphone: "📱", tablet: "📱", speaker: "🔊", tv: "📺", castaudio: "📡", castvideo: "📺", avr: "🎛️", automobile: "🚗", gameconsole: "🎮" };
async function openDevices() {
  const anchor = $("devicesBtn");
  let devices = [];
  try { devices = (await (await api("GET", "/me/player/devices")).json()).devices || []; }
  catch { /* ignore */ }
  openPopover(anchor, pop => {
    pop.appendChild(el("div", "title", "Écouter sur"));
    if (!devices.length) pop.appendChild(el("div", "empty", "Aucun appareil trouvé. Ouvre Spotify sur un appareil."));
    devices.forEach(d => {
      const item = menuItem(DEVICE_ICONS[(d.type || "").toLowerCase()] || "🎧", d.name, () => transferTo(d), d.is_active ? "en cours" : "");
      if (d.is_active) item.classList.add("current");
      pop.appendChild(item);
    });
  });
}
async function transferTo(d) {
  try {
    await cmd("PUT", "/me/player", { device_ids: [d.id], play: true });
    status("🔊 Lecture sur " + d.name);
    refreshPlayerSoon(1200);
  } catch (e) { status("❌ " + e.message); }
}

/* ============================================================
   File d'attente
   ============================================================ */
let queueItems = [];
function toggleQueue() {
  const d = $("queueDrawer");
  d.hidden = !d.hidden;
  $("queueBtn").classList.toggle("on", !d.hidden);
  if (!d.hidden) loadQueue();
}
async function loadQueue() {
  const list = $("queueList");
  if (!list.children.length) list.innerHTML = '<div class="empty">Chargement…</div>';
  try {
    const res = await api("GET", "/me/player/queue");
    if (!res.ok) throw new Error(res.status === 403 || res.status === 401 ? "Reconnecte-toi pour voir la file d'attente." : "Erreur " + res.status);
    const data = await res.json();
    queueItems = (data.queue || []).filter(Boolean).slice(0, 30);
    list.innerHTML = "";
    if (data.currently_playing) {
      list.appendChild(el("h3", "", "En cours"));
      list.appendChild(queueRow(data.currently_playing, -1));
    }
    list.appendChild(el("h3", "", "Ensuite"));
    if (!queueItems.length) list.appendChild(el("div", "empty", "Rien de prévu."));
    queueItems.forEach((it, k) => list.appendChild(queueRow(it, k)));
  } catch (e) { list.innerHTML = ""; list.appendChild(el("div", "empty", "❌ " + e.message)); }
}
function queueRow(it, k) {
  const row = el("div", "row-item" + (k === -1 ? " playing" : ""));
  const img = (it.album?.images || it.images || []).at(-1)?.url;
  row.appendChild(img ? Object.assign(el("img"), { src: img, alt: "", loading: "lazy" }) : el("div", "noimg", "🎵"));
  const txt = el("div");
  txt.appendChild(el("div", "t", it.name));
  txt.appendChild(el("div", "s", (it.artists || []).map(a => a.name).join(", ") || it.show?.name || ""));
  row.appendChild(txt);
  if (k >= 0) {
    row.title = "Sauter à ce titre";
    row.onclick = () => jumpInQueue(k);
  }
  return row;
}
// Spotify ne permet pas de sauter directement : on passe les titres un par un
async function jumpInQueue(k) {
  try {
    status("⏭ " + queueItems[k].name);
    for (let j = 0; j <= k; j++) await cmd("POST", "/me/player/next");
    setPlaying(true);
    setTimeout(() => { refreshPlayer(); loadQueue(); }, 800);
  } catch (e) { status("❌ " + e.message); }
}

/* ============================================================
   Minuteur de sommeil
   ============================================================ */
let sleep = null; // { end, startVol, lastSent }
function openSleepMenu() {
  openPopover($("sleepBtn"), pop => {
    pop.appendChild(el("div", "title", "Arrêter la musique dans"));
    [5, 15, 30, 45, 60, 90].forEach(m => pop.appendChild(menuItem("⏱", m + " minutes", () => startSleep(m * 60000))));
    pop.appendChild(menuItem("🎵", "À la fin de ce titre", () => {
      if (!state.item) return status("❌ Rien en lecture.");
      startSleep(state.durationMs - progressNow(), true);
    }));
    if (sleep) { pop.appendChild(el("div", "sep")); pop.appendChild(menuItem("✕", "Annuler le minuteur", stopSleep)); }
  });
}
function startSleep(ms, endOfTrack) {
  sleep = { end: Date.now() + ms, startVol: null, endOfTrack };
  $("sleepBtn").classList.add("on");
  $("sleepLeft").hidden = false;
  status("😴 Arrêt " + (endOfTrack ? "à la fin de ce titre" : "dans " + Math.round(ms / 60000) + " min"));
}
function stopSleep(silent) {
  if (sleep?.startVol != null) setVolume(sleep.startVol);
  sleep = null;
  $("sleepBtn").classList.remove("on");
  $("sleepLeft").hidden = true;
  if (!silent) status("Minuteur annulé");
}
function sleepTick() {
  if (!sleep) return;
  const left = sleep.end - Date.now();
  $("sleepLeft").textContent = fmt(left);
  // La dernière minute, le son baisse doucement (sauf « fin du titre »)
  if (!sleep.endOfTrack && left < 60000 && left > 0) {
    if (sleep.startVol == null) sleep.startVol = volume;
    const target = Math.round(sleep.startVol * left / 60000);
    if (Math.abs(target - volume) >= 4) setVolume(target);
  }
  if (left <= 0) {
    const vol = sleep.startVol;
    sleep = null;
    $("sleepBtn").classList.remove("on");
    $("sleepLeft").hidden = true;
    cmd("PUT", "/me/player/pause").then(() => {
      setPlaying(false);
      if (vol != null) setTimeout(() => setVolume(vol), 1200); // on remet le volume pour la prochaine fois
    }).catch(() => {});
    status("😴 Bonne nuit !");
  }
}

/* ============================================================
   Surprise : une playlist au hasard
   ============================================================ */
function surprise() {
  const pool = (playlists.length ? playlists.map(p => ({ name: p.name, uri: p.uri })) : buttons).filter(x => x.uri !== state.contextUri);
  if (!pool.length) return status("❌ Rien à lancer pour l'instant.");
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const btn = $("surpriseBtn").querySelector("svg");
  btn.animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], { duration: 500, easing: "ease-out" });
  playNamed(pick.uri, "🎲 " + pick.name);
}

/* ============================================================
   Recherche dans tout Spotify
   ============================================================ */
let searchSeq = 0, searchTimer;
function onSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => doSearch($("searchInput").value.trim()), 350);
}
async function doSearch(q) {
  const box = $("searchResults");
  const seq = ++searchSeq;
  if (!q) { box.innerHTML = ""; return; }
  box.innerHTML = '<div class="grid">' + Array(5).fill(skeletonCard).join("") + "</div>";
  try {
    const res = await api("GET", "/search?" + new URLSearchParams({ q, type: "track,album,playlist,artist", limit: "6" }));
    if (!res.ok) throw new Error("Erreur " + res.status);
    const data = await res.json();
    if (seq !== searchSeq) return; // une recherche plus récente est en cours
    box.innerHTML = "";
    const tracks = (data.tracks?.items || []).filter(Boolean);
    const others = [
      ...(data.artists?.items || []), ...(data.albums?.items || []), ...(data.playlists?.items || []),
    ].filter(Boolean);
    if (!tracks.length && !others.length) { box.innerHTML = '<div class="empty">Aucun résultat.</div>'; return; }
    if (tracks.length) {
      box.appendChild(el("h3", "", "Titres"));
      const rows = el("div", "rows");
      tracks.forEach(t => rows.appendChild(trackRow(t)));
      box.appendChild(rows);
    }
    if (others.length) {
      box.appendChild(el("h3", "", "Artistes, albums et playlists"));
      const grid = el("div", "grid");
      others.forEach(o => grid.appendChild(mediaCard({
        name: o.name, uri: o.uri, img: o.images?.[0]?.url, round: o.type === "artist",
        sub: o.type === "artist" ? "Artiste"
          : o.type === "album" ? "Album · " + (o.artists || []).map(a => a.name).join(", ")
          : "Playlist · " + (o.owner?.display_name || ""),
      })));
      box.appendChild(grid);
    }
  } catch (e) { if (seq === searchSeq) box.innerHTML = `<div class="empty">❌ Recherche impossible : ${e.message}</div>`; }
}
function trackRow(t) {
  const row = el("div", "row-item");
  row.dataset.uri = t.uri;
  const img = (t.album?.images || []).at(-1)?.url;
  row.appendChild(img ? Object.assign(el("img"), { src: img, alt: "", loading: "lazy" }) : el("div", "noimg", "🎵"));
  const txt = el("div");
  txt.appendChild(el("div", "t", t.name));
  txt.appendChild(el("div", "s", (t.artists || []).map(a => a.name).join(", ") + (t.album ? " · " + t.album.name : "")));
  row.appendChild(txt);
  row.appendChild(el("span", "d", fmt(t.duration_ms)));
  const add = el("button", "add", "＋ Bouton");
  add.onclick = e => { e.stopPropagation(); addButton({ name: t.name, uri: t.uri, image: t.album?.images?.[0]?.url }); };
  row.appendChild(add);
  row.onclick = () => playNamed(t.uri, t.name);
  return row;
}

/* ============================================================
   Cartes (playlists, albums, artistes)
   ============================================================ */
const skeletonCard = '<div class="pl skeleton"><div class="cover"></div><div class="t">.</div><div class="s">.</div></div>';
function mediaCard({ name, sub, img, uri, round }) {
  const card = el("div", "pl" + (round ? " round" : ""));
  card.title = "Lancer " + name;
  card.dataset.uri = uri;
  const cover = el("div", "cover");
  if (img) { const i = el("img"); i.src = img; i.loading = "lazy"; i.alt = ""; cover.appendChild(i); }
  else cover.appendChild(el("div", "noimg", "🎵"));
  const pb = el("div", "playbtn"); pb.innerHTML = svgIcon("play"); cover.appendChild(pb);
  card.appendChild(cover);
  card.appendChild(el("div", "t", name));
  card.appendChild(el("div", "s", sub || ""));
  const add = el("button", "addbtn", "＋ Bouton");
  add.title = "Ajouter aux boutons";
  add.onclick = e => { e.stopPropagation(); addButton({ name, uri, image: img }); };
  card.appendChild(add);
  card.onclick = () => playNamed(uri, name);
  return card;
}

/* ============================================================
   Mes playlists
   ============================================================ */
let playlists = [];
async function loadPlaylists() {
  if (!hasScope("playlist-read-private")) { $("plReconnect").hidden = false; return; }
  $("playlists").innerHTML = Array(6).fill(skeletonCard).join("");
  try {
    playlists = [];
    let url = "/me/playlists?limit=50";
    while (url) { // Spotify renvoie 50 playlists max par page → on suit les pages
      const res = await api("GET", url);
      if (!res.ok) throw new Error("Erreur " + res.status);
      const data = await res.json();
      playlists.push(...data.items.filter(Boolean));
      url = data.next ? data.next.replace("https://api.spotify.com/v1", "") : null;
    }
    $("plCount").innerHTML = `${playlists.length} playlists · clique pour lancer · <b>＋</b> pour en faire un bouton`;
    renderPlaylists();
  } catch (e) { $("playlists").innerHTML = `<div class="empty">❌ Impossible de charger les playlists : ${e.message}</div>`; }
}
function renderPlaylists() {
  const q = $("plSearch").value.trim().toLowerCase();
  const list = playlists.filter(p => p.name.toLowerCase().includes(q));
  const box = $("playlists");
  box.innerHTML = "";
  if (!list.length) { box.innerHTML = `<div class="empty">${playlists.length ? "Aucun résultat." : "Aucune playlist."}</div>`; return; }
  list.forEach(p => {
    const total = (p.items || p.tracks)?.total;
    box.appendChild(mediaCard({
      name: p.name, uri: p.uri, img: p.images?.[0]?.url,
      sub: [total != null ? total + " titres" : "", p.owner?.display_name].filter(Boolean).join(" · "),
    }));
  });
  updateActiveStates();
}

/* ============================================================
   Couleurs qui suivent la pochette
   ============================================================ */
let accentColors = ["#1ed760", "#17b3a3"];
function hslToRgb(h, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
function setAccent(c1, c2, onAccent) {
  const root = document.documentElement.style;
  root.setProperty("--accent", c1);
  root.setProperty("--accent-2", c2);
  root.setProperty("--on-accent", onAccent);
  accentColors = [c1, c2];
}
function resetAccent() { setAccent("#1ed760", "#17b3a3", "#04120a"); }
function applyAccentFrom(url) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const c = document.createElement("canvas"); c.width = c.height = 24;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 24, 24);
      const px = ctx.getImageData(0, 0, 24, 24).data;
      // Moyenne des teintes, en privilégiant les couleurs vives
      let x = 0, y = 0, sw = 0, ss = 0;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
        if (d < 0.05) continue;
        const s = d / (1 - Math.abs(2 * l - 1));
        let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h *= 60;
        const w = s * (1 - Math.abs(l - 0.5) * 1.6) + 0.001;
        x += Math.cos(h * Math.PI / 180) * w; y += Math.sin(h * Math.PI / 180) * w; sw += w; ss += s * w;
      }
      if (sw < 1) return resetAccent(); // pochette en noir et blanc
      const h = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
      const s = Math.round(Math.max(55, Math.min(90, ss / sw * 100)));
      const theme = document.documentElement.dataset.theme;
      const l = theme === "light" || theme === "pastel" ? 46 : 58;
      const [r, g, b] = hslToRgb(h, s, l);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      setAccent(`hsl(${h.toFixed(0)} ${s}% ${l}%)`, `hsl(${((h + 35) % 360).toFixed(0)} ${s}% ${l - 10}%)`, lum > 0.45 ? "#0a0a0a" : "#ffffff");
    } catch { resetAccent(); }
  };
  img.onerror = resetAccent;
  img.src = url;
}

/* ============================================================
   Plein écran : grande pochette, visualiseur et paroles
   ============================================================ */
function openFs() {
  $("fs").hidden = false;
  document.body.classList.add("fs-open");
  $("fs").classList.toggle("no-lyrics", localStorage.getItem("lyrics") === "off");
  $("fsLyricsBtn").classList.toggle("on", localStorage.getItem("lyrics") !== "off");
  document.documentElement.requestFullscreen?.().catch(() => {});
  loadLyrics();
  startViz();
}
function closeFs() {
  $("fs").hidden = true;
  document.body.classList.remove("fs-open");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  stopViz();
}
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && !$("fs").hidden) closeFs(); });
function toggleLyrics() {
  const off = !$("fs").classList.toggle("no-lyrics");
  localStorage.setItem("lyrics", off ? "on" : "off");
  $("fsLyricsBtn").classList.toggle("on", off);
}

// ---------- Visualiseur (animation décorative : Spotify ne donne pas accès au son) ----------
let vizRaf = 0;
const bars = Array.from({ length: 64 }, () => ({ v: 0, ph: Math.random() * 6.28, sp: 1.2 + Math.random() * 3 }));
function startViz() { if (!vizRaf) vizRaf = requestAnimationFrame(drawViz); }
function stopViz() { cancelAnimationFrame(vizRaf); vizRaf = 0; }
function drawViz(t) {
  const c = $("viz"), ctx = c.getContext("2d"), dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const time = t / 1000;
  const beat = Math.pow(Math.max(0, Math.sin(time * Math.PI * 2)), 10); // ~120 battements par minute
  const grad = ctx.createLinearGradient(0, h, 0, 0);
  grad.addColorStop(0, accentColors[0]); grad.addColorStop(1, accentColors[1]);
  ctx.fillStyle = grad;
  const n = bars.length, gap = 5, bw = (w - gap * (n - 1)) / n;
  let energy = 0;
  bars.forEach((b, i) => {
    const center = 1 - Math.abs(i / (n - 1) - 0.5) * 1.1;
    const target = state.isPlaying
      ? (0.12 + 0.5 * Math.abs(Math.sin(time * b.sp + b.ph)) * (0.65 + 0.35 * Math.sin(time * 0.8 + i * 0.35)) + 0.35 * beat * center) * center
      : 0.015;
    b.v += (target - b.v) * 0.12;
    energy += b.v;
    const bh = Math.max(3, b.v * h);
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.roundRect(i * (bw + gap), h - bh, bw, bh, Math.min(bw / 2, 6));
    ctx.fill();
  });
  $("fsArt").style.transform = `scale(${(1 + energy / n * 0.05).toFixed(4)})`;
  vizRaf = requestAnimationFrame(drawViz);
}

// ---------- Paroles synchronisées (source : lrclib.net, gratuit) ----------
const lyricsCache = new Map();
let lyrics = null, lyricsIdx = -1;
async function loadLyrics() {
  const item = state.item;
  const box = $("lyrics");
  if (!item) { renderLyrics({ msg: "Rien en lecture." }); return; }
  if (item.type === "episode") { renderLyrics({ msg: "Pas de paroles pour les podcasts." }); return; }
  if (lyricsCache.has(item.uri)) { renderLyrics(lyricsCache.get(item.uri)); return; }
  box.innerHTML = '<div class="ly-msg">Recherche des paroles…</div>';
  let data = null;
  const artist = item.artists?.[0]?.name || "";
  try {
    const r = await fetch("https://lrclib.net/api/get?" + new URLSearchParams({
      track_name: item.name, artist_name: artist, album_name: item.album?.name || "", duration: Math.round(item.duration_ms / 1000),
    }));
    if (r.ok) data = await r.json();
    else {
      const r2 = await fetch("https://lrclib.net/api/search?" + new URLSearchParams({ track_name: item.name, artist_name: artist }));
      if (r2.ok) { const arr = await r2.json(); data = arr.find(x => x.syncedLyrics) || arr[0] || null; }
    }
  } catch { /* pas de connexion à lrclib */ }
  const parsed = parseLyrics(data);
  lyricsCache.set(item.uri, parsed);
  if (state.item?.uri === item.uri) renderLyrics(parsed);
}
function parseLyrics(d) {
  if (!d) return { msg: "Pas de paroles trouvées pour ce titre." };
  if (d.instrumental) return { msg: "🎵 Instrumental" };
  if (d.syncedLyrics) {
    const lines = [];
    for (const line of d.syncedLyrics.split("\n")) {
      const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s?(.*)$/);
      if (m) lines.push({ t: (+m[1] * 60 + +m[2]) * 1000, text: m[3] || "♪" });
    }
    if (lines.length) return { synced: true, lines };
  }
  if (d.plainLyrics) return { synced: false, lines: d.plainLyrics.split("\n").map(text => ({ t: -1, text: text || " " })) };
  return { msg: "Pas de paroles trouvées pour ce titre." };
}
function renderLyrics(l) {
  lyrics = l; lyricsIdx = -1;
  const box = $("lyrics");
  box.innerHTML = "";
  if (l.msg) { box.appendChild(el("div", "ly-msg", l.msg)); return; }
  l.lines.forEach(line => {
    const div = el("div", "ly " + (l.synced ? "synced" : "plain"), line.text);
    if (l.synced) div.onclick = () => seekTo(Math.max(0, Math.round(line.t)));
    box.appendChild(div);
  });
  box.scrollTop = 0;
}
function highlightLyrics(p) {
  if (!lyrics?.synced) return;
  let idx = -1;
  for (let i = 0; i < lyrics.lines.length; i++) { if (lyrics.lines[i].t <= p + 250) idx = i; else break; }
  if (idx === lyricsIdx) return;
  lyricsIdx = idx;
  const box = $("lyrics");
  [...box.children].forEach((d, i) => { d.classList.toggle("active", i === idx); d.classList.toggle("past", i < idx); });
  const cur = box.children[Math.max(0, idx)];
  if (cur) box.scrollTo({ top: cur.offsetTop - box.clientHeight / 2 + cur.clientHeight / 2, behavior: "smooth" });
}

/* ============================================================
   Réglages : thème, appli, sauvegarde des boutons
   ============================================================ */
const THEMES = [
  ["dark", "Sombre", "linear-gradient(135deg,#0b0b0f,#2a2a35)"],
  ["light", "Clair", "linear-gradient(135deg,#ffffff,#dcdce4)"],
  ["neon", "Néon", "linear-gradient(135deg,#05010d,#ff2bd6 120%)"],
  ["pastel", "Pastel", "linear-gradient(135deg,#ffd6e7,#c9e7ff)"],
];
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("theme", t);
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  const art = $("npArt").src;
  if (art && art.startsWith("http")) applyAccentFrom(art); // recalcule la couleur pour le thème
}
function openSettings() {
  openPopover($("settingsBtn"), pop => {
    pop.appendChild(el("div", "title", "Thème"));
    const sw = el("div", "swatches");
    const cur = document.documentElement.dataset.theme;
    THEMES.forEach(([id, label, bg]) => {
      const b = el("button", "swatch" + (id === cur ? " current" : ""));
      const i = el("i"); i.style.background = bg; b.append(i, label);
      b.onclick = e => { e.stopPropagation(); setTheme(id); sw.querySelectorAll(".swatch").forEach(s => s.classList.toggle("current", s === b)); };
      sw.appendChild(b);
    });
    pop.appendChild(sw);
    pop.appendChild(el("div", "sep"));
    pop.appendChild(menuItem("📲", "Installer l'appli", installApp));
    pop.appendChild(menuItem("⬇️", "Exporter mes boutons", exportButtons));
    pop.appendChild(menuItem("⬆️", "Importer des boutons", () => $("importFile").click()));
    pop.appendChild(el("div", "sep"));
    pop.appendChild(menuItem("🚪", "Déconnexion", logout));
  });
}
function exportButtons() {
  const blob = new Blob([JSON.stringify({ buttons }, null, 2)], { type: "application/json" });
  const a = el("a"); a.href = URL.createObjectURL(blob); a.download = "buttons.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  status("⬇️ buttons.json téléchargé");
}
async function importButtons(file) {
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.buttons;
    if (!Array.isArray(list)) throw new Error("fichier invalide");
    let added = 0;
    for (const b of list) {
      if (!b?.uri || !b?.name || buttons.some(x => x.uri === b.uri)) continue;
      buttons.push({ name: String(b.name), uri: String(b.uri), image: b.image, group: b.group, key: b.key }); added++;
    }
    saveButtons(); render();
    status(`⬆️ ${added} bouton${added > 1 ? "s" : ""} importé${added > 1 ? "s" : ""}`);
  } catch (e) { status("❌ Import impossible : " + e.message); }
}
function logout() {
  ["access_token", "refresh_token", "expires_at", "granted_scope"].forEach(k => localStorage.removeItem(k));
  location.reload();
}

// ---------- Installer comme une appli ----------
let installPrompt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; });
async function installApp() {
  if (matchMedia("(display-mode: standalone)").matches) return status("✅ L'appli est déjà installée.");
  if (installPrompt) {
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    installPrompt = null;
    if (outcome === "accepted") status("✅ Appli installée !");
    return;
  }
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) status("Sur iPhone : bouton Partager ⬆️ puis « Sur l'écran d'accueil »");
  else status("Dans le menu du navigateur : « Installer Spotify Boutons » (ou « Ajouter à l'écran d'accueil »)");
}
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

/* ============================================================
   Raccourcis clavier
   ============================================================ */
document.addEventListener("keydown", e => {
  if ($("app").hidden || $("addDialog").open) return;
  if (e.key === "Escape") {
    if (!$("popover").hidden) return closePopover();
    if (!$("fs").hidden) return closeFs();
    if (!$("queueDrawer").hidden) return toggleQueue();
  }
  if (["INPUT", "TEXTAREA"].includes(document.activeElement.tagName) && document.activeElement.type !== "range") return; // on tape du texte
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const key = e.key.toLowerCase();

  // D'abord les touches perso / numéros des boutons
  const i = indexForKey(key);
  if (i !== -1) { e.preventDefault(); return playButton(i); }

  const actions = {
    arrowright: next, n: next, arrowleft: prev, p: prev, " ": togglePause,
    arrowup: () => setVolume(volume + 10, true), "+": () => setVolume(volume + 10, true),
    arrowdown: () => setVolume(volume - 10, true), "-": () => setVolume(volume - 10, true),
    m: toggleMute, f: () => ($("fs").hidden ? openFs() : closeFs()),
  };
  if (actions[key]) { e.preventDefault(); document.activeElement.blur?.(); actions[key](); }
});

/* ============================================================
   Démarrage
   ============================================================ */
function bind() {
  $("saveId").onclick = () => {
    const id = $("clientId").value.trim();
    if (!id) return status("❌ Mets ton Client ID.");
    localStorage.setItem("clientId", id);
    login();
  };
  $("pause").onclick = $("fsPause").onclick = togglePause;
  $("next").onclick = $("fsNext").onclick = next;
  $("prev").onclick = $("fsPrev").onclick = prev;
  $("shuffleBtn").onclick = $("fsShuffle").onclick = toggleShuffle;
  $("repeatBtn").onclick = cycleRepeat;
  $("likeBtn").onclick = $("fsLike").onclick = toggleLike;
  $("queueBtn").onclick = $("queueClose").onclick = toggleQueue;
  $("devicesBtn").onclick = openDevices;
  $("fsBtn").onclick = $("npArt").onclick = openFs;
  $("fsClose").onclick = closeFs;
  $("fsLyricsBtn").onclick = toggleLyrics;
  $("surpriseBtn").onclick = surprise;
  $("sleepBtn").onclick = openSleepMenu;
  $("settingsBtn").onclick = openSettings;
  $("reconnect").onclick = $("reconnectBanner").onclick = login;
  $("plSearch").oninput = renderPlaylists;
  $("searchInput").oninput = onSearchInput;
  $("add").onclick = saveDialog;
  $("cancelAdd").onclick = closeDialog;
  ["newLink", "newName", "newGroup", "newKey"].forEach(id => $(id).onkeydown = e => { if (e.key === "Enter") saveDialog(); });
  $("importFile").onchange = e => { if (e.target.files[0]) importButtons(e.target.files[0]); e.target.value = ""; };
  bindSeek("seek"); bindSeek("fsSeek");

  $("vol").oninput = e => setVolume(e.target.value);
  $("vol").onpointerdown = () => volDragging = true;
  $("vol").onpointerup = () => { volDragging = false; $("vol").blur(); };
  $("muteBtn").onclick = toggleMute;
  // Molette de la souris sur le volume = volume
  $("player").querySelector(".volume").addEventListener("wheel", e => {
    if ($("vol").disabled) return;
    e.preventDefault();
    setVolume(volume + (e.deltaY < 0 ? 5 : -5));
  }, { passive: false });

  // La hauteur du lecteur sert à placer les notifications et la file d'attente
  new ResizeObserver(() => document.documentElement.style.setProperty("--player-h", $("player").offsetHeight + "px")).observe($("player"));
}

async function init() {
  bind();
  const code = new URLSearchParams(location.search).get("code");
  if (code) {
    try {
      await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, code_verifier: localStorage.getItem("verifier") });
    } catch (e) { status("❌ Connexion : " + e.message); }
    history.replaceState(null, "", REDIRECT_URI);
  }

  if (!localStorage.getItem("refresh_token")) {
    $("setup").hidden = false;
    $("clientId").value = localStorage.getItem("clientId") || "";
    $("redirectInfo").textContent = "Redirect URI à mettre dans ton app Spotify : " + REDIRECT_URI;
    return;
  }

  $("app").hidden = false;
  $("player").hidden = false;
  $("scopeBanner").hidden = SCOPES.split(" ").every(hasScope);
  render();
  loadPlaylists();
  refreshPlayer();
  setInterval(tick, 250);
  setInterval(() => { if (!document.hidden) refreshPlayer(); }, 5000);
}

init();
