"use strict";
// iSkala Password Vault page. The unlocked-vault token lives only in this closure:
// closing or reloading the tab forgets it. Text is always added as text, never as HTML.
(() => {
  const BASE = "https://saasqvhsfkhjmrlovmaf.supabase.co/functions/v1/";
  const HR_KEY = "iskala_hr_session", DEVICE_KEY = "iskala_vault_devices";
  const IDLE = 5 * 60_000, PING = 30_000, SHOW_FOR = 20, COPY_FOR = 30;
  const app = document.getElementById("app"), noticeBox = document.getElementById("notice");

  let me = null, vault = null, device = null, nav = null, tab = "mine";
  let epoch = 0;             // goes up on every lock, so late answers are dropped
  let lastActive = Date.now(), lastPing = 0, clipTimer = null, clipDue = false;
  const hideTimers = new Set();

  // ---- Small helpers ----
  function e(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : String(v));
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k);
    return n;
  }
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: confirm again next time */ } } };
  const devices = () => { try { const d = JSON.parse(store.get(DEVICE_KEY) || "{}"); return d && typeof d === "object" ? d : {}; } catch { return {}; } };
  const when = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const clock = (iso) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" });
  let noticeTimer;
  function say(kind, message) {
    noticeBox.className = `notice ${kind}`; noticeBox.textContent = message; noticeBox.hidden = false;
    clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { noticeBox.hidden = true; }, kind === "ok" ? 4000 : 8000);
  }
  const field = (label, input, hint) => { input.id = input.id || `f${Math.random().toString(36).slice(2, 9)}`; return e("div", { class: "field" }, e("label", { for: input.id }, label), input, hint && e("div", { class: "hint" }, hint)); };
  const button = (label, onclick, cls = "") => e("button", { type: "button", class: `btn ${cls}`, onclick }, label);

  class ApiError extends Error { constructor(code, message) { super(message); this.code = code; } }
  class Stale extends Error {}
  async function api(action, data, quiet) {
    const at = epoch;
    let r;
    try {
      const res = await fetch(`${BASE}pwvault`, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action, hr: store.get(HR_KEY), device, vault, data }), credentials: "omit", cache: "no-store" });
      r = await res.json();
    } catch { throw at === epoch ? new ApiError("NETWORK", "Could not reach the server. Check your connection and try again.") : new Stale(); }
    if (at !== epoch) throw new Stale();
    if (r.ok) return r.data;
    const err = new ApiError(r.error?.code || "INTERNAL", r.error?.message || "Something went wrong.");
    if (!quiet && err.code === "LOCKED") { lock("Your vault locked. Enter your PIN to continue.", true); throw new Stale(); }
    if (!quiet && err.code === "HR_SIGN_IN") { forget(); signInFirst(); throw new Stale(); }
    if (!quiet && err.code === "NEW_BROWSER") { forget(); start(); throw new Stale(); }
    throw err;
  }
  // Runs a click or submit: one at a time, errors shown.
  async function run(btn, fn, onError) {
    if (btn?.disabled) return;
    if (btn) btn.disabled = true;
    try { await fn(); } catch (err) {
      if (err instanceof Stale) return;
      const m = err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
      if (onError) onError(m, err); else say("error", m);
    } finally { if (btn) btn.disabled = false; }
  }

  // ---- Page frame ----
  function frame(...body) {
    const link = (href, label, on) => e("a", { href, class: on && "active", "aria-current": on && "page" }, label);
    app.replaceChildren(
      e("header", { class: "top" },
        e("div", { class: "brand" }, e("img", { class: "logo", src: "../favicon.png", alt: "" }), "iSkala HR"),
        e("nav", { "aria-label": "Main" }, link("../#/home", "Home"), nav?.employees && link("../#/employees", "Employees"), link("../#/leave", "Leave / Permissions / WFH"),
          nav?.approvals && link("../#/approvals", "Approvals"), link("../#/holidays", "Holidays"), link("./", "Password Vault", true)),
        e("div", { class: "row" }, e("span", { class: "small" }, me?.name || ""), window.HRTheme && HRTheme.button())),
      e("main", { class: "page" }, ...body));
  }
  // Employees and Approvals only show for people who have them in HR. Not security, just the menu.
  async function loadNav() {
    try {
      const r = await fetch(`${BASE}hr?api=1`, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, credentials: "omit", body: JSON.stringify([{ token: store.get(HR_KEY), action: "me.get", payload: {}, userAgent: navigator.userAgent }]) });
      const p = (await r.json())[0]?.data;
      if (p?.can) nav = { employees: p.can.manageEmployees || p.roles?.includes("SUPERVISOR"), approvals: p.can.approveLeaveAny || p.can.hasTeam };
    } catch { /* the basic menu still works */ }
  }

  // ---- Locking ----
  function forget() {
    epoch++; vault = null;
    for (const t of hideTimers) clearInterval(t);
    hideTimers.clear();
    document.querySelectorAll("dialog").forEach((d) => d.remove());
    app.replaceChildren();
    if (clipTimer) clearClipboard();
  }
  function lock(message, already) {
    const token = vault;
    const body = JSON.stringify({ action: "lock", hr: store.get(HR_KEY), device, vault: token });
    forget();
    if (token && !already) fetch(`${BASE}pwvault`, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body, keepalive: true, credentials: "omit" }).catch(() => {});
    if (me) pinScreen(message);
  }
  for (const t of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"]) addEventListener(t, () => {
    if (vault && Date.now() - lastActive >= IDLE) return lock("Locked after 5 minutes without activity."); // a sleeping computer waking up
    lastActive = Date.now();
  }, { passive: true, capture: true });
  setInterval(() => {
    if (!vault) return;
    if (Date.now() - lastActive >= IDLE) return lock("Locked after 5 minutes without activity.");
    if (lastActive > lastPing && Date.now() - lastPing >= PING) { lastPing = Date.now(); api("touch").catch(() => {}); }
  }, 1000);
  addEventListener("pagehide", () => { if (vault) lock(); });
  addEventListener("storage", (ev) => { if (ev.key === HR_KEY || ev.key === null) { forget(); me = null; start(); } });

  // ---- Clipboard ----
  function clearClipboard() {
    clearTimeout(clipTimer); clipTimer = null;
    navigator.clipboard.writeText("").then(() => { clipDue = false; }, () => { clipDue = true; }); // browsers refuse while the tab is in the background
  }
  addEventListener("focus", () => { if (clipDue) clearClipboard(); });
  async function copy(getText, secret) {
    try {
      // Handing over a promise keeps the click valid in Safari while the password loads.
      if (typeof getText === "string") await navigator.clipboard.writeText(getText);
      else if (window.ClipboardItem) {
        let failed;
        const blob = getText().then((t) => new Blob([t], { type: "text/plain" }), (err) => { failed = err; throw err; });
        try { await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]); } catch (err) { await blob.catch(() => {}); throw failed || err; }
      } else await navigator.clipboard.writeText(await getText());
    } catch (err) {
      if (err instanceof Stale || err instanceof ApiError) throw err;
      throw new ApiError("CLIPBOARD", "Your browser blocked copying. Use Show and copy it yourself.");
    }
    clearTimeout(clipTimer); clipTimer = null; clipDue = false;
    if (secret) clipTimer = setTimeout(clearClipboard, COPY_FOR * 1000);
    say("ok", secret ? `Password copied. It will be cleared in ${COPY_FOR} seconds.` : "Copied.");
  }

  // ---- Getting in ----
  async function start() {
    if (window.top !== window) { app.replaceChildren(e("p", { class: "loading" }, "Open the Password Vault in its own tab.")); return; }
    if (!store.get(HR_KEY)) return signInFirst();
    try {
      const known = devices();
      device = known[store.get("iskala_vault_last") || ""] || null;
      let s = await api("state");
      if (!s.device && known[s.email] && known[s.email] !== device) { device = known[s.email]; s = await api("state"); }
      if (!s.device) device = null;
      store.set("iskala_vault_last", s.email);
      me = s;
      if (!nav) await loadNav();
      if (!s.device) return confirmBrowser();
      if (!s.hasPin) return choosePin("create");
      if (s.hardLocked) return resetPin("Your vault is locked after too many wrong PINs. Reset your PIN to open it.");
      pinScreen();
    } catch (err) {
      if (err instanceof Stale) return;
      frame(e("section", { class: "card gate" }, e("h1", {}, "The vault didn't open"), e("p", { class: "err" }, err.message), button("Try again", start, "primary")));
    }
  }
  function signInFirst() {
    me = null;
    frame(e("section", { class: "card gate" }, e("h1", {}, "Sign in to HR first"), e("p", { class: "muted" }, "The Password Vault opens with your iSkala HR sign-in. Sign in, then come back to this tab."), e("a", { href: "../" }, "Go to HR sign-in")));
  }
  function gate(title, intro, inputs, submitLabel, onSubmit, message, ...after) {
    const errBox = e("p", { class: "err", role: "alert", hidden: true }), go = e("button", { class: "btn primary wide" }, submitLabel);
    const form = e("form", { class: "stack", novalidate: true, onsubmit: (ev) => {
      ev.preventDefault(); errBox.hidden = true;
      run(go, onSubmit, (m, err) => {
        errBox.textContent = m; errBox.hidden = false;
        for (const i of form.querySelectorAll(".digits")) if (err.code !== "NETWORK") i.value = "";
        form.querySelector("input").focus();
        if (err.code === "PIN_RESET_NEEDED") resetPin(m);
      });
    } }, ...inputs, errBox, go);
    frame(e("section", { class: "card gate" }, e("div", {}, e("h1", {}, title), e("p", { class: "muted" }, intro)), message && e("p", { class: "info" }, message), form, ...after));
    form.querySelector("input").focus();
  }
  const digitsInput = (n, masked) => e("input", { class: `digits${masked ? " mask" : ""}`, inputmode: "numeric", autocomplete: masked ? "off" : "one-time-code", maxlength: n, required: true, "data-1p-ignore": true, "data-lpignore": "true",
    oninput: (ev) => { ev.target.value = ev.target.value.replace(/\D/g, "").slice(0, n); } });
  function resend(action) {
    const b = e("button", { type: "button", class: "linkbtn", onclick: () => run(b, async () => { await api(action); say("ok", "A new code is on its way."); }) }, "Send a new code");
    return b;
  }

  function confirmBrowser() {
    const send = button("Email me a code", () => run(send, async () => {
      await api("device.sendCode");
      const code = digitsInput(6);
      gate("Check your email", `We sent a 6-digit code to ${me.email}. It works for 10 minutes.`, [field("6-digit code", code)], "Confirm this browser", async () => {
        const r = await api("device.confirm", { code: code.value, label: navigator.userAgent.slice(0, 300) });
        device = r.device;
        store.set(DEVICE_KEY, JSON.stringify({ ...devices(), [me.email]: device }));
        await start();
      }, null, resend("device.sendCode"));
    }), "primary wide");
    frame(e("section", { class: "card gate" }, e("h1", {}, "Confirm this browser"),
      e("p", { class: "muted" }, "It's the first time you open the vault here. We'll email you a code once. After that, you only need your PIN on this browser."),
      e("p", { class: "warn" }, "Only do this on your own computer or phone, not a shared one."), send));
  }
  function choosePin(mode, codeSent) {
    const code = digitsInput(6), old = digitsInput(4, true), a = digitsInput(4, true), b = digitsInput(4, true);
    const inputs = [mode === "reset" && field("6-digit code from your email", code), mode === "change" && field("Current PIN", old), field("New 4-digit PIN", a, "Avoid years, repeats and sequences like 1234."), field("Type it again", b)].filter(Boolean);
    gate(mode === "create" ? "Choose your vault PIN" : mode === "reset" ? "Reset your PIN" : "Change your PIN",
      mode === "create" ? "You'll type it every time you open the vault. Don't reuse your phone or bank card PIN." : mode === "reset" ? `We sent a code to ${me.email}.` : "You'll stay signed in to HR.",
      inputs, "Save PIN", async () => {
        if (a.value !== b.value) throw new ApiError("VALIDATION", "The two PINs don't match. Type them again.");
        unlocked(mode === "change" ? await api("pin.change", { old: old.value, pin: a.value }) : await api(`pin.${mode}`, { code: code.value, pin: a.value }));
        say("ok", "Your PIN is saved.");
      }, null, codeSent && resend("pin.sendCode"), mode === "change" && button("Cancel", home));
  }
  function resetPin(message) {
    const send = button("Email me a reset code", () => run(send, async () => { await api("pin.sendCode"); choosePin("reset", true); }), "primary wide");
    frame(e("section", { class: "card gate" }, e("h1", {}, "Reset your PIN"), message && e("p", { class: "err", role: "alert" }, message),
      e("p", { class: "muted" }, "We'll email you a code, then you choose a new PIN. Your saved passwords stay as they are."), send, button("Back", start, "wide")));
  }
  function pinScreen(message) {
    const pin = digitsInput(4, true);
    gate("Enter your PIN", "Your 4-digit vault PIN.", [field("PIN", pin)], "Open vault", async () => unlocked(await api("pin.unlock", { pin: pin.value })), message,
      e("button", { type: "button", class: "linkbtn", onclick: () => resetPin() }, "Forgot PIN"));
    pin.addEventListener("input", () => { if (pin.value.length === 4) pin.form.requestSubmit(); });
  }
  function unlocked(r) { vault = r.vault; lastActive = lastPing = Date.now(); tab = "mine"; home(); }

  // ---- The open vault ----
  let counts = { activity: 0, admin: 0 };
  function home() {
    const body = e("div", {});
    const names = [["mine", "My passwords"], ["general", "General"], ["activity", "Who opened my folder"], me.admin && ["admin", "Admin"]].filter(Boolean);
    const tabs = e("div", { class: "tabs", role: "tablist" });
    const draw = () => tabs.replaceChildren(...names.map(([id, label]) => e("button", { type: "button", role: "tab", class: `tab${tab === id ? " on" : ""}`, "aria-selected": String(tab === id), onclick: () => { tab = id; draw(); show(); } }, label, counts[id] ? e("span", { class: "badge" }, counts[id]) : null)));
    const alert = e("div", {});
    const show = () => run(null, async () => {
      const mine = tab, part = e("div", { class: "stack" });
      body.replaceChildren(e("p", { class: "muted" }, "Loading…"));
      try { await { mine: passwords, general: passwords, activity, admin }[mine](part, show); } catch (err) {
        if (mine === tab && !(err instanceof Stale)) body.replaceChildren(e("div", { class: "card stack" }, e("p", {}, err.message), e("div", {}, button("Try again", show))));
        return;
      }
      if (mine === tab) body.replaceChildren(part);
      draw();
    });
    frame(e("div", { class: "row between" }, e("div", {}, e("h1", {}, "Password Vault"), e("p", { class: "muted" }, "Locks after 5 minutes without activity.")),
      e("div", { class: "row" }, button("Change PIN", () => choosePin("change")), button("Lock now", () => lock(), "primary"))), alert, tabs, body);
    draw(); show();
    run(null, async () => {
      const visits = (await api("activity.list")).filter((v) => v.isNew);
      counts.activity = visits.length;
      if (me.admin) counts.admin = (await api("admin.overview")).requests.filter((r) => r.status === "pending" && !r.mine).length;
      draw();
      alert.replaceChildren(...visits.slice(0, 3).map((v) => {
        const box = e("div", { class: "warn row between notice-visit" }, e("span", { class: "grow" }, `${v.who} was given access to your folder on ${when(v.from)}. Reason: ${v.reason}`),
          button("See what was opened", () => { tab = "activity"; draw(); show(); }, "small"),
          button("OK", (ev) => run(ev.currentTarget, async () => { await api("activity.seen", { id: v.id }); box.remove(); counts.activity--; draw(); }), "small"));
        return box;
      }));
    });
  }

  // One row. `reveal` returns the full item including the password.
  function itemRow(i, reveal, extra = []) {
    const slot = e("div", {});
    let timer = null;
    const hide = () => { clearInterval(timer); hideTimers.delete(timer); timer = null; slot.replaceChildren(); showBtn.textContent = "Show"; };
    const showBtn = button("Show", () => timer ? hide() : run(showBtn, async () => {
      const full = await reveal();
      let left = SHOW_FOR;
      const note = e("dd", { class: "muted small" }, `Hides in ${left} seconds`);
      slot.replaceChildren(e("dl", { class: "open" },
        e("dt", {}, "Password"), e("dd", { class: "pw" }, full.password || "(none)"),
        full.url && [e("dt", {}, "Link"), e("dd", {}, e("a", { href: full.url, target: "_blank", rel: "noopener noreferrer" }, full.url))],
        full.notes && [e("dt", {}, "Notes"), e("dd", {}, full.notes)], e("dt", {}, ""), note));
      showBtn.textContent = "Hide";
      timer = setInterval(() => { left--; if (left <= 0) hide(); else note.textContent = `Hides in ${left} second${left === 1 ? "" : "s"}`; }, 1000);
      hideTimers.add(timer);
    }), "small");
    const copyBtn = button("Copy password", () => run(copyBtn, () => copy(async () => (await reveal()).password, true)), "small");
    const row = e("div", { class: "item" }, e("div", { class: "head" }, e("div", { class: "tile", "aria-hidden": "true" }, [...i.title][0].toUpperCase()),
      e("div", { class: "who grow" }, e("b", {}, i.title), i.username && e("span", { class: "muted small" }, i.username)),
      e("div", { class: "row acts" }, i.username && button("Copy username", () => run(null, () => copy(i.username)), "small"), copyBtn, showBtn, ...extra)), slot);
    row.dataset.find = `${i.title} ${i.username} ${i.url}`.toLowerCase();
    return row;
  }

  async function passwords(part, refresh) {
    const scope = tab, items = await api("items.list", { scope }), canEdit = scope === "mine" || me.admin;
    const rows = items.map((i) => itemRow(i, () => api("items.reveal", { id: i.id }), canEdit ? [
      button("Edit", (ev) => run(ev.currentTarget, async () => itemForm(scope, refresh, await api("items.reveal", { id: i.id }))), "small"),
      button("Delete", () => ask(`Delete "${i.title}"?`, scope === "general" ? "It will be gone for everyone. This can't be undone." : "This can't be undone.", "Delete", async () => { await api("items.delete", { id: i.id }); say("ok", "Deleted."); refresh(); }), "small danger"),
    ] : []));
    const none = e("p", { class: "empty", hidden: true }, "Nothing matches your search.");
    const search = e("input", { type: "search", placeholder: "Search by name, username or link", "aria-label": "Search", oninput: () => {
      const q = search.value.trim().toLowerCase();
      for (const r of rows) r.hidden = !r.dataset.find.includes(q);
      none.hidden = rows.some((r) => !r.hidden);
    } });
    part.append(
      e("p", { class: "muted" }, scope === "mine" ? "Only you can see these. If an admin is ever given access, you get an email and see everything they opened." : canEdit ? "Everyone at iSkala can view these. Only admins can change them." : "Shared with everyone at iSkala. Ask an admin to add or change something."),
      e("div", { class: "bar" }, e("div", { class: "grow" }, items.length ? search : null), canEdit && button("Add password", () => itemForm(scope, refresh), "primary")),
      e("section", { class: "card list" }, ...rows, none, !items.length && e("p", { class: "empty" }, scope === "mine" ? "No passwords yet. Add your first one." : "No shared passwords yet.")));
  }

  function dialog(title, ...kids) {
    const d = e("dialog", { "aria-label": title, onclose: () => d.remove() }, e("div", { class: "stack" }, e("h2", {}, title), ...kids));
    document.body.append(d); d.showModal();
    return d;
  }
  function formDialog(title, kids, label, onSubmit, cls = "primary") {
    const errBox = e("p", { class: "err", role: "alert", hidden: true }), go = e("button", { class: `btn ${cls}` }, label);
    const d = dialog(title, e("form", { class: "stack", novalidate: true, onsubmit: (ev) => { ev.preventDefault(); errBox.hidden = true; run(go, async () => { await onSubmit(); d.close(); }, (m) => { errBox.textContent = m; errBox.hidden = false; }); } },
      ...kids, errBox, e("div", { class: "row end" }, button("Cancel", () => d.close()), go)));
    return d;
  }
  const ask = (title, message, label, fn) => formDialog(title, [e("p", { class: "muted" }, message)], label, fn, "danger");

  function strongPassword() {
    const sets = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!@#$%*-_=+?"], all = sets.join("");
    const pick = (s) => { const max = 256 - (256 % s.length), b = new Uint8Array(1); do crypto.getRandomValues(b); while (b[0] >= max); return s[b[0] % s.length]; };
    for (;;) { const p = Array.from({ length: 20 }, () => pick(all)).join(""); if (sets.every((s) => [...p].some((c) => s.includes(c)))) return p; }
  }
  function itemForm(scope, refresh, i) {
    const t = (v, max, more) => { const n = e("input", { maxlength: max, autocomplete: "off", "data-1p-ignore": true, "data-lpignore": "true", ...more }); n.value = v || ""; return n; };
    const title = t(i?.title, 120, { required: true }), username = t(i?.username, 200), url = t(i?.url, 500, { inputmode: "url" }), password = t(i?.password, 1000, { class: "pw mask", spellcheck: "false" });
    const notes = e("textarea", { rows: 3, maxlength: 4000 }); notes.value = i?.notes || "";
    const eye = button("Show", () => { eye.textContent = password.classList.toggle("mask") ? "Show" : "Hide"; }, "small");
    const make = button("Make a strong one", () => { password.value = strongPassword(); password.classList.remove("mask"); eye.textContent = "Hide"; }, "small");
    formDialog(i ? "Edit password" : scope === "general" ? "Add a shared password" : "Add a password", [
      scope === "general" && e("p", { class: "warn" }, "Everyone at iSkala will be able to see this password."),
      field("Name", title, "For example: Clay, company Canva"), field("Username or email", username), e("div", { class: "field" }, field("Password", password), e("div", { class: "row" }, eye, make)), field("Link", url), field("Notes", notes),
    ], "Save", async () => {
      await api("items.save", { id: i?.id, version: i?.version, scope, title: title.value, username: username.value, password: password.value, url: url.value, notes: notes.value });
      say("ok", "Saved."); refresh();
    });
  }

  async function activity(part) {
    const visits = await api("activity.list");
    part.append(e("p", { class: "muted" }, "An admin can only view your folder after another admin approves it, for 1 hour, and never change it."));
    if (!visits.length) part.append(e("section", { class: "card" }, e("p", { class: "empty" }, "Nobody has opened your folder.")));
    for (const v of visits) {
      part.append(e("section", { class: "card" }, e("div", { class: "row between" }, e("h2", {}, v.who), v.isNew && e("span", { class: "chip pending" }, "New")),
        e("p", { class: "muted" }, `${when(v.from)} to ${clock(v.until)}, approved by ${v.approvedBy}`), e("p", {}, `Reason: ${v.reason}`),
        v.views.length ? e("ul", { class: "views" }, ...v.views.map((x) => e("li", {}, e("time", {}, when(x.at)), e("span", {}, x.opened ? "Opened your folder and saw the list of names and usernames" : `Saw the password of "${x.title}"`)))) : e("p", { class: "muted small" }, "They didn't open anything.")));
      if (v.isNew) { await api("activity.seen", { id: v.id }); counts.activity = Math.max(0, counts.activity - 1); }
    }
    document.querySelectorAll(".notice-visit").forEach((n) => n.remove());
  }

  async function admin(part, refresh) {
    const o = await api("admin.overview"), waiting = o.requests.filter((r) => r.status === "pending" && !r.mine), mine = o.requests.filter((r) => r.mine && (r.status === "open" || r.status === "pending"));
    counts.admin = waiting.length;
    const decide = (r, approve) => run(null, async () => { await api("access.decide", { id: r.id, approve }); say("ok", approve ? `Approved. ${r.owner} was emailed.` : "Rejected."); refresh(); });
    part.append(e("section", { class: "card" }, e("div", { class: "row between" }, e("div", { class: "grow" }, e("h2", {}, "Your authenticator app"), e("p", { class: "muted" }, o.totp ? "Connected. You need a code from it to ask for access to a folder." : "Connect one before you can ask for access to someone's folder.")), button(o.totp ? "Replace" : "Set it up", () => setupTotp(o.totp, refresh), o.totp ? "" : "primary"))));
    if (waiting.length) part.append(e("section", { class: "card" }, e("h2", {}, "Waiting for your decision"), ...waiting.map((r) => e("div", { class: "item" }, e("div", { class: "head" },
      e("div", { class: "who grow" }, e("b", {}, `${r.who} wants to open ${r.owner}'s folder`), e("span", { class: "muted small" }, `Reason: ${r.reason}`)),
      e("div", { class: "row acts" }, button("Reject", () => decide(r, false), "small"), button("Approve", () => ask(`Let ${r.who} view ${r.owner}'s folder?`, `They can view every password in it for 1 hour, but not change anything. ${r.owner} will get an email.`, "Approve", async () => { await api("access.decide", { id: r.id, approve: true }); say("ok", `Approved. ${r.owner} was emailed.`); refresh(); }), "small primary")))))));
    if (mine.length) part.append(e("section", { class: "card" }, e("h2", {}, "Your requests"), ...mine.map((r) => e("div", { class: "item" }, e("div", { class: "head" },
      e("div", { class: "who grow" }, e("b", {}, r.owner), e("span", { class: "muted small" }, r.status === "open" ? `You can view it until ${clock(r.until)}` : "Waiting for another admin to approve")),
      r.status === "open" ? button("Open folder", () => run(null, async () => { const f = await api("access.open", { id: r.id }); part.replaceChildren(...folder(r, f, refresh)); }), "small primary") : e("span", { class: "chip pending" }, "Waiting"))))));
    const busy = new Set(mine.map((r) => r.ownerId));
    part.append(e("section", { class: "card" }, e("h2", {}, "People's folders"), e("p", { class: "muted" }, "You can't see inside without another admin's approval."), ...o.folders.map((f) => e("div", { class: "item" }, e("div", { class: "head" },
      e("div", { class: "who grow" }, e("b", {}, f.name), e("span", { class: "muted small" }, `${f.items} password${f.items === 1 ? "" : "s"}${f.active ? "" : " · no longer active in HR"}`)),
      busy.has(f.id) || !f.items ? null : button("Ask for access", () => o.totp ? requestAccess(f, refresh) : say("error", "Set up your authenticator app first."), "small"))))));
    const past = o.requests.filter((r) => r.status !== "pending");
    if (past.length) part.append(e("section", { class: "card" }, e("h2", {}, "Last 30 days"), ...past.map((r) => e("div", { class: "item" }, e("div", { class: "head" },
      e("div", { class: "who grow" }, e("b", {}, `${r.who} → ${r.owner}`), e("span", { class: "muted small" }, `${when(r.at)} · ${r.reason}${r.by ? ` · decided by ${r.by}` : ""}`)),
      e("span", { class: `chip ${r.status === "open" ? "open-now" : r.status}` }, { open: "Open now", ended: "Ended", rejected: "Rejected", expired: "Lapsed" }[r.status]))))));
  }
  function folder(r, f, refresh) {
    return [e("div", { class: "info row between" }, e("span", { class: "grow" }, `${f.owner}'s folder. View only, until ${clock(f.until)}. ${f.owner} sees everything you open.`), button("Close folder", refresh, "small")),
      e("section", { class: "card list" }, ...f.items.map((i) => itemRow(i, () => api("access.reveal", { id: r.id, itemId: i.id }))), !f.items.length && e("p", { class: "empty" }, "This folder is empty."))];
  }
  function requestAccess(f, refresh) {
    const reason = e("textarea", { rows: 3, maxlength: 500 }), code = digitsInput(6);
    formDialog(`Ask to open ${f.name}'s folder`, [e("p", { class: "muted" }, `Another admin has to approve. ${f.name} will see your reason and everything you open.`), field("Reason", reason), field("Code from your authenticator app", code)], "Send request", async () => {
      const r = await api("access.request", { ownerId: f.id, reason: reason.value, code: code.value });
      say(r.askedOthers ? "ok" : "error", r.askedOthers ? "Sent. The other admins got an email." : "Saved, but no other admin has an active HR account to approve it."); refresh();
    });
  }
  function setupTotp(replace, refresh) {
    const pin = digitsInput(4, true), old = digitsInput(6);
    formDialog(replace ? "Replace your authenticator" : "Set up your authenticator", [field("Your vault PIN", pin), replace && field("Code from the authenticator you have now", old)], "Continue", async () => {
      const r = await api("totp.begin", { pin: pin.value, code: replace ? old.value : undefined });
      const n = r.qr.length, c = e("canvas", { class: "qr", width: n + 8, height: n + 8, role: "img", "aria-label": "QR code for your authenticator app" }), g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, n + 8, n + 8); g.fillStyle = "#000";
      r.qr.forEach((line, y) => [...line].forEach((v, x) => { if (v === "1") g.fillRect(x + 4, y + 4, 1, 1); }));
      const code = digitsInput(6);
      formDialog("Scan this code", [e("p", { class: "muted" }, "Open Google Authenticator, Microsoft Authenticator or a similar app, add an account and scan this."), c, e("p", { class: "small muted" }, "Can't scan? Type this key instead:"), e("p", { class: "secret" }, r.secret.match(/.{1,4}/g).join(" ")), field("6-digit code the app shows", code)], "Finish", async () => {
        await api("totp.confirm", { code: code.value }); say("ok", "Your authenticator is connected."); refresh();
      });
    });
  }

  start();
})();
