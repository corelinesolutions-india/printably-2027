/* Printably shared sheet engine.
   One pure layout function produces a display list (PDF points, origin top-left).
   The live preview, browser print and the PDF download all render that same list,
   so what you see is exactly what prints. */
(function (global) {
  "use strict";

  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const MON_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const WD_LONG = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  const WD_SHORT = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const WD_LETTER = ["S","M","T","W","T","F","S"];
  const SITE = "printably-2027.vercel.app";

  const C = {
    ink: "#16261F",
    ink2: "#4A5C53",
    press: "#0B5D43",
    mark: "#C2184E",
    markTint: "#FBE3EA",
    rule: "#9AA8A0",
    ruleSoft: "#C9D2CC",
    white: "#FFFFFF",
    bandText: "#FFFFFF",
    weekend: "#F3F6F3",
  };

  /* ---------- fonts & measuring ---------- */
  const WINANSI_EXTRA = { 0x20AC:0x80,0x201A:0x82,0x0192:0x83,0x201E:0x84,0x2026:0x85,0x2020:0x86,0x2021:0x87,0x02C6:0x88,0x2030:0x89,0x0160:0x8A,0x2039:0x8B,0x0152:0x8C,0x017D:0x8E,0x2018:0x91,0x2019:0x92,0x201C:0x93,0x201D:0x94,0x2022:0x95,0x2013:0x96,0x2014:0x97,0x02DC:0x98,0x2122:0x99,0x0161:0x9A,0x203A:0x9B,0x0153:0x9C,0x017E:0x9E,0x0178:0x9F };

  function winAnsiCode(ch) {
    const cp = ch.codePointAt(0);
    if (cp >= 32 && cp <= 126) return cp;
    if (cp >= 160 && cp <= 255) return cp;
    if (WINANSI_EXTRA[cp] != null) return WINANSI_EXTRA[cp];
    if (cp === 0xA0) return 32;
    return null;
  }

  function fontKey(font, weight) {
    if (font === "display") return "display";
    return Number(weight) >= 600 ? "textBold" : "text";
  }

  function metrics() {
    return global.PrintablyFontMetrics || null;
  }

  function measure(str, size, font, weight) {
    const m = metrics();
    const key = fontKey(font, weight);
    let total = 0;
    const chars = Array.from(String(str));
    for (const ch of chars) {
      const code = winAnsiCode(ch);
      if (m && m[key]) total += m[key].widths[code == null ? 63 : code];
      else total += 550;
    }
    return (total * size) / 1000;
  }

  function ellipsize(str, maxW, size, font, weight) {
    str = String(str);
    if (maxW == null || measure(str, size, font, weight) <= maxW) return str;
    const chars = Array.from(str);
    while (chars.length && measure(chars.join("").trimEnd() + "…", size, font, weight) > maxW) chars.pop();
    return chars.join("").trimEnd() + "…";
  }

  function wrap(str, maxW, size, font, weight, maxLines) {
    const words = String(str).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = "";
    for (let i = 0; i < words.length; i += 1) {
      const trial = cur ? cur + " " + words[i] : words[i];
      if (measure(trial, size, font, weight) <= maxW || !cur) {
        cur = trial;
      } else {
        lines.push(cur);
        cur = words[i];
      }
    }
    if (cur) lines.push(cur);
    // break single overlong words
    const fixed = [];
    lines.forEach((ln) => {
      if (measure(ln, size, font, weight) <= maxW) { fixed.push(ln); return; }
      let piece = "";
      Array.from(ln).forEach((ch) => {
        if (measure(piece + ch, size, font, weight) > maxW && piece) { fixed.push(piece); piece = ch; }
        else piece += ch;
      });
      if (piece) fixed.push(piece);
    });
    if (maxLines && fixed.length > maxLines) {
      const kept = fixed.slice(0, maxLines);
      const rest = fixed.slice(maxLines - 1).join(" ");
      kept[maxLines - 1] = ellipsize(rest, maxW, size, font, weight);
      return kept;
    }
    return fixed.map((ln) => ellipsize(ln, maxW, size, font, weight));
  }

  /* ---------- date helpers ---------- */
  function daysInMonth(year, month) { return new Date(Date.UTC(year, month + 1, 0)).getUTCDate(); }
  function iso(year, month, day) { return year + "-" + String(month + 1).padStart(2, "0") + "-" + String(day).padStart(2, "0"); }
  function parseIso(s) { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); }
  function toIso(dt) { return dt.getUTCFullYear() + "-" + String(dt.getUTCMonth() + 1).padStart(2, "0") + "-" + String(dt.getUTCDate()).padStart(2, "0"); }
  function addDays(dt, n) { const d = new Date(dt); d.setUTCDate(d.getUTCDate() + n); return d; }
  function isoWeek(dateIso) {
    const dt = parseIso(dateIso);
    const day = dt.getUTCDay() || 7;
    dt.setUTCDate(dt.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
    return Math.ceil((((dt - yearStart) / 86400000) + 1) / 7);
  }
  // ISO week of the row/week that starts on rowStart (a Date). Uses that week's Thursday,
  // so Sunday-start rows get the ISO week of the days that follow, not the previous one.
  function isoWeekOfRow(rowStart, weekStart) {
    const thuOff = (4 - weekStart + 7) % 7;
    return isoWeek(toIso(addDays(rowStart, thuOff)));
  }
  function rowStartDate(year, month, row, offset) {
    return addDays(new Date(Date.UTC(year, month, 1)), -offset + row * 7);
  }
  // Largest numeral size (<= size, >= 8) whose ink box fits inside a disc of radius r with 0.5pt clearance.
  function fitNumeral(day, size, r) {
    const s = String(day);
    let sz = size;
    while (sz > 8) {
      const w = measure(s, sz, "text", 600) * 0.97;
      const half = 0.5 * Math.hypot(w, sz * 0.724);
      if (half <= r - 0.5) break;
      sz -= 0.25;
    }
    return Math.max(8, sz);
  }
  function fmtShort(dateIso) {
    const dt = parseIso(dateIso);
    return MON_SHORT[dt.getUTCMonth()] + " " + dt.getUTCDate();
  }

  function shortName(name) {
    return String(name)
      .replace("Birthday of Martin Luther King, Jr.", "MLK Day")
      .replace("Dr. Martin Luther King, Jr. Day", "MLK Day")
      .replace("Martin Luther King, Jr. Day", "MLK Day")
      .replace("Martin Luther King Jr. Day", "MLK Day")
      .replace("Washington's Birthday", "Presidents Day")
      .replace("Washington’s Birthday", "Presidents Day")
      .replace("Juneteenth National Independence Day", "Juneteenth")
      .replace("National Day for Truth and Reconciliation", "Truth & Reconciliation")
      .replace("Battle of the Boyne (Orangemen's Day)", "Boyne Day")
      .replace("Additional public holiday for ", "")
      .replace(" (Brisbane area)", "")
      .replace("New Year's Day", "New Year")
      .replace("New Year’s Day", "New Year");
  }

  /* Holiday lookup that keeps the observed/actual logic of the original holidayMap(). */
  function buildHolidayIndex(cfg, sets) {
    const byDate = {};   // date -> [{name, observed}]
    const entries = [];  // list entries {date, label}
    if (!cfg.showHolidays || cfg.blank) return { byDate, entries };
    const set = (sets && sets[cfg.holidays]) || { holidays: [] };
    (set.holidays || []).forEach((item) => {
      const mark = item.observed || item.actual;
      const label = shortName(item.name);
      const push = (date, text, listText) => {
        (byDate[date] = byDate[date] || []).push(text);
        entries.push({ date, label: listText });
      };
      if (item.actual !== mark) {
        push(mark, label + " (observed)", label + " observed");
        push(item.actual, label, label);
      } else {
        push(mark, label, label);
      }
    });
    entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return { byDate, entries };
  }

  function buildEventIndex(events) {
    const byDate = {};
    (events || []).forEach((ev) => {
      if (!ev || !ev.date) return;
      (byDate[ev.date] = byDate[ev.date] || []).push(String(ev.title || ""));
    });
    return byDate;
  }

  function buildMoonIndex(cfg, moons) {
    const byDate = {};
    if (!cfg.moons || cfg.blank) return byDate;
    (moons || []).forEach((m) => { byDate[m.date] = m.phase; });
    return byDate;
  }

  /* ---------- page builder ---------- */
  function Page(w, h) { this.w = w; this.h = h; this.items = []; }
  Page.prototype.text = function (s, x, y, size, o) {
    o = o || {};
    this.items.push({ t: "text", x, y, s: String(s), size, font: o.font || "text", weight: o.weight || 400, align: o.align || "l", fill: o.fill || C.ink, maxW: o.maxW });
    return this;
  };
  Page.prototype.line = function (x1, y1, x2, y2, o) {
    o = o || {};
    this.items.push({ t: "line", x1, y1, x2, y2, stroke: o.stroke || C.ink, width: o.width == null ? 0.5 : o.width });
    return this;
  };
  Page.prototype.rect = function (x, y, w, h, o) {
    o = o || {};
    this.items.push({ t: "rect", x, y, w, h, fill: o.fill || null, stroke: o.stroke || null, width: o.width == null ? 0.5 : o.width });
    return this;
  };
  Page.prototype.disc = function (cx, cy, r, fill) { this.items.push({ t: "disc", cx, cy, r, fill }); return this; };
  Page.prototype.ring = function (cx, cy, r, stroke, width) { this.items.push({ t: "ring", cx, cy, r, stroke, width: width == null ? 0.9 : width }); return this; };
  Page.prototype.moon = function (cx, cy, r, phase) { this.items.push({ t: "moon", cx, cy, r, phase }); return this; };

  function paperDims(cfg) {
    const letter = cfg.paper !== "a4";
    const w = letter ? 612 : 595.28;
    const h = letter ? 792 : 841.89;
    return cfg.orientation === "landscape" ? { w: h, h: w } : { w, h };
  }

  function addFooter(pg, extra) {
    pg.text(SITE + (extra ? "  " + extra : ""), pg.w - 36, pg.h - 22, 7, { align: "r", fill: C.ink2 });
  }

  function setLabel(cfg, sets) {
    if (cfg.blank || !cfg.showHolidays || cfg.holidays === "none") return cfg.blank ? "Blank calendar" : "No holidays";
    const set = sets && sets[cfg.holidays];
    return set ? set.label : "";
  }

  /* Draw a date numeral with holiday / personal-date marks.
     Returns nothing. cx, cy = centre of the numeral box. */
  function dateMark(pg, cx, cy, r, day, size, opts) {
    const { holiday, personal, style } = opts;
    let fill = opts.baseFill || C.ink;
    if (holiday) {
      if (style === "ink") {
        pg.ring(cx, cy, r, C.ink, 0.75);
      } else if (style === "pastel") {
        pg.disc(cx, cy, r, C.markTint);
        fill = C.ink;
      } else {
        pg.disc(cx, cy, r, C.mark);
        fill = C.white;
      }
    }
    if (personal) {
      if (style === "ink") {
        const w = measure(String(day), size, "text", 600);
        pg.line(cx - w / 2, cy + size * 0.42, cx + w / 2, cy + size * 0.42, { stroke: C.press, width: 0.9 });
      } else {
        pg.ring(cx, cy, holiday ? r + 1.8 : r, C.press, 1);
      }
    }
    let numSize = size;
    if (holiday || (personal && style !== "ink")) {
      numSize = fitNumeral(day, size, r);
    }
    pg.text(String(day), cx, cy + numSize * 0.35, numSize, { align: "c", weight: holiday || personal ? 600 : 400, fill });
  }

  /* ---------- mini month (year / academic grids) ---------- */
  function weeksFor(year, month, start) {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const offset = (first - start + 7) % 7;
    return Math.ceil((offset + daysInMonth(year, month)) / 7);
  }

  function drawMiniMonth(pg, year, month, x, y, w, h, ctx, o) {
    const cfg = ctx.cfg;
    const start = cfg.weekStart;
    const rows = 6;
    const wkCol = cfg.weekNumbers ? 1 : 0;
    const titleH = o.titleH;
    const bold = cfg.style === "bold";
    const label = MONTHS[month] + (o.showYear ? " " + year : "");
    if (bold) {
      pg.rect(x, y, w, titleH, { fill: C.press });
      pg.text(label, x + 4, y + titleH * 0.72, o.titleSize, { font: "display", weight: 600, fill: C.bandText });
    } else {
      pg.text(label, x, y + titleH * 0.72, o.titleSize, { font: "display", weight: 600 });
    }
    const gridTop = y + titleH + 2;
    const headH = Math.max(8, o.dateSize + 1);
    const wkW = wkCol ? o.dateSize * 1.5 : 0;
    const cw = (w - wkW) / 7;
    const ch = (h - titleH - 2 - headH) / rows;
    const labels = WD_LETTER.slice(start).concat(WD_LETTER.slice(0, start));
    labels.forEach((l, i) => {
      pg.text(l, x + wkW + i * cw + cw / 2, gridTop + headH * 0.75, Math.max(7, o.dateSize - 1.5), { align: "c", weight: 600, fill: C.ink2 });
    });
    pg.line(x, gridTop + headH, x + w, gridTop + headH, { stroke: C.ink, width: 0.5 });
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const offset = (first - start + 7) % 7;
    const dim = daysInMonth(year, month);
    const r = Math.min(ch * 0.46, cw * 0.44, o.dateSize * 0.78);
    for (let row = 0; row < rows; row += 1) {
      if (wkCol) {
        const anyInRow = row * 7 + 6 >= offset && row * 7 - offset + 1 <= dim;
        if (anyInRow) pg.text(String(isoWeekOfRow(rowStartDate(year, month, row, offset), start)), x + wkW - 2, gridTop + headH + row * ch + ch / 2 + o.dateSize * 0.25, Math.max(5.5, o.dateSize - 2.5), { align: "r", fill: C.ink2 });
      }
      for (let col = 0; col < 7; col += 1) {
        const idx = row * 7 + col;
        const day = idx - offset + 1;
        if (day < 1 || day > dim) continue;
        const dateIso = iso(year, month, day);
        const cx = x + wkW + col * cw + cw / 2;
        const cy = gridTop + headH + row * ch + ch / 2;
        dateMark(pg, cx, cy, r, day, o.dateSize, {
          holiday: !!ctx.hol.byDate[dateIso],
          personal: !!ctx.ev[dateIso],
          style: cfg.style,
        });
        if (ctx.moon[dateIso]) pg.moon(cx + cw / 2 - 2.6, cy - ch / 2 + 2.8, 1.9, ctx.moon[dateIso]);
      }
    }
  }

  /* Holiday + personal date list. Returns array of {date, label, personal}. */
  function listEntries(ctx, fromIso, toIso) {
    const out = [];
    ctx.hol.entries.forEach((e) => {
      if ((!fromIso || e.date >= fromIso) && (!toIso || e.date <= toIso)) out.push({ date: e.date, label: e.label });
    });
    Object.keys(ctx.ev).forEach((d) => {
      if ((!fromIso || d >= fromIso) && (!toIso || d <= toIso)) ctx.ev[d].forEach((t) => out.push({ date: d, label: t, personal: true }));
    });
    out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return out;
  }

  function drawListColumns(pg, entries, x, y, w, cols, size, lineH, maxRows) {
    // column-major fill
    const colW = w / cols;
    const dateW = measure("Sep 30", size, "text", 600) + 5;
    entries.forEach((e, i) => {
      const col = Math.floor(i / maxRows);
      const row = i % maxRows;
      if (col >= cols) return;
      const cx = x + col * colW;
      const cy = y + row * lineH + size;
      if (e.personal) pg.ring(cx + 2.5, cy - size * 0.32, 2.2, C.press, 0.8);
      else if (pg.__style === "ink") pg.ring(cx + 2.5, cy - size * 0.32, 2.2, C.ink, 0.6);
      else pg.disc(cx + 2.5, cy - size * 0.32, 2.2, pg.__style === "pastel" ? C.mark : C.mark);
      pg.text(fmtShort(e.date), cx + 8, cy, size, { weight: 600 });
      pg.text(e.label, cx + 8 + dateW, cy, size, { maxW: colW - dateW - 14 });
    });
  }

  function layoutYearLike(cfg, ctx, months, title, subtitle) {
    const { w, h } = paperDims(cfg);
    const land = w > h;
    const cols = land ? 4 : 3;
    const rows = Math.ceil(months.length / cols);
    const M = 36;
    const pages = [];
    const academic = months[0][0] === 2027 && months[0][1] === 7 && months.length === 12 && months[11][0] === 2028;
    let entries = academic ? listEntries(ctx, "2027-08-01", "2028-07-31") : listEntries(ctx, null, null);
    let notice = "";
    if (academic && cfg.showHolidays && !cfg.blank && cfg.holidays !== "none") {
      const set = (ctx.sets && ctx.sets[cfg.holidays]) || { holidays: [] };
      const has2028 = (set.holidays || []).some((it) => { const d = it.observed || it.actual; return d >= "2028-01-01" && d <= "2028-07-31"; });
      if (!has2028) notice = "2028 holidays not included";
    }
    const listSize = 8;
    const lineH = 12;
    const listCols = land ? 4 : 3;
    const headH = 40;
    const footerSpace = 16;
    const availTop = M + headH;
    const availBottom = h - M - footerSpace;
    const gapX = 14, gapY = 12;

    const rowsNeeded = Math.ceil(entries.length / listCols);
    // space for list: heading + rows
    let listRows = rowsNeeded;
    let listH = entries.length ? 18 + listRows * lineH : 0;
    if (notice) listH += 14;
    let gridH = availBottom - availTop - listH - (entries.length ? 8 : 0);
    let overflow = [];
    const minGridH = rows * (8 * 7.2 + 22);
    if (gridH < minGridH && entries.length) {
      gridH = minGridH;
      const room = availBottom - availTop - gridH - 8 - 14;
      listRows = Math.max(0, Math.floor(room / lineH));
      const fit = listRows * listCols;
      overflow = entries.slice(fit);
      listH = 14 + listRows * lineH;
    }
    const pg = new Page(w, h);
    pg.__style = cfg.style;
    pg.text(title, M, M + 24, 26, { font: "display", weight: 600 });
    pg.text(subtitle, w - M, M + 22, 10, { align: "r", fill: C.ink2 });
    pg.line(M, M + 32, w - M, M + 32, { stroke: C.ink, width: 0.8 });
    const cellW = (w - M * 2 - gapX * (cols - 1)) / cols;
    const cellH = (gridH - gapY * (rows - 1)) / rows;
    const dateSize = Math.max(8, Math.min(12, cellH / 7.2));
    months.forEach(([yy, mm], i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = M + col * (cellW + gapX);
      const y = availTop + 8 + row * (cellH + gapY);
      drawMiniMonth(pg, yy, mm, x, y, cellW, cellH - 4, ctx, { titleH: Math.max(14, dateSize * 1.6), titleSize: Math.max(9.5, dateSize * 1.15), dateSize, showYear: yy !== 2027 || months[0][0] !== 2027 });
    });
    if (notice) {
      const ny = availTop + 8 + gridH + (entries.length ? 6 : 0);
      pg.text(notice, M, ny + 20, 8.5, { weight: 600, fill: C.ink2 });
    }
    if (entries.length) {
      const ly = availTop + 8 + gridH + 6 + (notice ? 14 : 0);
      pg.line(M, ly, w - M, ly, { stroke: C.ruleSoft, width: 0.5 });
      const shown = overflow.length ? entries.slice(0, listRows * listCols) : entries;
      drawListColumns(pg, shown, M, ly + 8, w - M * 2, listCols, listSize, lineH, listRows || rowsNeeded);
    }
    addFooter(pg, overflow.length ? "1 / 2" : "");
    pages.push(pg);
    if (overflow.length) {
      let rest = overflow;
      let n = 2;
      while (rest.length) {
        const p2 = new Page(w, h);
        p2.__style = cfg.style;
        p2.text(title + " — dates continued", M, M + 22, 18, { font: "display", weight: 600 });
        p2.line(M, M + 30, w - M, M + 30, { stroke: C.ink, width: 0.8 });
        const rowsPer = Math.floor((h - M * 2 - 50) / lineH);
        const per = rowsPer * listCols;
        drawListColumns(p2, rest.slice(0, per), M, M + 40, w - M * 2, listCols, listSize, lineH, rowsPer);
        addFooter(p2, n + " / ?");
        pages.push(p2);
        rest = rest.slice(per);
        n += 1;
      }
      pages.forEach((p, i) => {
        p.items.forEach((it) => { if (it.t === "text" && / \/ \?$| \/ 2$/.test(it.s) && it.s.startsWith(SITE)) it.s = SITE + "  " + (i + 1) + " / " + pages.length; });
      });
    }
    return pages;
  }

  /* ---------- single month page ---------- */
  function layoutMonthPage(cfg, ctx, year, month, opts) {
    opts = opts || {};
    const { w, h } = paperDims(cfg);
    const pg = new Page(w, h);
    pg.__style = cfg.style;
    const M = 36;
    const start = cfg.weekStart;
    const title = MONTHS[month] + " " + year;
    const bold = cfg.style === "bold";
    let top = M;
    if (bold) {
      pg.rect(M, top, w - M * 2, 40, { fill: C.press });
      pg.text(title, M + 12, top + 28, 24, { font: "display", weight: 600, fill: C.white });
      pg.text(setLabel(cfg, ctx.sets), w - M - 12, top + 26, 10, { align: "r", fill: C.white });
      top += 48;
    } else {
      pg.text(title, M, top + 26, 26, { font: "display", weight: 600 });
      pg.text(setLabel(cfg, ctx.sets), w - M, top + 24, 10, { align: "r", fill: C.ink2 });
      pg.line(M, top + 34, w - M, top + 34, { stroke: C.ink, width: 0.8 });
      top += 40;
    }
    const wkCol = cfg.weekNumbers ? 20 : 0;
    const gx = M + wkCol;
    const gw = w - M * 2 - wkCol;
    const cw = gw / 7;
    const headH = 16;
    const labels = WD_SHORT.slice(start).concat(WD_SHORT.slice(0, start));
    labels.forEach((l, i) => {
      pg.text(l, gx + i * cw + cw / 2, top + 11, 8.5, { align: "c", weight: 600, fill: C.ink2 });
    });
    if (wkCol) pg.text("Wk", M + wkCol - 4, top + 11, 7, { align: "r", weight: 600, fill: C.ink2 });
    top += headH;
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const offset = (first - start + 7) % 7;
    const dim = daysInMonth(year, month);
    const rows = Math.ceil((offset + dim) / 7);
    const bottom = h - M - 14;
    // reserve space for a notes block? no
    const ch = (bottom - top) / rows;
    const from = iso(year, month, 1), to = iso(year, month, dim);

    for (let row = 0; row < rows; row += 1) {
      const ry = top + row * ch;
      if (wkCol) {
        pg.text(String(isoWeekOfRow(rowStartDate(year, month, row, offset), cfg.weekStart)), M + wkCol - 5, ry + 15, 7, { align: "r", fill: C.ink2 });
      }
      for (let col = 0; col < 7; col += 1) {
        const idx = row * 7 + col;
        const day = idx - offset + 1;
        const cx0 = gx + col * cw;
        const wd = (start + col) % 7;
        if (cfg.style === "pastel" && (wd === 0 || wd === 6)) pg.rect(cx0, ry, cw, ch, { fill: "#F6F8F6" });
        pg.rect(cx0, ry, cw, ch, { stroke: C.rule, width: 0.5 });
        if (day < 1 || day > dim) continue;
        const dateIso = iso(year, month, day);
        const holiday = ctx.hol.byDate[dateIso];
        const personal = ctx.ev[dateIso];
        const numSize = 14;
        const ncx = cx0 + 13, ncy = ry + 13;
        dateMark(pg, ncx, ncy, 10, day, numSize, { holiday: !!holiday, personal: !!personal, style: cfg.style });
        if (ctx.moon[dateIso]) {
          pg.moon(cx0 + cw - 9, ry + 11, 4, ctx.moon[dateIso]);
        }
        // labels
        const lines = [];
        if (holiday) holiday.forEach((t) => lines.push({ s: t, fill: cfg.style === "ink" ? C.ink : C.mark, weight: 600 }));
        if (personal) personal.forEach((t) => lines.push({ s: t, fill: C.press, weight: 600, personal: true }));
        const textTop = ry + 27;
        const avail = ch - 29 - (cfg.notes ? 0 : 0);
        const size = cw < 70 ? 7.5 : 8;
        const maxLinesTotal = Math.max(1, Math.floor(avail / (size + 1.6)));
        let yy = textTop + size;
        let used = 0;
        for (let li = 0; li < lines.length; li += 1) {
          const remaining = maxLinesTotal - used;
          if (remaining <= 0) break;
          const left = lines.length - li;
          const allow = Math.max(1, Math.min(2, remaining - (left - 1)));
          const wrapped = wrap(lines[li].s, cw - 8, size, "text", 600, allow);
          wrapped.forEach((ln) => {
            if (used >= maxLinesTotal) return;
            pg.text(ln, cx0 + 4, yy, size, { weight: 600, fill: lines[li].fill });
            yy += size + 1.6;
            used += 1;
          });
        }
        if (cfg.notes) {
          const ny0 = Math.max(yy + 2, ry + ch - 22);
          for (let k = 0; k < 2; k += 1) {
            const ly = ny0 + k * 9;
            if (ly < ry + ch - 3) pg.line(cx0 + 5, ly, cx0 + cw - 5, ly, { stroke: C.ruleSoft, width: 0.4 });
          }
        }
      }
    }
    addFooter(pg, opts.footer || "");
    pg.meta = { from, to };
    return pg;
  }

  /* ---------- weekly planner ---------- */
  function weeksOfMonth(year, month, start) {
    const first = new Date(Date.UTC(year, month, 1));
    const offset = (first.getUTCDay() - start + 7) % 7;
    let ws = addDays(first, -offset);
    const last = new Date(Date.UTC(year, month, daysInMonth(year, month)));
    const weeks = [];
    while (ws <= last) {
      weeks.push(ws);
      ws = addDays(ws, 7);
    }
    return weeks;
  }

  function rangeLabel(a, b) {
    const sameMonth = a.getUTCMonth() === b.getUTCMonth();
    const left = MON_SHORT[a.getUTCMonth()] + " " + a.getUTCDate();
    const right = (sameMonth ? "" : MON_SHORT[b.getUTCMonth()] + " ") + b.getUTCDate();
    return left + " – " + right + ", " + b.getUTCFullYear();
  }

  function layoutWeekPage(cfg, ctx, year, month, weekStartDate, idx, total) {
    const { w, h } = paperDims(cfg);
    const pg = new Page(w, h);
    pg.__style = cfg.style;
    const M = 36;
    const land = w > h;
    const start = cfg.weekStart;
    const end = addDays(weekStartDate, 6);
    const bold = cfg.style === "bold";
    let top = M;
    const title = "Week of " + rangeLabel(weekStartDate, end);
    const wkNo = cfg.weekNumbers ? "Week " + isoWeekOfRow(weekStartDate, start) : "";
    if (bold) {
      pg.rect(M, top, w - M * 2, 38, { fill: C.press });
      pg.text(title, M + 12, top + 26, 21, { font: "display", weight: 600, fill: C.white });
      const subB = MONTHS[month] + " " + year + " weekly planner";
      const subB2 = wkNo ? subB + " · " + wkNo : subB;
      if (measure(title, 21, "display", 600) + measure(subB2, 10, "text", 400) + 40 <= w - M * 2) pg.text(subB2, w - M - 12, top + 24, 10, { align: "r", fill: C.white });
      else if (wkNo) pg.text(wkNo, w - M - 12, top + 24, 10, { align: "r", fill: C.white });
      top += 46;
    } else {
      pg.text(title, M, top + 24, 22, { font: "display", weight: 600 });
      const sub = MONTHS[month] + " " + year + " weekly planner · " + setLabel(cfg, ctx.sets) + (wkNo ? " · " + wkNo : "");
      if (measure(title, 22, "display", 600) + measure(sub, 9.5, "text", 400) + 16 <= w - M * 2) {
        pg.text(sub, w - M, top + 22, 9.5, { align: "r", fill: C.ink2 });
      } else {
        pg.text(setLabel(cfg, ctx.sets) + (wkNo ? " · " + wkNo : ""), w - M, top + 22, 9.5, { align: "r", fill: C.ink2, maxW: w - M * 2 - measure(title, 22, "display", 600) - 16 });
      }
      pg.line(M, top + 32, w - M, top + 32, { stroke: C.ink, width: 0.8 });
      top += 38;
    }
    const bottom = h - M - 14;
    const days = [];
    for (let i = 0; i < 7; i += 1) days.push(addDays(weekStartDate, i));

    function dayHeaderText(pg2, dt, x, y, maxW, inMonth) {
      const wd = WD_LONG[dt.getUTCDay()];
      pg2.text(wd, x, y, 10.5, { weight: 600, fill: inMonth ? C.ink : C.ink2 });
      const dateStr = MON_SHORT[dt.getUTCMonth()] + " " + dt.getUTCDate();
      pg2.text(dateStr, x + maxW, y, 10.5, { align: "r", weight: 600, fill: inMonth ? C.ink : C.ink2 });
    }

    function dayNotes(dt) {
      const d = toIso(dt);
      const out = [];
      (ctx.hol.byDate[d] || []).forEach((t) => out.push({ s: t, fill: cfg.style === "ink" ? C.ink : C.mark, holiday: true }));
      (ctx.ev[d] || []).forEach((t) => out.push({ s: t, fill: C.press, personal: true }));
      return { notes: out, moon: ctx.moon[d] };
    }

    if (land) {
      // 7 day columns, each with a header and ruled task rows
      const cw = (w - M * 2) / 7;
      const headH = 22;
      days.forEach((dt, i) => {
        const x = M + i * cw;
        const inMonth = dt.getUTCMonth() === month && dt.getUTCFullYear() === year;
        if (bold) pg.rect(x, top, cw, headH, { fill: "#E4E9E4" });
        pg.rect(x, top, cw, bottom - top, { stroke: C.rule, width: 0.5 });
        pg.line(x, top + headH, x + cw, top + headH, { stroke: C.ink, width: 0.6 });
        dayHeaderText(pg, dt, x + 5, top + 15, cw - 10, inMonth);
        const info = dayNotes(dt);
        let y = top + headH + 12;
        info.notes.forEach((n) => {
          wrap(n.s, cw - 16, 8, "text", 600, 2).forEach((ln, k) => {
            if (k === 0) {
              if (n.personal) pg.ring(x + 6, y - 2.6, 2.2, C.press, 0.8);
              else if (cfg.style === "ink") pg.ring(x + 6, y - 2.6, 2.2, C.ink, 0.6);
              else pg.disc(x + 6, y - 2.6, 2.2, C.mark);
            }
            pg.text(ln, x + 11, y, 8, { weight: 600, fill: n.fill });
            y += 10;
          });
        });
        if (info.moon) { pg.moon(x + cw - 8, y - 3, 3.5, info.moon); y += 8; }
        // ruled task rows
        const rowH = 18;
        let ly = Math.max(y + 4, top + headH + 16);
        ly = Math.ceil((ly - top - headH) / rowH) * rowH + top + headH;
        while (ly < bottom - 4) {
          pg.line(x + 5, ly, x + cw - 5, ly, { stroke: C.ruleSoft, width: 0.45 });
          ly += rowH;
        }
        if (cfg.weekNumbers && i === 0) {
          /* week number moved into the right-hand header (B9) */
        }
      });
    } else {
      // portrait: 7 horizontal day bands with task lines; weekend pair shares the last band
      const bandTop = top;
      const bands = 6;
      const bh = (bottom - bandTop) / bands;
      const labelW = 92;
      for (let b = 0; b < bands; b += 1) {
        const y = bandTop + b * bh;
        const group = b < 5 ? [days[b]] : [days[5], days[6]];
        pg.rect(M, y, w - M * 2, bh, { stroke: C.rule, width: 0.5 });
        pg.line(M + labelW, y, M + labelW, y + bh, { stroke: C.rule, width: 0.5 });
        const sub = bh / group.length;
        group.forEach((dt, gi) => {
          const sy = y + gi * sub;
          if (gi > 0) pg.line(M, sy, w - M, sy, { stroke: C.rule, width: 0.5 });
          const inMonth = dt.getUTCMonth() === month && dt.getUTCFullYear() === year;
          pg.text(WD_LONG[dt.getUTCDay()], M + 8, sy + 16, 11, { weight: 600, fill: inMonth ? C.ink : C.ink2 });
          pg.text(MON_SHORT[dt.getUTCMonth()] + " " + dt.getUTCDate(), M + 8, sy + 30, 10, { fill: inMonth ? C.ink2 : C.ink2 });
          if (cfg.weekNumbers && b === 0) pg.text("Week " + isoWeekOfRow(group[0], cfg.weekStart), M + 8, sy + 43, 7.5, { fill: C.ink2 });
          const info = dayNotes(dt);
          let ny = sy + 14;
          const tx = M + labelW + 8;
          const tw = w - M - tx - 6;
          info.notes.forEach((n) => {
            wrap(n.s, tw - 10, 8.5, "text", 600, 1).forEach((ln) => {
              if (n.personal) pg.ring(tx + 2.5, ny - 3, 2.2, C.press, 0.8);
              else pg.disc(tx + 2.5, ny - 3, 2.2, cfg.style === "ink" ? C.ink : C.mark);
              pg.text(ln, tx + 9, ny, 8.5, { weight: 600, fill: n.fill });
              ny += 11;
            });
          });
          if (info.moon) { pg.moon(w - M - 10, sy + 12, 3.5, info.moon); }
          // task lines
          let ly = Math.max(ny + 8, sy + 22);
          while (ly < sy + sub - 5) {
            pg.line(tx, ly, w - M - 8, ly, { stroke: C.ruleSoft, width: 0.45 });
            ly += 16;
          }
        });
      }
    }
    addFooter(pg, "Week " + (idx + 1) + " of " + total);
    return pg;
  }

  /* ---------- main ---------- */
  function layout(cfg, data) {
    data = data || {};
    cfg = Object.assign({
      layout: "year", month: 0, weekStart: 0, paper: "letter", orientation: "landscape",
      holidays: "us-federal", showHolidays: true, weekNumbers: false, moons: false, notes: false, blank: false, style: "minimal",
    }, cfg || {});
    cfg.month = Math.min(11, Math.max(0, Number(cfg.month) || 0));
    cfg.weekStart = Number(cfg.weekStart) === 1 ? 1 : 0;
    const ctx = {
      cfg,
      sets: data.holidays || {},
      hol: buildHolidayIndex(cfg, data.holidays || {}),
      ev: buildEventIndex(data.events || []),
      moon: buildMoonIndex(cfg, data.moons || []),
    };
    let pages;
    if (cfg.layout === "months12") {
      pages = [];
      for (let m = 0; m < 12; m += 1) pages.push(layoutMonthPage(cfg, ctx, 2027, m, { footer: (m + 1) + " / 12" }));
    } else if (cfg.layout === "month") {
      pages = [layoutMonthPage(cfg, ctx, cfg.calYear === 2028 ? 2028 : 2027, cfg.month)];
    } else if (cfg.layout === "week") {
      const wy = cfg.calYear === 2028 ? 2028 : 2027;
      const weeks = weeksOfMonth(wy, cfg.month, cfg.weekStart);
      pages = weeks.map((ws, i) => layoutWeekPage(cfg, ctx, wy, cfg.month, ws, i, weeks.length));
    } else if (cfg.layout === "academic") {
      const months = [[2027,7],[2027,8],[2027,9],[2027,10],[2027,11],[2028,0],[2028,1],[2028,2],[2028,3],[2028,4],[2028,5],[2028,6]];
      pages = layoutYearLike(cfg, ctx, months, "2027–2028", "Academic year · " + setLabel(cfg, ctx.sets));
    } else {
      const months = Array.from({ length: 12 }, (_, m) => [2027, m]);
      pages = layoutYearLike(cfg, ctx, months, "2027", setLabel(cfg, ctx.sets));
    }
    pages.forEach((p) => { delete p.__style; });
    return pages;
  }

  function pageCountLabel(pages) {
    return pages.length + (pages.length === 1 ? " page" : " pages");
  }

  /* ---------- SVG renderer (preview + print) ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }
  const FONT_STACK = {
    display: "Besley, Rockwell, Georgia, serif",
    text: "Figtree, 'Segoe UI', Arial, sans-serif",
  };
  function f2(n) { return (Math.round(n * 100) / 100).toString(); }

  function moonSVG(it) {
    const { cx, cy, r } = it;
    const stroke = C.ink2;
    let s = '<circle cx="' + f2(cx) + '" cy="' + f2(cy) + '" r="' + f2(r) + '" fill="' + C.white + '" stroke="' + stroke + '" stroke-width="0.5"/>';
    const p = it.phase || "";
    if (/New/i.test(p)) {
      s = '<circle cx="' + f2(cx) + '" cy="' + f2(cy) + '" r="' + f2(r) + '" fill="' + C.ink + '"/>';
    } else if (/Full/i.test(p)) {
      s = '<circle cx="' + f2(cx) + '" cy="' + f2(cy) + '" r="' + f2(r) + '" fill="' + C.white + '" stroke="' + stroke + '" stroke-width="0.5"/>';
    } else if (/First/i.test(p)) {
      s += '<path d="M' + f2(cx) + ' ' + f2(cy - r) + ' A' + f2(r) + ' ' + f2(r) + ' 0 0 1 ' + f2(cx) + ' ' + f2(cy + r) + ' Z" fill="' + C.ink + '"/>';
    } else if (/Last|Third/i.test(p)) {
      s += '<path d="M' + f2(cx) + ' ' + f2(cy - r) + ' A' + f2(r) + ' ' + f2(r) + ' 0 0 0 ' + f2(cx) + ' ' + f2(cy + r) + ' Z" fill="' + C.ink + '"/>';
    }
    return s;
  }

  function toSVG(page, opts) {
    opts = opts || {};
    const out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + f2(page.w) + " " + f2(page.h) + '" width="' + f2(page.w) + '" height="' + f2(page.h) + '"' + (opts.attrs || "") + ">");
    out.push('<rect x="0" y="0" width="' + f2(page.w) + '" height="' + f2(page.h) + '" fill="#FFFFFF"/>');
    page.items.forEach((it) => {
      if (it.t === "rect") {
        out.push('<rect x="' + f2(it.x) + '" y="' + f2(it.y) + '" width="' + f2(it.w) + '" height="' + f2(it.h) + '" fill="' + (it.fill || "none") + '"' + (it.stroke ? ' stroke="' + it.stroke + '" stroke-width="' + f2(it.width) + '"' : "") + "/>");
      } else if (it.t === "line") {
        out.push('<line x1="' + f2(it.x1) + '" y1="' + f2(it.y1) + '" x2="' + f2(it.x2) + '" y2="' + f2(it.y2) + '" stroke="' + it.stroke + '" stroke-width="' + f2(it.width) + '"/>');
      } else if (it.t === "disc") {
        out.push('<circle cx="' + f2(it.cx) + '" cy="' + f2(it.cy) + '" r="' + f2(it.r) + '" fill="' + it.fill + '"/>');
      } else if (it.t === "ring") {
        out.push('<circle cx="' + f2(it.cx) + '" cy="' + f2(it.cy) + '" r="' + f2(it.r) + '" fill="none" stroke="' + it.stroke + '" stroke-width="' + f2(it.width) + '"/>');
      } else if (it.t === "moon") {
        out.push(moonSVG(it));
      } else if (it.t === "text") {
        const s = it.maxW != null ? ellipsize(it.s, it.maxW, it.size, it.font, it.weight) : it.s;
        const anchor = it.align === "c" ? "middle" : it.align === "r" ? "end" : "start";
        const fam = it.font === "display" ? FONT_STACK.display : FONT_STACK.text;
        const weight = it.font === "display" ? 600 : (Number(it.weight) >= 600 ? 600 : Number(it.weight) >= 500 ? 500 : 400);
        out.push('<text x="' + f2(it.x) + '" y="' + f2(it.y) + '" font-family="' + fam + '" font-size="' + f2(it.size) + '" font-weight="' + weight + '" text-anchor="' + anchor + '" fill="' + it.fill + '" style="font-variant-numeric:tabular-nums">' + esc(s) + "</text>");
      }
    });
    out.push("</svg>");
    return out.join("");
  }

  /* ---------- PDF ---------- */
  function toPDF(pages, name) {
    return global.PrintablyPDF.build(pages, name);
  }

  global.PrintablySheet = { layout, toSVG, toPDF, measure, wrap, paperDims, pageCountLabel, weeksOfMonth, MONTHS, colors: C, winAnsiCode };
})(typeof window !== "undefined" ? window : globalThis);
