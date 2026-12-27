/* Vector PDF writer for Printably sheets. Embeds subset TrueType fonts
   (Besley SemiBold, Figtree Regular, Figtree SemiBold) fetched on first download.
   Builds the file as bytes so xref offsets stay correct. */
(function (global) {
  "use strict";

  const fontCache = {};
  function loadFont(key) {
    if (fontCache[key]) return fontCache[key];
    const meta = global.PrintablyFontMetrics && global.PrintablyFontMetrics[key];
    if (!meta || typeof fetch !== "function") return Promise.resolve(null);
    fontCache[key] = fetch(meta.file)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((buf) => (buf ? new Uint8Array(buf) : null))
      .catch(() => null);
    return fontCache[key];
  }

  const WINANSI_EXTRA = { 0x20AC:0x80,0x201A:0x82,0x0192:0x83,0x201E:0x84,0x2026:0x85,0x2020:0x86,0x2021:0x87,0x02C6:0x88,0x2030:0x89,0x0160:0x8A,0x2039:0x8B,0x0152:0x8C,0x017D:0x8E,0x2018:0x91,0x2019:0x92,0x201C:0x93,0x201D:0x94,0x2022:0x95,0x2013:0x96,0x2014:0x97,0x02DC:0x98,0x2122:0x99,0x0161:0x9A,0x203A:0x9B,0x0153:0x9C,0x017E:0x9E,0x0178:0x9F };

  function encodeWinAnsi(str) {
    const out = [];
    for (const ch of String(str)) {
      const cp = ch.codePointAt(0);
      if (cp === 9 || cp === 10 || cp === 13) { out.push(32); continue; }
      if ((cp >= 32 && cp <= 126) || (cp >= 160 && cp <= 255)) out.push(cp);
      else if (WINANSI_EXTRA[cp] != null) out.push(WINANSI_EXTRA[cp]);
      else if (cp === 0x2212) out.push(0x2D);
      else out.push(0x3F);
    }
    return out;
  }

  function literal(bytes) {
    let s = "(";
    bytes.forEach((b) => {
      if (b === 0x28 || b === 0x29 || b === 0x5C) s += "\\" + String.fromCharCode(b);
      else if (b < 32 || b > 126) s += "\\" + b.toString(8).padStart(3, "0");
      else s += String.fromCharCode(b);
    });
    return s + ")";
  }

  function hex(rgb) {
    const m = /^#?([0-9a-f]{6})$/i.exec(rgb || "#000000");
    const n = parseInt(m ? m[1] : "000000", 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map((v) => v.toFixed(3)).join(" ");
  }
  function f(n) { return (Math.round(n * 100) / 100).toString(); }

  function fontKey(font, weight) {
    if (font === "display") return "display";
    return Number(weight) >= 600 ? "textBold" : "text";
  }

  const K = 0.5522847498;
  function circleOps(cx, cy, r) {
    const k = r * K;
    return [
      f(cx + r) + " " + f(cy) + " m",
      f(cx + r) + " " + f(cy + k) + " " + f(cx + k) + " " + f(cy + r) + " " + f(cx) + " " + f(cy + r) + " c",
      f(cx - k) + " " + f(cy + r) + " " + f(cx - r) + " " + f(cy + k) + " " + f(cx - r) + " " + f(cy) + " c",
      f(cx - r) + " " + f(cy - k) + " " + f(cx - k) + " " + f(cy - r) + " " + f(cx) + " " + f(cy - r) + " c",
      f(cx + k) + " " + f(cy - r) + " " + f(cx + r) + " " + f(cy - k) + " " + f(cx + r) + " " + f(cy) + " c",
      "h",
    ].join("\n");
  }

  function renderPage(page, fonts) {
    const H = page.h;
    const ops = [];
    const S = global.PrintablySheet;
    page.items.forEach((it) => {
      if (it.t === "rect") {
        if (it.fill) {
          ops.push(hex(it.fill) + " rg");
          ops.push(f(it.x) + " " + f(H - it.y - it.h) + " " + f(it.w) + " " + f(it.h) + " re f");
        }
        if (it.stroke) {
          ops.push(hex(it.stroke) + " RG", f(it.width) + " w");
          ops.push(f(it.x) + " " + f(H - it.y - it.h) + " " + f(it.w) + " " + f(it.h) + " re S");
        }
      } else if (it.t === "line") {
        ops.push(hex(it.stroke) + " RG", f(it.width) + " w");
        ops.push(f(it.x1) + " " + f(H - it.y1) + " m " + f(it.x2) + " " + f(H - it.y2) + " l S");
      } else if (it.t === "disc") {
        ops.push(hex(it.fill) + " rg");
        ops.push(circleOps(it.cx, H - it.cy, it.r), "f");
      } else if (it.t === "ring") {
        ops.push(hex(it.stroke) + " RG", f(it.width) + " w");
        ops.push(circleOps(it.cx, H - it.cy, it.r), "S");
      } else if (it.t === "moon") {
        const cx = it.cx, cy = H - it.cy, r = it.r, k = r * K;
        const p = it.phase || "";
        if (/New/i.test(p)) {
          ops.push("0.086 0.149 0.122 rg", circleOps(cx, cy, r), "f");
        } else {
          ops.push("1 1 1 rg", circleOps(cx, cy, r), "f");
          if (/First/i.test(p)) {
            ops.push("0.086 0.149 0.122 rg");
            ops.push(f(cx) + " " + f(cy + r) + " m", f(cx + k) + " " + f(cy + r) + " " + f(cx + r) + " " + f(cy + k) + " " + f(cx + r) + " " + f(cy) + " c", f(cx + r) + " " + f(cy - k) + " " + f(cx + k) + " " + f(cy - r) + " " + f(cx) + " " + f(cy - r) + " c", "f");
          } else if (/Last|Third/i.test(p)) {
            ops.push("0.086 0.149 0.122 rg");
            ops.push(f(cx) + " " + f(cy + r) + " m", f(cx - k) + " " + f(cy + r) + " " + f(cx - r) + " " + f(cy + k) + " " + f(cx - r) + " " + f(cy) + " c", f(cx - r) + " " + f(cy - k) + " " + f(cx - k) + " " + f(cy - r) + " " + f(cx) + " " + f(cy - r) + " c", "f");
          }
          ops.push("0.290 0.361 0.325 RG", "0.5 w", circleOps(cx, cy, r), "S");
        }
      } else if (it.t === "text") {
        const s = it.maxW != null && S ? S.wrap(it.s, it.maxW, it.size, it.font, it.weight, 1)[0] || "" : it.s;
        const key = fontKey(it.font, it.weight);
        const bytes = encodeWinAnsi(s);
        let x = it.x;
        if (it.align !== "l" && S) {
          const w = S.measure(s, it.size, it.font, it.weight);
          x = it.align === "c" ? it.x - w / 2 : it.x - w;
        }
        const fname = fonts[key].res;
        ops.push("BT", hex(it.fill) + " rg", "/" + fname + " " + f(it.size) + " Tf", f(x) + " " + f(H - it.y) + " Td", literal(bytes) + " Tj", "ET");
      }
    });
    return ops.join("\n");
  }

  function latin1(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i += 1) out[i] = str.charCodeAt(i) & 255;
    return out;
  }

  async function buildBytes(pages) {
    const metrics = global.PrintablyFontMetrics || {};
    const [display, text, textBold] = await Promise.all([loadFont("display"), loadFont("text"), loadFont("textBold")]);
    const embedded = !!(display && text && textBold);
    const fonts = {
      display: { res: "F1", data: display, name: "Besley-SemiBold", fallback: "Times-Bold", widths: metrics.display && metrics.display.widths },
      text: { res: "F2", data: text, name: "Figtree", fallback: "Helvetica", widths: metrics.text && metrics.text.widths },
      textBold: { res: "F3", data: textBold, name: "Figtree-SemiBold", fallback: "Helvetica-Bold", widths: metrics.textBold && metrics.textBold.widths },
    };

    // object table: index = object number
    const objs = [];
    const add = (parts) => { objs.push(parts); return objs.length; };
    const catalogId = add(null);
    const pagesId = add(null);
    const fontIds = {};
    ["display", "text", "textBold"].forEach((key) => {
      const fo = fonts[key];
      if (embedded) {
        const fileId = add([{ stream: fo.data, dict: "<< /Length " + fo.data.length + " /Length1 " + fo.data.length + " >>" }]);
        const m = metrics[key] || { ascent: 950, descent: -250 };
        const descId = add(["<< /Type /FontDescriptor /FontName /" + fo.name + " /Flags 32 /FontBBox [-600 -300 1400 1100] /ItalicAngle 0 /Ascent " + m.ascent + " /Descent " + m.descent + " /CapHeight 700 /StemV 80 /FontFile2 " + fileId + " 0 R >>"]);
        const widths = (fo.widths || []).slice(32, 256).join(" ");
        fontIds[key] = add(["<< /Type /Font /Subtype /TrueType /BaseFont /" + fo.name + " /FirstChar 32 /LastChar 255 /Widths [" + widths + "] /FontDescriptor " + descId + " 0 R /Encoding /WinAnsiEncoding >>"]);
      } else {
        fontIds[key] = add(["<< /Type /Font /Subtype /Type1 /BaseFont /" + fo.fallback + " /Encoding /WinAnsiEncoding >>"]);
      }
    });
    const res = "<< /Font << /F1 " + fontIds.display + " 0 R /F2 " + fontIds.text + " 0 R /F3 " + fontIds.textBold + " 0 R >> >>";
    const kids = [];
    pages.forEach((page) => {
      const content = latin1(renderPage(page, fonts));
      const cid = add([{ stream: content, dict: "<< /Length " + content.length + " >>" }]);
      const pid = add(["<< /Type /Page /Parent " + pagesId + " 0 R /MediaBox [0 0 " + f(page.w) + " " + f(page.h) + "] /Contents " + cid + " 0 R /Resources " + res + " >>"]);
      kids.push(pid);
    });
    objs[catalogId - 1] = ["<< /Type /Catalog /Pages " + pagesId + " 0 R >>"];
    objs[pagesId - 1] = ["<< /Type /Pages /Kids [" + kids.map((k) => k + " 0 R").join(" ") + "] /Count " + kids.length + " >>"];
    const infoId = add(["<< /Title (Printably 2027 calendar) /Creator (printably-2027.vercel.app) /Producer (Printably) >>"]);

    const chunks = [];
    let pos = 0;
    const push = (c) => { const b = typeof c === "string" ? latin1(c) : c; chunks.push(b); pos += b.length; };
    push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    const offsets = [];
    objs.forEach((parts, i) => {
      offsets[i] = pos;
      push((i + 1) + " 0 obj\n");
      parts.forEach((p) => {
        if (typeof p === "string") push(p);
        else { push(p.dict + "\nstream\n"); push(p.stream); push("\nendstream"); }
      });
      push("\nendobj\n");
    });
    const xref = pos;
    let x = "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n";
    offsets.forEach((o) => { x += String(o).padStart(10, "0") + " 00000 n \n"; });
    x += "trailer\n<< /Size " + (objs.length + 1) + " /Root " + catalogId + " 0 R /Info " + infoId + " 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
    push(x);
    const out = new Uint8Array(pos);
    let off = 0;
    chunks.forEach((c) => { out.set(c, off); off += c.length; });
    return { bytes: out, embedded };
  }

  function download(filename, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function build(pages, name) {
    const { bytes, embedded } = await buildBytes(pages);
    const blob = new Blob([bytes], { type: "application/pdf" });
    if (typeof document !== "undefined" && name) download(name, blob);
    return { blob, size: bytes.length, embedded, pages: pages.length };
  }

  global.PrintablyPDF = { build, buildBytes, encodeWinAnsi };
})(typeof window !== "undefined" ? window : globalThis);
