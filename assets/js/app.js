/* Printably UI controller: state, persistence, share links, saved setups, preview, print, downloads. */
(function () {
  "use strict";
  const MONTHS = (window.PrintablySheet && PrintablySheet.MONTHS) || ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const MON_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const STORE_EVENTS = "printably-events-2027";
  const STORE_V2 = "printably-prefs-v2";
  const STORE_OLD = "printably-prefs-2027";
  const LAYOUTS = ["year", "month", "months12", "week", "academic"];
  const PAPERS = ["letter", "a4"];
  const ORIENTS = ["portrait", "landscape"];
  const STYLES = ["minimal", "ink", "pastel", "bold"];

  const state = {
    sets: {},
    moons: [],
    events: [],
    config: {},
    pageDefaults: null,
    previewIndex: 0,
    restored: false,
    lastPages: [],
    undo: null,
    includeEventsInLink: false,
  };

  const $ = (id) => document.getElementById(id);
  const path = () => location.pathname.replace(/index\.html$/, "") || "/";

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  /* ---------- storage ---------- */
  function readJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? fallback : v; } catch { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
  }
  function readStore() {
    const s = readJSON(STORE_V2, null);
    const out = s && typeof s === "object" ? s : {};
    if (!out.byPath || typeof out.byPath !== "object") out.byPath = {};
    if (!Array.isArray(out.saved)) out.saved = [];
    return out;
  }
  function readEvents() {
    const v = readJSON(STORE_EVENTS, []);
    return Array.isArray(v) ? v.filter((e) => e && typeof e.date === "string" && typeof e.title === "string") : [];
  }
  function writeEvents() { writeJSON(STORE_EVENTS, state.events); }

  /* ---------- config ---------- */
  function pageConfig() {
    const el = $("generator");
    if (!el) return null;
    return {
      layout: el.dataset.layout || "year",
      month: Number(el.dataset.month || "0"),
      weekStart: Number(el.dataset.weekStart || "0"),
      paper: el.dataset.paper || "letter",
      orientation: el.dataset.orientation || "portrait",
      holidays: el.dataset.holidays || "us-federal",
      showHolidays: el.dataset.showHolidays !== "0",
      weekNumbers: el.dataset.weekNumbers === "1",
      moons: el.dataset.moons === "1",
      notes: el.dataset.notes === "1",
      blank: el.dataset.blank === "1",
      style: el.dataset.style || "minimal",
    };
  }

  function sanitize(raw, base) {
    const c = Object.assign({}, base);
    if (!raw || typeof raw !== "object") return c;
    if (LAYOUTS.includes(raw.layout)) c.layout = raw.layout;
    if (Number.isInteger(Number(raw.month)) && Number(raw.month) >= 0 && Number(raw.month) <= 11) c.month = Number(raw.month);
    if (raw.weekStart === 0 || raw.weekStart === 1 || raw.weekStart === "0" || raw.weekStart === "1") c.weekStart = Number(raw.weekStart);
    if (PAPERS.includes(raw.paper)) c.paper = raw.paper;
    if (ORIENTS.includes(raw.orientation)) c.orientation = raw.orientation;
    if (typeof raw.holidays === "string" && state.sets[raw.holidays]) c.holidays = raw.holidays;
    ["showHolidays", "weekNumbers", "moons", "notes", "blank"].forEach((k) => { if (typeof raw[k] === "boolean") c[k] = raw[k]; });
    if (STYLES.includes(raw.style)) c.style = raw.style;
    if (raw.calYear === 2028 || raw.calYear === "2028") c.calYear = 2028;
    else if (raw.calYear === 2027 || raw.calYear === "2027") c.calYear = 2027;
    if (typeof raw.schoolSpan === "boolean") c.schoolSpan = raw.schoolSpan;
    return c;
  }

  function parseHash() {
    const h = location.hash.replace(/^#/, "");
    if (!h || !/(^|&)l=/.test(h)) return null;
    const p = new URLSearchParams(h);
    const raw = {};
    if (p.has("l")) raw.layout = p.get("l");
    if (p.has("m")) raw.month = Number(p.get("m"));
    if (p.has("h")) raw.holidays = p.get("h");
    if (p.has("p")) raw.paper = p.get("p");
    if (p.has("o")) raw.orientation = p.get("o");
    if (p.has("w")) raw.weekStart = p.get("w");
    if (p.has("s")) raw.style = p.get("s");
    if (p.has("y")) raw.calYear = Number(p.get("y"));
    if (p.has("a")) raw.schoolSpan = p.get("a") === "1";
    if (p.has("f")) {
      const f = (p.get("f") || "").split(",");
      raw.showHolidays = f.includes("hol");
      raw.weekNumbers = f.includes("wk");
      raw.moons = f.includes("moon");
      raw.notes = f.includes("notes");
      raw.blank = f.includes("blank");
    }
    let events = null;
    if (p.has("e")) {
      try {
        let b = p.get("e").replace(/-/g, "+").replace(/_/g, "/");
        while (b.length % 4) b += "=";
        const json = decodeURIComponent(escape(atob(b)));
        const arr = JSON.parse(json);
        if (Array.isArray(arr)) {
          events = arr.slice(0, 60).filter((e) => Array.isArray(e) && /^\d{4}-\d{2}-\d{2}$/.test(e[0]) && typeof e[1] === "string")
            .map((e) => ({ date: e[0], title: e[1].slice(0, 80) }));
        }
      } catch { events = null; }
    }
    return { raw, events };
  }

  function b64url(str) {
    return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function buildHash(includeEvents) {
    const c = state.config;
    const f = [];
    if (c.showHolidays) f.push("hol");
    if (c.weekNumbers) f.push("wk");
    if (c.moons) f.push("moon");
    if (c.notes) f.push("notes");
    if (c.blank) f.push("blank");
    let h = "l=" + c.layout + "&m=" + c.month + "&h=" + encodeURIComponent(c.holidays) + "&p=" + c.paper + "&o=" + c.orientation + "&w=" + c.weekStart + "&s=" + c.style + "&f=" + f.join(",") + (c.calYear === 2028 ? "&y=2028" : "") + (c.schoolSpan ? "&a=1" : "");
    if (includeEvents && state.events.length) {
      h += "&e=" + b64url(JSON.stringify(state.events.slice(0, 60).map((e) => [e.date, String(e.title).slice(0, 80)])));
    }
    return "#" + h;
  }

  function shareUrl() {
    return location.origin + path() + buildHash(state.includeEventsInLink);
  }

  function syncHash() {
    try { const h = buildHash(state.includeEventsInLink); history.replaceState(null, "", path() + location.search + h); sessionStorage.setItem("printably-own-hash", h); } catch { /* ignore */ }
  }

  function savePrefs() {
    const store = readStore();
    const c = Object.assign({}, state.config);
    store.byPath[path()] = c;
    writeJSON(STORE_V2, store);
  }

  /* ---------- form ---------- */
  function applyConfigToForm() {
    const c = state.config;
    $("layout").value = c.layout;
    $("month").value = String(c.month);
    $("paper").value = c.paper;
    $("orientation").value = c.orientation;
    $("holidaySet").value = c.holidays;
    if ($("holidaySetQuick")) $("holidaySetQuick").value = c.holidays;
    if ($("layoutQuick")) $("layoutQuick").value = c.layout;
    document.querySelectorAll('input[name="weekStartChoice"]').forEach((r) => { r.checked = Number(r.value) === c.weekStart; });
    $("showHolidays").checked = c.showHolidays;
    $("weekNumbers").checked = c.weekNumbers;
    $("moons").checked = c.moons;
    $("notes").checked = c.notes;
    $("blank").checked = c.blank;
    $("style").value = c.style;
    const mf = $("monthField");
    if (mf) mf.hidden = !(c.layout === "month" || c.layout === "week");
  }

  function readForm(source) {
    const ws = document.querySelector('input[name="weekStartChoice"]:checked');
    const c = state.config;
    if (source === "holidaySetQuick") { $("holidaySet").value = $("holidaySetQuick").value; }
    if (source === "holidaySet") { if ($("holidaySetQuick")) $("holidaySetQuick").value = $("holidaySet").value; }
    if (source === "layoutQuick") { $("layout").value = $("layoutQuick").value; }
    if (source === "layout") { if ($("layoutQuick")) $("layoutQuick").value = $("layout").value; }
    state.config = {
      layout: $("layout").value,
      month: Number($("month").value),
      weekStart: ws ? Number(ws.value) : c.weekStart,
      paper: $("paper").value,
      orientation: $("orientation").value,
      holidays: $("holidaySet").value,
      showHolidays: $("showHolidays").checked,
      weekNumbers: $("weekNumbers").checked,
      moons: $("moons").checked,
      notes: $("notes").checked,
      blank: $("blank").checked,
      style: $("style").value,
    };
    state.previewIndex = 0;
  }

  /* ---------- preview ---------- */
  function currentPages() {
    return PrintablySheet.layout(state.config, { holidays: state.sets, events: state.events, moons: state.moons });
  }

  function paperName() { return state.config.paper === "a4" ? "A4" : "Letter"; }

  function captionText(pages) {
    const c = state.config;
    const dir = c.orientation === "landscape" ? "landscape" : "portrait";
    const n = pages.length;
    let s = paperName() + " " + dir + ", " + n + (n === 1 ? " page" : " pages");
    if (c.layout === "week") s += " · one page per week of " + MONTHS[c.month];
    if (c.layout === "months12") s += " · " + MONTHS[Math.min(state.previewIndex, 11)] + " shown";
    return s;
  }

  function previewIndexFor(pages) {
    const c = state.config;
    if (c.layout === "months12") return Math.min(state.previewIndex, pages.length - 1);
    if (c.layout === "week") return Math.min(state.previewIndex, pages.length - 1);
    return 0;
  }

  function renderTabs() {
    const tabs = $("sheetTabs");
    if (!tabs) return;
    const c = state.config;
    const academic = c.layout === "academic" || !!c.schoolSpan;
    const order = academic ? [7,8,9,10,11,0,1,2,3,4,5,6] : [0,1,2,3,4,5,6,7,8,9,10,11];
    const yearActive = c.layout === "year" || c.layout === "academic";
    const now = new Date();
    const curMonth = now.getFullYear() === 2027 ? now.getMonth() : -1;
    let html = '<button type="button" role="tab" class="tab tab-year" data-tab="year" aria-selected="' + yearActive + '" tabindex="' + (yearActive ? "0" : "-1") + '">' + (academic ? "Year" : "Year") + "</button>";
    order.forEach((m) => {
      let active = false;
      if (c.layout === "month") active = c.month === m;
      else if (c.layout === "months12") active = state.previewIndex === m;
      else if (c.layout === "week") active = c.month === m;
      html += '<button type="button" role="tab" class="tab' + (m === curMonth ? " is-current" : "") + '" data-tab="' + m + '" aria-selected="' + active + '" tabindex="' + (active ? "0" : "-1") + '" aria-label="' + MONTHS[m] + " " + (academic && m < 7 ? 2028 : 2027) + '">' + MON_SHORT[m] + "</button>";
    });
    tabs.innerHTML = html;
    if (!tabs.querySelector('[aria-selected="true"]')) {
      const first = tabs.querySelector(".tab");
      if (first) first.tabIndex = 0;
    }
  }

  function render() {
    const paper = $("paperPreview");
    if (!paper) return;
    const pages = currentPages();
    state.lastPages = pages;
    const idx = previewIndexFor(pages);
    const pg = pages[idx];
    const label = describeSheet(pages, idx);
    paper.innerHTML = PrintablySheet.toSVG(pg, { attrs: ' role="img" aria-label="' + escapeHtml(label) + '"' });
    buildPrintRoot(pages);
    paper.style.aspectRatio = pg.w + " / " + pg.h;
    paper.classList.toggle("is-landscape", pg.w > pg.h);
    const bench = paper.closest(".bench");
    if (bench) bench.style.setProperty("--sheet-ratio", (pg.w / pg.h).toFixed(4));
    const cap = $("sheetCaption");
    if (cap) cap.innerHTML = '<span>' + escapeHtml(captionText(pages)) + '</span><span class="cap-hint">' + (c_isPhone() ? "Tap sheet to zoom" : "") + "</span>";
    renderTabs();
    renderEvents();
    syncHolidayTable();
    updateShareUi();
    updateDownloadLabels(pages);
  }

  function c_isPhone() { return window.matchMedia("(max-width: 899px)").matches; }

  function describeSheet(pages, idx) {
    const c = state.config;
    const set = state.sets[c.holidays];
    const hol = c.blank || !c.showHolidays ? "no holidays" : (set ? set.label : "");
    const names = { year: "One-page 2027 year calendar", month: MONTHS[c.month] + " 2027 calendar", months12: MONTHS[idx] + " 2027, page " + (idx + 1) + " of 12", week: "Weekly planner for " + MONTHS[c.month] + " 2027, page " + (idx + 1) + " of " + pages.length, academic: "2027–2028 academic calendar" };
    return (names[c.layout] || "Calendar") + " with " + hol + ". The holiday table below lists every date.";
  }

  function updateDownloadLabels(pages) {
    const n = pages.length;
    document.querySelectorAll(".js-pdf-label").forEach((el) => {
      el.textContent = n > 1 && !c_isPhone() ? "Download PDF (" + n + " pages)" : "Download PDF";
    });
  }

  /* ---------- holiday table ---------- */
  function fmtLong(dateIso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return dateIso;
    const [y, m, d] = dateIso.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const wd = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][dt.getUTCDay()];
    return wd + ", " + MONTHS[m - 1] + " " + d + ", " + y;
  }
  function timeCell(dateIso) {
    if (!dateIso || dateIso === "—") return "—";
    return '<time datetime="' + escapeHtml(dateIso) + '">' + escapeHtml(fmtLong(dateIso)) + "</time>";
  }

  function syncHolidayTable() {
    const body = $("holidayTableBody");
    if (!body) return;
    if (!body.dataset.formatted) {
      body.querySelectorAll("tr").forEach((tr) => {
        const tds = tr.querySelectorAll("td");
        [0, 2].forEach((i) => {
          const td = tds[i];
          if (!td || td.querySelector("time")) return;
          const txt = td.textContent.trim();
          const m = /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday), ([A-Z][a-z]+) (\d{1,2}), (\d{4})$/.exec(txt);
          if (m) {
            const mi = MONTHS.indexOf(m[2]);
            if (mi >= 0) td.innerHTML = '<time datetime="' + m[4] + "-" + String(mi + 1).padStart(2, "0") + "-" + m[3].padStart(2, "0") + '">' + escapeHtml(txt) + "</time>";
          }
        });
      });
      body.dataset.formatted = "1";
    }
    const pageSet = $("generator")?.dataset.holidays;
    if (state.config.holidays === pageSet) {
      if (body.dataset.original && body.dataset.swapped) { body.innerHTML = body.dataset.original; delete body.dataset.swapped; }
      return;
    }
    const set = state.sets[state.config.holidays];
    if (!set) return;
    if (!body.dataset.original) body.dataset.original = body.innerHTML;
    const month = body.dataset.month;
    const rows = (set.holidays || []).filter((item) => {
      if (month === "" || month == null) return true;
      const m = Number(month);
      return Number(item.actual.slice(5, 7)) - 1 === m || Number((item.observed || item.actual).slice(5, 7)) - 1 === m;
    });
    body.dataset.swapped = "1";
    body.innerHTML = rows.length ? rows.map((item) => {
      const observed = item.observed && item.observed !== item.actual ? item.observed : "—";
      return "<tr><td>" + timeCell(item.actual) + "</td><td>" + escapeHtml(item.name) + "</td><td>" + timeCell(observed) + "</td><td>" + escapeHtml(item.note || item.kind) + "</td></tr>";
    }).join("") : '<tr><td colspan="4">No holidays in this set for this month.</td></tr>';
    const source = $("holidaySource");
    if (source && set.sourceName) source.innerHTML = 'Sources: <a href="' + escapeHtml(set.sourceUrl) + '">' + escapeHtml(set.sourceName) + "</a>. Last updated: December 27, 2026.";
  }

  /* ---------- events ---------- */
  function fmtEventDate(d) {
    const [y, m, dd] = d.split("-").map(Number);
    return MON_SHORT[m - 1] + " " + dd + ", " + y;
  }

  function renderEvents() {
    const list = $("eventList");
    const n = state.events.length;
    document.querySelectorAll(".js-event-count").forEach((el) => { el.textContent = String(n); });
    const carry = $("eventCarry");
    if (carry) {
      carry.textContent = n ? "Your " + n + (n === 1 ? " date is" : " dates are") + " on every calendar here." : "";
      carry.hidden = !n;
    }
    if (!list) return;
    const sorted = state.events.map((ev, i) => ({ ev, i })).sort((a, b) => (a.ev.date < b.ev.date ? -1 : 1));
    list.innerHTML = sorted.map(({ ev, i }) => (
      '<li><span><time datetime="' + escapeHtml(ev.date) + '">' + escapeHtml(fmtEventDate(ev.date)) + "</time> " + escapeHtml(ev.title) + '</span><button type="button" class="icon-btn" data-del="' + i + '" aria-label="Remove ' + escapeHtml(ev.title) + '">' + icon("trash") + "</button></li>"
    )).join("");
    if (state.undo && state.undo.kind === "event") {
      list.insertAdjacentHTML("beforeend", '<li class="undo-row"><span>Removed “' + escapeHtml(state.undo.item.title) + '”.</span><button type="button" class="link-btn" data-undo="event">Undo</button></li>');
    }
  }

  function setEventError(msg, field) {
    const err = $("eventError");
    if (err) { err.textContent = msg || ""; err.hidden = !msg; }
    ["eventDate", "eventTitle"].forEach((id) => { const el = $(id); if (el) el.removeAttribute("aria-invalid"); });
    if (field && $(field)) { $(field).setAttribute("aria-invalid", "true"); $(field).focus(); }
  }

  function addEvent() {
    const date = $("eventDate").value;
    const title = $("eventTitle").value.trim();
    if (!date) { setEventError("Pick a date first.", "eventDate"); return; }
    if (!title) { setEventError("Give this date a name.", "eventTitle"); return; }
    setEventError("");
    state.events.push({ date, title: title.slice(0, 80) });
    writeEvents();
    $("eventTitle").value = "";
    render();
  }

  /* ---------- downloads ---------- */
  function fileBase() {
    const c = state.config;
    const names = { year: "2027-year-calendar", month: MONTHS[c.month].toLowerCase() + "-2027-calendar", months12: "2027-all-12-months", week: MONTHS[c.month].toLowerCase() + "-2027-weekly-planner", academic: "2027-2028-academic-calendar" };
    return "printably-" + (names[c.layout] || "2027") + (c.holidays && c.holidays !== "none" ? "-" + c.holidays : "");
  }

  function fmtSize(bytes) {
    return bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + " KB" : (bytes / 1024 / 1024).toFixed(1) + " MB";
  }

  function setStatus(html) {
    const el = $("dlStatus");
    if (el) el.innerHTML = html;
  }

  async function downloadPdf() {
    const pages = currentPages();
    const name = fileBase() + ".pdf";
    const slow = setTimeout(() => setStatus("Preparing PDF…"), 300);
    try {
      const res = await PrintablySheet.toPDF(pages, name);
      clearTimeout(slow);
      setStatus("Downloaded <strong>" + escapeHtml(name) + "</strong> · " + fmtSize(res.size) + " · " + pages.length + (pages.length === 1 ? " page" : " pages"));
      showNext();
    } catch (e) {
      clearTimeout(slow);
      setStatus("The PDF could not be created. Try Print instead.");
    }
  }

  function showNext() {
    const el = $("nextPrint");
    if (!el) return;
    const c = state.config;
    let html;
    const now = new Date();
    if (c.layout === "month" || c.layout === "week") {
      const next = (c.month + 1) % 12;
      html = 'Next: <a href="/monthly/' + MONTHS[next].toLowerCase() + '-2027/' + carryHash() + '">' + (c.layout === "week" ? "plan" : "print") + " " + MONTHS[next] + " on its own</a>";
    } else if (now.getFullYear() === 2027 && now.getDate() >= 20) {
      const next = (now.getMonth() + 1) % 12;
      html = 'Next: <a href="/monthly/' + MONTHS[next].toLowerCase() + '-2027/' + carryHash() + '">print ' + MONTHS[next] + " on its own</a>";
    } else {
      html = 'Next: <a href="/monthly/january-2027/' + carryHash() + '">print January on its own</a> or the <a href="/planners/2027-weekly-planner/' + carryHash().replace("l=month", "l=week") + '">weekly planner with the same holidays</a>';
    }
    el.innerHTML = html;
    el.hidden = false;
  }

  function buildPrintRoot(pages) {
    let root = $("printRoot");
    if (!root) {
      root = document.createElement("div");
      root.id = "printRoot";
      document.body.appendChild(root);
    }
    const pg = pages[0];
    const size = (state.config.paper === "a4" ? "A4" : "letter") + " " + (pg.w > pg.h ? "landscape" : "portrait");
    let style = $("printPageStyle");
    if (!style) {
      style = document.createElement("style");
      style.id = "printPageStyle";
      document.head.appendChild(style);
    }
    style.textContent = "@page { size: " + size + "; margin: 0 }";
    root.innerHTML = pages.map((p) => '<div class="print-page" style="width:' + p.w + "pt;height:" + p.h + 'pt">' + PrintablySheet.toSVG(p) + "</div>").join("");
  }

  function printSheet() {
    const pages = currentPages();
    buildPrintRoot(pages);
    window.print();
    return;
    let root = $("printRoot");
    if (!root) {
      root = document.createElement("div");
      root.id = "printRoot";
      document.body.appendChild(root);
    }
    const pg = pages[0];
    const size = (state.config.paper === "a4" ? "A4" : "letter") + " " + (pg.w > pg.h ? "landscape" : "portrait");
    let style = $("printPageStyle");
    if (!style) {
      style = document.createElement("style");
      style.id = "printPageStyle";
      document.head.appendChild(style);
    }
    style.textContent = "@page { size: " + size + "; margin: 0 }";
    root.innerHTML = pages.map((p) => '<div class="print-page" style="width:' + p.w + "pt;height:" + p.h + 'pt">' + PrintablySheet.toSVG(p) + "</div>").join("");
    window.print();
  }

  function downloadIcs() {
    const set = state.sets[state.config.holidays] || { id: "custom", holidays: [] };
    const ics = window.PrintablyFiles.buildIcs(set, state.events);
    window.PrintablyFiles.download("printably-" + (set.id || "holidays") + "-2027.ics", new Blob([ics], { type: "text/calendar" }));
  }

  /* ---------- share ---------- */
  function updateShareUi() {
    const box = $("shareEventsOpt");
    const n = state.events.length;
    if (box) {
      box.hidden = !n;
      const lab = $("shareEventsLabel");
      if (lab) lab.textContent = "Include my " + n + (n === 1 ? " date" : " dates") + " in the link";
    }
  }

  async function copyLink() {
    const url = shareUrl();
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch { ok = false; }
    const st = $("shareStatus");
    if (ok) {
      if (st) st.textContent = "Link copied" + (state.events.length && !state.includeEventsInLink ? " (without your dates)" : "");
    } else {
      if (st) st.innerHTML = 'Copy this link: <input type="text" readonly value="' + escapeHtml(url) + '" aria-label="Share link">';
      const inp = st && st.querySelector("input");
      if (inp) { inp.focus(); inp.select(); }
    }
  }

  /* ---------- saved setups ---------- */
  function renderSaved() {
    const store = readStore();
    const n = store.saved.length;
    document.querySelectorAll(".js-saved-count").forEach((el) => { el.textContent = String(n); });
    const list = $("savedList");
    if (!list) return;
    if (!n) {
      list.innerHTML = '<p class="saved-empty">No saved setups yet. Use “Save this setup” beside the download button.</p>';
      return;
    }
    list.innerHTML = '<ul class="saved-items">' + store.saved.map((s) => (
      '<li data-id="' + escapeHtml(s.id) + '"><a href="' + escapeHtml(s.path + (s.hash || "")) + '">' + escapeHtml(s.name) + '</a><span class="saved-actions"><button type="button" class="link-btn" data-rename="' + escapeHtml(s.id) + '">Rename</button><button type="button" class="link-btn" data-remove="' + escapeHtml(s.id) + '">Delete</button></span></li>'
    )).join("") + "</ul>" + (state.undo && state.undo.kind === "saved" ? '<p class="undo-row">Deleted “' + escapeHtml(state.undo.item.name) + '”. <button type="button" class="link-btn" data-undo="saved">Undo</button></p>' : "");
  }

  function saveSetup() {
    const store = readStore();
    if (store.saved.length >= 12) { setStatus("You already have 12 saved setups. Delete one to save another."); return; }
    const c = state.config;
    const set = state.sets[c.holidays];
    const suggested = (c.layout === "month" || c.layout === "week" ? MONTHS[c.month] + " " : "") + ({ year: "Year calendar", month: "calendar", months12: "All 12 months", week: "weekly planner", academic: "Academic year" }[c.layout]) + (set && c.holidays !== "none" ? " · " + set.label.replace(/ (holidays|bank holidays|public holidays|statutory holidays|general holidays)$/i, "") : "");
    const row = $("saveRow");
    if (!row) return;
    row.hidden = false;
    const inp = $("saveName");
    inp.value = suggested;
    inp.focus();
    inp.select();
  }

  function confirmSave() {
    const name = ($("saveName").value || "").trim().slice(0, 60);
    if (!name) { $("saveName").focus(); return; }
    const store = readStore();
    store.saved.unshift({ id: "s" + Date.now().toString(36), name, path: path(), cfg: Object.assign({}, state.config), hash: buildHash(false), at: Date.now() });
    store.saved = store.saved.slice(0, 12);
    writeJSON(STORE_V2, store);
    $("saveRow").hidden = true;
    renderSaved();
    setStatus("Saved “" + escapeHtml(name) + "” to Saved setups.");
  }

  /* ---------- icons ---------- */
  function icon(name) {
    const tpl = document.getElementById("icon-" + name);
    return tpl ? tpl.innerHTML : "";
  }

  /* ---------- tabs interaction ---------- */
  function selectTab(tab) {
    const c = state.config;
    const academicCtx = c.layout === "academic" || !!c.schoolSpan;
    if (tab === "year") {
      c.layout = academicCtx ? "academic" : "year";
      c.schoolSpan = academicCtx;
      c.calYear = 2027;
      state.previewIndex = 0;
    } else {
      const m = Number(tab);
      if (academicCtx) {
        c.schoolSpan = true;
        c.calYear = m < 7 ? 2028 : 2027;
        if (c.layout !== "months12" && c.layout !== "week") c.layout = "month";
      }
      if (c.layout === "months12") {
        state.previewIndex = m;
        c.month = m;
      } else if (c.layout === "week") {
        c.month = m;
        state.previewIndex = 0;
      } else {
        c.layout = "month";
        c.month = m;
        state.previewIndex = 0;
      }
    }
    applyConfigToForm();
    savePrefs();
    render();
    syncHash();
    if (refocusTabs) {
      const again = $("sheetTabs") && $("sheetTabs").querySelector('[data-tab="' + tab + '"]');
      if (again) again.focus();
    }
  }
  let refocusTabs = false;

  /* ---------- reset ---------- */
  function resetSetup() {
    state.config = Object.assign({}, state.pageDefaults);
    state.previewIndex = 0;
    state.restored = false;
    const store = readStore();
    delete store.byPath[path()];
    writeJSON(STORE_V2, store);
    applyConfigToForm();
    try { history.replaceState(null, "", path() + location.search); } catch {}
    render();
    showNote("");
  }

  function placeStatus() {
    const line = $("statusLine");
    if (!line) return;
    ["saveNote", "dlStatus", "shareStatus", "nextPrint", "shareEventsOpt"].forEach((id) => { const el = $(id); if (el) line.appendChild(el); });
  }
  function carryHash() {
    return buildHash(false).replace(/l=[^&]*&m=\d+/, "l=month");
  }

  function showNote(msg, withReset) {
    const note = $("saveNote");
    if (!note) return;
    note.innerHTML = msg ? escapeHtml(msg) + (withReset ? ' <button type="button" class="link-btn" id="resetBtn">Reset</button>' : "") : "";
    note.hidden = !msg;
    $("resetBtn")?.addEventListener("click", resetSetup);
  }

  /* ---------- binding ---------- */
  function bind() {
    ["layout", "layoutQuick", "month", "paper", "orientation", "holidaySet", "holidaySetQuick", "style", "showHolidays", "weekNumbers", "moons", "notes", "blank"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("change", () => {
        readForm(id);
        if (id === "layout" || id === "layoutQuick") {
          state.config.schoolSpan = state.config.layout === "academic";
          state.config.calYear = 2027;
        }
        state.restored = false;
        applyConfigToForm();
        savePrefs();
        render();
        syncHash();
        showNote("Settings saved here.", true);
      });
    });
    document.querySelectorAll('input[name="weekStartChoice"]').forEach((r) => r.addEventListener("change", () => {
      readForm("weekStart");
      savePrefs();
      render();
      syncHash();
      showNote("Settings saved here.", true);
    }));

    $("printBtn")?.addEventListener("click", printSheet);
    document.querySelectorAll(".js-print").forEach((btn) => btn.addEventListener("click", printSheet));
    $("pdfBtn")?.addEventListener("click", downloadPdf);
    document.querySelectorAll(".js-pdf").forEach((btn) => btn.addEventListener("click", downloadPdf));
    $("icsBtn")?.addEventListener("click", downloadIcs);
    $("copyLinkBtn")?.addEventListener("click", copyLink);
    document.querySelectorAll(".js-copy").forEach((b) => b.addEventListener("click", copyLink));
    $("shareEvents")?.addEventListener("change", (e) => { state.includeEventsInLink = e.target.checked; syncHash(); });
    $("saveSetupBtn")?.addEventListener("click", saveSetup);
    document.querySelectorAll(".js-save-setup").forEach((b) => b.addEventListener("click", () => { saveSetup(); }));
    $("saveConfirmBtn")?.addEventListener("click", confirmSave);
    $("saveCancelBtn")?.addEventListener("click", () => { $("saveRow").hidden = true; });
    $("saveName")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); confirmSave(); } });

    $("eventForm")?.addEventListener("submit", (e) => { e.preventDefault(); addEvent(); });
    $("addEventBtn")?.addEventListener("click", () => addEvent());
    ["eventDate", "eventTitle"].forEach((id) => $(id)?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addEvent(); } }));
    $("eventList")?.addEventListener("click", (e) => {
      const del = e.target.closest("[data-del]");
      if (del) {
        const i = Number(del.dataset.del);
        const [item] = state.events.splice(i, 1);
        state.undo = { kind: "event", item, index: i };
        writeEvents();
        render();
        clearTimeout(state.undoTimer);
        state.undoTimer = setTimeout(() => { if (state.undo && state.undo.kind === "event") { state.undo = null; renderEvents(); } }, 6000);
        return;
      }
      if (e.target.closest('[data-undo="event"]') && state.undo) {
        state.events.splice(state.undo.index, 0, state.undo.item);
        state.undo = null;
        writeEvents();
        render();
      }
    });

    $("savedList")?.addEventListener("click", (e) => {
      const ren = e.target.closest("[data-rename]");
      const rem = e.target.closest("[data-remove]");
      const undo = e.target.closest('[data-undo="saved"]');
      const store = readStore();
      if (ren) {
        const s = store.saved.find((x) => x.id === ren.dataset.rename);
        const name = s && prompt("Rename this setup", s.name);
        if (s && name && name.trim()) { s.name = name.trim().slice(0, 60); writeJSON(STORE_V2, store); renderSaved(); }
      } else if (rem) {
        const i = store.saved.findIndex((x) => x.id === rem.dataset.remove);
        if (i >= 0) {
          const [item] = store.saved.splice(i, 1);
          state.undo = { kind: "saved", item, index: i };
          writeJSON(STORE_V2, store);
          renderSaved();
          setTimeout(() => { if (state.undo && state.undo.kind === "saved" && state.undo.item === item) { state.undo = null; renderSaved(); } }, 6000);
        }
      } else if (undo && state.undo) {
        store.saved.splice(state.undo.index, 0, state.undo.item);
        state.undo = null;
        writeJSON(STORE_V2, store);
        renderSaved();
      }
    });

    const tabs = $("sheetTabs");
    tabs?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tab]");
      if (b) selectTab(b.dataset.tab);
    });
    tabs?.addEventListener("keydown", (e) => {
      const all = Array.from(tabs.querySelectorAll('[role="tab"]'));
      const i = all.indexOf(document.activeElement);
      if (i < 0) return;
      let j = null;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") j = (i + 1) % all.length;
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") j = (i - 1 + all.length) % all.length;
      if (e.key === "Home") j = 0;
      if (e.key === "End") j = all.length - 1;
      if (j != null) { e.preventDefault(); refocusTabs = true; selectTab(all[j].dataset.tab); refocusTabs = false; }
    });

    $("paperPreview")?.addEventListener("click", () => {
      if (!c_isPhone()) return;
      $("sheetScroll")?.classList.toggle("zoomed");
    });

    $("settingsBtn")?.addEventListener("click", () => {
      const panel = $("settingsPanel");
      if (!panel) return;
      panel.open = true;
      panel.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      setTimeout(() => $("paper")?.focus({ preventScroll: true }), 350);
    });

    bindMenu();
    bindTemplates();
  }

  function bindMenu() {
    const btn = $("menuBtn");
    const nav = $("siteNav");
    if (!btn || !nav) return;
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", "siteNav");
    btn.addEventListener("click", () => {
      const open = btn.getAttribute("aria-expanded") !== "true";
      btn.setAttribute("aria-expanded", String(open));
      nav.classList.toggle("open", open);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (btn.getAttribute("aria-expanded") === "true") { btn.setAttribute("aria-expanded", "false"); nav.classList.remove("open"); btn.focus(); }
        document.querySelectorAll(".site-header details[open]").forEach((d) => { d.open = false; });
      }
    });
    document.addEventListener("click", (e) => {
      document.querySelectorAll(".site-header details[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    });
  }

  /* ---------- templates (xlsx / csv / doc) ---------- */
  function iso(year, month, day) { return year + "-" + String(month + 1).padStart(2, "0") + "-" + String(day).padStart(2, "0"); }
  function daysInMonth(year, month) { return new Date(Date.UTC(year, month + 1, 0)).getUTCDate(); }

  function templateRows() {
    const set = state.sets[state.config.holidays] || { holidays: [] };
    const rows = [["Date", "Weekday", "Holiday", "Observed", "Notes"]];
    (set.holidays || []).forEach((item) => {
      const wd = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][new Date(item.actual + "T00:00:00Z").getUTCDay()];
      rows.push([item.actual, wd, item.name, item.observed || item.actual, item.note || ""]);
    });
    rows.push([]);
    rows.push(["Month", "Day", "Weekday", "Holiday", "Event"]);
    for (let m = 0; m < 12; m += 1) {
      const dim = daysInMonth(2027, m);
      for (let d = 1; d <= dim; d += 1) {
        const dateIso = iso(2027, m, d);
        const wd = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][new Date(dateIso + "T00:00:00Z").getUTCDay()];
        const hol = (set.holidays || []).find((h) => h.actual === dateIso || h.observed === dateIso);
        const ev = state.events.find((e) => e.date === dateIso);
        rows.push([MONTHS[m], String(d), wd, hol ? hol.name : "", ev ? ev.title : ""]);
      }
    }
    return rows;
  }

  function docHtml() {
    const pages = currentPages();
    const body = pages.map((p) => '<div style="page-break-after:always">' + PrintablySheet.toSVG(p).replace("<svg ", '<svg width="' + Math.round(p.w * 1.333) + '" height="' + Math.round(p.h * 1.333) + '" ') + "</div>").join("");
    return '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>2027 Calendar</title></head><body><h1>2027 Calendar</h1>' + body + "</body></html>";
  }

  function bindTemplates() {
    document.querySelectorAll("[data-download]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.getAttribute("data-download");
        const rows = templateRows();
        let name = "";
        if (kind === "csv") {
          const csv = rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(",")).join("\n");
          name = "printably-2027-calendar.csv";
          window.PrintablyFiles.download(name, new Blob([csv], { type: "text/csv" }));
        } else if (kind === "xlsx") {
          name = "printably-2027-calendar.xlsx";
          window.PrintablyFiles.download(name, window.PrintablyFiles.xlsxFromRows(rows, "2027"));
        } else if (kind === "doc") {
          name = "printably-2027-calendar.doc";
          window.PrintablyFiles.download(name, new Blob([docHtml()], { type: "application/msword" }));
        }
        if (name) setStatus("Downloaded <strong>" + name + "</strong>");
      });
    });
  }

  /* ---------- init ---------- */
  async function init() {
    renderSaved();
    const panel = $("settingsPanel");
    if (panel && window.matchMedia("(max-width: 899px)").matches) panel.open = false;
    placeStatus();
    window.addEventListener("beforeprint", () => { if ($("paperPreview")) buildPrintRoot(currentPages()); });
    const cfg = pageConfig();
    if (cfg) document.body.classList.add("has-tool");
    if (!cfg) {
      bindTemplates();
      bindMenu();
      return;
    }
    const [sets, moons] = await Promise.all([
      fetch("/assets/data/holidays.json").then((r) => r.json()),
      fetch("/assets/data/moons.json").then((r) => r.json()),
    ]);
    state.sets = sets;
    state.moons = moons;
    state.events = readEvents();
    state.pageDefaults = sanitize(cfg, cfg);
    state.pageDefaults.weekStart = Number(cfg.weekStart) === 1 ? 1 : 0;

    // Load order: URL hash, then saved settings for this path, then the page's own data-* defaults.
    let chosen = null;
    let note = "";
    const fromHash = parseHash();
    const store = readStore();
    if (fromHash) {
      chosen = sanitize(fromHash.raw, state.pageDefaults);
      if (fromHash.events && fromHash.events.length) {
        const key = (e) => e.date + "|" + e.title;
        const have = new Set(state.events.map(key));
        fromHash.events.forEach((e) => { if (!have.has(key(e))) state.events.push(e); });
      }
      let own = false;
      try { own = sessionStorage.getItem("printably-own-hash") === location.hash; } catch {}
      note = own ? (store.byPath[path()] ? "Restored your last setup." : "") : "Opened a shared setup.";
    } else if (store.byPath[path()]) {
      chosen = sanitize(store.byPath[path()], state.pageDefaults);
      state.restored = true;
      note = "Restored your last setup.";
    } else if (path() === "/") {
      const old = readJSON(STORE_OLD, null);
      if (old && typeof old === "object") {
        chosen = sanitize(old, state.pageDefaults);
        state.restored = true;
        note = "Restored your last setup.";
      }
    }
    state.config = chosen || Object.assign({}, state.pageDefaults);
    if (state.config.layout === "academic") state.config.schoolSpan = true;
    if (state.config.calYear === 2028 && state.config.layout !== "month" && state.config.layout !== "week") state.config.calYear = 2027;
    if (state.config.layout === "months12") state.previewIndex = 0;
    applyConfigToForm();
    bind();
    render();
    if (note) showNote(note, true);
    // B12: a shared link must not overwrite the visitor's saved setup; save only after they change something.
    window.addEventListener("hashchange", () => {
      const h = parseHash();
      if (!h) return;
      state.config = sanitize(h.raw, state.pageDefaults);
      applyConfigToForm();
      render();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
