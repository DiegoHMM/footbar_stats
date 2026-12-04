// Motion: cards reveal on scroll (their charts replay when seen) and the player card tilts
// with a glare. Off with "reduce motion" in the system. Optional: app.js works without it
// (the chart and count-up animations live in app.js).
const MOTION_OK = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

(function () {
  if (!MOTION_OK) return;

  // ---------- Reveal on scroll ----------
  // Charts inside a card replay their animation when it comes into view (they were drawn off screen).
  if ("IntersectionObserver" in window) {
    const targets = [...document.querySelectorAll(".wrap .card, .tiles")];
    targets.forEach(el => el.classList.add("reveal"));
    let batch = 0;
    const io = new IntersectionObserver(entries => {
      entries.filter(e => e.isIntersecting).forEach(e => {
        const el = e.target;
        el.style.transitionDelay = `${Math.min(batch++, 4) * 80}ms`;  // stagger what appears together
        el.classList.add("in");
        io.unobserve(el);
        el.querySelectorAll("canvas").forEach(c => {
          const chart = window.Chart && Chart.getChart(c);
          if (chart) { chart.reset(); chart.update(); }
        });
        setTimeout(() => { el.style.transitionDelay = ""; }, 900);
      });
      requestAnimationFrame(() => { batch = 0; });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    // Start once the data has rendered (app.js fires "dashboard:rendered"), so charts exist
    // when their card shows up. Fallback: show everything if that never comes.
    let started = false;
    const start = () => { started = true; targets.forEach(el => io.observe(el)); };
    window.addEventListener("dashboard:rendered", start, { once: true });
    setTimeout(() => { if (!started) targets.forEach(el => el.classList.add("in")); }, 4000);
  }

  // ---------- Player card tilt + glare ----------
  const wrap = document.querySelector(".fut-wrap");
  const cardEl = document.getElementById("fut-card");
  if (!wrap || !cardEl) return;
  const MAX = 12;  // degrees
  const set = (rx, ry, mx, my) => {
    cardEl.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
    cardEl.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
    cardEl.style.setProperty("--mx", `${mx.toFixed(1)}%`);
    cardEl.style.setProperty("--my", `${my.toFixed(1)}%`);
  };
  const reset = () => { cardEl.classList.remove("tilting"); set(0, 0, 50, 30); };

  wrap.addEventListener("pointermove", e => {
    if (e.pointerType === "touch") return;  // phones use the gyroscope
    const r = cardEl.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    cardEl.classList.add("tilting");
    set((0.5 - y) * 2 * MAX, (x - 0.5) * 2 * MAX, x * 100, y * 100);
  });
  wrap.addEventListener("pointerleave", reset);

  // Gyroscope on phones. iOS asks for permission, which needs a tap: ask on the first tap on the card.
  if (window.matchMedia("(pointer: coarse)").matches && "DeviceOrientationEvent" in window) {
    let base = null;
    const onTilt = e => {
      if (e.beta == null || e.gamma == null) return;
      if (base == null) base = e.beta;  // the angle the phone is held at counts as "flat"
      const ry = Math.max(-MAX, Math.min(MAX, e.gamma * 0.6));
      const rx = Math.max(-MAX, Math.min(MAX, -(e.beta - base) * 0.6));
      cardEl.classList.add("tilting");
      set(rx, ry, 50 + (ry / MAX) * 40, 30 - (rx / MAX) * 30);
    };
    const listen = () => window.addEventListener("deviceorientation", onTilt);
    if (typeof DeviceOrientationEvent.requestPermission === "function") {
      wrap.addEventListener("click", () => {
        DeviceOrientationEvent.requestPermission().then(p => { if (p === "granted") listen(); }).catch(() => {});
      }, { once: true });
    } else {
      listen();
    }
  }
})();
