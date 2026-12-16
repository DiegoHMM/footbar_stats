// Instagram stories: draws a 1080x1920 PNG on a canvas and hands it to the system share
// sheet (Instagram shows up there on phones), or downloads it. Three templates: one
// session, the player card, and averages with the radar.
// Uses the globals of app.js (filtered, METRICS, val, nf, LAST_CARD, radarStats, ...).
(function () {
  const W = 1080, H = 1920, X = 72, CW = W - 2 * X;
  const FONT = 'Inter, -apple-system, "SF Pro Text", system-ui, sans-serif';
  const C = { bg: "#000000", card: "#1c1c1e", raised: "#2c2c2e", sep: "#38383a", ink: "#ffffff", dim: "#48484a",
    soft: "#c7c7cc", gray: "#98989f", orange: "#ff6b2c", blue: "#64d2ff", green: "#30d158", amber: "#ff9f0a" };
  const GRID_KEYS = ["playing_time", "sprint_speed", "shot_speed", "pass_count", "shot_count", "acceleration_count"];
  const ATTR_NAMES = { PAS: "Passes", FIN: "Finalizações", PAR: "Participação", GOL: "Gols", RIT: "Ritmo", VEL: "Velocidade" };

  let rows = [];
  let mode = "session";
  let blob = null;      // pre-rendered so share() runs inside the click (user activation)
  let renderId = 0;

  const font = (size, weight = 700) => `${weight} ${size}px ${FONT}`;

  function text(ctx, str, x, y, { size = 32, weight = 700, color = C.ink, align = "left", max, spacing = 0 } = {}) {
    ctx.font = font(size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    if ("letterSpacing" in ctx) ctx.letterSpacing = `${spacing}px`;
    let s = String(str);
    if (max) while (s.length > 1 && ctx.measureText(s).width > max) s = s.slice(0, -2) + "…";
    ctx.fillText(s, x, y);
    const w = ctx.measureText(s).width;
    if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
    return w;
  }

  function box(ctx, x, y, w, h, r, fill) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function pill(ctx, label, x, y, { bg = C.green, color = "#000", size = 24, align = "left", weight = 700 } = {}) {
    ctx.font = font(size, weight);
    const w = ctx.measureText(label).width + size * 1.1, h = size * 1.6;
    const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    box(ctx, left, y - h * 0.72, w, h, h / 2, bg);
    text(ctx, label, left + w / 2, y, { size, color, align: "center", weight });
    return w;
  }

  const loadImage = async src => { const img = new Image(); img.src = src; await img.decode(); return img; };

  async function loadPhoto() {
    if (!PLAYER_PHOTO) return null;
    try {
      const res = await cutoutPhoto(PLAYER_PHOTO);
      return { img: await loadImage(res.src), cut: res.cut };
    } catch { return null; }
  }

  async function loadFlag() {
    const src = PLAYER_PROFILE.flag ||
      "data:image/svg+xml," + encodeURIComponent(FLAG_BR.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="140" '));
    try { return await loadImage(src); } catch { return null; }
  }

  // Photo in a circle, anchored at the bottom (used by the session and averages templates).
  function avatar(ctx, photo, initials, cx, cy, r) {
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = C.raised; ctx.fill(); ctx.clip();
    if (photo) {
      const img = photo.img;
      const scale = Math.max((2 * r) / img.naturalWidth, (2 * r) / img.naturalHeight) * 1.1;
      const iw = img.naturalWidth * scale, ih = img.naturalHeight * scale;
      ctx.drawImage(img, cx - iw / 2, cy + r - ih, iw, ih);
    } else {
      text(ctx, initials, cx, cy + r * 0.27, { size: r * 0.78, align: "center" });
    }
    ctx.restore();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.lineWidth = 4; ctx.strokeStyle = C.orange; ctx.stroke();
  }

  const card = () => LAST_CARD || { ovr: "—", attrs: [], pos: "", name: PLAYER_NAME || "Você", initials: "", traits: [], sessions: 0, minutes: 0 };

  function background(ctx, tint = "#ff6b2c") {
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);
    const glow = (cx, cy, r, color) => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    };
    glow(W * 0.9, 80, 900, alpha(tint, 0.3));
    glow(0, H - 200, 800, "rgba(100,210,255,0.10)");
  }

  const footer = (ctx, y) => text(ctx, "Stats powered by Footbar", W / 2, y, { size: 28, weight: 600, color: C.gray, align: "center" });

  // Filters in plain words, e.g. "Últimos 90 dias · Society".
  function filterLabel() {
    const opt = id => $(id).options[$(id).selectedIndex].text;
    return [$("f-period").value === "all" ? "Todas as sessões" : opt("f-period"),
      $("f-type").value === "all" ? null : opt("f-type")].filter(Boolean).join(" · ");
  }

  // ---------- Template 1: one session ----------

  // Value vs the average of the earlier sessions in the filter, and whether it is a record.
  function compare(s, m, prev) {
    const v = val(s, m);
    const before = prev.map(x => val(x, m)).filter(x => x != null);
    const avg = mean(before);
    return {
      v,
      d: v != null && avg ? (v / avg - 1) * 100 : null,
      // with only a couple of earlier sessions almost anything is a record: wait for 3 (like insightLast)
      record: v != null && v > 0 && before.length >= 3 && v > Math.max(...before),
    };
  }

  function deltaLine(ctx, c, x, y, size = 28) {
    if (c.record) return pill(ctx, "Recorde", x, y, { size: size - 4 });
    if (c.d == null) return 0;
    const flat = Math.abs(c.d) < 3;
    const arrow = flat ? "→" : c.d > 0 ? "▲" : "▼";
    const color = flat ? C.gray : c.d > 0 ? C.green : C.amber;
    return text(ctx, `${arrow} ${c.d > 0 ? "+" : ""}${nf(c.d, 0)}% vs média`, x, y, { size, weight: 600, color });
  }

  function drawSession(ctx, s, photo) {
    const prev = rows.slice(0, rows.indexOf(s));
    const when = new Date(s.start_date);
    text(ctx, "MINHA SESSÃO", X, 248, { size: 30, color: C.orange, spacing: 5 });
    text(ctx, s.title || typeLabel(s.match_type), X, 340, { size: 84, max: CW });
    const meta = [
      when.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }),
      typeLabel(s.match_type),
      POSITIONS[s.position] || s.position,
    ].filter(Boolean).join(" · ");
    text(ctx, meta, X, 396, { size: 34, weight: 500, color: C.gray, max: CW });

    // Hero: distance + score / goals
    const heroY = 440, heroH = 270;
    box(ctx, X, heroY, CW, heroH, 44, C.card);
    const dist = compare(s, metric("distance"), prev);
    text(ctx, "Distância", X + 44, heroY + 70, { size: 32, weight: 600, color: C.soft });
    const dw = text(ctx, nf(dist.v, 2), X + 40, heroY + 200, { size: 150, color: C.orange });
    text(ctx, "km", X + 52 + dw, heroY + 200, { size: 52, weight: 600, color: C.gray });
    deltaLine(ctx, dist, X + 44, heroY + 246);

    const hasScore = s.own_score != null && s.opponent_score != null && (s.own_score > 0 || s.opponent_score > 0);
    const ga = [s.goals_scored ? `${s.goals_scored} gol${s.goals_scored > 1 ? "s" : ""}` : null,
      s.assists_delivered ? `${s.assists_delivered} assist.` : null].filter(Boolean).join(" · ");
    const rx = X + CW - 44;
    if (hasScore) {
      text(ctx, "Placar", rx, heroY + 70, { size: 32, weight: 600, color: C.soft, align: "right" });
      text(ctx, `${s.own_score} × ${s.opponent_score}`, rx, heroY + 170, { size: 96, align: "right" });
      if (ga) text(ctx, ga, rx, heroY + 230, { size: 34, weight: 600, color: C.green, align: "right" });
    } else if (s.goals_scored) {
      text(ctx, "Gols", rx, heroY + 70, { size: 32, weight: 600, color: C.soft, align: "right" });
      text(ctx, String(s.goals_scored), rx, heroY + 190, { size: 130, color: C.green, align: "right" });
      if (s.assists_delivered) text(ctx, `${s.assists_delivered} assist.`, rx, heroY + 240, { size: 32, weight: 600, color: C.gray, align: "right" });
    } else if (s.rpe != null) {
      text(ctx, "Esforço", rx, heroY + 70, { size: 32, weight: 600, color: C.soft, align: "right" });
      const rw = text(ctx, "/10", rx, heroY + 190, { size: 44, weight: 600, color: C.gray, align: "right" });
      text(ctx, String(s.rpe), rx - rw - 6, heroY + 190, { size: 130, align: "right" });
    }

    // Stats grid: 2 columns x 3 rows
    const gy = heroY + heroH + 32, gap = 24, cw = (CW - gap) / 2, ch = 196;
    GRID_KEYS.map(metric).forEach((m, i) => {
      const x = X + (i % 2) * (cw + gap), y = gy + Math.floor(i / 2) * (ch + gap);
      const c = compare(s, m, prev);
      box(ctx, x, y, cw, ch, 36, C.card);
      text(ctx, m.short || m.label, x + 36, y + 58, { size: 30, weight: 600, color: C.soft, max: cw - 72 });
      const vw = text(ctx, nf(c.v, m.dec), x + 34, y + 132, { size: 72 });
      if (m.unit && c.v != null) text(ctx, m.unit, x + 44 + vw, y + 132, { size: 32, weight: 600, color: C.gray });
      deltaLine(ctx, c, x + 36, y + 172, 26);
    });

    // Player card strip
    const py = gy + 3 * ch + 2 * gap + 32, ph = 236;
    box(ctx, X, py, CW, ph, 44, C.card);
    const cd = card();
    const cx = X + 36 + 82, r = 82;
    avatar(ctx, photo, cd.initials, cx, py + ph / 2, r);
    const tx = cx + r + 40, ovrX = X + CW - 40;
    text(ctx, String(cd.ovr), ovrX, py + 120, { size: 96, color: C.orange, align: "right" });
    text(ctx, POS_LABEL[cd.pos] || cd.pos || "", ovrX, py + 166, { size: 28, color: C.gray, align: "right" });
    text(ctx, cd.name, tx, py + 82, { size: 48, max: ovrX - tx - 150 });
    const attrW = (ovrX - tx - 120) / 3;
    cd.attrs.forEach((a, i) => {
      const ax = tx + (i % 3) * attrW, ay = py + 142 + Math.floor(i / 3) * 56;
      const bw = text(ctx, a.rating ?? "—", ax, ay, { size: 38, color: a.rating == null ? C.dim : C.ink });
      text(ctx, a.code, ax + bw + 10, ay, { size: 24, weight: 600, color: C.gray });
    });
    footer(ctx, py + ph + 74);
  }

  // ---------- Template 2: the player card ----------
  // Same geometry as .fut-card in style.css (260 x 370 CSS px), scaled up.

  const SHAPE = [[0.14, 0], [0.86, 0], [1, 0.07], [1, 0.86], [0.5, 1], [0, 0.86], [0, 0.07]];

  function cardPath(ctx, x, y, w, h) {
    ctx.beginPath();
    SHAPE.forEach(([px, py], i) => ctx[i ? "lineTo" : "moveTo"](x + px * w, y + py * h));
    ctx.closePath();
  }

  // The cut-out photo with the same fades as .fut-photo.cut / .faded.
  function fadedPhoto(photo, w, h) {
    const off = document.createElement("canvas");
    off.width = Math.round(w); off.height = Math.round(h);
    const o = off.getContext("2d");
    const img = photo.img;
    const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);  // contain, bottom-centred
    const iw = img.naturalWidth * scale, ih = img.naturalHeight * scale;
    o.drawImage(img, (w - iw) / 2, h - ih, iw, ih);
    o.globalCompositeOperation = "destination-in";
    if (photo.cut) {
      const v = o.createLinearGradient(0, 0, 0, h);
      v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(0.07, "#000"); v.addColorStop(0.66, "#000"); v.addColorStop(1, "rgba(0,0,0,0)");
      o.fillStyle = v; o.fillRect(0, 0, w, h);
      const hz = o.createLinearGradient(0, 0, w, 0);
      hz.addColorStop(0, "rgba(0,0,0,0)"); hz.addColorStop(0.14, "#000"); hz.addColorStop(0.86, "#000"); hz.addColorStop(1, "rgba(0,0,0,0)");
      o.fillStyle = hz; o.fillRect(0, 0, w, h);
    } else {
      o.save();
      o.translate(w / 2, h * 0.45); o.scale(1, (0.62 * h) / (0.6 * w));
      const rg = o.createRadialGradient(0, 0, 0, 0, 0, 0.6 * w);
      rg.addColorStop(0.55, "#000"); rg.addColorStop(1, "rgba(0,0,0,0)");
      o.fillStyle = rg; o.fillRect(-w, -h, 2 * w, 2 * h);
      o.restore();
    }
    return off;
  }

  // Draws `paint` on its own layer, keeps it only where `mask` is opaque, then lays it over the card.
  function layer(ctx, x, y, w, h, paint, mask) {
    const off = document.createElement("canvas");
    off.width = Math.ceil(w); off.height = Math.ceil(h);
    const o = off.getContext("2d");
    paint(o, w, h);
    if (mask) { o.globalCompositeOperation = "destination-in"; mask(o, w, h); }
    ctx.drawImage(off, x, y);
  }

  // Same light + texture as .fut-fx in style.css.
  function drawFx(ctx, st, x0, y0, cw, ch, k) {
    const lx = 0.62 * cw, ly = 0.24 * ch, reach = Math.hypot(Math.max(lx, cw - lx), ch - ly);
    if (st.light) layer(ctx, x0, y0, cw, ch, (o, w, h) => {
      const g = o.createRadialGradient(lx, ly, 0, lx, ly, 0.46 * reach);
      g.addColorStop(0, st.light); g.addColorStop(1, "rgba(0,0,0,0)");
      o.globalAlpha = 0.6; o.fillStyle = g; o.fillRect(0, 0, w, h);
    });
    const white = a => `rgba(255,255,255,${a})`;

    // Aurora: three soft blooms (like .fx-aura)
    if (st.aura) layer(ctx, x0, y0, cw, ch, (o, w, h) => {
      o.globalAlpha = 0.9;
      [[0.92, 0.14, 0.75, 0.45], [0.04, 0.58, 0.65, 0.55], [0.70, 1.04, 0.90, 0.40]].forEach(([px, py, rx, ry], i) => {
        o.save();
        o.translate(px * w, py * h); o.scale(rx * w, ry * h);
        const g = o.createRadialGradient(0, 0, 0, 0, 0, 1);
        g.addColorStop(0, st.aura[i]); g.addColorStop(0.7, "rgba(0,0,0,0)");
        o.fillStyle = g; o.fillRect(-3, -3, 6, 6);
        o.restore();
      });
    });
    // Light beams + hairlines (like .fx-beams), screened over the card
    ctx.save(); ctx.globalCompositeOperation = "screen";
    layer(ctx, x0, y0, cw, ch, (o, w, h) => {
      const a = 115 * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a);
      const len = Math.abs(w * dx) + Math.abs(h * dy), cx = w / 2, cy = h / 2;
      const band = (from, peak, to, alphaPeak) => {
        const g = o.createLinearGradient(cx - dx * len / 2, cy - dy * len / 2, cx + dx * len / 2, cy + dy * len / 2);
        g.addColorStop(from, "rgba(255,255,255,0)"); g.addColorStop(peak, white(alphaPeak)); g.addColorStop(to, "rgba(255,255,255,0)");
        o.fillStyle = g; o.fillRect(0, 0, w, h);
      };
      band(0.30, 0.33, 0.37, 0.16);
      band(0.52, 0.54, 0.60, 0.09);
      o.save(); o.translate(cx, cy); o.rotate(25 * Math.PI / 180);
      o.fillStyle = white(0.07);
      const span = Math.hypot(w, h);
      for (let x = -span + 26 * k; x < span; x += 70 * k) o.fillRect(x, -span, Math.max(1, k), 2 * span);
      o.restore();
    });
    ctx.restore();
    // Print grain (like .fx-grain)
    ctx.save(); ctx.globalAlpha = 0.22; ctx.globalCompositeOperation = "overlay";
    ctx.fillStyle = ctx.createPattern(grainTile(), "repeat"); ctx.fillRect(x0, y0, cw, ch);
    ctx.restore();
    // Inner frame (like .fx-frame)
    if (st.frame) {
      ctx.beginPath();
      CARD_FRAME.split(" ").map(p => p.split(",").map(Number)).forEach(([fx, fy], i) => ctx[i ? "lineTo" : "moveTo"](x0 + fx * k, y0 + fy * k));
      ctx.closePath(); ctx.strokeStyle = st.frame; ctx.lineWidth = 1.2 * k * 0.8; ctx.stroke();
    }
    ctx.save(); ctx.globalAlpha = 0.6;  // textures sit at 60%, like .fut-fx::after
    const fade = (o, w, h, x1, y1, x2, y2, stop) => {
      const g = o.createLinearGradient(x1, y1, x2, y2);
      g.addColorStop(0, "#000"); g.addColorStop(stop, "rgba(0,0,0,0)");
      o.fillStyle = g; o.fillRect(0, 0, w, h);
    };
    if (st.fx === "rays") layer(ctx, x0, y0, cw, ch, (o) => {
      o.fillStyle = white(0.16);
      for (let a = 0; a < 360; a += 15) {
        const r1 = (a - 90) * Math.PI / 180, r2 = (a + 5 - 90) * Math.PI / 180;
        o.beginPath(); o.moveTo(lx, ly);
        o.lineTo(lx + Math.cos(r1) * reach * 2, ly + Math.sin(r1) * reach * 2);
        o.lineTo(lx + Math.cos(r2) * reach * 2, ly + Math.sin(r2) * reach * 2);
        o.closePath(); o.fill();
      }
    }, (o, w, h) => {
      const g = o.createRadialGradient(lx, ly, 0, lx, ly, 0.75 * reach);
      g.addColorStop(0, "#000"); g.addColorStop(1, "rgba(0,0,0,0)");
      o.fillStyle = g; o.fillRect(0, 0, w, h);
    });
    if (st.fx === "stripes") layer(ctx, x0, y0, cw, ch, (o, w, h) => {
      o.save(); o.translate(w / 2, h / 2); o.rotate(25 * Math.PI / 180);
      o.fillStyle = white(0.14);
      const span = Math.hypot(w, h);
      for (let x = -span; x < span; x += 13 * k) o.fillRect(x, -span, 2 * k, 2 * span);
      o.restore();
    }, (o, w, h) => fade(o, w, h, 0, 0, 0, h, 0.7));
    if (st.fx === "dots") layer(ctx, x0, y0, cw, ch, (o, w, h) => {
      o.fillStyle = white(0.28);
      for (let y = 4.5 * k; y < h; y += 9 * k) for (let x = 4.5 * k; x < w; x += 9 * k) {
        o.beginPath(); o.arc(x, y, 1.3 * k, 0, Math.PI * 2); o.fill();
      }
    }, (o, w, h) => fade(o, w, h, 0, 0, w * 0.6, h, 0.65));
    if (st.fx === "shards") layer(ctx, x0, y0, cw, ch, (o, w, h) => {
      const poly = (pts, fill) => { o.beginPath(); pts.forEach(([px, py], i) => o[i ? "lineTo" : "moveTo"](px * w, py * h)); o.closePath(); o.fillStyle = fill; o.fill(); };
      poly([[0.30, 0], [0.62, 0], [0.18, 1], [-0.14, 1]], white(0.16));
      poly([[0.62, 1], [0.95, 1], [1.2, 0.35], [1.2, 0.05]], "rgba(0,0,0,0.18)");
      poly([[0, 0], [0.55, 0], [0, 0.22]], white(0.14));
      poly([[1, 0.62], [1, 1], [0.7, 1]], white(0.1));
      if (st.holo) {
        o.globalCompositeOperation = "color-dodge";
        const g = o.createLinearGradient(0, 0, w, h);
        ["rgba(255,60,170,0.35)", "rgba(60,200,255,0.35)", "rgba(80,255,170,0.35)", "rgba(255,220,60,0.35)"]
          .forEach((c, i, all) => g.addColorStop(i / (all.length - 1), c));
        o.fillStyle = g; o.fillRect(0, 0, w, h);
      }
    });
    ctx.restore();
  }

  let GRAIN = null;  // white noise tile, made once
  function grainTile() {
    if (GRAIN) return GRAIN;
    GRAIN = document.createElement("canvas");
    GRAIN.width = GRAIN.height = 140;
    const o = GRAIN.getContext("2d"), img = o.createImageData(140, 140);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.random() * 155;
    }
    o.putImageData(img, 0, 0);
    return GRAIN;
  }

  function drawCard(ctx, photo, flag) {
    const cd = card();
    const st = cd.style || CARD_STYLES.classic;
    const cw = 760, ch = cw * 370 / 260, x0 = (W - cw) / 2, y0 = 300;
    const k = cw / 260, P = v => v * k;               // CSS px -> story px
    const at = (x, y) => [x0 + P(x), y0 + P(y)];

    text(ctx, cd.style && cd.style.id !== "classic" ? `CARTA ${st.name.toUpperCase()}` : "MINHA CARTA", W / 2, 236,
      { size: 30, color: st.glow, spacing: 5, align: "center" });

    // Border + inner gradient, like .fut-card / .fut-inner
    ctx.save();
    ctx.shadowColor = alpha(st.glow, 0.35); ctx.shadowBlur = 80;
    const bg = ctx.createLinearGradient(x0, y0, x0 + cw, y0 + ch);  // 135deg, like borderCss()
    st.border.forEach((c, i, all) => bg.addColorStop(all.length > 1 ? i / (all.length - 1) : 0, c));
    cardPath(ctx, x0, y0, cw, ch); ctx.fillStyle = bg; ctx.fill();
    ctx.restore();
    const b = P(2);
    cardPath(ctx, x0 + b, y0 + b, cw - 2 * b, ch - 2 * b);
    // 160deg, like applyCardStyle(): from the top, slightly left, to the bottom
    const dx = Math.sin(20 * Math.PI / 180) * ch / 2;
    const g = ctx.createLinearGradient(x0 + cw / 2 - dx, y0, x0 + cw / 2 + dx, y0 + ch);
    st.bg.forEach((c, i, all) => g.addColorStop(i / (all.length - 1), c));
    ctx.fillStyle = g; ctx.fill();
    ctx.save(); ctx.clip();
    if (cd.style && cd.style.id !== "classic") drawFx(ctx, st, x0, y0, cw, ch, k);

    // Photo (or initials)
    if (photo) {
      const [px, py] = at(71, 18);
      ctx.save();
      if (st.light && photo.cut) { ctx.shadowColor = st.light; ctx.shadowBlur = P(8); }  // rim light
      ctx.drawImage(fadedPhoto(photo, P(172), P(152)), px, py);
      ctx.restore();
    } else {
      const [ax, ay] = at(130, 92);
      ctx.beginPath(); ctx.arc(ax, ay, P(43), 0, Math.PI * 2); ctx.fillStyle = st.chip; ctx.fill();
      text(ctx, cd.initials, ax, ay + P(11), { size: P(30), align: "center", color: st.ink });
    }

    // Rating, position, flag (top left)
    const sideX = x0 + P(22) + P(20);
    ctx.save();
    if (st.light) { ctx.shadowColor = st.light; ctx.shadowBlur = P(18); }
    text(ctx, String(cd.ovr), sideX, y0 + P(58), { size: P(41.6), color: st.accent, align: "center" });
    ctx.restore();
    text(ctx, POS_LABEL[cd.pos] || cd.pos || "", sideX, y0 + P(77), { size: P(13), color: st.muted, align: "center" });
    ctx.fillStyle = st.sep; ctx.fillRect(sideX - P(20), y0 + P(88), P(40), Math.max(2, P(1)));
    if (flag) {
      ctx.save();
      ctx.beginPath(); ctx.roundRect(sideX - P(18), y0 + P(98), P(36), P(25), P(3)); ctx.clip();
      ctx.drawImage(flag, sideX - P(18), y0 + P(98), P(36), P(25));
      ctx.restore();
    }

    // Name, traits, sessions
    ctx.save();
    const darkInk = st.ink !== "#ffffff";
    ctx.shadowColor = darkInk ? "rgba(255,255,255,0.4)" : "rgba(0,0,0,0.6)";
    ctx.shadowBlur = darkInk ? 0 : P(10); ctx.shadowOffsetY = darkInk ? P(1) : P(2);
    const ranked = cd.style && cd.style.id !== "classic";
    text(ctx, ranked ? cd.name.toUpperCase() : cd.name, x0 + P(130), y0 + P(164),
      { size: P(ranked ? 19 : 20), align: "center", max: P(220), color: st.ink, spacing: ranked ? P(0.5) : 0 });
    ctx.restore();
    if (cd.traits.length) {
      ctx.font = font(P(11), 600);
      const widths = cd.traits.map(t => ctx.measureText(t).width + P(16));
      let tx = x0 + P(130) - (widths.reduce((a, w) => a + w, 0) + P(6) * (widths.length - 1)) / 2;
      cd.traits.forEach((t, i) => {
        pill(ctx, t, tx + widths[i] / 2, y0 + P(183), { size: P(11), bg: st.chip, color: st.muted, align: "center", weight: 600 });
        tx += widths[i] + P(6);
      });
    }
    const subY = cd.traits.length ? 204 : 186;
    text(ctx, `Últimas ${cd.sessions} sess${cd.sessions === 1 ? "ão" : "ões"} · ${nf(cd.minutes, 0)} min`,
      x0 + P(130), y0 + P(subY), { size: P(11), weight: 500, color: st.muted, align: "center" });

    // Attributes: 2 columns x 3 rows
    const lineY = subY + 12;
    ctx.fillStyle = st.sep; ctx.fillRect(x0 + P(20), y0 + P(lineY), cw - P(40), Math.max(2, P(1)));
    if (ranked) ctx.fillRect(x0 + P(130), y0 + P(lineY + 12), Math.max(2, P(1)), P(74));  // column divider
    cd.attrs.forEach((a, i) => {
      const colX = x0 + P(i % 2 ? 160 : 76), rowY = y0 + P(lineY + 30 + Math.floor(i / 2) * 26);
      text(ctx, a.rating ?? "—", colX, rowY, { size: P(18), color: a.rating == null ? st.dim : a.rating >= SPECIAL_MIN ? st.accent : st.ink, align: "right" });
      text(ctx, a.code, colX + P(8), rowY, { size: P(12), weight: 600, color: a.rating >= SPECIAL_MIN ? st.accent : st.muted });
    });
    ctx.restore();

    // Legend of the codes, below the card
    const codes = cd.attrs.map(a => `${a.code} ${ATTR_NAMES[a.code] || a.code}`);
    const ly = y0 + ch + 76;
    text(ctx, codes.slice(0, 3).join("   ·   "), W / 2, ly, { size: 28, weight: 500, color: C.gray, align: "center" });
    text(ctx, codes.slice(3).join("   ·   "), W / 2, ly + 46, { size: 28, weight: 500, color: C.gray, align: "center" });
    if (st.why) text(ctx, st.why, W / 2, ly + 112, { size: 28, weight: 600, color: st.glow, align: "center" });
    footer(ctx, ly + (st.why ? 190 : 140));
  }

  // ---------- Template 3: averages + radar ----------

  function drawAverages(ctx, photo) {
    const cd = card();
    const stats = radarStats(rows);

    // Header: avatar, name, filters, rating
    text(ctx, "MEU PERFIL", X, 248, { size: 30, color: C.orange, spacing: 5 });
    avatar(ctx, photo, cd.initials, X + CW - 70, 300, 70);
    text(ctx, cd.name, X, 340, { size: 84, max: CW - 200 });
    text(ctx, `${rows.length} sess${rows.length === 1 ? "ão" : "ões"} · ${filterLabel()}`, X, 396,
      { size: 34, weight: 500, color: C.gray, max: CW - 200 });

    // Radar card
    const ry = 440, rh = 660;
    box(ctx, X, ry, CW, rh, 44, C.card);
    const series = [
      { label: "Última sessão", field: "last", color: C.orange, a: 0.22 },
      { label: "Últimas 5", field: "avg5", color: C.blue, a: 0.12 },
      { label: "Média", field: "avg", color: C.gray, a: 0.12 },
    ];
    // legend
    ctx.font = font(26, 600);
    const items = series.map(s => ({ ...s, w: 26 + ctx.measureText(s.label).width }));
    let lx = W / 2 - (items.reduce((a, it) => a + it.w, 0) + 40 * (items.length - 1)) / 2;
    for (const it of items) {
      ctx.beginPath(); ctx.arc(lx + 8, ry + 62, 8, 0, Math.PI * 2); ctx.fillStyle = it.color; ctx.fill();
      text(ctx, it.label, lx + 26, ry + 71, { size: 26, weight: 600, color: C.gray });
      lx += it.w + 40;
    }
    const cx = W / 2, cy = ry + 345, R = 190, n = stats.length;
    const pt = (i, pct) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      return [cx + Math.cos(ang) * R * pct / 100, cy + Math.sin(ang) * R * pct / 100];
    };
    const poly = pcts => { ctx.beginPath(); pcts.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...pt(i, p))); ctx.closePath(); };
    for (const ring of [0, 50, 100].map(radarR)) {  // worst, typical and best session
      poly(Array(n).fill(ring));
      ctx.strokeStyle = ring === 100 ? C.dim : "rgba(235,235,245,0.12)"; ctx.lineWidth = ring === 100 ? 3 : 1.5; ctx.stroke();
    }
    for (let i = 0; i < n; i++) {
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(...pt(i, 100));
      ctx.strokeStyle = "rgba(235,235,245,0.12)"; ctx.lineWidth = 1.5; ctx.stroke();
    }
    for (const s of [...series].reverse()) {  // average at the back, last session in front
      const pcts = stats.map(st => radarR(radarPct(st[s.field], st)));
      poly(pcts);
      ctx.fillStyle = alpha(s.color, s.a); ctx.fill();
      ctx.strokeStyle = s.color; ctx.lineWidth = 4; ctx.lineJoin = "round"; ctx.stroke();
      pcts.forEach((p, i) => { ctx.beginPath(); ctx.arc(...pt(i, p), 6, 0, Math.PI * 2); ctx.fillStyle = s.color; ctx.fill(); });
    }
    stats.forEach((st, i) => {
      const [px, py] = pt(i, 128);
      const align = Math.abs(px - cx) < 10 ? "center" : px > cx ? "left" : "right";
      text(ctx, (st.m.short || st.m.label).toUpperCase(), align === "left" ? px - 18 : align === "right" ? px + 18 : px, py + 9,
        { size: 24, weight: 700, color: C.gray, align });
    });
    text(ctx, "Dentro: sua pior sessão · borda: a melhor · por 40 min de jogo", W / 2, ry + rh - 30, { size: 24, weight: 500, color: C.gray, align: "center" });

    // Averages table
    const ty = ry + rh + 32, rowH = 54, th = 84 + stats.length * rowH + 16;
    box(ctx, X, ty, CW, th, 44, C.card);
    const cols = [X + CW - 420, X + CW - 240, X + CW - 44];  // right edges: Média, Últ. 5, Melhor
    ["Média", "Últ. 5", "Melhor"].forEach((h, i) => text(ctx, h, cols[i], ty + 62, { size: 24, weight: 600, color: C.gray, align: "right" }));
    stats.forEach((st, i) => {
      const y = ty + 84 + i * rowH;
      ctx.fillStyle = C.sep; ctx.fillRect(X + 40, y, CW - 80, 2);
      const fmt = v => withUnit(nf(v, st.m.dec), st.m.unit);
      text(ctx, (st.m.short || st.m.label) + (st.m.per40 ? " /40 min" : ""), X + 44, y + 38, { size: 28, weight: 600, max: cols[0] - X - 230 });
      text(ctx, fmt(st.avg), cols[0], y + 38, { size: 28, weight: 600, color: C.soft, align: "right" });
      text(ctx, fmt(st.avg5), cols[1], y + 38, { size: 28, weight: 600, color: C.soft, align: "right" });
      text(ctx, fmt(st.best), cols[2], y + 38, { size: 28, weight: 700, color: st.best > 0 ? C.green : C.soft, align: "right" });
    });
    footer(ctx, ty + th + 64);
  }

  // ---------- Rendering, dialog, sharing ----------

  async function draw(mode, sessionId) {
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (document.fonts) await Promise.all([font(40, 700), font(40, 600), font(40, 500)].map(f => document.fonts.load(f)));
    const [photo, flag] = await Promise.all([loadPhoto(), mode === "card" ? loadFlag() : null]);
    background(ctx, mode === "card" && LAST_CARD && LAST_CARD.style ? LAST_CARD.style.glow : undefined);
    let name;
    if (mode === "card") { drawCard(ctx, photo, flag); name = "footbar-carta.png"; }
    else if (mode === "averages") { drawAverages(ctx, photo); name = "footbar-medias.png"; }
    else {
      const s = rows.find(x => String(x.id) === sessionId) || rows[rows.length - 1];
      drawSession(ctx, s, photo);
      name = `footbar-${s.start_date.slice(0, 10)}.png`;
    }
    return { canvas, name };
  }

  async function refresh() {
    const id = ++renderId;
    blob = null;
    $("share-go").disabled = $("share-dl").disabled = true;
    const { canvas, name } = await draw(mode, $("share-session").value);
    const b = await new Promise(res => canvas.toBlob(res, "image/png"));
    if (id !== renderId) return;  // a newer choice was made meanwhile
    blob = b;
    blob.fileName = name;
    const prevUrl = $("share-preview").src;
    $("share-preview").src = URL.createObjectURL(b);
    if (prevUrl.startsWith("blob:")) URL.revokeObjectURL(prevUrl);
    $("share-go").disabled = $("share-dl").disabled = false;
  }

  function download() {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = $("share-preview").src;
    a.download = blob.fileName;
    a.click();
  }

  async function share() {
    if (!blob) return;
    const file = new File([blob], blob.fileName, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); }
      catch (e) { if (e.name !== "AbortError") download(); }
    } else {
      download();
    }
  }

  function setMode(m) {
    mode = m;
    $("share-mode").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === m)));
    $("share-session-field").hidden = m !== "session";
    refresh();
  }

  function open(m) {
    rows = filtered();
    if (!rows.length) return;
    const sel = $("share-session");
    sel.length = 0;
    for (const s of [...rows].reverse()) {
      sel.add(new Option(`${shortDate(s.start_date)} · ${s.title || typeLabel(s.match_type)}`, String(s.id)));
    }
    // Without file sharing (most desktops) the only path is the download.
    const probe = new File([""], "x.png", { type: "image/png" });
    $("share-go").hidden = !(navigator.canShare && navigator.canShare({ files: [probe] }));
    $("share-dlg").showModal();
    setMode(m);
  }

  // ---------- One tap on phones ----------
  // Phones skip the preview: the three images are drawn in the background whenever the data
  // changes, so a tap hands the ready file to the share sheet (Instagram → Stories) at once.
  // Without a ready image, or if sharing fails, the preview dialog opens as before.
  const PROBE = new File([""], "x.png", { type: "image/png" });
  const PHONE = window.matchMedia("(pointer: coarse)").matches && !!navigator.canShare && navigator.canShare({ files: [PROBE] });
  let quick = {}, quickId = 0, quickTimer = 0;

  async function prerender() {
    const id = ++quickId;
    quick = {};
    rows = filtered();
    if (!rows.length) return;
    for (const m of ["session", "card", "averages"]) {
      const { canvas, name } = await draw(m);
      const b = await new Promise(res => canvas.toBlob(res, "image/png"));
      if (id !== quickId) return;  // the data changed meanwhile: a newer pass is running
      if (b) quick[m] = new File([b], name, { type: "image/png" });
    }
  }
  const schedule = () => { clearTimeout(quickTimer); quick = {}; quickTimer = setTimeout(prerender, 400); };

  function onShare(m) {
    const file = PHONE && quick[m];
    if (!file) return open(m);
    navigator.share({ files: [file] }).catch(e => { if (e.name !== "AbortError") open(m); });
  }

  if (PHONE) {
    addEventListener("dashboard:rendered", schedule);
    $("f-rank").addEventListener("change", schedule);  // the card's look changes without a full render
    schedule();  // in case the dashboard rendered before this script ran
  }

  document.querySelectorAll("[data-share]").forEach(b => b.addEventListener("click", () => onShare(b.dataset.share)));
  $("share-mode").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setMode(b.dataset.v); });
  $("share-session").addEventListener("change", refresh);
  $("share-go").addEventListener("click", share);
  $("share-dl").addEventListener("click", download);
  $("share-close").addEventListener("click", () => $("share-dlg").close());
  $("share-dlg").addEventListener("click", e => { if (e.target === $("share-dlg")) $("share-dlg").close(); });
})();
