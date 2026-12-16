// Dashboard: reads data/sessions.json (written by scripts/sync.py) and computes
// averages, records and evolution in the browser. API values are SI units.
const MS_TO_KMH = 3.6;

// Grouped by kind (distance, speed, ball, load, goals) so related metrics sit together in the table and selector.
const METRICS = [
  { key: "distance", label: "Distância", short: "Distância", unit: "km", conv: v => v / 1000, dec: 2 },
  { key: "playing_time", label: "Tempo de jogo", unit: "min", conv: v => v / 60, dec: 0 },
  { key: "sprint_speed", label: "Velocidade máx. de sprint", short: "Sprint máx.", unit: "km/h", conv: v => v * MS_TO_KMH, dec: 1 },
  { key: "sprint_count", label: "Sprints", short: "Sprints", unit: "", dec: 0 },
  { key: "sprint_distance", label: "Distância em sprint", unit: "m", dec: 0 },
  { key: "acceleration_count", label: "Acelerações", short: "Acelerações", unit: "", dec: 0 },
  { key: "shot_speed", label: "Chute mais forte", short: "Chute máx.", unit: "km/h", conv: v => v * MS_TO_KMH, dec: 1 },
  { key: "avg_shot_speed", label: "Velocidade média do chute", unit: "km/h", conv: v => v * MS_TO_KMH, dec: 1 },
  { key: "pass_count", label: "Passes", short: "Passes", unit: "", dec: 0 },
  { key: "shot_count", label: "Chutes", short: "Chutes", unit: "", dec: 0 },
  { key: "balls_played", label: "Bolas jogadas", unit: "", dec: 0 },
  { key: "time_with_ball", label: "Tempo com a bola", short: "Posse", unit: "s", dec: 0 },
  { key: "footbar_load", label: "Carga Footbar", unit: "", dec: 0 },
  { key: "goals_scored", label: "Gols", unit: "", dec: 0 },
  { key: "assists_delivered", label: "Assistências", unit: "", dec: 0 },
];
// Radar axes. Volume metrics (per40) are counted per 40 minutes of play, since sessions
// range from under 30 to over 120 minutes; speeds do not depend on the length.
const RADAR_AXES = [
  { key: "distance", per40: true },
  { key: "sprint_speed" },
  { key: "high_speed_distance", per40: true, label: "Distância em alta velocidade", short: "Alta veloc.", unit: "m", dec: 0 },
  { key: "acceleration_count", per40: true },
  { key: "pass_count", per40: true },
  { key: "shot_count", per40: true },
  { key: "shot_speed" },
  { key: "time_with_ball", per40: true },
];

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

// Flat category colors (Footbar Stats design system). Pairs keep the gradient() API; same color = solid.
const G = {
  g1: ["#ff6b2c", "#ff6b2c"],   // cat-distance: the main series ("você", por sessão, última sessão)
  g2: ["#64d2ff", "#64d2ff"],   // cat-ball: a second series
  g3: ["#ff375f", "#ff375f"],   // cat-load
  avg: ["#98989f", "#98989f"],  // series-avg: references are always gray
};
const CAT = { distance: "#ff6b2c", speed: "#ffd60a", ball: "#64d2ff", load: "#ff375f", goal: "#30d158" };
const METRIC_CAT = {
  distance: "distance", playing_time: "distance", sprint_speed: "speed", sprint_count: "speed", sprint_distance: "speed",
  acceleration_count: "speed", shot_speed: "ball", avg_shot_speed: "ball", pass_count: "ball", shot_count: "ball",
  balls_played: "ball", time_with_ball: "ball", footbar_load: "load", goals_scored: "goal", assists_delivered: "goal",
};
const GRID = "rgba(235, 235, 245, 0.12)";
const TICK = "#98989f";

// Motion is off with "reduce motion" in the system. Card reveal and tilt live in motion.js.
const MOTION = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Chart.js animation for each kind of chart: points and bars come in one after another.
function chartAnim(kind) {
  if (!MOTION) return false;
  const stagger = (ctx, total) => {
    if (ctx.type !== "data" || ctx.mode !== "default") return 0;
    const n = ctx.chart.data.labels.length || 1;
    return ctx.dataIndex * Math.min(40, total / n) + (kind === "bar" ? ctx.datasetIndex * 80 : 0);
  };
  if (kind === "radar") return { duration: 800, easing: "easeOutQuart" };
  return { duration: kind === "bar" ? 600 : 700, easing: "easeOutQuart", delay: ctx => stagger(ctx, 700) };
}

// Counts the first number in each element up from 0, keeping the pt-BR format and the rest of the text.
function countUp(selector, root = document) {
  if (!MOTION) return;
  root.querySelectorAll(selector).forEach(el => {
    const node = [...el.childNodes].find(n => n.nodeType === Node.TEXT_NODE && /\d/.test(n.nodeValue));
    if (!node) return;
    const m = node.nodeValue.match(/^(\D*?)(\d[\d.]*(?:,(\d+))?)([\s\S]*)$/);
    if (!m) return;
    const [, pre, num, decs = "", post] = m;
    const target = Number(num.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(target) || target === 0) return;
    const dec = decs.length;
    const fmt = v => v.toLocaleString("pt-BR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
    const start = performance.now(), dur = 900;
    const step = now => {
      if (!node.isConnected) return;  // re-rendered meanwhile
      const t = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      node.nodeValue = pre + fmt(target * e) + post;
      if (t < 1) requestAnimationFrame(step);
      else node.nodeValue = pre + num + post;  // exact original text at the end
    };
    node.nodeValue = pre + fmt(0) + post;
    requestAnimationFrame(step);
  });
}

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

Chart.defaults.font.family = '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif';
Chart.defaults.color = TICK;

const TOOLTIP = {
  backgroundColor: "rgba(44, 44, 46, 0.97)",
  borderColor: "rgba(255, 255, 255, 0.08)",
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
  // Settings screen (gear): saved in this browser
  $("f-deprecated").checked = store.get("old-algorithm") === "on";
  $("f-deprecated").addEventListener("change", () => store.set("old-algorithm", $("f-deprecated").checked ? "on" : "off"));
  $("settings-open").addEventListener("click", () => $("settings-dlg").showModal());
  $("settings-close").addEventListener("click", () => $("settings-dlg").close());
  $("settings-dlg").addEventListener("click", e => { if (e.target === $("settings-dlg")) $("settings-dlg").close(); });
  $("f-rank").checked = store.get("rank-style") !== "off";
  $("f-rank").addEventListener("change", () => {
    store.set("rank-style", $("f-rank").checked ? "on" : "off");
    renderCard(filtered());
  });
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
  if (empty) { dispatchEvent(new Event("dashboard:rendered")); return; }
  renderRecordBanner(rows);
  renderLastSession(rows);
  renderCard(rows);
  renderTiles(rows);
  renderRadar(rows);
  renderEvolution(rows);
  renderZones(rows);
  renderLoad();
  renderBlocks(rows);
  renderTable(rows);
  renderSessions(rows);
  renderCompare(rows);
  renderInsights(rows);
  countUp(".tile .value, .ls-stat .v, .fut-ovr, .fut-attr b");
  dispatchEvent(new Event("dashboard:rendered"));
}

// ---------- Insights: one plain sentence per card with the finding ----------

// How each metric reads inside a sentence: [phrase with article, plural?]
const PHRASE = {
  distance: ["a distância percorrida", false], playing_time: ["o tempo de jogo", false],
  pass_count: ["os passes", true], shot_count: ["os chutes", true], balls_played: ["as bolas jogadas", true],
  sprint_speed: ["o sprint máximo", false], sprint_count: ["os sprints", true], sprint_distance: ["a distância em sprint", false],
  shot_speed: ["o chute mais forte", false], avg_shot_speed: ["a velocidade média do chute", false],
  time_with_ball: ["o tempo com a bola", false], acceleration_count: ["as acelerações", true],
  footbar_load: ["a carga", false], goals_scored: ["os gols", true], assists_delivered: ["as assistências", true],
};
const phrase = m => (PHRASE[m.key] || [m.label.toLowerCase(), false]);
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const pctTxt = d => `${nf(Math.abs(d), 0)}%`;
const listTxt = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}`;

function setInsight(id, text) {
  const el = $(id);
  if (!el) return;
  el.textContent = text || "";
  el.hidden = !text;
}

function renderInsights(rows) {
  setInsight("ins-last", insightLast(rows));
  setInsight("ins-radar", insightRadar(rows));
  setInsight("ins-evo", insightEvolution(rows));
  setInsight("ins-zones", insightZones(rows));
  setInsight("ins-records", insightRecords(rows));
  setInsight("ins-sessions", insightSessions(rows));
}

// The metric of the last session furthest from the player's own average.
function insightLast(rows) {
  if (rows.length < 2) return "";
  const s = rows[rows.length - 1], prev = rows.slice(0, -1);
  const scored = LAST_METRICS.map(metric).map(m => {
    const v = val(s, m), before = prev.map(x => val(x, m)).filter(x => x != null);
    const avg = mean(before);
    if (v == null || !avg) return null;
    return { m, d: (v / avg - 1) * 100, record: v > 0 && v > Math.max(...before) };
  }).filter(Boolean);
  if (!scored.length) return "";
  // With only a couple of earlier sessions almost anything is a "record": wait for 3.
  const records = prev.length >= 3 ? scored.filter(x => x.record) : [];
  if (records.length) {
    const names = records.slice(0, 3).map(x => (x.m.short || x.m.label).toLowerCase());
    return records.length === 1
      ? `Sua última sessão bateu o seu recorde de ${(records[0].m.short || records[0].m.label).toLowerCase()}.`
      : `Sua última sessão bateu ${records.length} recordes, entre eles ${listTxt(names)}.`;
  }
  const top = scored.reduce((a, b) => (Math.abs(b.d) > Math.abs(a.d) ? b : a));
  if (Math.abs(top.d) < 5) return "Sua última sessão ficou dentro da sua média em quase tudo.";
  const [ph, plural] = phrase(top.m);
  return `Na última sessão, ${ph} ${plural ? "ficaram" : "ficou"} ${pctTxt(top.d)} ${top.d > 0 ? "acima" : "abaixo"} da sua média.`;
}

// How many radar axes the last session beat the average on, and the strongest one.
function insightRadar(rows) {
  if (rows.length < 2) return "";
  const ds = radarStats(rows).map(st => (st.last == null || !st.avg ? null : { m: st.m, d: (st.last / st.avg - 1) * 100 }))
    .filter(Boolean);
  if (ds.length < 3) return "";
  const above = ds.filter(x => x.d > 0).length;
  const best = ds.reduce((a, b) => (b.d > a.d ? b : a));
  const name = (best.m.short || best.m.label).toLowerCase();
  if (above === 0) return "A última sessão ficou abaixo da sua média em todas as métricas do radar.";
  return `A última sessão ficou acima da sua média em ${above} de ${ds.length} métricas; o destaque foi ${name} (+${pctTxt(best.d)}).`;
}

// Last 5 sessions vs the 5 before, for the metric picked in the chart.
function insightEvolution(rows) {
  const m = metric($("f-metric").value);
  if (!m) return "";
  const vs = rows.map(s => ({ s, v: val(s, m) })).filter(p => p.v != null);
  if (vs.length < 6) return vs.length ? `Ainda são poucas sessões para ver uma tendência de ${m.label.toLowerCase()}.` : "";
  const recent = vs.slice(-5), before = vs.slice(-10, -5);
  const a = mean(recent.map(p => p.v)), b = mean(before.map(p => p.v));
  const best = vs.reduce((x, y) => (y.v > x.v ? y : x));
  const recordNote = recent.includes(best) && best.v > 0 ? ` O recorde veio em ${shortDate(best.s.start_date)}.` : "";
  if (!b) return recordNote.trim();
  const d = (a / b - 1) * 100;
  const label = m.label.toLowerCase();
  if (Math.abs(d) < 3) return `Nas últimas 5 sessões, a média de ${label} ficou estável em relação às 5 anteriores.${recordNote}`;
  return `Nas últimas 5 sessões, a média de ${label} foi ${pctTxt(d)} ${d > 0 ? "maior" : "menor"} que nas 5 anteriores.${recordNote}`;
}

// Share of the distance covered at high speed or sprinting.
function insightZones(rows) {
  const fast = s => (Number(s.high_speed_distance) || 0) + (Number(s.sprint_distance) || 0);
  const list = rows.filter(s => Number(s.distance) > 0 && s.high_speed_distance != null);
  if (!list.length) return "";
  const share = s => fast(s) / Number(s.distance) * 100;
  const last = list[list.length - 1];
  const lastShare = share(last);
  if (list.length < 2) return `Na última sessão, ${pctTxt(lastShare)} da distância foi em alta velocidade ou sprint.`;
  const avgShare = mean(list.slice(0, -1).map(share));
  const diff = lastShare - avgShare;
  const tail = Math.abs(diff) < 1 ? ", igual à sua média" : `, contra ${pctTxt(avgShare)} na sua média`;
  return `Na última sessão, ${pctTxt(lastShare)} da distância foi em alta velocidade ou sprint${tail}.`;
}

// Records set in the last 5 sessions.
function insightRecords(rows) {
  if (rows.length < 2) return "";
  if (rows.length <= 5) return "Os recordes ganham sentido a partir de 6 sessões no período: amplie o filtro para comparar.";
  const recentIds = new Set(rows.slice(-5).map(s => s.id));
  const fresh = METRICS.filter(m => {
    const pts = rows.map(s => ({ s, v: val(s, m) })).filter(p => p.v != null && p.v > 0);
    if (pts.length < 2) return false;
    const best = pts.reduce((a, b) => (b.v > a.v ? b : a));
    return recentIds.has(best.s.id);
  });
  if (!fresh.length) return "Nenhum recorde novo nas últimas 5 sessões.";
  const names = fresh.slice(0, 3).map(m => (m.short || m.label).toLowerCase());
  const more = fresh.length > 3 ? ` e mais ${fresh.length - 3}` : "";
  return fresh.length === 1
    ? `Você bateu 1 recorde nas últimas 5 sessões: ${names[0]}.`
    : `Você bateu ${fresh.length} recordes nas últimas 5 sessões: ${more ? names.join(", ") + more : listTxt(names)}.`;
}

// Playing frequency in the last 30 days vs the 30 before.
function insightSessions(rows) {
  if (!rows.length) return "";
  const now = Date.now(), DAY = 864e5;
  const inRange = (a, b) => rows.filter(s => { const t = new Date(s.start_date).getTime(); return t >= now - a * DAY && t < now - b * DAY; }).length;
  const last30 = inRange(30, 0), prev30 = inRange(60, 30);
  if (!last30 && !prev30) {
    const days = Math.floor((now - new Date(rows[rows.length - 1].start_date).getTime()) / DAY);
    return `Sua última sessão registrada foi há ${days} dias.`;
  }
  const n = k => `${k} sess${k === 1 ? "ão" : "ões"}`;
  if (!prev30) return `Você jogou ${n(last30)} nos últimos 30 dias.`;
  if (last30 === prev30) return `Você jogou ${n(last30)} nos últimos 30 dias, o mesmo ritmo do mês anterior.`;
  return `Você jogou ${n(last30)} nos últimos 30 dias, ${last30 > prev30 ? "mais" : "menos"} que as ${prev30} do mês anterior.`;
}

// First half vs second half of one session, and where it peaked.
function insightBlocks(labels, totals, metricKey) {
  if (totals.length < 4 || !totals.some(v => v > 0)) return "";
  const half = Math.floor(totals.length / 2);
  const sum = xs => xs.reduce((a, b) => a + b, 0);
  const first = sum(totals.slice(0, half)), second = sum(totals.slice(totals.length - half));
  const peak = labels[totals.indexOf(Math.max(...totals))];
  const [what, plural] = { distance: ["a distância", false], balls: ["as bolas jogadas", true], sprints: ["os sprints", true] }[metricKey] || ["o volume", false];
  if (!first) return `O pico foi no bloco ${peak}.`;
  const d = (second / first - 1) * 100;
  if (Math.abs(d) < 5) return `${cap(what)} ${plural ? "ficaram estáveis" : "ficou estável"} nas duas metades da sessão; o pico foi no bloco ${peak}.`;
  const verb = d > 0 ? (plural ? "subiram" : "subiu") : (plural ? "caíram" : "caiu");
  return `Na segunda metade da sessão, ${what} ${verb} ${pctTxt(d)}; o pico foi no bloco ${peak}.`;
}

// Against the pros: how many metrics beat the reference, and the biggest gap.
function insightCompare(values) {
  const ds = values.filter(v => v.me != null && v.them > 0).map(v => ({ ...v, d: (v.me / v.them - 1) * 100 }));
  if (!ds.length) return "";
  const above = ds.filter(x => x.d > 0);
  const best = ds.reduce((a, b) => (b.d > a.d ? b : a));
  if (!above.length) {
    const close = ds.reduce((a, b) => (b.d > a.d ? b : a));
    return `Você ainda fica abaixo da referência em todas as métricas; o mais perto é ${close.m.label.toLowerCase()} (${nf(close.d, 0)}%).`;
  }
  return `Você supera a referência em ${above.length} de ${ds.length} métricas; o ponto forte é ${best.m.label.toLowerCase()} (+${pctTxt(best.d)}).`;
}

// ---------- Last session summary ----------

// Grouped by kind, like METRICS.
const LAST_METRICS = ["distance", "playing_time", "sprint_speed", "acceleration_count",
  "pass_count", "shot_count", "balls_played", "shot_speed", "footbar_load"];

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
      <div class="lbl">${m.short || m.label}</div>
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
let LAST_CARD = null;
// Inner frame: the card outline inset by ~7px (CSS px of the 260 x 370 card), also drawn by share.js.
const CARD_FRAME = "41.5,8 218.5,8 253,32.7 253,312.5 130,362 7,312.5 7,32.7";

// Card style follows the attributes: Bronze / Prata / Ouro by the overall rating, a
// specialist edition when one attribute reaches 90, and Lenda (holographic) from 85 overall.
const SPECIAL_MIN = 90, LEGEND_MIN = 85;
const TIERS = [{ min: 75, id: "ouro" }, { min: 65, id: "prata" }, { min: 0, id: "bronze" }];
const NEXT_TIER = { bronze: "Prata a partir de 65 de nota geral", prata: "Ouro a partir de 75 de nota geral",
  ouro: `Lenda a partir de ${LEGEND_MIN} de nota geral` };
// Vivid specialist cards: saturated background, white text, a texture (fx) and a light behind the photo.
const vivid = (name, bg, aura, accent, light, fx) => ({ name, border: [aura[0], "#ffffff", aura[1], "#ffffff", aura[2]], bg, aura,
  ink: "#ffffff", accent, glow: light, light, fx, foil: true, frame: "rgba(255,255,255,0.38)",
  muted: "rgba(255,255,255,0.74)", sep: "rgba(255,255,255,0.22)", chip: "rgba(255,255,255,0.12)",
  dim: "rgba(255,255,255,0.38)", shadow: "0 2px 12px rgba(0,0,0,0.6)" });
// Metal cards: light metallic background with dark text; the aura gives the specular sheen.
const metal = (name, border, bg, aura, ink, light, fx, glow, foil) => ({ name, border, bg, aura, ink, accent: ink, glow, light, fx, foil,
  frame: alpha(ink, 0.3), muted: alpha(ink, 0.72), sep: alpha(ink, 0.24), chip: "rgba(255,255,255,0.32)", dim: alpha(ink, 0.36),
  shadow: "0 1px 0 rgba(255,255,255,0.4)" });
const CARD_STYLES = {
  classic: { name: "Clássica", border: ["#ff6b2c"], bg: ["#2c2c2e", "#111112"], ink: "#ffffff", accent: "#ff6b2c", glow: "#ff6b2c",
    muted: "#98989f", sep: "#38383a", chip: "#2c2c2e", dim: "#48484a", shadow: "0 2px 10px rgba(0,0,0,0.9)" },
  bronze: metal("Bronze", ["#f3c49b", "#8c5a2b", "#f0c095", "#6e4320"], ["#e8b285", "#b5733f", "#7a4622"],
    ["rgba(255,236,214,0.85)", "rgba(110,52,18,0.55)", "rgba(255,190,140,0.6)"], "#2a160a", "#ffe0c2", "stripes", "#e8a872", false),
  prata: metal("Prata", ["#ffffff", "#8e8e93", "#ffffff", "#636366"], ["#f4f4f7", "#c7c7cf", "#8e8e98"],
    ["rgba(255,255,255,0.95)", "rgba(90,90,110,0.45)", "rgba(220,230,255,0.7)"], "#1c1c1e", "#ffffff", "stripes", "#d1d1d6", true),
  ouro: metal("Ouro", ["#fff3c4", "#c9a227", "#fff1b8", "#a67c00"], ["#fff0b3", "#e8c25a", "#b38a1f"],
    ["rgba(255,252,230,0.95)", "rgba(140,96,10,0.5)", "rgba(255,214,120,0.7)"], "#2b2006", "#fffbe6", "rays", "#f5d76e", true),
  lenda: { ...vivid("Lenda", ["#160b2e", "#0a0618"], ["#00e5c7", "#ff3bd4", "#ff9a3c"], "#ffe066", "#ffffff", "shards"),
    border: ["#ff6b2c", "#ffd60a", "#30d158", "#64d2ff", "#bf5af2", "#ff375f", "#ff6b2c"], glow: "#bf5af2", holo: true },
  PAS: vivid("Maestro", ["#081a3d", "#040b1f"], ["#1e90ff", "#00e5ff", "#7b5cff"], "#a8e4ff", "#7fd3ff", "rays"),
  FIN: vivid("Artilheiro", ["#2a0610", "#120207"], ["#ff2d55", "#ff8a00", "#ff4fd8"], "#ffd1da", "#ff9fb2", "shards"),
  PAR: vivid("Onipresente", ["#1b0638", "#0b0218"], ["#b84dff", "#ff4fd8", "#4d7cff"], "#f6c8ff", "#f0a6ff", "dots"),
  RIT: vivid("Motor", ["#04261a", "#02110b"], ["#2bff88", "#00d1c1", "#c6ff3d"], "#d2ffe6", "#9bffcc", "stripes"),
  VEL: vivid("Foguete", ["#2a0e02", "#120501"], ["#ff8a00", "#ffd60a", "#ff3b30"], "#fff2c2", "#ffe08a", "rays"),
};
CARD_STYLES.GOL = CARD_STYLES.FIN;

// The style for a rating + attributes, with the reason shown under the card.
function cardStyleFor(ovr, attrs) {
  if (typeof ovr !== "number") return { ...CARD_STYLES.classic, id: "classic", why: "" };
  if (ovr >= LEGEND_MIN) return { ...CARD_STYLES.lenda, id: "lenda", why: `Nota geral ${LEGEND_MIN} ou mais` };
  const top = attrs.filter(a => a.rating >= SPECIAL_MIN).sort((a, b) => b.rating - a.rating)[0];
  if (top) return { ...CARD_STYLES[top.code], id: top.code, why: `${top.code} ${top.rating}: atributo ${SPECIAL_MIN} ou mais` };
  const id = TIERS.find(t => ovr >= t.min).id;
  return { ...CARD_STYLES[id], id, why: NEXT_TIER[id] };
}

const borderCss = cs => (cs.border.length === 1 ? cs.border[0] : `linear-gradient(135deg, ${cs.border.join(", ")})`);

function applyCardStyle(el, cs) {
  const stops = cs.bg.map((c, i) => `${c} ${Math.round((i / (cs.bg.length - 1)) * 100)}%`).join(", ");
  const vars = { "--card-border": borderCss(cs), "--card-bg": `linear-gradient(${cs.id === "classic" ? 180 : 160}deg, ${stops})`,
    "--card-ink": cs.ink, "--card-accent": cs.accent, "--card-muted": cs.muted, "--card-sep": cs.sep,
    "--card-chip": cs.chip, "--card-dim": cs.dim, "--card-shadow": cs.shadow, "--card-light": cs.light || "transparent",
    "--card-frame": cs.frame || "transparent" };
  (cs.aura || ["transparent", "transparent", "transparent"]).forEach((c, i) => vars[`--aura${i + 1}`] = c);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  el.classList.toggle("holo", !!cs.holo);
  el.classList.toggle("foil", !!cs.foil);
  el.dataset.style = cs.id;
  el.dataset.fx = cs.fx || "none";
}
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
  // "Ativar estilo de rank" off: the original orange card.
  const style = $("f-rank").checked ? cardStyleFor(ovr, attrs) : { ...CARD_STYLES.classic, id: "classic", why: "" };
  LAST_CARD = { ovr, attrs, pos, name, initials, traits, sessions: recent.length, minutes, style };  // reused by share.js
  applyCardStyle($("fut-card"), style);
  $("fut-style").innerHTML = style.why ? `<b>Carta ${style.name}</b> · ${style.why}` : "";

  $("fut-card").innerHTML = `<div class="fut-inner">
    <div class="fut-fx" aria-hidden="true"><i class="fx-aura"></i><i class="fx-beams"></i><i class="fx-grain"></i>
      <svg class="fx-frame" viewBox="0 0 260 370" preserveAspectRatio="none"><polygon points="${CARD_FRAME}"/></svg></div>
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
    <div class="fut-attrs">${attrs.map(a => `<div class="fut-attr${a.rating == null ? " na" : ""}${a.rating >= SPECIAL_MIN ? " star" : ""}" title="${a.title}">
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
  banner.innerHTML = `<strong>Novo recorde</strong><span class="muted">Sessão de ${fmtDate(last.start_date)}</span>` +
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
    <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3" fill="${to}"/></svg>`;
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
    { label: "Sessões", value: nf(rows.length, 0), sub: `${recent30} nos últimos 30 dias`, icon: "calendar", cat: "none" },
    { label: "Distância total", value: withUnit(nf(sum("distance") / 1000, 1), "km"), icon: "route", cat: "distance",
      trend: trend(per("distance")), spark: series("distance", v => v / 1000) },
    { label: "Tempo de jogo", value: withUnit(nf(sum("playing_time") / 3600, 1), "h"), icon: "clock", cat: "distance",
      trend: trend(per("playing_time")), spark: series("playing_time") },
    { label: "Gols", value: nf(sum("goals_scored"), 0), sub: `${nf(sum("assists_delivered"), 0)} assistências`, icon: "ball", cat: "goal",
      spark: series("goals_scored") },
  ];
  $("tiles").innerHTML = tiles.map((t, i) => `
    <div class="tile cat-${t.cat}">
      <div class="head"><span aria-hidden="true">${ICONS[t.icon]}</span>${t.label}</div>
      <div class="value">${t.value.replace(/ (km|h)$/, ' <span class="u">$1</span>')}</div>
      ${t.sub ? `<div class="sub">${t.sub}</div>` : ""}${t.trend || ""}
      ${t.spark ? sparkline(t.spark, [CAT[t.cat], CAT[t.cat]], `spark-${i}`) : ""}
    </div>`).join("");
}

const radarMetric = ax => {
  const m = { ...metric(ax.key), ...ax };
  return ax.per40 ? { ...m, label: `${m.label} a cada 40 min` } : m;
};
// A session's value on a radar axis (per 40 min of play for volume metrics).
function radarVal(s, m) {
  const v = val(s, m);
  if (v == null || !m.per40) return v;
  const minutes = Number(s.playing_time) / 60;
  return minutes > 0 ? (v / minutes) * 40 : null;
}

// Per radar axis: the sorted values of the sessions, best, overall average, last-5 average
// and last session (also used by share.js).
function radarStats(rows) {
  const axes = RADAR_AXES.map(radarMetric);
  const withData = axes.filter(m => rows.some(s => (radarVal(s, m) || 0) > 0));
  const ms = withData.length >= 3 ? withData : axes;
  const last5 = rows.slice(-5);
  const lastRow = rows[rows.length - 1];
  return ms.map(m => {
    const values = rows.map(s => radarVal(s, m)).filter(v => v != null).sort((a, b) => a - b);
    const avgOf = list => mean(list.map(s => radarVal(s, m)).filter(v => v != null));
    return { m, values, best: values.length ? values[values.length - 1] : null,
      avg: avgOf(rows), avg5: avgOf(last5), last: lastRow ? radarVal(lastRow, m) : null };
  });
}
// Where a value sits among the player's own sessions: 0 = the worst, 100 = the best,
// interpolated between neighbours so averages land between sessions.
function radarPct(v, st) {
  const xs = st.values, n = xs.length;
  if (v == null || !n) return null;
  if (n === 1 || xs[0] === xs[n - 1]) return 50;
  if (v <= xs[0]) return 0;
  if (v >= xs[n - 1]) return 100;
  let i = 0;
  while (xs[i + 1] <= v) i++;
  return ((i + (v - xs[i]) / (xs[i + 1] - xs[i])) / (n - 1)) * 100;
}
// Radius (0..100) for a position: the worst session sits on an inner ring, not on the centre.
const RADAR_CORE = 15;
const radarR = p => (p == null ? 0 : RADAR_CORE + ((100 - RADAR_CORE) * p) / 100);

function renderRadar(rows) {
  const stats = radarStats(rows);
  const ms = stats.map(st => st.m);

  const series = [
    // Chart.js draws lower `order` on top: average at the back, last session in front.
    { label: "Média", field: "avg", g: G.avg, a: 0.12, order: 3 },
    { label: "Últimas 5", field: "avg5", g: G.g2, a: 0.12, order: 2 },
    { label: "Última sessão", field: "last", g: G.g1, a: 0.22, order: 1 },
  ];
  const data = {
    labels: ms.map(m => (m.short || m.label).toUpperCase()),
    datasets: series.map(sr => ({
      label: sr.label,
      data: stats.map(st => radarR(radarPct(st[sr.field], st))),
      raw: stats.map(st => st[sr.field]),
      order: sr.order,
      backgroundColor: gradient(sr.g, sr.a),
      borderColor: gradient(sr.g, 1),
      borderWidth: 2,
      pointRadius: 3,
      pointHoverRadius: 6,
      pointBackgroundColor: sr.g[0],
      pointBorderColor: "#1c1c1e",
      pointBorderWidth: 2,
      fill: true,
    })),
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: chartAnim("radar"),
    plugins: {
      legend: { display: false },
      tooltip: {
        ...TOOLTIP,
        callbacks: {
          title: items => stats[items[0].dataIndex].m.label,
          label: c => {
            const st = stats[c.dataIndex];
            const raw = c.dataset.raw[c.dataIndex];
            const txt = `${c.dataset.label}: ${withUnit(nf(raw, st.m.dec), st.m.unit)}`;
            if (c.dataset.label !== "Última sessão" || raw == null || st.values.length < 2) return txt;
            return `${txt} (acima de ${st.values.filter(v => v < raw).length} de ${st.values.length - 1} outras sessões)`;
          },
          footer: items => {
            const st = stats[items[0].dataIndex];
            const fmt = v => withUnit(nf(v, st.m.dec), st.m.unit);
            return st.values.length > 1 ? `Pior: ${fmt(st.values[0])} · Melhor: ${fmt(st.best)}` : "";
          },
          labelColor: c => ({ borderColor: series[c.datasetIndex].g[0], backgroundColor: series[c.datasetIndex].g[0] }),
        },
      },
    },
    scales: {
      r: {
        min: 0, max: 100,
        ticks: { display: false },
        // Rings: worst session, typical session (middle), best session.
        afterBuildTicks: axis => { axis.ticks = [0, 50, 100].map(p => ({ value: radarR(p) })); },
        grid: { color: ctx => (ctx.tick && ctx.tick.value === 100 ? "#48484a" : GRID), lineWidth: ctx => (ctx.tick && ctx.tick.value === 100 ? 2 : 1) },
        angleLines: { color: GRID, lineWidth: 1 },
        pointLabels: { color: TICK, font: { size: 11, weight: "600" }, padding: 10 },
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

// Y range fitted to the values with ~10% headroom, snapped to a round step
// (1, 2 or 5 x 10^n) so ticks read 50, 55, 60... Never below zero.
function fitRange(values) {
  if (!values.length) return { min: 0 };
  const lo = Math.min(...values), hi = Math.max(...values);
  const span = hi - lo || Math.abs(hi) * 0.2 || 1;
  const raw = (span * 1.2) / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(k => k * mag).find(x => x >= raw);
  const min = Math.max(0, Math.floor((lo - span * 0.1) / step) * step);
  const max = Math.ceil((hi + span * 0.1) / step) * step;
  return { min, max, step };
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
        fill: false,
        pointRadius: 4, pointHoverRadius: 6,
        pointBackgroundColor: G.g1[0], pointBorderColor: "#1c1c1e", pointBorderWidth: 2,
        tension: 0.25,
      },
      {
        label: "Média móvel (5 sessões)", data: rolling(values, 5),
        borderColor: G.avg[0], borderWidth: 2.5,
        pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: G.avg[0],
        tension: 0.35, fill: false,
      },
      {
        label: "Média geral", data: values.map(() => mean(values)),
        borderColor: "#98989f", borderWidth: 1.5, borderDash: [6, 5],
        pointRadius: 0, pointHoverRadius: 0, fill: false,
      },
    ],
  };
  const recordIdx = values.length && Math.max(...values) > 0 ? values.indexOf(Math.max(...values)) : -1;
  const yRange = fitRange(values);
  const trophy = {
    id: "trophy",
    afterDatasetsDraw(chart) {
      if (recordIdx < 0) return;
      const pt = chart.getDatasetMeta(0).data[recordIdx];
      if (!pt) return;
      const { ctx } = chart;
      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 8, 0, Math.PI * 2);
      ctx.strokeStyle = CAT.goal; ctx.lineWidth = 2; ctx.stroke();
      ctx.font = '700 11px -apple-system, BlinkMacSystemFont, Inter, system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.fillStyle = CAT.goal;
      ctx.fillText("Recorde", pt.x, pt.y - 14);
      ctx.restore();
    },
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: chartAnim("line"),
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
            const color = [G.g1[0], G.avg[0], "#ebebf5"][c.datasetIndex];
            return { borderColor: color, backgroundColor: color };
          },
        },
      },
    },
    layout: { padding: { top: 18 } },
    scales: {
      x: {
        ticks: { color: TICK, maxRotation: 0, autoSkip: true, maxTicksLimit: 6, font: { size: 11 } },
        grid: { display: false }, border: { color: "#48484a" },
      },
      // Fitted to the data, not to zero: session-to-session changes fill the chart height.
      y: {
        min: yRange.min, max: yRange.max,
        ticks: { color: TICK, font: { size: 11 }, stepSize: yRange.step },
        grid: { color: GRID }, border: { display: false },
        title: { display: !!m.unit, text: m.unit, color: TICK },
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

// ---------- Load and recovery ----------
// Uses every session of the player (filters don't apply: load is about the calendar).
// Acute load = Footbar load of the last 7 days; chronic = average weekly load of the
// 4 weeks before. Their ratio (ACWR) is the usual team-sport guide: 0.8-1.3 is the
// zone the body is used to, above 1.5 is a jump in load linked to injury risk.
const DAY = 864e5;
const LOAD_STATUS = {
  wait:   { color: "#98989f", icon: "⏳", title: "Acumulando dados" },
  low:    { color: "#64d2ff", icon: "🔋", title: "Descansado" },
  good:   { color: "#30d158", icon: "✅", title: "Pode treinar" },
  watch:  { color: "#ff9f0a", icon: "⚠️", title: "Atenção" },
  rest:   { color: "#ff375f", icon: "🛑", title: "Descanse" },
};
const loadOf = s => Number(s.footbar_load) || 0;

function renderLoad() {
  const sessions = ALL.filter(s => s.footbar_load != null);
  const card = $("load-card");
  card.hidden = !sessions.length;
  if (!sessions.length) return;

  // Demo data is old: measure "today" from its last session so the page shows something.
  const demo = new URLSearchParams(location.search).has("demo");
  const lastTime = new Date(sessions[sessions.length - 1].start_date).getTime();
  const now = demo ? lastTime + DAY : Date.now();
  const sumIn = (from, to) => sessions.filter(s => {
    const t = new Date(s.start_date).getTime();
    return t >= from && t < to;
  }).reduce((a, s) => a + loadOf(s), 0);

  const acute = sumIn(now - 7 * DAY, now + 1);
  const prevWeeks = [1, 2, 3, 4].map(k => sumIn(now - (k + 1) * 7 * DAY, now - k * 7 * DAY));
  const chronic = mean(prevWeeks);
  const historyDays = (now - new Date(sessions[0].start_date).getTime()) / DAY;
  const weeksOfData = Math.min(5, Math.floor(historyDays / 7));
  const ready = historyDays >= 35 && chronic > 0;  // this week + 4 earlier weeks
  const acwr = ready ? acute / chronic : null;
  const daysSince = Math.max(0, Math.floor((now - lastTime) / DAY));

  // Monotony (Foster): mean / standard deviation of the daily load over the last 7 days.
  const daily = [...Array(7)].map((_, i) => sumIn(now - (i + 1) * DAY, now - i * DAY));
  const dMean = mean(daily);
  const dSd = Math.sqrt(mean(daily.map(v => (v - dMean) ** 2)));
  const monotony = dSd > 0 ? dMean / dSd : null;

  let key, advice;
  if (!ready) {
    key = "wait";
    advice = `São precisas 5 semanas de jogos para comparar a semana atual com as 4 anteriores (${Math.max(1, weeksOfData)} de 5).`;
  } else if (acwr > 1.5) {
    key = "rest"; advice = "A carga desta semana passou muito da que você está acostumado. Pegue leve ou descanse.";
  } else if (acwr > 1.3) {
    key = "watch"; advice = "Carga acima do habitual. Dá para jogar, mas evite outra sessão pesada em seguida.";
  } else if (acwr >= 0.8) {
    key = "good"; advice = "Carga dentro do que o seu corpo já está acostumado.";
  } else {
    key = "low"; advice = "Você está treinando menos que o habitual. Dá para aumentar o volume aos poucos.";
  }
  const st = LOAD_STATUS[key];
  $("load-status").innerHTML = `<div class="ls-light" style="--c:${st.color}"><span>${st.icon}</span></div>
    <div><div class="ls-state" style="color:${st.color}">${st.title}</div><div class="ls-advice">${advice}</div></div>`;

  const stat = (label, value, title) => `<div class="ld-stat" title="${title}"><div class="lbl">${label}</div><div class="v">${value}</div></div>`;
  $("load-stats").innerHTML = [
    stat("Carga 7 dias", nf(acute, 0), "Soma da Carga Footbar dos últimos 7 dias"),
    stat("Média semanal", ready ? nf(chronic, 0) : "—", "Média da carga semanal das 4 semanas anteriores"),
    stat("Aguda / crônica", acwr == null ? "—" : nf(acwr, 2), "Ideal entre 0,8 e 1,3; acima de 1,5, risco maior"),
    stat("Dias sem jogar", nf(daysSince, 0), "Dias desde a última sessão"),
    stat("Monotonia", monotony == null || !ready ? "—" : nf(monotony, 1), "Carga diária média ÷ variação. Acima de 2: semana pesada e sem dias leves"),
  ].join("");

  // Fatigue signals from the last 3 sessions vs the earlier ones.
  const signals = [];
  const recent = sessions.slice(-3), earlier = sessions.slice(0, -3);
  if (earlier.length >= 3) {
    const pct = (key, f = v => v) => {
      const a = mean(recent.map(s => Number(s[key])).filter(Number.isFinite).map(f));
      const b = mean(earlier.map(s => Number(s[key])).filter(Number.isFinite).map(f));
      return a && b ? (a / b - 1) * 100 : null;
    };
    const sp = pct("sprint_speed"), sh = pct("shot_speed");
    if (sp != null && sp <= -5) signals.push(`Velocidade máxima de sprint ${nf(-sp, 0)}% abaixo da sua média nas últimas 3 sessões`);
    if (sh != null && sh <= -5) signals.push(`Chute ${nf(-sh, 0)}% mais fraco que a sua média nas últimas 3 sessões`);
    const rel = s => (s.rpe != null && loadOf(s) > 0 ? s.rpe / (loadOf(s) / 100) : null);
    const ra = mean(recent.map(rel).filter(v => v != null)), rb = mean(earlier.map(rel).filter(v => v != null));
    if (ra && rb && ra / rb >= 1.2) signals.push("Os jogos recentes pareceram mais pesados (RPE) do que a carga indica: sinal de cansaço acumulado");
  }
  if (ready && monotony != null && monotony > 2 && acute > chronic) signals.push("Semana pesada e sem dias leves (monotonia alta)");
  $("load-signals").innerHTML = signals.map(t => `<li>⚠️ ${t}</li>`).join("");

  renderLoadWeeks(sumIn, now, new Date(sessions[0].start_date).getTime());
  renderLoadRpe(sessions);
}

function renderLoadWeeks(sumIn, now, firstTime) {
  const weeks = [...Array(8)].map((_, i) => 7 - i);  // 7 weeks ago .. this week
  const totals = weeks.map(k => sumIn(now - (k + 1) * 7 * DAY, now - k * 7 * DAY + (k === 0 ? 1 : 0)));
  // reference = average of the 4 weeks before, drawn only when those weeks are all after the first session
  const refs = weeks.map((k, i) => (i >= 4 && now - (k + 4) * 7 * DAY > firstTime ? mean(totals.slice(i - 4, i)) : null));
  const labels = weeks.map(k => (k === 0 ? "Esta semana" : new Date(now - (k + 1) * 7 * DAY + DAY)
    .toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })));
  const data = {
    labels,
    datasets: [
      { type: "bar", label: "Carga da semana", data: totals, order: 2,
        backgroundColor: totals.map((_, i) => (i === totals.length - 1 ? G.g3[0] : "#48484a")),
        borderRadius: 4, maxBarThickness: 28, borderSkipped: "bottom" },
      { type: "line", label: "Média das 4 semanas anteriores", data: refs, order: 1,
        borderColor: "#98989f", borderWidth: 1.5, borderDash: [6, 5],
        pointRadius: 0, pointHoverRadius: 3, spanGaps: false },
    ],
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: chartAnim("bar"),
    interaction: { mode: "index", intersect: false },
    plugins: { legend: { display: false }, tooltip: { ...TOOLTIP, callbacks: {
      label: c => `${c.dataset.label}: ${c.parsed.y == null ? "—" : nf(c.parsed.y, 0)}`,
    } } },
    scales: { x: { ...AXIS_X, stacked: false }, y: { ...axisY(""), stacked: false, title: { display: true, text: "carga", color: TICK } } },
  };
  if (charts.loadWeeks) charts.loadWeeks.destroy();
  charts.loadWeeks = new Chart($("load-weeks"), { data, options });
}

// RPE per 100 load points: rising means games feel heavier than they physically were.
function renderLoadRpe(sessions) {
  const pts = sessions.filter(s => s.rpe != null && loadOf(s) > 0).map(s => ({ s, v: s.rpe / (loadOf(s) / 100) }));
  $("rpe-wrap").hidden = pts.length < 3;
  if (pts.length < 3) { if (charts.loadRpe) { charts.loadRpe.destroy(); charts.loadRpe = null; } return; }
  const avg = mean(pts.map(p => p.v));
  const data = {
    labels: pts.map(p => shortDate(p.s.start_date)),
    datasets: [
      { label: "RPE por 100 de carga", data: pts.map(p => p.v), borderColor: G.g3[0], borderWidth: 2,
        pointRadius: 3, pointBackgroundColor: G.g3[0], pointBorderColor: "#1c1c1e", pointBorderWidth: 2, tension: 0.25 },
      { label: "Sua média", data: pts.map(() => avg), borderColor: "#98989f", borderWidth: 1.5,
        borderDash: [6, 5], pointRadius: 0, pointHoverRadius: 0 },
    ],
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: chartAnim("line"),
    interaction: { mode: "index", intersect: false },
    plugins: { legend: { display: false }, tooltip: { ...TOOLTIP, callbacks: {
      title: items => `${fmtDate(pts[items[0].dataIndex].s.start_date)} · RPE ${pts[items[0].dataIndex].s.rpe}, carga ${nf(loadOf(pts[items[0].dataIndex].s), 0)}`,
      label: c => `${c.dataset.label}: ${nf(c.parsed.y, 2)}`,
    } } },
    scales: { x: { ...AXIS_X, stacked: false }, y: { ...axisY(""), stacked: false, beginAtZero: true, ticks: { color: TICK, font: { size: 11 } } } },
  };
  if (charts.loadRpe) charts.loadRpe.destroy();
  charts.loadRpe = new Chart($("load-rpe"), { type: "line", data, options });
}

// (4) Distance per speed zone, stacked, last 15 sessions.
const ZONES = [
  { key: "walk_speed_distance", label: "Caminhada", color: "#48484a" },
  { key: "low_speed_distance", label: "Baixa", color: "#7a3d22" },
  { key: "med_speed_distance", label: "Média", color: "#b85226" },
  { key: "high_speed_distance", label: "Alta", color: "#ff6b2c" },
  { key: "sprint_distance", label: "Sprint", color: "#ffd60a" },
];

const BAR_STYLE = { borderColor: "#1c1c1e", borderWidth: { top: 2 }, borderSkipped: false, borderRadius: 3, maxBarThickness: 24 };
const AXIS_X = { stacked: true, ticks: { color: TICK, maxRotation: 0, autoSkip: true, maxTicksLimit: 6, font: { size: 11 } },
  grid: { display: false }, border: { color: "#48484a" } };
const axisY = unit => ({ stacked: true, beginAtZero: true, ticks: { color: TICK, font: { size: 11 }, precision: 0 },
  grid: { color: GRID }, border: { display: false },
  title: { display: !!unit, text: unit, color: TICK } });

function renderZones(rows) {
  const list = rows.filter(s => ZONES.some(z => s[z.key] != null)).slice(-15);
  $("zones-legend").innerHTML = ZONES.map(z => `<li><span class="dot" style="background:${z.color}"></span>${z.label}</li>`).join("");
  const km = s => (Number(s.distance) || 0) / 1000;
  const data = {
    labels: list.map(s => shortDate(s.start_date)),
    datasets: ZONES.map(z => ({ label: z.label, data: list.map(s => (Number(s[z.key]) || 0) / 1000), backgroundColor: z.color, ...BAR_STYLE })),
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: chartAnim("bar"),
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
    scales: { x: AXIS_X, y: { ...axisY("km"), ticks: { color: TICK, font: { size: 11 } } } },
  };
  if (charts.zones) charts.zones.destroy();
  charts.zones = new Chart($("zones"), { type: "bar", data, options });
}

// (5) One session split into 5-minute blocks.
const BLOCK_METRICS = {
  distance: { field: "distance_5min", unit: "m", parts: [
    { key: "low", label: "Baixa intensidade", color: "#7a3d22" },
    { key: "normal", label: "Média intensidade", color: "#b85226" },
    { key: "high", label: "Alta intensidade", color: "#ff6b2c" },
  ] },
  balls: { field: "balls_played_5min", unit: "", parts: [{ key: "balls_played", label: "Bolas jogadas", color: "#64d2ff" }] },
  sprints: { field: "sprints_count_5min", unit: "", parts: [{ key: "sprints_count", label: "Sprints", color: "#ffd60a" }] },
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
  setInsight("ins-blocks", insightBlocks(labels, totals, $("b-metric").value));

  const data = {
    labels,
    datasets: cfg.parts.map(p => ({ label: p.label, data: blocks.map(b => Number(b[p.key]) || 0), backgroundColor: p.color, ...BAR_STYLE })),
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: chartAnim("bar"),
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
    setInsight("ins-compare", "");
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
  setInsight("ins-compare", insightCompare(values));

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
        backgroundColor: alpha(G.g1[0], 0.22), borderColor: G.g1[0], borderWidth: 2,
        pointRadius: 4, pointHoverRadius: 6, pointBackgroundColor: G.g1[0],
        pointBorderColor: "#1c1c1e", pointBorderWidth: 2 },
      { label: "Referência", data: values.map(() => 100), order: 2, fill: true,
        backgroundColor: alpha(G.avg[0], 0.1), borderColor: G.avg[0], borderWidth: 2,
        pointRadius: 3, pointHoverRadius: 5, pointBackgroundColor: G.avg[0],
        pointBorderColor: "#1c1c1e", pointBorderWidth: 2 },
    ],
  };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: chartAnim("radar"),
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
            const color = c.datasetIndex === 0 ? G.g1[0] : G.avg[0];
            return { borderColor: color, backgroundColor: color };
          },
        },
      },
    },
    scales: {
      r: {
        min: 0, max: top,
        ticks: { stepSize: 25, display: false },
        grid: { color: ctx => (ctx.tick && ctx.tick.value === 100 ? "#48484a" : GRID), lineWidth: ctx => (ctx.tick && ctx.tick.value === 100 ? 2 : 1) },
        angleLines: { color: GRID },
        pointLabels: { color: TICK, font: { size: 11, weight: "600" }, padding: 8 },
      },
    },
  };
  if (charts.cmp) charts.cmp.destroy();
  charts.cmp = new Chart($("c-radar"), { type: "radar", data, options });
}

load().catch(err => {
  $("updated").textContent = "Erro ao carregar os dados: " + err.message;
});
