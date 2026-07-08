/* =========================================================================
   TrukMate — frontend application logic (vanilla JS).

   Talks to the Flask JSON API (session-cookie auth), manages auth state and
   renders two experiences from the same codebase:
     * a mobile-style app for DRIVERS (dashboard, log trip, my trips,
       messages, profile);
     * a sidebar dashboard for the MANAGER (fleet stats & charts, trip review,
       drivers, trucks, reports, messages, settings).

   Everything hangs off a single `App` IIFE so nothing leaks to `window`.
   ========================================================================= */
(function () {
  "use strict";

  const API_BASE = "/api";

  /* ------------------------------- API ------------------------------- */
  const api = {
    async request(path, { method = "GET", body } = {}) {
      const opts = { method, headers: { "Content-Type": "application/json" }, credentials: "include" };
      if (body !== undefined) opts.body = JSON.stringify(body);
      const res = await fetch(API_BASE + path, opts);
      let payload = null;
      try { payload = await res.json(); } catch (_) { payload = null; }
      if (!res.ok) {
        const err = new Error((payload && payload.error) || `Request failed (${res.status}).`);
        err.status = res.status;
        err.details = (payload && payload.details) || {};
        throw err;
      }
      return payload;
    },
    get(p) { return this.request(p); },
    post(p, body) { return this.request(p, { method: "POST", body }); },
    put(p, body) { return this.request(p, { method: "PUT", body }); },
    del(p) { return this.request(p, { method: "DELETE" }); },
  };

  /* ------------------------------ State ------------------------------ */
  const state = {
    user: null,
    currency: "KES",
    driverView: "dashboard",
    managerView: "dashboard",
    tripFilter: "all",
    activeThreadDriver: null, // manager messaging
  };

  /* ----------------------------- Helpers ----------------------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const authScreen = $("#auth-screen");
  const appRoot = $("#app");

  const MATERIAL_COLORS = { Sand: "#2f5bd6", Ballast: "#7aa0f0", Hardcore: "#0b1f4d", Other: "#c3d0ec" };
  const STATUS_LABEL = { pending: "Pending", approved: "Approved", declined: "Declined" };

  function icon(name, cls = "") { return `<svg class="icon ${cls}"><use href="#i-${name}"></use></svg>`; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function initials(name) {
    return (name || "?").split(/\s+/).slice(0, 2).map((p) => p[0] || "").join("").toUpperCase();
  }
  function money(n, { sign = false } = {}) {
    const v = Number(n || 0);
    const s = state.currency + " " + Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 });
    if (sign && v > 0) return "+" + s;
    if (sign && v < 0) return "- " + s;
    return s;
  }
  function fmtDate(iso) {
    if (!iso) return "";
    const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  }
  function fmtTime(t) { return t || ""; }
  function timeAgoOrTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }

  function toast(msg, kind = "") {
    const root = $("#toast-root");
    const t = document.createElement("div");
    t.className = "toast " + kind;
    t.innerHTML = (kind === "ok" ? icon("check-circle") : kind === "err" ? icon("alert") : "") + `<span>${esc(msg)}</span>`;
    root.appendChild(t);
    setTimeout(() => { t.style.opacity = "0"; t.style.transition = "opacity .3s"; setTimeout(() => t.remove(), 300); }, 2600);
  }

  /* ------------------------------ Modal ------------------------------ */
  function openModal(title, bodyHtml, footHtml = "") {
    const root = $("#modal-root");
    root.innerHTML = `
      <div class="modal-overlay">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-head"><h3>${esc(title)}</h3>
            <button class="btn-icon" data-close>${icon("x")}</button></div>
          <div class="modal-body">${bodyHtml}</div>
          ${footHtml ? `<div class="modal-foot">${footHtml}</div>` : ""}
        </div>
      </div>`;
    const overlay = $(".modal-overlay", root);
    const close = () => (root.innerHTML = "");
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
    root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
    return { root, close };
  }
  function confirmModal(title, message, onYes, { danger = true } = {}) {
    const { root, close } = openModal(title, `<p style="margin:0;color:#475569">${esc(message)}</p>`,
      `<button class="btn btn-outline" data-close>Cancel</button>
       <button class="btn ${danger ? "btn-red" : "btn-primary"}" data-yes>Confirm</button>`);
    $("[data-yes]", root).addEventListener("click", async () => { await onYes(); close(); });
  }

  /* =================================================================== */
  /*                              AUTH                                   */
  /* =================================================================== */
  function bindLogin() {
    const form = $("#login-form");
    const errEl = $("#login-error");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errEl.textContent = "";
      const fd = new FormData(form);
      try {
        const { data } = await api.post("/auth/login", {
          email: fd.get("email"), password: fd.get("password"), remember: !!fd.get("remember"),
        });
        state.user = data;
        await afterLogin();
      } catch (err) { errEl.textContent = err.message; }
    });
    document.querySelectorAll(".demo-buttons button").forEach((b) =>
      b.addEventListener("click", () => {
        form.email.value = b.dataset.email;
        form.password.value = b.dataset.pass;
        form.requestSubmit();
      }));
  }

  async function afterLogin() {
    authScreen.classList.add("hidden");
    appRoot.classList.remove("hidden");
    try { const c = await api.get("/config"); state.currency = c.data.currency || "KES"; } catch (_) {}
    if (state.user.role === "manager") { state.managerView = "dashboard"; renderManager(); }
    else { state.driverView = "dashboard"; renderDriver(); }
  }

  async function logout() {
    try { await api.post("/auth/logout"); } catch (_) {}
    state.user = null;
    appRoot.classList.add("hidden");
    appRoot.innerHTML = "";
    authScreen.classList.remove("hidden");
    $("#login-form").reset();
  }

  /* =================================================================== */
  /*                          DRIVER  EXPERIENCE                         */
  /* =================================================================== */
  const DRIVER_NAV = [
    { key: "dashboard", label: "Home", icon: "home" },
    { key: "trips", label: "Trips", icon: "file" },
    { key: "messages", label: "Messages", icon: "message" },
    { key: "profile", label: "Profile", icon: "user" },
  ];
  const DRIVER_TITLES = {
    dashboard: "Dashboard", newtrip: "New Trip", summary: "Trip Summary",
    trips: "My Trips", messages: "Messages", profile: "Profile",
  };

  function renderDriver() {
    appRoot.className = "app";
    appRoot.innerHTML = `
      <div class="driver-shell"><div class="driver-app">
        <div class="driver-topbar" id="d-topbar"></div>
        <div class="driver-view" id="d-view"><div class="spinner"></div></div>
        <div class="driver-bottomnav" id="d-nav"></div>
      </div></div>`;
    renderDriverNav();
    driverGo(state.driverView);
  }

  function renderDriverTopbar(view, { back = false } = {}) {
    const tb = $("#d-topbar");
    const left = back
      ? `<button class="btn-icon" id="d-back">${icon("back")}</button>`
      : `<div class="title">${icon("truck")} TrukMate</div>`;
    tb.innerHTML = `
      ${left}
      ${back ? `<div class="title" style="font-size:1.05rem">${esc(DRIVER_TITLES[view] || "")}</div>` : ""}
      <div class="actions">
        <button class="btn-icon dot-badge" id="d-noti" data-count="0">${icon("bell")}</button>
      </div>`;
    if (back) $("#d-back").addEventListener("click", () => driverGo("dashboard"));
    $("#d-noti").addEventListener("click", () => showNotifications($("#d-noti")));
    refreshNotiBadge($("#d-noti"));
  }

  function renderDriverNav() {
    const nav = $("#d-nav");
    nav.innerHTML = DRIVER_NAV.map((n) =>
      `<button data-nav="${n.key}" class="${state.driverView === n.key || (n.key === "trips" && ["newtrip", "summary"].includes(state.driverView)) ? "active" : ""}">
        ${icon(n.icon)}<span>${n.label}</span></button>`).join("");
    nav.querySelectorAll("[data-nav]").forEach((b) =>
      b.addEventListener("click", () => driverGo(b.dataset.nav)));
  }

  async function driverGo(view) {
    state.driverView = view;
    renderDriverNav();
    const back = ["newtrip", "summary"].includes(view);
    renderDriverTopbar(view, { back });
    const v = $("#d-view");
    v.innerHTML = `<div class="spinner"></div>`;
    try {
      if (view === "dashboard") await driverDashboard(v);
      else if (view === "trips") await driverTrips(v);
      else if (view === "newtrip") driverNewTrip(v);
      else if (view === "messages") await driverMessages(v);
      else if (view === "profile") await driverProfile(v);
    } catch (err) { v.innerHTML = errorBlock(err); }
  }

  function errorBlock(err) {
    return `<div class="empty">${icon("alert")}<p>${esc(err.message || "Something went wrong.")}</p></div>`;
  }

  async function driverDashboard(v) {
    const { data: s } = await api.get("/dashboard/stats");
    const truck = s.assigned_truck;
    v.innerHTML = `
      <div class="card truck-hero">
        <div class="truck-ico">${icon("truck", "icon-lg")}</div>
        <div>
          <div class="assigned">Assigned Truck</div>
          <div class="reg">${truck ? esc(truck.reg_number) : "—"}</div>
          <div class="muted">${truck ? esc(truck.name || truck.make || "") : "No truck assigned"}</div>
        </div>
      </div>
      <div class="date-strip">
        <div><div class="lbl">Today's Date</div><div class="val">${fmtDate(s.today)}</div></div>
        ${icon("calendar", "icon-lg")}
      </div>
      <div class="stat-grid">
        ${statTile("Trips Today", s.trips_today, "truck", "chip-blue")}
        ${statTile("Pending Trips", s.pending_trips, "clock", "chip-amber")}
        ${statTile("Approved Trips", s.approved_trips, "check", "chip-green")}
        ${statTile("Declined Trips", s.declined_trips, "x", "chip-red")}
      </div>
      <div class="earnings-card">
        <div><div class="lbl">Total Earnings</div><div class="val">${money(s.total_earnings)}</div></div>
        <div class="round-ico">${icon("cash")}</div>
      </div>
      <button class="btn btn-primary btn-block" id="d-new" style="margin-top:16px">${icon("plus")} Log New Trip</button>
      <button class="link-row" id="d-to-noti">
        <div class="li-ico">${icon("bell")}</div>
        <div class="li-body"><div class="li-title">Notifications</div><div class="li-sub" id="noti-sub">View recent alerts</div></div>
        ${icon("chevron", "icon-chevron")}
      </button>
      <button class="link-row" id="d-to-msg">
        <div class="li-ico">${icon("message")}</div>
        <div class="li-body"><div class="li-title">Messages from Manager</div><div class="li-sub" id="msg-sub">Open your chat</div></div>
        ${icon("chevron", "icon-chevron")}
      </button>`;
    $("#d-new").addEventListener("click", () => driverGo("newtrip"));
    $("#d-to-msg").addEventListener("click", () => driverGo("messages"));
    $("#d-to-noti").addEventListener("click", () => showNotifications($("#d-noti")));
    // Fill message/notification subtitles.
    api.get("/messages/unread-count").then(({ data }) => {
      if (data.unread) $("#msg-sub").textContent = `You have ${data.unread} unread message${data.unread > 1 ? "s" : ""}`;
    }).catch(() => {});
    api.get("/notifications").then((r) => {
      if (r.unread) $("#noti-sub").textContent = `You have ${r.unread} new notification${r.unread > 1 ? "s" : ""}`;
    }).catch(() => {});
  }

  function statTile(label, val, ic, chip) {
    return `<div class="stat-tile">
      <div class="stat-top"><span class="lbl">${label}</span>
        <span class="stat-chip ${chip}">${icon(ic, "icon-sm")}</span></div>
      <div class="val">${val}</div></div>`;
  }

  function driverNewTrip(v, prefill = {}) {
    const today = new Date().toISOString().slice(0, 10);
    const materials = ["Sand", "Ballast", "Hardcore", "Other"];
    v.innerHTML = `
      <form id="trip-form" class="card" style="margin-top:8px">
        <div class="form-grid">
          <label>Date<input type="date" name="date" value="${prefill.date || today}" required></label>
          <label>Time<input type="time" name="time" value="${prefill.time || ""}"></label>
        </div>
        <label>Delivery Location
          <input name="delivery_location" placeholder="e.g. Mavoko Quarry" value="${esc(prefill.delivery_location || "")}" required></label>
        <label>Material Carried
          <select name="material">${materials.map((m) => `<option ${prefill.material === m ? "selected" : ""}>${m}</option>`).join("")}</select></label>
        <label>Number of Trips
          <input type="number" name="number_of_trips" min="1" value="${prefill.number_of_trips || 1}"></label>
        <label>Amount Earned from the Load
          <input type="number" name="amount_earned" min="0" step="1" placeholder="18000" value="${prefill.amount_earned || ""}" required></label>
        <div class="section-title" style="color:var(--blue);margin:6px 2px">Expenses</div>
        <div class="form-grid">
          <label>Fuel Cost<input type="number" name="fuel_cost" min="0" placeholder="0" value="${prefill.fuel_cost || ""}"></label>
          <label>Cess Fee <span class="field-hint">(optional)</span><input type="number" name="cess_fee" min="0" placeholder="0" value="${prefill.cess_fee || ""}"></label>
          <label>Loader Charges <span class="field-hint">(optional)</span><input type="number" name="loader_charges" min="0" placeholder="0" value="${prefill.loader_charges || ""}"></label>
          <label>Mileage Fee<input type="number" name="mileage_fee" min="0" placeholder="0" value="${prefill.mileage_fee || ""}"></label>
        </div>
        <label>Other Expenses <span class="field-hint">(optional)</span>
          <input type="number" name="other_expenses" min="0" placeholder="0" value="${prefill.other_expenses || ""}"></label>
        <label>Remarks <span class="field-hint">(optional)</span>
          <input name="remarks" placeholder="Smooth trip. No issues." value="${esc(prefill.remarks || "")}"></label>
        <p class="form-error" id="trip-err"></p>
        <button class="btn btn-primary btn-block" type="submit">Submit Trip</button>
      </form>`;
    $("#trip-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd.entries());
      try {
        const { data } = await api.post("/trips", body);
        toast("Trip submitted for review", "ok");
        driverShowSummary(data.id);
        refreshNotiBadge($("#d-noti"));
      } catch (err) { $("#trip-err").textContent = err.message; }
    });
  }

  async function driverShowSummary(tripId) {
    state.driverView = "summary";
    renderDriverNav();
    renderDriverTopbar("summary", { back: true });
    const v = $("#d-view");
    v.innerHTML = `<div class="spinner"></div>`;
    const { data: t } = await api.get(`/trips/${tripId}`);
    v.innerHTML = tripSummaryHtml(t, { driver: true });
    bindTripSummaryActions(v, t);
  }

  function tripSummaryHtml(t, { driver = false } = {}) {
    return `
      <div class="card" style="margin-top:8px">
        <div class="summary-row"><span class="k">Amount Earned</span><span class="v pos">${money(t.amount_earned)}</span></div>
        ${expRow("Fuel Cost", t.fuel_cost)}
        ${expRow("Cess Fee", t.cess_fee)}
        ${expRow("Loader Charges", t.loader_charges)}
        ${expRow("Mileage Fee", t.mileage_fee)}
        ${expRow("Other Expenses", t.other_expenses)}
      </div>
      <div class="card">
        <div class="summary-total"><span>Total Expenses</span><span>${money(t.total_expenses)}</span></div>
        <div class="summary-profit"><span class="k">Profit</span>
          <span class="big ${t.profit >= 0 ? "pos" : "neg"}">${money(t.profit, { sign: t.profit < 0 })}</span></div>
      </div>
      <div class="card">
        <div class="summary-row"><span class="k">Location</span><span class="v">${esc(t.delivery_location)}</span></div>
        <div class="summary-row"><span class="k">Material</span><span class="v">${esc(t.material)} · ${t.number_of_trips} trip(s)</span></div>
        <div class="summary-row"><span class="k">Date</span><span class="v">${fmtDate(t.date)} ${fmtTime(t.time)}</span></div>
        ${t.remarks ? `<div class="summary-row"><span class="k">Remarks</span><span class="v">${esc(t.remarks)}</span></div>` : ""}
        <div class="summary-row"><span class="k">Status</span><span class="badge badge-${t.status}">${STATUS_LABEL[t.status]}</span></div>
        ${t.review_note ? `<div class="summary-row"><span class="k">Manager note</span><span class="v">${esc(t.review_note)}</span></div>` : ""}
      </div>
      ${driver && t.status === "pending" ? `
        <div style="display:flex;gap:10px;margin-top:6px">
          <button class="btn btn-outline btn-block" data-edit>${icon("edit", "icon-sm")} Edit</button>
          <button class="btn btn-red btn-block" data-del>${icon("trash", "icon-sm")} Delete</button>
        </div>` : ""}
      <button class="btn btn-primary btn-block" data-mytrips style="margin-top:12px">View My Trips</button>`;
  }
  function expRow(label, val) {
    return `<div class="summary-row"><span class="k">${label}</span><span class="v neg">- ${money(val)}</span></div>`;
  }

  function bindTripSummaryActions(v, t) {
    const my = v.querySelector("[data-mytrips]");
    if (my) my.addEventListener("click", () => driverGo("trips"));
    const ed = v.querySelector("[data-edit]");
    if (ed) ed.addEventListener("click", () => {
      state.driverView = "newtrip"; renderDriverNav(); renderDriverTopbar("newtrip", { back: true });
      const view = $("#d-view");
      driverNewTrip(view, t);
      // Switch the form to update mode.
      const form = $("#trip-form");
      form.querySelector("button[type=submit]").textContent = "Update Trip";
      form.addEventListener("submit", (e) => e.stopImmediatePropagation(), { capture: true });
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(form).entries());
        try { await api.put(`/trips/${t.id}`, body); toast("Trip updated", "ok"); driverShowSummary(t.id); }
        catch (err) { $("#trip-err").textContent = err.message; }
      });
    });
    const del = v.querySelector("[data-del]");
    if (del) del.addEventListener("click", () =>
      confirmModal("Delete trip", "This pending trip will be permanently removed.", async () => {
        await api.del(`/trips/${t.id}`); toast("Trip deleted", "ok"); driverGo("trips");
      }));
  }

  async function driverTrips(v) {
    const tabs = ["all", "pending", "approved", "declined"];
    const { data: trips } = await api.get(`/trips?status=${state.tripFilter}`);
    v.innerHTML = `
      <button class="btn btn-primary btn-block" id="d-add" style="margin:8px 0 4px">${icon("plus")} Log New Trip</button>
      <div class="tabs">${tabs.map((t) =>
        `<button data-tab="${t}" class="${state.tripFilter === t ? "active" : ""}">${t[0].toUpperCase() + t.slice(1)}</button>`).join("")}</div>
      <div id="trip-list">${trips.length ? trips.map(tripItemHtml).join("") : emptyHtml("No trips yet", "file")}</div>`;
    $("#d-add").addEventListener("click", () => driverGo("newtrip"));
    v.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
      state.tripFilter = b.dataset.tab; driverGo("trips");
    }));
    v.querySelectorAll("[data-trip]").forEach((el) =>
      el.addEventListener("click", () => driverShowSummary(Number(el.dataset.trip))));
  }

  function tripItemHtml(t) {
    return `<button class="trip-item" data-trip="${t.id}">
      <div class="trip-head">
        <div><span class="trip-date">${fmtDate(t.date)}</span><span class="trip-time">${fmtTime(t.time)}</span></div>
        <span class="trip-amt ${t.profit >= 0 ? "pos" : "neg"}">${money(t.profit, { sign: t.profit < 0 })}</span>
      </div>
      <div class="trip-sub">
        <span><span class="loc">${esc(t.delivery_location)}</span> · ${esc(t.material)} · ${t.number_of_trips} trip(s)</span>
        <span class="badge badge-${t.status}">${STATUS_LABEL[t.status]}</span>
      </div></button>`;
  }
  function emptyHtml(msg, ic = "file") { return `<div class="empty">${icon(ic)}<p>${esc(msg)}</p></div>`; }

  async function driverProfile(v) {
    const u = state.user;
    const truck = u.truck;
    v.innerHTML = `
      <div class="card">
        <div class="profile-head">
          <div class="avatar">${initials(u.name)}</div>
          <div class="name">${esc(u.name)}</div>
          <span class="badge badge-active">Driver</span>
        </div>
      </div>
      <div class="card">
        <div class="profile-row"><span class="k">Email</span><span class="v">${esc(u.email)}</span></div>
        <div class="profile-row"><span class="k">Phone</span><span class="v">${esc(u.phone || "—")}</span></div>
        <div class="profile-row"><span class="k">Assigned Truck</span><span class="v">${truck ? esc(truck.reg_number) : "—"}</span></div>
        <div class="profile-row"><span class="k">Truck Model</span><span class="v">${truck ? esc(truck.name || truck.make || "—") : "—"}</span></div>
      </div>
      <button class="btn btn-outline btn-block" id="p-edit" style="margin-top:6px">${icon("edit", "icon-sm")} Edit Profile</button>
      <button class="btn btn-red btn-block" id="p-logout" style="margin-top:10px">${icon("logout", "icon-sm")} Log Out</button>`;
    $("#p-logout").addEventListener("click", logout);
    $("#p-edit").addEventListener("click", editProfileModal);
  }

  /* -------- Driver + Manager shared: chat rendering -------- */
  function chatHtml(peerName, peerRole, messages, myId) {
    const bubbles = messages.length
      ? messages.map((m) => `
        <div class="bubble ${m.sender_id === myId ? "me" : "them"}">
          ${esc(m.body)}<span class="ts">${timeAgoOrTime(m.created_at)}</span></div>`).join("")
      : `<div class="empty">${icon("message")}<p>No messages yet. Say hello!</p></div>`;
    return `
      <div class="chat-wrap">
        <div class="chat-peer">
          <div class="avatar-sm">${initials(peerName)}</div>
          <div><div class="name">${esc(peerName)}</div><div class="status">${peerRole}</div></div>
        </div>
        <div class="chat-body" id="chat-body">${bubbles}</div>
        <form class="chat-input" id="chat-form">
          <input name="body" placeholder="Type a message..." autocomplete="off" required>
          <button class="send-btn" type="submit">${icon("send", "icon-sm")}</button>
        </form>
      </div>`;
  }

  async function driverMessages(v) {
    const { data: messages } = await api.get("/messages");
    v.innerHTML = chatHtml("Manager", "Manager", messages, state.user.id);
    scrollChat();
    $("#chat-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = e.target.body; const body = input.value.trim();
      if (!body) return; input.value = "";
      try { await api.post("/messages", { body }); await driverMessages(v); }
      catch (err) { toast(err.message, "err"); }
    });
  }
  function scrollChat() { const b = $("#chat-body"); if (b) b.scrollTop = b.scrollHeight; }

  /* =================================================================== */
  /*                          MANAGER  EXPERIENCE                        */
  /* =================================================================== */
  const MANAGER_NAV = [
    { key: "dashboard", label: "Dashboard", icon: "dashboard" },
    { key: "trips", label: "Trips", icon: "file" },
    { key: "drivers", label: "Drivers", icon: "users" },
    { key: "trucks", label: "Trucks", icon: "truck" },
    { key: "reports", label: "Reports", icon: "report" },
    { key: "messages", label: "Messages", icon: "message" },
    { key: "settings", label: "Settings", icon: "settings" },
  ];
  const MANAGER_TITLES = {
    dashboard: "Manager Dashboard", trips: "Trips", drivers: "Drivers",
    trucks: "Trucks", reports: "Reports", messages: "Messages", settings: "Settings",
  };

  function renderManager() {
    appRoot.className = "app";
    appRoot.innerHTML = `
      <div class="manager-layout">
        <aside class="sidebar" id="m-sidebar">
          <div class="sidebar-brand"><span class="brand-ico">${icon("truck")}</span> TrukMate</div>
          <nav id="m-nav"></nav>
          <div class="side-foot">
            <button data-nav="logout"><span>${icon("logout")}</span> Logout</button>
          </div>
        </aside>
        <div class="manager-main">
          <div class="manager-topbar">
            <div style="display:flex;align-items:center;gap:12px">
              <button class="btn-icon hamburger" id="m-burger">${icon("menu")}</button>
              <h1 id="m-title">Manager Dashboard</h1>
            </div>
            <div class="tb-actions">
              <button class="btn-icon dot-badge" id="m-noti" data-count="0">${icon("bell")}</button>
              <div class="avatar-sm">${initials(state.user.name)}</div>
            </div>
          </div>
          <div class="manager-content" id="m-content"><div class="spinner"></div></div>
        </div>
      </div>`;
    renderManagerNav();
    $("#m-noti").addEventListener("click", () => showNotifications($("#m-noti")));
    $("#m-burger").addEventListener("click", () => $("#m-sidebar").classList.toggle("open"));
    refreshNotiBadge($("#m-noti"));
    managerGo(state.managerView);
  }

  function renderManagerNav() {
    $("#m-nav").innerHTML = MANAGER_NAV.map((n) =>
      `<button data-nav="${n.key}" class="${state.managerView === n.key ? "active" : ""}">
        <span>${icon(n.icon)}</span> ${n.label}</button>`).join("");
    document.querySelectorAll("#m-sidebar [data-nav]").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.nav === "logout") return logout();
        $("#m-sidebar").classList.remove("open");
        managerGo(b.dataset.nav);
      }));
  }

  async function managerGo(view) {
    state.managerView = view;
    renderManagerNav();
    $("#m-title").textContent = MANAGER_TITLES[view] || "";
    const c = $("#m-content");
    c.innerHTML = `<div class="spinner"></div>`;
    try {
      if (view === "dashboard") await managerDashboard(c);
      else if (view === "trips") await managerTrips(c);
      else if (view === "drivers") await managerDrivers(c);
      else if (view === "trucks") await managerTrucks(c);
      else if (view === "reports") await managerReports(c);
      else if (view === "messages") await managerMessages(c);
      else if (view === "settings") managerSettings(c);
    } catch (err) { c.innerHTML = errorBlock(err); }
  }

  async function managerDashboard(c) {
    const [{ data: s }, { data: r }, { data: trips }] = await Promise.all([
      api.get("/dashboard/stats"), api.get("/dashboard/reports"), api.get("/trips"),
    ]);
    const recent = trips.slice(0, 6);
    c.innerHTML = `
      <div class="mstat-grid">
        ${mstat("Total Revenue", money(s.total_revenue))}
        ${mstat("Total Expenses", money(s.total_expenses))}
        ${mstat("Total Profit", `<span class="pos">${money(s.total_profit)}</span>`)}
        ${mstat("Total Trips", s.total_trips)}
      </div>
      <div class="mstat-grid" style="margin-top:16px">
        ${mstat("Pending Trips", `<span style="color:var(--amber)">${s.pending_trips}</span>`)}
        ${mstat("Approved Trips", `<span class="pos">${s.approved_trips}</span>`)}
        ${mstat("Declined Trips", `<span class="neg">${s.declined_trips}</span>`)}
        ${mstat("Active Drivers", s.active_drivers)}
      </div>
      <div class="panel-grid">
        <div class="panel"><h3>Profit Overview</h3><div id="line-chart">${lineChart(r.profit_overview)}</div></div>
        <div class="panel"><h3>Trips by Material</h3>${donutChart(r.trips_by_material)}</div>
      </div>
      <div class="panel" style="margin-top:16px">
        <div class="panel-head"><h3>Recent Trips</h3>
          <button class="btn btn-ghost btn-sm" id="view-all">View All ${icon("chevron", "icon-sm")}</button></div>
        <div class="table-wrap">${tripsTable(recent, { compact: true })}</div>
      </div>`;
    $("#view-all").addEventListener("click", () => managerGo("trips"));
  }
  function mstat(label, val) { return `<div class="mstat"><div class="lbl">${label}</div><div class="val">${val}</div></div>`; }

  function tripsTable(trips, { compact = false, actions = false } = {}) {
    if (!trips.length) return emptyHtml("No trips found", "file");
    const rows = trips.map((t) => `
      <tr>
        <td>${fmtDate(t.date)}</td>
        <td>${esc(t.driver_name || "—")}</td>
        <td>${esc(t.truck_reg || "—")}</td>
        <td>${esc(t.delivery_location)}</td>
        <td>${money(t.amount_earned)}</td>
        <td class="${t.profit >= 0 ? "pos" : "neg"}">${money(t.profit, { sign: t.profit < 0 })}</td>
        <td><span class="badge badge-${t.status}">${STATUS_LABEL[t.status]}</span></td>
        ${actions ? `<td><div class="row-actions">
          <button class="btn btn-outline btn-sm" data-view="${t.id}">View</button>
          ${t.status === "pending" ? `
            <button class="btn btn-green btn-sm" data-approve="${t.id}">${icon("check", "icon-sm")}</button>
            <button class="btn btn-red btn-sm" data-decline="${t.id}">${icon("x", "icon-sm")}</button>` : ""}
        </div></td>` : ""}
      </tr>`).join("");
    return `<table class="data"><thead><tr>
      <th>Date</th><th>Driver</th><th>Truck</th><th>Location</th><th>Amount</th><th>Profit</th><th>Status</th>
      ${actions ? "<th></th>" : ""}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  async function managerTrips(c) {
    const tabs = ["all", "pending", "approved", "declined"];
    const { data: trips } = await api.get(`/trips?status=${state.tripFilter}`);
    c.innerHTML = `
      <div class="tabs" style="max-width:520px">${tabs.map((t) =>
        `<button data-tab="${t}" class="${state.tripFilter === t ? "active" : ""}">${t[0].toUpperCase() + t.slice(1)}</button>`).join("")}</div>
      <div class="panel"><div class="table-wrap">${tripsTable(trips, { actions: true })}</div></div>`;
    c.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
      state.tripFilter = b.dataset.tab; managerGo("trips");
    }));
    c.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => managerViewTrip(Number(b.dataset.view))));
    c.querySelectorAll("[data-approve]").forEach((b) => b.addEventListener("click", () => reviewTrip(b.dataset.approve, "approve")));
    c.querySelectorAll("[data-decline]").forEach((b) => b.addEventListener("click", () => declineTripModal(b.dataset.decline)));
  }

  async function reviewTrip(id, action, note) {
    try {
      await api.post(`/trips/${id}/${action}`, note ? { note } : {});
      toast(`Trip ${action === "approve" ? "approved" : "declined"}`, "ok");
      managerGo("trips");
    } catch (err) { toast(err.message, "err"); }
  }
  function declineTripModal(id) {
    const { root, close } = openModal("Decline trip",
      `<label>Reason for the driver <span class="field-hint">(optional)</span>
        <textarea id="dec-note" placeholder="e.g. Expenses too high, please review."></textarea></label>`,
      `<button class="btn btn-outline" data-close>Cancel</button>
       <button class="btn btn-red" data-yes>Decline trip</button>`);
    $("[data-yes]", root).addEventListener("click", async () => {
      await reviewTrip(id, "decline", $("#dec-note", root).value.trim()); close();
    });
  }
  async function managerViewTrip(id) {
    const { data: t } = await api.get(`/trips/${id}`);
    const foot = t.status === "pending"
      ? `<button class="btn btn-red" data-decline>Decline</button>
         <button class="btn btn-green" data-approve>Approve</button>`
      : `<button class="btn btn-outline" data-close>Close</button>`;
    const { root, close } = openModal(`Trip · ${t.driver_name}`,
      `<div style="margin-bottom:10px;color:var(--muted)">${fmtDate(t.date)} ${fmtTime(t.time)} · ${esc(t.truck_reg || "no truck")}</div>`
      + tripSummaryHtml(t).replace('<button class="btn btn-primary btn-block" data-mytrips style="margin-top:12px">View My Trips</button>', ""),
      foot);
    const ap = $("[data-approve]", root); const de = $("[data-decline]", root);
    if (ap) ap.addEventListener("click", async () => { await reviewTrip(id, "approve"); close(); });
    if (de) de.addEventListener("click", async () => { close(); declineTripModal(id); });
  }

  async function managerDrivers(c) {
    const [{ data: drivers }, { data: trucks }] = await Promise.all([api.get("/drivers"), api.get("/trucks")]);
    c.innerHTML = `
      <div class="panel-head"><h3></h3>
        <button class="btn btn-primary" id="add-driver">${icon("plus")} Add Driver</button></div>
      <div class="panel"><div class="table-wrap"><table class="data"><thead><tr>
        <th>Driver</th><th>Contact</th><th>Truck</th><th>Trips</th><th>Approved</th><th>Earnings</th><th>Status</th><th></th>
      </tr></thead><tbody>${drivers.map((d) => `
        <tr>
          <td><div style="display:flex;align-items:center;gap:10px"><div class="avatar-sm">${initials(d.name)}</div>${esc(d.name)}</div></td>
          <td>${esc(d.email)}<br><span style="color:var(--muted)">${esc(d.phone || "")}</span></td>
          <td>${d.truck ? esc(d.truck.reg_number) : "—"}</td>
          <td>${d.total_trips}</td><td>${d.approved_trips}</td>
          <td class="pos">${money(d.total_earnings)}</td>
          <td><span class="badge ${d.is_active ? "badge-active" : "badge-inactive"}">${d.is_active ? "Active" : "Inactive"}</span></td>
          <td><button class="btn btn-outline btn-sm" data-edit="${d.id}">${icon("edit", "icon-sm")}</button></td>
        </tr>`).join("")}</tbody></table></div></div>`;
    $("#add-driver").addEventListener("click", () => driverFormModal(null, trucks));
    c.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
      const d = drivers.find((x) => x.id === Number(b.dataset.edit)); driverFormModal(d, trucks);
    }));
  }

  function driverFormModal(driver, trucks) {
    const isEdit = !!driver;
    const truckOpts = `<option value="">— none —</option>` + trucks.map((t) =>
      `<option value="${t.id}" ${driver && driver.truck && driver.truck.id === t.id ? "selected" : ""}>${esc(t.reg_number)} ${t.name ? "· " + esc(t.name) : ""}</option>`).join("");
    const { root, close } = openModal(isEdit ? "Edit driver" : "Add driver",
      `<form id="drv-form">
        <label>Name<input name="name" value="${esc(driver ? driver.name : "")}" required></label>
        <label>Email<input type="email" name="email" value="${esc(driver ? driver.email : "")}" ${isEdit ? "disabled" : "required"}></label>
        <label>Phone<input name="phone" value="${esc(driver ? driver.phone || "" : "")}"></label>
        <label>${isEdit ? "New Password <span class='field-hint'>(leave blank to keep)</span>" : "Password"}
          <input type="password" name="password" ${isEdit ? "" : "required"}></label>
        <label>Assigned Truck<select name="truck_id">${truckOpts}</select></label>
        ${isEdit ? `<label class="checkbox-row"><input type="checkbox" name="is_active" ${driver.is_active ? "checked" : ""}> Active</label>` : ""}
        <p class="form-error" id="drv-err"></p>
      </form>`,
      `<button class="btn btn-outline" data-close>Cancel</button>
       <button class="btn btn-primary" data-save>${isEdit ? "Save" : "Create driver"}</button>`);
    $("[data-save]", root).addEventListener("click", async () => {
      const form = $("#drv-form", root);
      const body = Object.fromEntries(new FormData(form).entries());
      body.is_active = form.is_active ? form.is_active.checked : true;
      if (isEdit && !body.password) delete body.password;
      try {
        if (isEdit) await api.put(`/drivers/${driver.id}`, body);
        else await api.post("/drivers", body);
        toast(isEdit ? "Driver updated" : "Driver created", "ok"); close(); managerGo("drivers");
      } catch (err) { $("#drv-err", root).textContent = err.message; }
    });
  }

  async function managerTrucks(c) {
    const [{ data: trucks }, { data: drivers }] = await Promise.all([api.get("/trucks"), api.get("/drivers")]);
    c.innerHTML = `
      <div class="panel-head"><h3></h3>
        <button class="btn btn-primary" id="add-truck">${icon("plus")} Add Truck</button></div>
      <div class="panel"><div class="table-wrap"><table class="data"><thead><tr>
        <th>Reg No.</th><th>Model</th><th>Make</th><th>Driver</th><th>Status</th><th></th>
      </tr></thead><tbody>${trucks.map((t) => `
        <tr>
          <td style="font-weight:700">${esc(t.reg_number)}</td>
          <td>${esc(t.name || "—")}</td><td>${esc(t.make || "—")}</td>
          <td>${t.driver ? esc(t.driver.name) : "<span style='color:var(--muted)'>Unassigned</span>"}</td>
          <td><span class="badge ${t.status === "active" ? "badge-active" : "badge-inactive"}">${t.status}</span></td>
          <td><div class="row-actions">
            <button class="btn btn-outline btn-sm" data-edit="${t.id}">${icon("edit", "icon-sm")}</button>
            <button class="btn btn-outline btn-sm" data-del="${t.id}">${icon("trash", "icon-sm")}</button></div></td>
        </tr>`).join("")}</tbody></table></div></div>`;
    $("#add-truck").addEventListener("click", () => truckFormModal(null, drivers));
    c.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
      const t = trucks.find((x) => x.id === Number(b.dataset.edit)); truckFormModal(t, drivers);
    }));
    c.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () =>
      confirmModal("Delete truck", "This truck will be removed from the fleet.", async () => {
        try { await api.del(`/trucks/${b.dataset.del}`); toast("Truck deleted", "ok"); managerGo("trucks"); }
        catch (err) { toast(err.message, "err"); }
      })));
  }

  function truckFormModal(truck, drivers) {
    const isEdit = !!truck;
    const drvOpts = `<option value="">— unassigned —</option>` + drivers.map((d) =>
      `<option value="${d.id}" ${truck && truck.driver && truck.driver.id === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("");
    const { root, close } = openModal(isEdit ? "Edit truck" : "Add truck",
      `<form id="trk-form">
        <label>Registration Number<input name="reg_number" value="${esc(truck ? truck.reg_number : "")}" placeholder="KCM 123A" required></label>
        <div class="form-grid">
          <label>Model / Name<input name="name" value="${esc(truck ? truck.name || "" : "")}" placeholder="Tata Tipper"></label>
          <label>Make<input name="make" value="${esc(truck ? truck.make || "" : "")}" placeholder="Tata"></label>
        </div>
        <label>Status<select name="status">
          <option value="active" ${truck && truck.status === "active" ? "selected" : ""}>Active</option>
          <option value="inactive" ${truck && truck.status === "inactive" ? "selected" : ""}>Inactive</option>
        </select></label>
        <label>Assigned Driver<select name="driver_id">${drvOpts}</select></label>
        <p class="form-error" id="trk-err"></p>
      </form>`,
      `<button class="btn btn-outline" data-close>Cancel</button>
       <button class="btn btn-primary" data-save>${isEdit ? "Save" : "Create truck"}</button>`);
    $("[data-save]", root).addEventListener("click", async () => {
      const body = Object.fromEntries(new FormData($("#trk-form", root)).entries());
      try {
        if (isEdit) await api.put(`/trucks/${truck.id}`, body);
        else await api.post("/trucks", body);
        toast(isEdit ? "Truck updated" : "Truck created", "ok"); close(); managerGo("trucks");
      } catch (err) { $("#trk-err", root).textContent = err.message; }
    });
  }

  async function managerReports(c) {
    const { data: r } = await api.get("/dashboard/reports");
    c.innerHTML = `
      <div class="panel-grid">
        <div class="panel"><h3>Profit Overview (this year)</h3><div id="line-chart">${lineChart(r.profit_overview)}</div></div>
        <div class="panel"><h3>Trips by Material</h3>${donutChart(r.trips_by_material)}</div>
      </div>`;
  }

  function managerSettings(c) {
    const u = state.user;
    c.innerHTML = `
      <div class="panel" style="max-width:520px">
        <h3>Your profile</h3>
        <div class="profile-row"><span class="k">Name</span><span class="v">${esc(u.name)}</span></div>
        <div class="profile-row"><span class="k">Email</span><span class="v">${esc(u.email)}</span></div>
        <div class="profile-row"><span class="k">Phone</span><span class="v">${esc(u.phone || "—")}</span></div>
        <div class="profile-row"><span class="k">Role</span><span class="v">Manager</span></div>
        <button class="btn btn-outline" id="s-edit" style="margin-top:16px">${icon("edit", "icon-sm")} Edit profile</button>
      </div>`;
    $("#s-edit").addEventListener("click", editProfileModal);
  }

  async function managerMessages(c) {
    const { data: threads } = await api.get("/messages/threads");
    if (!state.activeThreadDriver && threads.length) state.activeThreadDriver = threads[0].driver.id;
    c.innerHTML = `
      <div class="panel-grid" style="grid-template-columns: 300px 1fr">
        <div class="panel" style="padding:8px">
          ${threads.length ? threads.map((th) => `
            <button class="link-row" data-thread="${th.driver.id}" style="margin:4px 0;box-shadow:none;background:${th.driver.id === state.activeThreadDriver ? "#f2f6ff" : "#fff"}">
              <div class="avatar-sm">${initials(th.driver.name)}</div>
              <div class="li-body"><div class="li-title">${esc(th.driver.name)}</div>
                <div class="li-sub">${th.last_message ? esc(th.last_message.body.slice(0, 30)) : "No messages"}</div></div>
              ${th.unread ? `<span class="badge badge-declined">${th.unread}</span>` : ""}
            </button>`).join("") : emptyHtml("No drivers yet", "users")}
        </div>
        <div class="panel" id="m-chat"><div class="spinner"></div></div>
      </div>`;
    c.querySelectorAll("[data-thread]").forEach((b) => b.addEventListener("click", () => {
      state.activeThreadDriver = Number(b.dataset.thread); managerGo("messages");
    }));
    if (state.activeThreadDriver) await managerChat(threads);
    else $("#m-chat").innerHTML = emptyHtml("Select a driver to chat", "message");
  }

  async function managerChat(threads) {
    const driverId = state.activeThreadDriver;
    const th = threads.find((t) => t.driver.id === driverId);
    const { data: messages } = await api.get(`/messages?driver_id=${driverId}`);
    $("#m-chat").innerHTML = chatHtml(th ? th.driver.name : "Driver", "Driver", messages, state.user.id);
    scrollChat();
    $("#chat-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = e.target.body; const body = input.value.trim();
      if (!body) return; input.value = "";
      try { await api.post("/messages", { driver_id: driverId, body }); await managerChat(threads); }
      catch (err) { toast(err.message, "err"); }
    });
  }

  /* -------------------------- Shared: profile edit ---------------------- */
  function editProfileModal() {
    const u = state.user;
    const { root, close } = openModal("Edit profile",
      `<form id="pf-form">
        <label>Name<input name="name" value="${esc(u.name)}" required></label>
        <label>Phone<input name="phone" value="${esc(u.phone || "")}"></label>
        <label>New Password <span class="field-hint">(leave blank to keep)</span><input type="password" name="password"></label>
        <p class="form-error" id="pf-err"></p>
      </form>`,
      `<button class="btn btn-outline" data-close>Cancel</button>
       <button class="btn btn-primary" data-save>Save</button>`);
    $("[data-save]", root).addEventListener("click", async () => {
      const body = Object.fromEntries(new FormData($("#pf-form", root)).entries());
      if (!body.password) delete body.password;
      try {
        const { data } = await api.put("/auth/me", body);
        state.user = data; toast("Profile updated", "ok"); close();
        if (u.role === "manager") managerGo(state.managerView); else driverGo(state.driverView);
      } catch (err) { $("#pf-err", root).textContent = err.message; }
    });
  }

  /* --------------------------- Notifications --------------------------- */
  async function refreshNotiBadge(btn) {
    try { const r = await api.get("/notifications"); if (btn) btn.dataset.count = r.unread || 0; } catch (_) {}
  }
  async function showNotifications(anchor) {
    const existing = $(".popover");
    if (existing) { existing.remove(); return; }
    const { data: notes, unread } = await api.get("/notifications");
    const pop = document.createElement("div");
    pop.className = "popover";
    pop.innerHTML = `
      <div class="po-head"><h4>Notifications</h4>
        ${unread ? `<button class="btn btn-ghost btn-sm" id="mark-all">Mark all read</button>` : ""}</div>
      ${notes.length ? notes.map((n) => {
        const chip = n.category === "trip" ? "chip-blue" : n.category === "message" ? "chip-green" : "chip-amber";
        const ic = n.category === "message" ? "message" : n.category === "trip" ? "file" : "bell";
        return `<div class="noti ${n.is_read ? "" : "unread"}">
          <div class="n-ico ${chip}">${icon(ic, "icon-sm")}</div>
          <div><div class="n-title">${esc(n.title)}</div><div class="n-body">${esc(n.body || "")}</div>
            <div class="n-time">${fmtDate(n.created_at.slice(0, 10))}</div></div></div>`;
      }).join("") : `<div class="empty">${icon("bell")}<p>No notifications</p></div>`}`;
    (anchor.closest(".manager-main") || anchor.closest(".driver-app") || document.body).appendChild(pop);
    const mark = $("#mark-all", pop);
    if (mark) mark.addEventListener("click", async () => { await api.post("/notifications/read-all"); refreshNotiBadge(anchor); pop.remove(); });
    setTimeout(() => document.addEventListener("click", function h(e) {
      if (!pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) { pop.remove(); document.removeEventListener("click", h); }
    }), 0);
  }

  /* ------------------------------ Charts ------------------------------ */
  function lineChart(series) {
    const W = 520, H = 220, pad = 34;
    const vals = series.map((d) => d.profit);
    const max = Math.max(...vals, 1);
    const stepX = (W - pad * 2) / Math.max(series.length - 1, 1);
    const y = (v) => H - pad - (v / max) * (H - pad * 2);
    const pts = series.map((d, i) => [pad + i * stepX, y(d.profit)]);
    const path = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const area = path + ` L ${pad + (series.length - 1) * stepX} ${H - pad} L ${pad} ${H - pad} Z`;
    const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const gy = H - pad - f * (H - pad * 2);
      return `<line x1="${pad}" y1="${gy}" x2="${W - pad}" y2="${gy}" stroke="#eef1f7"/>
        <text x="4" y="${gy + 4}" font-size="9" fill="#9aa4b8">${Math.round(max * f / 1000)}K</text>`;
    }).join("");
    const labels = series.map((d, i) =>
      `<text x="${pad + i * stepX}" y="${H - 10}" font-size="9" fill="#9aa4b8" text-anchor="middle">${d.month}</text>`).join("");
    const dots = pts.map((p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="#0b1f4d"/>`).join("");
    return `<svg class="chart-line" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      <defs><linearGradient id="lg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#2f5bd6" stop-opacity="0.22"/><stop offset="100%" stop-color="#2f5bd6" stop-opacity="0"/>
      </linearGradient></defs>
      ${grid}<path d="${area}" fill="url(#lg)"/>
      <path d="${path}" fill="none" stroke="#0b1f4d" stroke-width="2.5" stroke-linejoin="round"/>
      ${dots}${labels}</svg>`;
  }

  function donutChart(data) {
    if (!data.length) return emptyHtml("No trip data yet", "report");
    const total = data.reduce((s, d) => s + d.trips, 0) || 1;
    let acc = 0; const R = 60, C = 2 * Math.PI * R;
    const segs = data.map((d) => {
      const frac = d.trips / total;
      const seg = `<circle r="${R}" cx="80" cy="80" fill="none" stroke="${MATERIAL_COLORS[d.material] || "#c3d0ec"}"
        stroke-width="24" stroke-dasharray="${(frac * C).toFixed(2)} ${C.toFixed(2)}"
        stroke-dashoffset="${(-acc * C).toFixed(2)}" transform="rotate(-90 80 80)"/>`;
      acc += frac; return seg;
    }).join("");
    const legend = data.map((d) => `<div class="row">
      <span class="dot" style="background:${MATERIAL_COLORS[d.material] || "#c3d0ec"}"></span>${esc(d.material)}
      <span class="pct">${d.percent}%</span></div>`).join("");
    return `<div class="donut-wrap">
      <svg width="160" height="160" viewBox="0 0 160 160">${segs}
        <text x="80" y="76" text-anchor="middle" font-size="22" font-weight="800" fill="#0b1f4d">${total}</text>
        <text x="80" y="94" text-anchor="middle" font-size="10" fill="#9aa4b8">trips</text></svg>
      <div class="legend">${legend}</div></div>`;
  }

  /* ------------------------------- Boot ------------------------------- */
  async function boot() {
    bindLogin();
    try {
      const { data } = await api.get("/auth/me");
      if (data) { state.user = data; await afterLogin(); return; }
    } catch (_) {}
    authScreen.classList.remove("hidden");
  }

  boot();
})();
