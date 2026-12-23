"use strict";
// Christmas snow and decorations, shared by the HR site and the Password Vault.
// Runs by itself from 15 December to 7 January (Cairo time) and does nothing the rest of the year.
// Loaded in <head> so the decorations are there from the first paint. The round snowflake button switches them off.
(() => {
  const FROM = "12-15", TO = "01-07"; // month-day, both included
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }).slice(5);
  if (today < FROM && today > TO) return;

  const KEY = "iskala_festive", root = document.documentElement, NS = "http://www.w3.org/2000/svg";
  const FLAKE = "M12 2v20M3.300 7l17.400 10M20.700 7L3.300 17M9.500 3.500L12 6l2.500-2.500M9.500 20.500L12 18l2.500 2.500M3.200 10.500l3.400-.9-.9-3.400M20.800 13.500l-3.400.9.9 3.400M20.800 10.500l-3.400-.9.9-3.400M3.200 13.500l3.400.9-.9 3.400";
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let on = true;
  try { on = localStorage.getItem(KEY) !== "off"; } catch { /* private mode */ }
  root.classList.toggle("festive", on);

  addEventListener("DOMContentLoaded", () => {
    const cv = document.createElement("canvas"), ctx = cv.getContext("2d");
    cv.className = "fx-snow"; cv.setAttribute("aria-hidden", "true");
    document.body.prepend(cv);

    let W = 0, H = 0, dpr = 1, flakes = [], dots, stars, raf = 0, last = 0;

    // Each shape is drawn once per colour, then stamped, which keeps every frame cheap.
    function stamp(star, color) {
      const c = document.createElement("canvas"), g = c.getContext("2d");
      c.width = c.height = 64;
      if (star) {
        g.scale(64 / 24, 64 / 24); g.strokeStyle = color; g.lineWidth = 1.6; g.lineCap = "round"; g.stroke(new Path2D(FLAKE));
      } else {
        const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        r.addColorStop(0, color); r.addColorStop(.55, color); r.addColorStop(1, "transparent");
        g.fillStyle = r; g.fillRect(0, 0, 64, 64);
      }
      return c;
    }
    function colors() {
      // White snow disappears on the light page, so it turns a soft blue there.
      const dark = root.dataset.theme === "dark" || document.querySelector(".lp");
      dots = stamp(false, dark ? "#FFFFFF" : "#9DB5F2"); stars = stamp(true, dark ? "#DCE6FF" : "#7F9AE0");
      if (still.matches) draw();
    }
    function flake() {
      const near = Math.random(), star = Math.random() < .28;
      return { x: Math.random() * W, y: Math.random() * H, star, size: star ? 10 + near * 10 : 3 + near * 6,
        fall: 22 + near * 38, sway: 8 + Math.random() * 18, pace: .3 + Math.random() * .6, phase: Math.random() * 6.283,
        spin: (Math.random() - .5) * .8, alpha: .4 + near * .5 };
    }
    function size() {
      const w = innerWidth, h = innerHeight;
      if (w === W && h === H) return;
      const kx = W ? w / W : 1, ky = H ? h / H : 1;
      W = w; H = h; dpr = Math.min(2, devicePixelRatio || 1);
      cv.width = W * dpr; cv.height = H * dpr;
      const n = Math.round(Math.min(170, Math.max(45, W * H / 7500)));
      for (const f of flakes) { f.x *= kx; f.y *= ky; }
      while (flakes.length < n) flakes.push(flake());
      flakes.length = n;
      draw();
    }
    function draw(t = 0) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (const f of flakes) {
        const x = f.x + Math.sin(t * f.pace + f.phase) * f.sway, a = f.star ? t * f.spin + f.phase : 0;
        const c = Math.cos(a) * dpr, s = Math.sin(a) * dpr;
        ctx.globalAlpha = f.alpha;
        ctx.setTransform(c, s, -s, c, x * dpr, f.y * dpr);
        ctx.drawImage(f.star ? stars : dots, -f.size / 2, -f.size / 2, f.size, f.size);
      }
    }
    function frame(now) {
      const dt = Math.min(.05, (now - last) / 1000); last = now;
      for (const f of flakes) {
        f.y += f.fall * dt;
        if (f.y > H + 20) { f.y = -20; f.x = Math.random() * W; }
      }
      draw(now / 1000);
      raf = requestAnimationFrame(frame);
    }
    function run() {
      cancelAnimationFrame(raf);
      cv.hidden = !on;
      if (!on) return;
      if (still.matches) draw(); // reduced motion: a still scene, nothing moves
      else { last = performance.now(); raf = requestAnimationFrame(frame); }
    }

    const btn = document.createElement("button"), svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    path.setAttribute("d", FLAKE); svg.append(path); btn.append(svg);
    btn.type = "button"; btn.className = "fx-btn"; btn.setAttribute("aria-label", "Christmas decorations");
    function show() {
      root.classList.toggle("festive", on);
      btn.setAttribute("aria-pressed", String(on));
      btn.title = on ? "Turn off the snow" : "Turn on the snow";
      run();
    }
    btn.addEventListener("click", () => {
      on = !on;
      try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* lasts until the page closes */ }
      show();
    });
    document.body.append(btn);

    colors(); size(); show();
    addEventListener("resize", size);
    addEventListener("storage", (ev) => { if (ev.key === KEY) { on = ev.newValue !== "off"; show(); } });
    still.addEventListener("change", run);
    const seen = new MutationObserver(colors);
    seen.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    seen.observe(document.getElementById("app"), { childList: true });
  });
})();
