// Dashboard: reads data/sessions.json (written by scripts/sync.py) and computes
// averages, records and evolution in the browser. API values are SI units.
const MS_TO_KMH = 3.6;

const METRICS = [
  { key: "distance", label: "Distância", short: "Distância", unit: "km", conv: v => v / 1000, dec: 2 },
  { key: "playing_time", label: "Tempo de jogo", unit: "min", conv: v => v / 60, dec: 0 },
  { key: "sprint_speed", label: "Velocidade máx. de sprint", short: "Sprint máx.", unit: "km/h", conv: v => v * MS_TO_KMH, dec: 1 },
  { key: "sprint_count", label: "Sprints", short: "Sprints", unit: "", dec: 0 },
  { key: "sprint_distance", label: "Distância em sprint", unit: "m", dec: 0 },
  { key: "shot_speed", label: "Chute mais forte", short: "Chute máx.", unit: "km/h", conv: v => v * MS_TO_KMH, dec: 1 },
  { key: "avg_shot_speed", label: "Velocidade média do chute", unit: "km/h", conv: v => v * MS_TO_KMH, dec: 1 },
  { key: "pass_count", label: "Passes", short: "Passes", unit: "", dec: 0 },
  { key: "shot_count", label: "Chutes", short: "Chutes", unit: "", dec: 0 },
  { key: "balls_played", label: "Bolas jogadas", unit: "", dec: 0 },
  { key: "time_with_ball", label: "Tempo com a bola", short: "Posse", unit: "s", dec: 0 },
  { key: "acceleration_count", label: "Acelerações", short: "Acelerações", unit: "", dec: 0 },
  { key: "footbar_load", label: "Carga Footbar", unit: "", dec: 0 },
  { key: "goals_scored", label: "Gols", unit: "", dec: 0 },
  { key: "assists_delivered", label: "Assistências", unit: "", dec: 0 },
];
const RADAR_KEYS = ["distance", "sprint_speed", "sprint_count", "acceleration_count", "pass_count", "shot_count", "shot_speed", "time_with_ball"];

const MATCH_TYPES = { "11": "Campo (11)", ss: "Society", tr: "Treino", training: "Treino", ru: "Corrida", running: "Corrida" };
const POSITIONS = {
  gk: "Goleiro", def: "Defesa", cb: "Zagueiro", lb: "Lateral", rb: "Lateral", fb: "Lateral",
  mid: "Meio-campo", cm: "Meio-campo", dm: "Volante", am: "Meia", lw: "Ponta", rw: "Ponta", wg: "Ponta",
  att: "Ataque", fw: "Ataque", st: "Atacante",
};

const ICONS = {
  calendar: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  route: '<svg viewBox="0 0 24 24"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  ball: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="m12 7.5 3.8 2.8-1.5 4.5H9.7l-1.5-4.5z"/><path d="M12 3.5v4M20.1 9.4l-4.3.9M17 19l-2.7-4.2M7 19l2.7-4.2M3.9 9.4l4.3.9"/></svg>',
};

// Gradient pairs, matching the CSS tokens.
const G = {
  g1: ["#4fe3d6", "#d6f36a"],
  g2: ["#e637d8", "#ffb23f"],
  g3: ["#b03cf0", "#4e6cff"],
};

const $ = id => document.getElementById(id);
const nf = (v, dec) => v == null || Number.isNaN(v) ? "—"
  : v.toLocaleString("pt-BR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const fmtDate = iso => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
const shortDate = iso => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" });
const typeLabel = t => MATCH_TYPES[t] || t || "—";
const metric = key => METRICS.find(m => m.key === key);
const val = (s, m) => {
  const raw = s[m.key];
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? (m.conv ? m.conv(n) : n) : null;
};
const withUnit = (txt, unit) => unit && txt !== "—" ? `${txt} ${unit}` : txt;
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const alpha = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, "0");

// Scriptable Chart.js color: diagonal gradient across the chart area.
function gradient([from, to], a = 1, direction = "diagonal") {
  return ctx => {
    const { chart } = ctx;
    const area = chart.chartArea;
    if (!area) return alpha(from, a);
    const g = direction === "horizontal"
      ? chart.ctx.createLinearGradient(area.left, 0, area.right, 0)
      : chart.ctx.createLinearGradient(area.left, area.top, area.right, area.bottom);
    g.addColorStop(0, alpha(from, a));
    g.addColorStop(1, alpha(to, a));
    return g;
  };
}

Chart.defaults.font.family = '"Montserrat", system-ui, sans-serif';
Chart.defaults.color = "#d9cdf5";

const TOOLTIP = {
  backgroundColor: "rgba(20, 4, 50, 0.95)",
  borderColor: "rgba(255, 255, 255, 0.18)",
  borderWidth: 1,
  padding: 12,
  cornerRadius: 12,
  titleFont: { weight: "700" },
  usePointStyle: true,
  boxWidth: 8,
  boxHeight: 8,
};

let ALL = [];
let PLAYER_NAME = "";
let PLAYER_PHOTO = null;
let PLAYER_PROFILE = {};  // nickname, fav_foot, fav_position, strength, flag (from the Footbar profile)
const charts = {};

const fetchJson = async url => {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
};

async function load() {
  const params = new URLSearchParams(location.search);
  const demo = params.has("demo");
  $("demo-banner").hidden = !demo;

  const players = demo ? [{ slug: "demo", name: "Demo" }] : await fetchJson("data/players.json");
  for (const p of players) $("f-player").add(new Option(p.name, p.slug));
  $("player-field").hidden = players.length < 2;
  let saved = null;
  try { saved = localStorage.getItem("player"); } catch { /* storage blocked */ }
  const wanted = params.get("p") || saved;
  if (players.some(p => p.slug === wanted)) $("f-player").value = wanted;

  for (const m of METRICS) $("f-metric").add(new Option(m.label + (m.unit ? ` (${m.unit})` : ""), m.key));
  for (const id of ["f-type", "f-period", "f-deprecated", "f-metric"]) $(id).addEventListener("change", render);
  for (const id of ["b-session", "b-metric"]) $(id).addEventListener("change", () => renderBlocks(filtered()));
  await initCompare();
  $("f-player").addEventListener("change", () => {
    const slug = $("f-player").value;
    try { localStorage.setItem("player", slug); } catch { /* storage blocked */ }
    const url = new URL(location.href);
    url.searchParams.set("p", slug);
    history.replaceState(null, "", url);
    loadPlayer(players);
  });
  if (document.fonts) await document.fonts.ready; // canvas text needs the web font loaded
  await loadPlayer(players);
}

async function loadPlayer(players) {
  const slug = $("f-player").value;
  const player = players.find(p => p.slug === slug);
  PLAYER_NAME = player ? player.name : "";
  PLAYER_PHOTO = player && player.photo ? player.photo : null;
  PLAYER_PROFILE = player || {};
  const data = await fetchJson(slug === "demo" ? "data/demo.json" : `data/${slug}.json`);
  ALL = (data.sessions || []).filter(s => s.start_date).sort((a, b) => a.start_date.localeCompare(b.start_date));

  $("title").textContent = players.length > 1 ? `Estatísticas de ${player.name}` : "Minhas estatísticas";
  document.title = players.length > 1 ? `${player.name} · Footbar Stats` : "Footbar Stats";
  $("updated").textContent = data.updated_at
    ? `Atualizado em ${new Date(data.updated_at).toLocaleString("pt-BR", { dateStyle: "long", timeStyle: "short" })}`
    : "";

  // Match types differ per player: rebuild the filter, keeping the choice when possible.
  const select = $("f-type");
  const previous = select.value;
  select.length = 1;
  const types = [...new Set(ALL.map(s => s.match_type).filter(Boolean))];
  for (const t of types) select.add(new Option(typeLabel(t), t));
  select.value = types.includes(previous) ? previous : "all";
  if (REF && !MY_POSITIONS.includes(store.get("cmp-pos"))) {  // none saved, or a removed one (MF/FW)
    // No saved choice: preferred position from the Footbar profile, else the latest session's.
    const codes = [PLAYER_PROFILE.fav_position, (ALL[ALL.length - 1] || {}).position].map(c => String(c || "").toLowerCase());
    const code = codes.find(c => FOOTBAR_POS[c]);
    if (code) { $("c-pos").value = FOOTBAR_POS[code]; fillPlayerOptions(); }
  }
  render();
}

function filtered() {
  const type = $("f-type").value;
  const days = $("f-period").value;
  const keepOld = $("f-deprecated").checked;
  const cutoff = days === "all" ? 0 : Date.now() - Number(days) * 864e5;
  return ALL.filter(s =>
    (type === "all" || s.match_type === type) &&
    (keepOld || !s.deprecated_stats) &&
    new Date(s.start_date).getTime() >= cutoff);
}

function render() {
  const rows = filtered();
  const empty = ALL.length === 0;
  $("empty").hidden = !empty;
  $("content").hidden = empty;
  if (empty) return;
  renderRecordBanner(rows);
  renderLastSession(rows);
  renderCard(rows);
  renderTiles(rows);
  renderRadar(rows);
  renderEvolution(rows);
  renderZones(rows);
  renderBlocks(rows);
  renderTable(rows);
  renderSessions(rows);
  renderCompare(rows);
}

// ---------- Last session summary ----------

const LAST_METRICS = ["distance", "playing_time", "pass_count", "shot_count", "balls_played",
  "sprint_speed", "shot_speed", "acceleration_count", "footbar_load"];

function renderLastSession(rows) {
  const box = $("last-session");
  const s = rows[rows.length - 1];
  if (!s) { box.innerHTML = '<p class="muted">Nenhuma sessão no período.</p>'; return; }
  const prev = rows.slice(0, -1);
  const when = new Date(s.start_date);
  const chips = [
    typeLabel(s.match_type),
    POSITIONS[s.position] || s.position,
    s.duration ? `${nf(s.duration / 60, 0)} min de sessão` : null,
    s.rpe != null ? `RPE ${s.rpe}/10` : null,
    s.deprecated_stats ? "algoritmo antigo" : null,
  ].filter(Boolean);
  // The app stores 0 x 0 when no score was typed in (common for training), so hide that case.
  const hasScore = s.own_score != null && s.opponent_score != null && (s.own_score > 0 || s.opponent_score > 0);
  const ga = [s.goals_scored ? `${s.goals_scored} gol${s.goals_scored > 1 ? "s" : ""}` : null,
    s.assists_delivered ? `${s.assists_delivered} assist.` : null].filter(Boolean).join(" · ");

  const stats = LAST_METRICS.map(metric).map(m => {
    const v = val(s, m);
    const before = prev.map(x => val(x, m)).filter(x => x != null);
    const avg = mean(before);
    const isRecord = v != null && v > 0 && before.length && v > Math.max(...before);
    let delta = "";
    if (v != null && avg) {
      const d = (v / avg - 1) * 100;
      const cls = Math.abs(d) < 3 ? "flat" : d > 0 ? "up" : "down";
      delta = `<div class="d ${cls}">${cls === "flat" ? "→" : d > 0 ? "▲" : "▼"} ${d > 0 ? "+" : ""}${nf(d, 0)}% vs média</div>`;
    }
    return `<div class="ls-stat${isRecord ? " rec" : ""}">
      <div class="lbl">${isRecord ? "🏆 " : ""}${m.short || m.label}</div>
      <div class="v">${withUnit(nf(v, m.dec), m.unit)}</div>${delta}</div>`;
  }).join("");

  box.innerHTML = `
    <div class="ls-head">
      <div>
        <div class="ls-title">${s.title || typeLabel(s.match_type)}</div>
        <div class="muted">${when.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })}
          às ${when.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</div>
        <div class="ls-meta">${chips.map(c => `<span>${c}</span>`).join("")}</div>
      </div>
      ${hasScore || ga ? `<div class="ls-score">
        ${hasScore ? `<div class="big">${s.own_score} × ${s.opponent_score}</div><div class="lbl">placar</div>` : ""}
        ${ga ? `<div class="muted">${ga}</div>` : ""}</div>` : ""}
    </div>
    <div class="ls-grid">${stats}</div>
    ${prev.length ? "" : '<p class="hint">As comparações com a média aparecem a partir da segunda sessão.</p>'}`;
}

// ---------- Estimated player card ----------
// Technical attributes: percentile among the FIFA Futsal World Cup 2024 players of my
// position (per 40 min, players with >= 20 min), mapped to 40..99. Physical attributes:
// FIFA reports have no tracking data, so they use a fixed scale between an amateur and an
// elite reference (approximate values from futsal studies).

const CARD_WINDOW = 5;
const FOOT_LABEL = { r: "Destro", right: "Destro", l: "Canhoto", left: "Canhoto", b: "Ambidestro", both: "Ambidestro" };
// Footbar does not document the strength codes: map the likely ones, show others as they come.
const STRENGTH_LABEL = { tec: "Técnico", phy: "Físico", fis: "Físico", tac: "Tático", men: "Mental",
  sta: "Resistência", res: "Resistência", end: "Resistência",
  att: "Ofensivo", off: "Ofensivo", def: "Defensivo", spe: "Velocidade", vel: "Velocidade" };
const strengthLabel = code => (code ? STRENGTH_LABEL[String(code).toLowerCase().slice(0, 3)] || String(code) : null);
const FLAG_BR = `<svg viewBox="0 0 20 14" aria-hidden="true"><rect width="20" height="14" fill="#009c3b"/>
  <path d="M10 1.6 18.4 7 10 12.4 1.6 7z" fill="#ffdf00"/><circle cx="10" cy="7" r="3.4" fill="#002776"/>
  <path d="M6.7 6.1a7.5 7.5 0 0 1 6.7 1.8" stroke="#fff" stroke-width=".6" fill="none"/></svg>`;
const toRating = pctl => Math.round(40 + 0.59 * Math.max(0, Math.min(100, pctl)));
const scaleRating = (v, lo, hi) => Math.round(40 + 59 * Math.max(0, Math.min(1, (v - lo) / (hi - lo))));

function renderCard(rows) {
  const recent = rows.slice(-CARD_WINDOW);
  const minutes = recent.reduce((a, s) => a + (Number(s.playing_time) || 0), 0) / 60;
  const pos = $("c-pos").value;
  const pool = REF ? REF.players.filter(p => p.pos === pos && p.minutes >= 20) : [];
  const sumOf = key => recent.reduce((a, s) => a + (Number(s[key]) || 0), 0);
  const per40 = key => (minutes ? (sumOf(key) / minutes) * 40 : null);
  const goalsKnown = ALL.some(s => Number(s.goals_scored) > 0);

  const technical = (code, mine, refOf, label, unit) => {
    if (mine == null || pool.length < 5) return { code, rating: null, title: `${label}: sem referência` };
    const below = pool.filter(p => (refOf(p) / p.minutes) * 40 < mine).length;
    const pctl = (below / pool.length) * 100;
    return { code, rating: toRating(pctl),
      title: `${label}: ${nf(mine, 1)} ${unit} a cada 40 min, acima de ${nf(pctl, 0)}% dos ${POS_PLURAL[pos]} da Copa` };
  };
  const distPerMin = minutes ? sumOf("distance") / minutes : null;
  const topSpeed = recent.length ? Math.max(...recent.map(s => (Number(s.sprint_speed) || 0) * MS_TO_KMH)) : null;

  const attrs = [
    technical("PAS", per40("pass_count"), p => p.passes, "Passes", "passes"),
    technical("FIN", per40("shot_count"), p => p.shots, "Finalizações", "finalizações"),
    technical("PAR", per40("balls_played"), p => p.passes + p.shots, "Participação (bolas jogadas)", "bolas"),
    goalsKnown ? technical("GOL", per40("goals_scored"), p => p.goals, "Gols", "gols")
      : { code: "GOL", rating: null, title: "Gols: registre os gols das sessões no app da Footbar" },
    distPerMin ? { code: "RIT", rating: scaleRating(distPerMin, 50, 120),
      title: `Ritmo: ${nf(distPerMin, 0)} m por minuto em quadra (escala 50 a 120 m/min)` } : { code: "RIT", rating: null, title: "Ritmo: sem dados" },
    topSpeed ? { code: "VEL", rating: scaleRating(topSpeed, 15, 28),
      title: `Velocidade: ${nf(topSpeed, 1)} km/h de pico (escala 15 a 28 km/h)` } : { code: "VEL", rating: null, title: "Velocidade: sem dados" },
  ];
  const rated = attrs.filter(a => a.rating != null);
  const ovr = rated.length ? Math.round(mean(rated.map(a => a.rating))) : "—";
  const name = PLAYER_PROFILE.nickname || PLAYER_NAME || "Você";
  const traits = [FOOT_LABEL[String(PLAYER_PROFILE.fav_foot || "").toLowerCase()],
    strengthLabel(PLAYER_PROFILE.strength)].filter(Boolean);
  const initials = name.split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();

  $("fut-card").innerHTML = `<div class="fut-inner">
    <div class="fut-top">
      <div class="fut-side"><div class="fut-ovr">${ovr}</div><div class="fut-pos">${POS_LABEL[pos] || pos}</div>
        <div class="fut-flag">${PLAYER_PROFILE.flag ? `<img src="${PLAYER_PROFILE.flag}" alt="Bandeira">` : FLAG_BR}</div></div>
    </div>
    ${PLAYER_PHOTO
      ? `<div class="fut-photo" aria-hidden="true"><img alt=""></div>`
      : `<div class="fut-avatar" aria-hidden="true">${initials}</div>`}
    <div class="fut-name">${name}</div>
    ${traits.length ? `<div class="fut-traits">${traits.map(t => `<span>${t}</span>`).join("")}</div>` : ""}
    <div class="fut-sub">Últimas ${recent.length} sess${recent.length === 1 ? "ão" : "ões"} · ${nf(minutes, 0)} min</div>
    <div class="fut-attrs">${attrs.map(a => `<div class="fut-attr${a.rating == null ? " na" : ""}" title="${a.title}">
      <b>${a.rating ?? "—"}</b><span>${a.code}</span></div>`).join("")}</div>
  </div>`;
  if (PLAYER_PHOTO) {
    const img = $("fut-card").querySelector(".fut-photo img");
    cutoutPhoto(PLAYER_PHOTO).then(res => {
      img.src = res.src;
      img.parentNode.classList.add(res.cut ? "cut" : "faded");
    }).catch(() => {  // photo missing or broken: back to the initials
      img.parentNode.outerHTML = `<div class="fut-avatar" aria-hidden="true">${initials}</div>`;
    });
  }
}

// Card photo with the background removed, like a trading card. Footbar profile pictures
// usually have a plain light background: grow a region from the light, greyish border
// pixels (skin and hair are coloured or dark, so they stay), make it transparent and
// feather the edge. If too little background is found, use the photo with faded edges.
const CUTOUTS = new Map();

function cutoutPhoto(url) {
  if (!CUTOUTS.has(url)) CUTOUTS.set(url, makeCutout(url));
  return CUTOUTS.get(url);
}

async function makeCutout(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth, h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;
  const light = i => {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx >= 165 && mx - mn <= 30;  // bright and nearly grey
  };
  const close = (i, j) => Math.abs(px[i * 4] - px[j * 4]) + Math.abs(px[i * 4 + 1] - px[j * 4 + 1]) +
    Math.abs(px[i * 4 + 2] - px[j * 4 + 2]) <= 36;

  const bg = new Uint8Array(w * h);
  const queue = [];
  const seed = i => { if (!bg[i] && light(i)) { bg[i] = 1; queue.push(i); } };
  // seed from the top and the sides only: the bottom edge is usually the body (neck, shirt)
  for (let x = 0; x < w; x++) seed(x);
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (queue.length) {
    const i = queue.pop(), x = i % w, y = (i - x) / w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j >= 0 && !bg[j] && light(j) && close(i, j)) { bg[j] = 1; queue.push(j); }
    }
  }
  const share = bg.reduce((a, v) => a + v, 0) / (w * h);
  if (share < 0.08) return { src: url, cut: false };

  // remove the light halo left around hair and ears: twice, turn light-ish foreground
  // pixels that touch the background into background too
  const halo = i => {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx >= 120 && mx - mn <= 55;
  };
  for (let pass = 0; pass < 2; pass++) {
    const grow = [];
    for (let i = 0; i < w * h; i++) {
      if (bg[i] || !halo(i)) continue;
      const x = i % w;
      if ((x > 0 && bg[i - 1]) || (x < w - 1 && bg[i + 1]) || (i >= w && bg[i - w]) || (i < w * (h - 1) && bg[i + w])) grow.push(i);
    }
    for (const i of grow) bg[i] = 1;
  }

  // feather: alpha = share of foreground in a (2r+1)^2 box, sharpened a little
  const r = Math.max(1, Math.round(Math.min(w, h) / 120));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let fg = 0, n = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          fg += bg[yy * w + xx] ? 0 : 1; n++;
        }
      }
      px[(y * w + x) * 4 + 3] = Math.round(255 * Math.min(1, (fg / n) * 1.25));
    }
  }
  ctx.putImageData(data, 0, 0);
  return { src: canvas.toDataURL("image/png"), cut: true };
}

// (6) Banner when the latest session (within the filters) beat every earlier one.
function renderRecordBanner(rows) {
  const banner = $("record-banner");
  const last = rows[rows.length - 1];
  const prev = rows.slice(0, -1);
  const records = !last || !prev.length ? [] : METRICS.filter(m => {
    const v = val(last, m);
    const before = prev.map(s => val(s, m)).filter(x => x != null);
    return v != null && v > 0 && before.length && v > Math.max(...before);
  });
  banner.hidden = !records.length;
  if (!records.length) return;
  banner.innerHTML = `<strong>🏆 Novo recorde!</strong><span class="muted">Sessão de ${fmtDate(last.start_date)}</span>` +
    records.slice(0, 4).map(m => `<span class="chip">${m.label}: ${withUnit(nf(val(last, m), m.dec), m.unit)}</span>`).join("") +
    (records.length > 4 ? `<span class="chip" title="${records.slice(4).map(m => m.label).join(", ")}">+${records.length - 4} recordes</span>` : "");
}

// Tiny inline SVG line, gradient stroke, last point marked.
function sparkline(values, [from, to], id) {
  const vs = values.filter(v => v != null);
  if (vs.length < 2 || Math.max(...vs) <= 0) return "";  // nothing to draw (e.g. no goals recorded)
  const w = 84, h = 28, pad = 3;
  const lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const pts = vs.map((v, i) => [pad + (i * (w - 2 * pad)) / (vs.length - 1), h - pad - ((v - lo) / span) * (h - 2 * pad)]);
  const [lx, ly] = pts[pts.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" x2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
    <polyline fill="none" stroke="url(#${id})" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
      points="${pts.map(p => p.map(n => n.toFixed(1)).join(",")).join(" ")}"/>
    <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2.5" fill="#fff"/></svg>`;
}

// (9) Average of the last 5 sessions vs the 5 before them.
function trend(series) {
  const vs = series.filter(v => v != null);
  if (vs.length < 2) return "";
  const recent = vs.slice(-5);
  const before = vs.slice(-10, -5).length ? vs.slice(-10, -5) : vs.slice(0, -recent.length);
  if (!before.length) return "";
  const a = mean(recent), b = mean(before);
  if (!b) return "";
  const d = (a / b - 1) * 100;
  const cls = Math.abs(d) < 3 ? "flat" : d > 0 ? "up" : "down";
  const arrow = cls === "flat" ? "→" : d > 0 ? "▲" : "▼";
  return `<div class="trend ${cls}">${arrow} ${d > 0 ? "+" : ""}${nf(d, 0)}% por sessão (últimas 5)</div>`;
}

function renderTiles(rows) {
  const sum = key => rows.reduce((a, s) => a + (Number(s[key]) || 0), 0);
  const series = (key, f = v => v) => rows.slice(-12).map(s => (s[key] == null ? null : f(Number(s[key]))));
  const per = key => rows.map(s => (s[key] == null ? null : Number(s[key])));
  const recent30 = rows.filter(s => Date.now() - new Date(s.start_date).getTime() < 30 * 864e5).length;
  const tiles = [
    { label: "Sessões", value: nf(rows.length, 0), sub: `${recent30} nos últimos 30 dias`, icon: "calendar", g: "g1" },
    { label: "Distância total", value: withUnit(nf(sum("distance") / 1000, 1), "km"), icon: "route", g: "g2",
      trend: trend(per("distance")), spark: series("distance", v => v / 1000) },
    { label: "Tempo de jogo", value: withUnit(nf(sum("playing_time") / 3600, 1), "h"), icon: "clock", g: "g3",
      trend: trend(per("playing_time")), spark: series("playing_time") },
    { label: "Gols", value: nf(sum("goals_scored"), 0), sub: `${nf(sum("assists_delivered"), 0)} assistências`, icon: "ball", g: "g1",
      spark: series("goals_scored") },
  ];
  $("tiles").innerHTML = tiles.map((t, i) => `
    <div class="tile">
      <div class="badge ${t.g}" aria-hidden="true">${ICONS[t.icon]}</div>
      <div><div class="label">${t.label}</div><div class="value">${t.value}</div>
      ${t.sub ? `<div class="sub">${t.sub}</div>` : ""}${t.trend || ""}</div>
      ${t.spark ? sparkline(t.spark, G[t.g], `spark-${i}`) : ""}
    </div>`).join("");
}

function renderRadar(rows) {
  const withData = RADAR_KEYS.map(metric).filter(m => rows.some(s => (val(s, m) || 0) > 0));
  const ms = withData.length >= 3 ? withData : RADAR_KEYS.map(metric);
  const last5 = rows.slice(-5);
  const last = rows.slice(-1);
  const stats = ms.map(m => {
    const all = rows.map(s => val(s, m)).filter(v => v != null);
    const best = all.length ? Math.max(...all) : null;
    const avgOf = list => mean(list.map(s => val(s, m)).filter(v => v != null));
    return { m, best, avg: avgOf(rows), avg5: avgOf(last5), last: avgOf(last) };
  });
  const pct = (v, best) => (v == null || !best ? 0 : Math.min(100, (v / best) * 100));

  const series = [
    // Chart.js draws lower `order` on top: average at the back, last session in front.
    { label: "Média", field: "avg", g: G.g1, a: 0.55, order: 3 },
    { label: "Últimas 5", field: "avg5", g: G.g3, a: 0.5, order: 2 },
    { label: "Última sessão", field: "last", g: G.g2, a: 0.55, order: 1 },
  ];
  const data = {
    labels: ms.map(m => (m.short || m.label).toUpperCase()),
    datasets: series.map(sr => ({
      label: sr.label,
      data: stats.map(st => pct(st[sr.field], st.best)),
      raw: stats.map(st => st[sr.field]),
      order: sr.order,
      backgroundColor: gradient(sr.g, sr.a),
      borderColor: gradient(sr.g, 1),
      borderWidth: 2,
      pointRadius: 3.5,
      pointHoverRadius: 6,
      pointBackgroundColor: "#ffffff",
      pointBorderColor: "rgba(29, 7, 69, 0.9)",
      pointBorderWidth: 2,
      fill: true,
    })),
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...TOOLTIP,
        callbacks: {
          title: items => stats[items[0].dataIndex].m.label,
          label: c => {
            const st = stats[c.dataIndex];
            const raw = c.dataset.raw[c.dataIndex];
            return `${c.dataset.label}: ${withUnit(nf(raw, st.m.dec), st.m.unit)} (${nf(c.parsed.r, 0)}%)`;
          },
          footer: items => {
            const st = stats[items[0].dataIndex];
            return `Recorde: ${withUnit(nf(st.best, st.m.dec), st.m.unit)}`;
          },
          labelColor: c => ({ borderColor: series[c.datasetIndex].g[0], backgroundColor: series[c.datasetIndex].g[0] }),
        },
      },
    },
    scales: {
      r: {
        min: 0, max: 100,
        ticks: { display: false, stepSize: 25 },
        grid: { color: "rgba(255, 255, 255, 0.55)", lineWidth: ctx => (ctx.tick && ctx.tick.value === 100 ? 3 : 1.2) },
        angleLines: { color: "rgba(255, 255, 255, 0.55)", lineWidth: 1.2 },
        pointLabels: { color: "#ffffff", font: { size: 10, weight: "700" }, padding: 10 },
      },
    },
  };
  if (charts.radar) charts.radar.destroy();
  charts.radar = new Chart($("radar"), { type: "radar", data, options });
}

function rolling(values, n) {
  return values.map((_, i) => {
    const win = values.slice(Math.max(0, i - n + 1), i + 1).filter(v => v != null);
    return win.length ? win.reduce((a, b) => a + b, 0) / win.length : null;
  });
}

function renderEvolution(rows) {
  const m = metric($("f-metric").value);
  const pts = rows.map(s => ({ s, v: val(s, m) })).filter(p => p.v != null);
  const values = pts.map(p => p.v);

  const data = {
    labels: pts.map(p => shortDate(p.s.start_date)),
    datasets: [
      {
        label: "Por sessão", data: values,
        borderColor: gradient(G.g1, 1, "horizontal"), borderWidth: 2,
        backgroundColor: gradient(G.g1, 0.12, "horizontal"), fill: "origin",
        pointRadius: 4, pointHoverRadius: 6,
        pointBackgroundColor: "#ffffff", pointBorderColor: "#1d0745", pointBorderWidth: 2,
        tension: 0.25,
      },
      {
        label: "Média móvel (5 sessões)", data: rolling(values, 5),
        borderColor: gradient(G.g2, 1, "horizontal"), borderWidth: 2.5,
        pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: G.g2[1],
        tension: 0.35, fill: false,
      },
      {
        label: "Média geral", data: values.map(() => mean(values)),
        borderColor: "rgba(255, 255, 255, 0.7)", borderWidth: 1.5, borderDash: [6, 5],
        pointRadius: 0, pointHoverRadius: 0, fill: false,
      },
    ],
  };
  const recordIdx = values.length && Math.max(...values) > 0 ? values.indexOf(Math.max(...values)) : -1;
  const trophy = {
    id: "trophy",
    afterDatasetsDraw(chart) {
      if (recordIdx < 0) return;
      const pt = chart.getDatasetMeta(0).data[recordIdx];
      if (!pt) return;
      const { ctx } = chart;
      ctx.save();
      ctx.font = "16px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🏆", pt.x, pt.y - 12);
      ctx.restore();
    },
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...TOOLTIP,
        callbacks: {
          title: items => {
            const s = pts[items[0].dataIndex].s;
            return `${fmtDate(s.start_date)} · ${typeLabel(s.match_type)}`;
          },
          label: c => `${c.dataset.label}: ${withUnit(nf(c.parsed.y, m.dec), m.unit)}`,
          labelColor: c => {
            const color = [G.g1[0], G.g2[0], "#ffffff"][c.datasetIndex];
            return { borderColor: color, backgroundColor: color };
          },
        },
      },
    },
    layout: { padding: { top: 18 } },
    scales: {
      x: {
        ticks: { color: "#a594cf", maxRotation: 0, autoSkip: true, maxTicksLimit: 6, font: { size: 11 } },
        grid: { display: false }, border: { color: "rgba(255,255,255,0.25)" },
      },
      y: {
        beginAtZero: true,
        ticks: { color: "#a594cf", font: { size: 11 } },
        grid: { color: "rgba(255, 255, 255, 0.1)" }, border: { display: false },
        title: { display: !!m.unit, text: m.unit, color: "#a594cf" },
      },
    },
  };
  if (charts.evo) charts.evo.destroy();
  charts.evo = new Chart($("evo"), { type: "line", data, options, plugins: [trophy] });
}

function renderTable(rows) {
  const last5 = rows.slice(-5);
  $("avg-body").innerHTML = METRICS.map(m => {
    const pts = rows.map(s => ({ s, v: val(s, m) })).filter(p => p.v != null);
    if (!pts.length) return "";
    const best = pts.reduce((a, b) => (b.v > a.v ? b : a));
    const avg5 = mean(last5.map(s => val(s, m)).filter(v => v != null));
    const hasRecord = best.v > 0;  // a "record" of 0 sprints is not a record
    return `<tr><td>${m.label}</td>
      <td class="num" data-label="Média">${withUnit(nf(mean(pts.map(p => p.v)), m.dec), m.unit)}</td>
      <td class="num" data-label="Últimas 5">${withUnit(nf(avg5, m.dec), m.unit)}</td>
      <td class="num" data-label="Recorde"><span class="${hasRecord ? "record" : ""}">${withUnit(nf(best.v, m.dec), m.unit)}</span></td>
      <td data-label="Data do recorde">${hasRecord ? fmtDate(best.s.start_date) : "—"}</td></tr>`;
  }).join("");
}

function renderSessions(rows) {
  const LABELS = { playing_time: "Tempo de jogo", distance: "Distância", pass_count: "Passes",
    shot_count: "Chutes", shot_speed: "Chute máx.", sprint_speed: "Sprint máx." };
  const cell = (s, key) => {
    const m = metric(key);
    return `<td class="num" data-label="${LABELS[key]}">${withUnit(nf(val(s, m), m.dec), m.unit)}</td>`;
  };
  $("sessions-body").innerHTML = rows.slice().reverse().slice(0, 30).map(s => `
    <tr><td>${fmtDate(s.start_date)}${s.deprecated_stats ? " *" : ""}</td>
    <td data-label="Tipo">${typeLabel(s.match_type)}</td><td data-label="Posição">${POSITIONS[s.position] || s.position || "—"}</td>
    ${cell(s, "playing_time")}${cell(s, "distance")}${cell(s, "pass_count")}${cell(s, "shot_count")}
    ${cell(s, "shot_speed")}${cell(s, "sprint_speed")}</tr>`).join("");
}

// (4) Distance per speed zone, stacked, last 15 sessions.
const ZONES = [
  { key: "walk_speed_distance", label: "Caminhada", color: "#7a6ab8" },
  { key: "low_speed_distance", label: "Baixa", color: "#4e6cff" },
  { key: "med_speed_distance", label: "Média", color: "#4fe3d6" },
  { key: "high_speed_distance", label: "Alta", color: "#d6f36a" },
  { key: "sprint_distance", label: "Sprint", color: "#ffb23f" },
];

const BAR_STYLE = { borderColor: "#1d0745", borderWidth: { top: 2 }, borderSkipped: false, borderRadius: 3, maxBarThickness: 24 };
const AXIS_X = { stacked: true, ticks: { color: "#a594cf", maxRotation: 0, autoSkip: true, maxTicksLimit: 6, font: { size: 11 } },
  grid: { display: false }, border: { color: "rgba(255,255,255,0.25)" } };
const axisY = unit => ({ stacked: true, beginAtZero: true, ticks: { color: "#a594cf", font: { size: 11 }, precision: 0 },
  grid: { color: "rgba(255, 255, 255, 0.1)" }, border: { display: false },
  title: { display: !!unit, text: unit, color: "#a594cf" } });

function renderZones(rows) {
  const list = rows.filter(s => ZONES.some(z => s[z.key] != null)).slice(-15);
  $("zones-legend").innerHTML = ZONES.map(z => `<li><span class="dot" style="background:${z.color}"></span>${z.label}</li>`).join("");
  const km = s => (Number(s.distance) || 0) / 1000;
  const data = {
    labels: list.map(s => shortDate(s.start_date)),
    datasets: ZONES.map(z => ({ label: z.label, data: list.map(s => (Number(s[z.key]) || 0) / 1000), backgroundColor: z.color, ...BAR_STYLE })),
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...TOOLTIP,
        callbacks: {
          title: items => `${fmtDate(list[items[0].dataIndex].start_date)} · ${nf(km(list[items[0].dataIndex]), 2)} km`,
          label: c => {
            const total = km(list[c.dataIndex]);
            return `${c.dataset.label}: ${nf(c.parsed.y, 2)} km (${nf(total ? (c.parsed.y / total) * 100 : 0, 0)}%)`;
          },
          labelColor: c => ({ borderColor: ZONES[c.datasetIndex].color, backgroundColor: ZONES[c.datasetIndex].color }),
        },
      },
    },
    scales: { x: AXIS_X, y: { ...axisY("km"), ticks: { color: "#a594cf", font: { size: 11 } } } },
  };
  if (charts.zones) charts.zones.destroy();
  charts.zones = new Chart($("zones"), { type: "bar", data, options });
}

// (5) One session split into 5-minute blocks.
const BLOCK_METRICS = {
  distance: { field: "distance_5min", unit: "m", parts: [
    { key: "low", label: "Baixa intensidade", color: "#4e6cff" },
    { key: "normal", label: "Média intensidade", color: "#4fe3d6" },
    { key: "high", label: "Alta intensidade", color: "#ffb23f" },
  ] },
  balls: { field: "balls_played_5min", unit: "", parts: [{ key: "balls_played", label: "Bolas jogadas", color: "#e637d8" }] },
  sprints: { field: "sprints_count_5min", unit: "", parts: [{ key: "sprints_count", label: "Sprints", color: "#ffb23f" }] },
};

function renderBlocks(rows) {
  const select = $("b-session");
  const keep = select.value;
  const sessions = rows.slice().reverse();
  select.innerHTML = sessions.map(s => `<option value="${s.id}">${fmtDate(s.start_date)} · ${typeLabel(s.match_type)}</option>`).join("");
  if (sessions.some(s => String(s.id) === keep)) select.value = keep;
  const s = sessions.find(x => String(x.id) === select.value);
  const cfg = BLOCK_METRICS[$("b-metric").value];
  const blocks = s && Array.isArray(s[cfg.field]) ? s[cfg.field] : [];
  const unit = cfg.unit ? " " + cfg.unit : "";
  $("blocks-legend").innerHTML = cfg.parts.map(p => `<li><span class="dot" style="background:${p.color}"></span>${p.label}</li>`).join("");

  const start = s ? new Date(s.start_date).getTime() : 0;
  const labels = blocks.map(b => {
    const m = Math.round((new Date(b.index).getTime() - start) / 60000);
    return `${m}–${m + 5}'`;
  });
  const totals = blocks.map(b => cfg.parts.reduce((a, p) => a + (Number(b[p.key]) || 0), 0));
  $("blocks-hint").textContent = blocks.length ? "" : "Sem dados por bloco de 5 minutos para esta sessão.";

  const data = {
    labels,
    datasets: cfg.parts.map(p => ({ label: p.label, data: blocks.map(b => Number(b[p.key]) || 0), backgroundColor: p.color, ...BAR_STYLE })),
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...TOOLTIP,
        callbacks: {
          title: items => `${labels[items[0].dataIndex]} · total ${nf(totals[items[0].dataIndex], 0)}${unit}`,
          label: c => `${c.dataset.label}: ${nf(c.parsed.y, 0)}${unit}`,
          labelColor: c => ({ borderColor: cfg.parts[c.datasetIndex].color, backgroundColor: cfg.parts[c.datasetIndex].color }),
        },
      },
    },
    scales: { x: { ...AXIS_X, ticks: { ...AXIS_X.ticks, maxTicksLimit: 12 } }, y: axisY(cfg.unit) },
  };
  if (charts.blocks) charts.blocks.destroy();
  charts.blocks = new Chart($("blocks"), { type: "bar", data, options });
}

// ---------- Comparison with FIFA Futsal World Cup 2024 players ----------

const POS_LABEL = { GK: "Goleiro", DF: "Fixo", W: "Ala", MF: "Meio", P: "Pivô", FW: "Atacante" };
const POS_PLURAL = { GK: "goleiros", DF: "fixos", W: "alas", MF: "meios", P: "pivôs", FW: "atacantes" };
// "Minha posição" offers the four futsal positions only (GK, DF, W, P). Some teams
// registered players as MF/FW in the FIFA reports: those players stay in the data
// (player and team comparisons) but have no position average of their own.
const MY_POSITIONS = ["GK", "DF", "W", "P"];
// Footbar session position codes -> futsal position (default for "Minha posição")
const FOOTBAR_POS = {
  gk: "GK", def: "DF", df: "DF", cb: "DF", lb: "DF", rb: "DF", fb: "DF",
  mid: "W", cm: "W", dm: "W", am: "W", lw: "W", rw: "W", wg: "W", w: "W",
  piv: "P", pivot: "P", st: "P", fw: "P", att: "P", cf: "P",
};
// Footbar field -> FIFA field, all shown per 40 minutes on court
const CMP_METRICS = [
  { label: "Passes", me: "pass_count", ref: "passes", dec: 1 },
  { label: "Finalizações", me: "shot_count", ref: "shots", dec: 1 },
  { label: "Bolas jogadas", me: "balls_played", ref: p => p.passes + p.shots, dec: 1 },
  { label: "Gols", me: "goals_scored", ref: "goals", dec: 2 },
];

let REF = null;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

async function initCompare() {
  try {
    REF = await fetchJson("data/fifa_ffwc2024.json");
  } catch {
    $("pro-card").hidden = true;
    return;
  }
  const teams = [...new Set(REF.players.map(p => p.team))].sort((a, b) => a.localeCompare(b));
  for (const t of teams) $("c-team").add(new Option(t, t));

  const saved = store.get("cmp-pos");
  if (MY_POSITIONS.includes(saved)) $("c-pos").value = saved;
  $("c-mode").value = store.get("cmp-mode") || "position";
  fillPlayerOptions();
  const savedPlayer = store.get("cmp-player");
  if (savedPlayer && [...$("c-player").options].some(o => o.value === savedPlayer)) $("c-player").value = savedPlayer;
  const savedTeam = store.get("cmp-team");
  if (savedTeam && teams.includes(savedTeam)) $("c-team").value = savedTeam;

  $("c-pos").addEventListener("change", () => { store.set("cmp-pos", $("c-pos").value); fillPlayerOptions(); render(); });
  $("c-mode").addEventListener("change", () => { store.set("cmp-mode", $("c-mode").value); render(); });
  $("c-team").addEventListener("change", () => { store.set("cmp-team", $("c-team").value); render(); });
  $("c-player").addEventListener("change", () => { store.set("cmp-player", $("c-player").value); render(); });
  $("c-samepos").addEventListener("change", render);
}

const playerId = p => `${p.team}|${p.name}`;

// Players of my position first, then everyone else, grouped by team.
function fillPlayerOptions() {
  const pos = $("c-pos").value;
  const select = $("c-player");
  const keep = select.value;
  select.innerHTML = "";
  const groups = [
    [`${POS_PLURAL[pos][0].toUpperCase()}${POS_PLURAL[pos].slice(1)}`, REF.players.filter(p => p.pos === pos)],
    ["Outras posições", REF.players.filter(p => p.pos !== pos)],
  ];
  for (const [label, list] of groups) {
    const og = document.createElement("optgroup");
    og.label = label;
    list.sort((a, b) => b.minutes - a.minutes);
    for (const p of list) og.append(new Option(`${p.name} · ${p.team} · ${POS_LABEL[p.pos] || p.pos} · ${p.minutes} min`, playerId(p)));
    select.append(og);
  }
  if ([...select.options].some(o => o.value === keep)) select.value = keep;
}

function referenceGroup() {
  const pos = $("c-pos").value;
  const mode = $("c-mode").value;
  const field = p => (pos === "GK" ? p.pos === "GK" : p.pos !== "GK");
  if (mode === "player") {
    const p = REF.players.find(x => playerId(x) === $("c-player").value);
    return p ? { list: [p], label: `${p.name} (${p.team}, ${POS_LABEL[p.pos] || p.pos}) · ${p.games} jogo(s)` } : null;
  }
  if (mode === "team") {
    const team = $("c-team").value;
    const same = $("c-samepos").checked;
    const list = REF.players.filter(p => p.team === team && (same ? p.pos === pos : field(p)));
    return { list, label: same ? `${POS_PLURAL[pos]} de ${team}` : `jogadores de linha de ${team}` };
  }
  return { list: REF.players.filter(p => p.pos === pos), label: `média dos ${POS_PLURAL[pos]} da Copa` };
}

const refValue = (p, m) => (typeof m.ref === "function" ? m.ref(p) : p[m.ref]);

function renderCompare(rows) {
  if (!REF) return;
  const mode = $("c-mode").value;
  $("c-team-field").hidden = mode !== "team";
  $("c-samepos-field").hidden = mode !== "team";
  $("c-player-field").hidden = mode !== "player";

  const myMinutes = rows.reduce((a, s) => a + (Number(s.playing_time) || 0), 0) / 60;
  const ref = referenceGroup();
  const refMinutes = ref ? ref.list.reduce((a, p) => a + p.minutes, 0) : 0;

  if (!ref || !ref.list.length || !refMinutes) {
    $("c-ref").textContent = mode === "team" && $("c-samepos").checked
      ? `${$("c-team").value} não teve ${POS_PLURAL[$("c-pos").value]} na Copa. Desmarque "Só jogadores da minha posição" para comparar com todos os jogadores de linha.`
      : "Sem dados de referência para essa combinação.";
    $("c-bars").innerHTML = "";
    $("c-summary").innerHTML = "";
    if (charts.cmp) { charts.cmp.destroy(); charts.cmp = null; }
    return;
  }
  const people = ref.list.length;
  const unstable = refMinutes < 40 ? " · poucos minutos, valores instáveis" : "";
  $("c-ref").textContent = `Comparando com ${ref.label}: ${people} jogador${people > 1 ? "es" : ""}, ${nf(refMinutes, 0)} min em quadra${unstable}. ` +
    `Você: ${rows.length} sessões, ${nf(myMinutes, 0)} min.`;

  const values = CMP_METRICS.map(m => ({
    m,
    me: myMinutes ? rows.reduce((a, s) => a + (Number(s[m.me]) || 0), 0) / myMinutes * 40 : null,
    them: ref.list.reduce((a, p) => a + refValue(p, m), 0) / refMinutes * 40,
  }));
  renderCompareRadar(values, ref.label);

  // (7) Percentile within the reference group: share of its players (>= 20 min,
  // per 40 min) below me. Not meaningful against a single player.
  const MIN_MINUTES = 20;
  const pool = mode === "player" ? [] : ref.list.filter(p => p.minutes >= MIN_MINUTES);
  const groupName = mode === "team" ? ref.label : POS_PLURAL[$("c-pos").value];
  for (const v of values) {
    v.pctl = null;
    if (v.me == null || pool.length < 5) continue;
    const below = pool.filter(p => (refValue(p, v.m) / p.minutes) * 40 < v.me).length;
    v.pctl = Math.round((below / pool.length) * 100);
  }

  // (8) Strongest and weakest metric relative to the reference. Goals are left out
  // while I have none recorded (they are typed in the Footbar app by hand).
  const myGoals = rows.reduce((a, s2) => a + (Number(s2.goals_scored) || 0), 0);
  const ranked = values
    .filter(v => v.me != null && v.them > 0 && (v.m.ref !== "goals" || myGoals > 0))
    .map(v => ({ ...v, ratio: v.me / v.them }))
    .sort((x, y) => y.ratio - x.ratio);
  $("c-summary").innerHTML = ranked.length >= 2
    ? `<span>⭐ Destaque: ${ranked[0].m.label} (${nf(ranked[0].ratio * 100, 0)}% da referência)</span>` +
      `<span>🎯 A melhorar: ${ranked[ranked.length - 1].m.label} (${nf(ranked[ranked.length - 1].ratio * 100, 0)}%)</span>`
    : "";

  $("c-bars").innerHTML = values.map(({ m, me, them, pctl }) => {
    const max = Math.max(me || 0, them) || 1;
    const delta = me == null || !them ? "" : `${me >= them ? "+" : ""}${nf((me / them - 1) * 100, 0)}% vs referência`;
    return `<div class="cmp-row">
      <div class="cmp-label">${m.label}<span class="delta">${delta}</span>${pctl == null ? "" : `<span class="pctl">Supera ${pctl}% dos ${groupName}</span>`}</div>
      <div class="cmp-bars">
        <div class="cmp-bar"><div class="cmp-track"><div class="cmp-fill me" style="width:${(me || 0) / max * 100}%"></div></div>
          <div class="cmp-val">${nf(me, m.dec)}<small>você</small></div></div>
        <div class="cmp-bar"><div class="cmp-track"><div class="cmp-fill ref" style="width:${them / max * 100}%"></div></div>
          <div class="cmp-val">${nf(them, m.dec)}<small>referência</small></div></div>
      </div>
    </div>`;
  }).join("");
}

// Radar: the reference is the 100% ring on every axis; "you" is drawn as % of it,
// so metrics with different scales (passes vs goals) share one chart.
function renderCompareRadar(values, refLabel) {
  const pct = ({ me, them }) => (me == null || !them ? 0 : (me / them) * 100);
  const mine = values.map(pct);
  const top = Math.max(125, Math.ceil(Math.max(...mine) / 25) * 25);
  const data = {
    labels: values.map(v => v.m.label.toUpperCase()),
    datasets: [
      { label: "Você", data: mine, order: 1, fill: true,
        backgroundColor: gradient(G.g1, 0.55), borderColor: gradient(G.g1, 1), borderWidth: 2,
        pointRadius: 4, pointHoverRadius: 6, pointBackgroundColor: "#ffffff",
        pointBorderColor: "rgba(29, 7, 69, 0.9)", pointBorderWidth: 2 },
      { label: "Referência", data: values.map(() => 100), order: 2, fill: true,
        backgroundColor: gradient(G.g2, 0.45), borderColor: gradient(G.g2, 1), borderWidth: 2,
        pointRadius: 3, pointHoverRadius: 5, pointBackgroundColor: "#ffffff",
        pointBorderColor: "rgba(29, 7, 69, 0.9)", pointBorderWidth: 2 },
    ],
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...TOOLTIP,
        callbacks: {
          title: items => values[items[0].dataIndex].m.label,
          label: c => {
            const v = values[c.dataIndex];
            return c.datasetIndex === 0
              ? `Você: ${nf(v.me, v.m.dec)} a cada 40 min (${nf(c.parsed.r, 0)}% da referência)`
              : `Referência (${refLabel}): ${nf(v.them, v.m.dec)} a cada 40 min`;
          },
          labelColor: c => {
            const color = c.datasetIndex === 0 ? G.g1[0] : G.g2[0];
            return { borderColor: color, backgroundColor: color };
          },
        },
      },
    },
    scales: {
      r: {
        min: 0, max: top,
        ticks: { stepSize: 25, display: false },
        grid: { color: "rgba(255, 255, 255, 0.45)", lineWidth: ctx => (ctx.tick && ctx.tick.value === 100 ? 3 : 1) },
        angleLines: { color: "rgba(255, 255, 255, 0.45)" },
        pointLabels: { color: "#ffffff", font: { size: 10, weight: "700" }, padding: 8 },
      },
    },
  };
  if (charts.cmp) charts.cmp.destroy();
  charts.cmp = new Chart($("c-radar"), { type: "radar", data, options });
}

load().catch(err => {
  $("updated").textContent = "Erro ao carregar os dados: " + err.message;
});
