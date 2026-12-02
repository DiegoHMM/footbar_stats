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
    // No saved choice: start from the position of the player's latest Footbar session.
    const code = String((ALL[ALL.length - 1] || {}).position || "").toLowerCase();
    if (FOOTBAR_POS[code]) { $("c-pos").value = FOOTBAR_POS[code]; fillPlayerOptions(); }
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
  renderTiles(rows);
  renderRadar(rows);
  renderEvolution(rows);
  renderTable(rows);
  renderSessions(rows);
  renderCompare(rows);
}

function renderTiles(rows) {
  const sum = key => rows.reduce((a, s) => a + (Number(s[key]) || 0), 0);
  const tiles = [
    { label: "Sessões", value: nf(rows.length, 0), icon: "calendar", g: "g1" },
    { label: "Distância total", value: withUnit(nf(sum("distance") / 1000, 1), "km"), icon: "route", g: "g2" },
    { label: "Tempo de jogo", value: withUnit(nf(sum("playing_time") / 3600, 1), "h"), icon: "clock", g: "g3" },
    { label: "Gols", value: nf(sum("goals_scored"), 0), sub: `${nf(sum("assists_delivered"), 0)} assistências`, icon: "ball", g: "g1" },
  ];
  $("tiles").innerHTML = tiles.map(t => `
    <div class="tile">
      <div class="badge ${t.g}" aria-hidden="true">${ICONS[t.icon]}</div>
      <div><div class="label">${t.label}</div><div class="value">${t.value}</div>
      ${t.sub ? `<div class="sub">${t.sub}</div>` : ""}</div>
    </div>`).join("");
}

function renderRadar(rows) {
  const ms = RADAR_KEYS.map(metric);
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
    ],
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
            const color = c.datasetIndex === 0 ? G.g1[0] : G.g2[0];
            return { borderColor: color, backgroundColor: color };
          },
        },
      },
    },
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
  charts.evo = new Chart($("evo"), { type: "line", data, options });
}

function renderTable(rows) {
  const last5 = rows.slice(-5);
  $("avg-body").innerHTML = METRICS.map(m => {
    const pts = rows.map(s => ({ s, v: val(s, m) })).filter(p => p.v != null);
    if (!pts.length) return "";
    const best = pts.reduce((a, b) => (b.v > a.v ? b : a));
    const avg5 = mean(last5.map(s => val(s, m)).filter(v => v != null));
    return `<tr><td>${m.label}</td>
      <td class="num">${withUnit(nf(mean(pts.map(p => p.v)), m.dec), m.unit)}</td>
      <td class="num">${withUnit(nf(avg5, m.dec), m.unit)}</td>
      <td class="num"><span class="record">${withUnit(nf(best.v, m.dec), m.unit)}</span></td>
      <td>${fmtDate(best.s.start_date)}</td></tr>`;
  }).join("");
}

function renderSessions(rows) {
  const cell = (s, key) => {
    const m = metric(key);
    return `<td class="num">${withUnit(nf(val(s, m), m.dec), m.unit)}</td>`;
  };
  $("sessions-body").innerHTML = rows.slice().reverse().slice(0, 30).map(s => `
    <tr><td>${fmtDate(s.start_date)}${s.deprecated_stats ? " *" : ""}</td>
    <td>${typeLabel(s.match_type)}</td><td>${POSITIONS[s.position] || s.position || "—"}</td>
    ${cell(s, "playing_time")}${cell(s, "distance")}${cell(s, "pass_count")}${cell(s, "shot_count")}
    ${cell(s, "shot_speed")}${cell(s, "sprint_speed")}</tr>`).join("");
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

  $("c-bars").innerHTML = values.map(({ m, me, them }) => {
    const max = Math.max(me || 0, them) || 1;
    const delta = me == null || !them ? "" : `${me >= them ? "+" : ""}${nf((me / them - 1) * 100, 0)}% vs referência`;
    return `<div class="cmp-row">
      <div class="cmp-label">${m.label}<span class="delta">${delta}</span></div>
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
