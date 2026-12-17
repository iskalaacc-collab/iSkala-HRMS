"use strict";
// Light / dark mode, shared by the HR site and the Password Vault.
// Loaded in <head> so the saved choice applies before anything is drawn. Light is the default.
(() => {
  const KEY = "iskala_theme", root = document.documentElement, NS = "http://www.w3.org/2000/svg";
  const MOON = ["M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"];
  const SUN = ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"];
  const isDark = () => root.dataset.theme === "dark";
  const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  function paint(b) {
    const s = document.createElementNS(NS, "svg");
    for (const [k, v] of Object.entries({ width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
    for (const d of isDark() ? SUN : MOON) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p); }
    b.replaceChildren(s);
    b.setAttribute("aria-pressed", String(isDark()));
    b.title = isDark() ? "Switch to light mode" : "Switch to dark mode";
  }
  function apply(theme) {
    if (theme === "dark") root.dataset.theme = "dark"; else delete root.dataset.theme;
    document.querySelectorAll(".theme-btn").forEach(paint);
  }
  function button() {
    const b = document.createElement("button");
    b.type = "button"; b.className = "theme-btn"; b.setAttribute("aria-label", "Dark mode");
    b.addEventListener("click", () => {
      const next = isDark() ? "light" : "dark";
      try { localStorage.setItem(KEY, next); } catch { /* private mode: lasts until the page closes */ }
      apply(next);
    });
    paint(b);
    return b;
  }
  addEventListener("storage", (ev) => { if (ev.key === KEY) apply(ev.newValue); });
  apply(saved());
  window.HRTheme = { button };
})();
