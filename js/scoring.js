/* Pure scoring logic (no DOM, no network). Ported from prototype/issf-scorer.html.
   Athletes are plain objects: {id,name,uni,cat,relay,lane,shots:[],ser:[]}.
   Scores are handled x10 as integers (10.4 -> 104; integer 9 -> 90; X -> 100 plus an inner-ten flag). */
(function (root) {
  "use strict";

  const EVENTS = {
    ap60: { name: "10m Air Pistol — 60 นัด", nameEn: "10m Air Pistol — 60 shots", shots: 60, mode: "int" },
    ar60: { name: "10m Air Rifle — 60 นัด", nameEn: "10m Air Rifle — 60 shots", shots: 60, mode: "dec" },
    ap40: { name: "10m Air Pistol — 40 นัด", nameEn: "10m Air Pistol — 40 shots", shots: 40, mode: "int" },
    ar40: { name: "10m Air Rifle — 40 นัด", nameEn: "10m Air Rifle — 40 shots", shots: 40, mode: "dec" },
    ap30: { name: "10m Air Pistol — 30 นัด", nameEn: "10m Air Pistol — 30 shots", shots: 30, mode: "int" },
    ar30: { name: "10m Air Rifle — 30 นัด", nameEn: "10m Air Rifle — 30 shots", shots: 30, mode: "dec" },
    r3p60: { name: "50m Rifle 3 Positions — 60 นัด", nameEn: "50m Rifle 3 Positions — 60 shots", shots: 60, mode: "int" },
    p25: { name: "25m Pistol — 60 นัด", nameEn: "25m Pistol — 60 shots", shots: 60, mode: "int" }
  };
  const CATS = ["W", "M", "O"];
  const TABS = [
    ["W", "ind", "บุคคลหญิง", "Women"],
    ["W", "team", "ทีมหญิง", "Women team"],
    ["M", "ind", "บุคคลชาย", "Men"],
    ["M", "team", "ทีมชาย", "Men team"],
    ["O", "ind", "บุคคลทั่วไป", "Open"],
    ["O", "team", "ทีมทั่วไป", "Open team"]
  ];
  const STATUSES = ["DNS", "DNF", "DSQ"];
  const normStatus = (s) => { const v = String(s || "").trim().toUpperCase(); return STATUSES.includes(v) ? v : ""; };
  const isOutStatus = (s) => s === "DNS" || s === "DSQ";

  function parsePenalty(raw, mode) {
    if (raw === null || raw === undefined) return 0;
    const v = String(raw).trim().replace(",", ".");
    if (v === "") return 0;
    if (mode === "int") {
      if (!/^\d{1,3}$/.test(v)) return false;
      const n = +v;
      return n <= 100 ? n * 10 : false;
    }
    if (!/^\d{1,3}(\.\d)?$/.test(v)) return false;
    const t = Math.round(parseFloat(v) * 10);
    return t <= 1000 ? t : false;
  }

  const ev = (key) => EVENTS[key] || EVENTS.ap60;
  const nSer = (key) => Math.ceil(ev(key).shots / 10);

  function parseShot(raw, mode) {
    const v = (raw || "").trim();
    if (v === "") return null;
    if (mode === "int") {
      if (/^[xX]$/.test(v)) return { t: 100, x: true, norm: "X" };
      if (/^(10|[0-9])$/.test(v)) return { t: +v * 10, x: false, norm: String(+v) };
      return false;
    }
    const m = v.replace(",", ".");
    if (!/^\d{1,2}(\.\d)?$/.test(m)) return false;
    const t = Math.round(parseFloat(m) * 10);
    if (t > 109) return false;
    return { t, x: false, norm: (t / 10).toFixed(1) };
  }

  function parseSeries(raw, mode) {
    const v = (raw || "").trim().replace(/\s+/g, "");
    if (v === "") return null;
    if (mode === "int") {
      const m = v.match(/^(\d{1,3})(?:[-\/]?(\d{1,2})[xX]?)?$/);
      if (!m) return false;
      const s = +m[1], x = m[2] ? +m[2] : 0;
      if (s > 100 || x > 10 || x * 10 > s) return false;
      return { t: s * 10, x, norm: x ? `${s}-${x}x` : String(s) };
    }
    const m = v.replace(",", ".").match(/^(\d{1,3}(?:\.\d)?)(?:[-\/]?(\d{1,2})[xX])?$/);
    if (!m) return false;
    const t = Math.round(parseFloat(m[1]) * 10), x = m[2] ? +m[2] : 0;
    if (t > 1090 || x > 10) return false;
    return { t, x, norm: (t / 10).toFixed(1) + (x ? `-${x}x` : "") };
  }

  const fmtT = (t, mode) => (mode === "dec" ? (t / 10).toFixed(1) : String(Math.round(t / 10)));
  const serHas = (a, k) => (a.shots || []).slice(k * 10, k * 10 + 10).some(Boolean);

  // A series uses per-shot values if any shot in it is entered, otherwise the series-total entry.
  function stats(a, key) {
    const e = ev(key), n = nSer(key), ser = [], vals = [];
    let total = 0, x = 0, count = 0;
    for (let k = 0; k < n; k++) {
      let st = { t: 0, x: 0, has: false, from: "none" };
      if (serHas(a, k)) {
        st.from = "shots";
        for (let j = 0; j < 10; j++) {
          const i = k * 10 + j;
          if (i >= e.shots) break;
          const p = parseShot(a.shots[i], e.mode);
          vals.push(p ? p.t : 0);
          if (p) { st.t += p.t; if (p.x) st.x++; count++; st.has = true; }
        }
      } else {
        const p = parseSeries((a.ser || [])[k], e.mode);
        for (let j = 0; j < 10 && k * 10 + j < e.shots; j++) vals.push(0);
        if (p) { st = { t: p.t, x: p.x, has: true, from: "series" }; count += Math.min(10, e.shots - k * 10); }
      }
      ser.push(st); total += st.t; x += st.x;
    }
    const pen = Math.max(0, Math.round((Number(a.penalty) || 0) * 10));
    const status = normStatus(a.status);
    const any = ser.some((s) => s.has);
    if (!pen && !status) return { total, x, count, ser, vals, any };
    const adj = any ? Math.max(0, total - pen) : 0;
    return { total: adj, x, count, ser, vals, any, pen, rawTotal: total, status };
  }

  // Tie-break: total -> X (integer events only) -> last series backwards -> last shot backwards.
  function cmp(a, b, mode) {
    if (b.st.total !== a.st.total) return b.st.total - a.st.total;
    if (mode === "int" && b.st.x !== a.st.x) return b.st.x - a.st.x;
    for (let i = a.st.ser.length - 1; i >= 0; i--) if (b.st.ser[i].t !== a.st.ser[i].t) return b.st.ser[i].t - a.st.ser[i].t;
    for (let i = a.st.vals.length - 1; i >= 0; i--) if (b.st.vals[i] !== a.st.vals[i]) return b.st.vals[i] - a.st.vals[i];
    return 0;
  }

  function ranked(athletes, cat, key) {
    const mode = ev(key).mode;
    const list = athletes.filter((a) => (a.cat || "W") === cat).map((a) => ({ a, st: stats(a, key) }));
    const byLine = (p, q) =>
      String(p.a.relay || "").localeCompare(String(q.a.relay || ""), undefined, { numeric: true }) ||   // relay "2" before "10"
      String(p.a.lane || "").localeCompare(String(q.a.lane || ""), undefined, { numeric: true });
    const scored = list.filter((r) => r.st.any && !isOutStatus(normStatus(r.a.status))).sort((p, q) => cmp(p, q, mode));
    const unscored = list.filter((r) => !r.st.any && !isOutStatus(normStatus(r.a.status))).sort(byLine);
    const out = list.filter((r) => isOutStatus(normStatus(r.a.status))).sort((p, q) =>
      (normStatus(p.a.status) === "DSQ" ? 1 : 0) - (normStatus(q.a.status) === "DSQ" ? 1 : 0) || byLine(p, q));
    scored.forEach((r, i) => { r.rank = i > 0 && cmp(scored[i - 1], r, mode) === 0 ? scored[i - 1].rank : i + 1; });
    return scored.concat(unscored, out);
  }

  // Team = athletes grouped by uni within a category; score = best N members (excluding DNS/DSQ).
  // By default a team must have N scored members to rank/medal (opts.allowPartial = true allows smaller teams).
  // Tie-break: total -> X -> combined last series backwards (unless opts.countback === false).
  // Team names are compared ignoring case, extra spaces and Unicode form (Thai NFC).
  const tidyTeam = (u) => String(u || "").normalize("NFC").replace(/\s+/g, " ").trim();
  const teamKey = (u) => tidyTeam(u).toLowerCase();

  function cmpTeam(a, b, countback) {
    if (b.total !== a.total) return b.total - a.total;
    if (b.x !== a.x) return b.x - a.x;
    if (countback) {
      for (let i = a.ser.length - 1; i >= 0; i--) if (b.ser[i] !== a.ser[i]) return b.ser[i] - a.ser[i];
    }
    return 0;
  }

  function teams(athletes, cat, key, teamSize, opts) {
    const size = +teamSize || 3, groups = new Map(), n = nSer(key);
    const allowPartial = !!(opts && opts.allowPartial);
    const countback = !(opts && opts.countback === false);
    ranked(athletes, cat, key).forEach((r) => {
      const u = tidyTeam(r.a.uni);
      if (!u) return;
      const k = teamKey(u);                      // "TU", "tu" and " TU  " are the same team
      if (!groups.has(k)) groups.set(k, { mem: [], names: new Map() });
      const g = groups.get(k);
      g.mem.push(r);
      g.names.set(u, (g.names.get(u) || 0) + 1);
    });
    const out = [...groups.values()].map(({ mem, names }) => {
      const uni = [...names.entries()].reduce((best, cur) => (cur[1] > best[1] ? cur : best))[0];   // most common spelling
      const counted = mem.filter((r) => r.st.any && !isOutStatus(normStatus(r.a.status))).slice(0, size);
      const ser = Array.from({ length: n }, (_, k) => counted.reduce((s, r) => s + r.st.ser[k].t, 0));
      const qualified = allowPartial ? counted.length > 0 : counted.length >= size;
      return {
        uni, mem, counted, ser,
        total: counted.reduce((s, r) => s + r.st.total, 0),
        x: counted.reduce((s, r) => s + r.st.x, 0),
        incomplete: !qualified
      };
    }).sort((p, q) => (p.incomplete - q.incomplete) || cmpTeam(p, q, countback));
    let prev = null;
    out.forEach((t, i) => {
      if (t.incomplete) { t.rank = null; return; }
      t.rank = prev && cmpTeam(prev, t, countback) === 0 ? prev.rank : i + 1;
      prev = t;
    });
    return out;
  }

  // Medal winners per category: places 1-3 (exact ties share a place); only ranked athletes and qualified teams.
  // The one place that decides medals: the podium and the certificates both use it.
  // {W:{ind:[{place,name,uni,total,x}], team:[{place,uni,members:[names],total,x}]}, M:{...}, O:{...}}
  function medals(athletes, key, teamSize, opts) {
    const out = {};
    for (const cat of CATS) out[cat] = {
      ind: ranked(athletes, cat, key).filter((r) => r.rank && r.rank <= 3)
        .map((r) => ({ place: r.rank, name: r.a.name, uni: r.a.uni || "", total: r.st.total, x: r.st.x })),
      team: teams(athletes, cat, key, teamSize, opts).filter((t) => t.rank && t.rank <= 3)
        .map((t) => ({ place: t.rank, uni: t.uni, members: t.counted.map((r) => r.a.name), total: t.total, x: t.x }))
    };
    return out;
  }

  const normCat = (raw) => {
    const v = String(raw || "").trim().toLowerCase();
    if (/^(o|open|mix|mixed|ทั่วไป|ผสม)/.test(v)) return "O";
    return /^(m|ชาย|men|male|man)/.test(v) ? "M" : "W";
  };

  // Detect duplicate rows against existing athletes and within the pasted batch itself (same name + team + category).
  const dupeKey = (r) => `${tidyTeam(r.name).toLowerCase()}|${teamKey(r.uni)}|${r.cat || "W"}`;
  function findDuplicates(rows, existing) {
    const seen = new Set((existing || []).map(dupeKey));
    const fresh = [], dupes = [];
    for (const r of rows || []) {
      const k = dupeKey(r);
      if (seen.has(k)) dupes.push(r);
      else { seen.add(k); fresh.push(r); }
    }
    return { fresh, dupes };
  }

  // Pasted rows: name, uni, cat, relay, lane, S1..Sn (tab or comma separated; header row skipped).
  function parseImport(text, key) {
    const e = ev(key), rows = [];
    let bad = 0;
    String(text).split(/\r?\n/).forEach((line) => {
      if (!line.trim()) return;
      const c = line.includes("\t") ? line.split("\t") : line.split(",");
      const name = (c[0] || "").trim();
      if (!name || /^(name|ชื่อ|ชื่อ-สกุล)$/i.test(name)) return;
      const ser = [];
      for (let k = 0; k < nSer(key); k++) {
        const v = (c[5 + k] || "").trim();
        if (!v) { ser.push(""); continue; }
        const p = parseSeries(v, e.mode);
        if (p) ser.push(p.norm); else { ser.push(""); bad++; }
      }
      rows.push({ name, uni: (c[1] || "").trim(), cat: normCat(c[2]), relay: (c[3] || "").trim(), lane: (c[4] || "").trim(), shots: [], ser });
    });
    return { rows, bad };
  }

  // Results as rows of cells (women, women team, men, men team, plus open when present). Shared by CSV and TSV output.
  function resultRows(athletes, key, teamSize, title, opts) {
    const e = ev(key), n = nSer(key);
    const out = [[`# ${title || ""}`, e.name]];
    const cats = athletes.some((a) => a.cat === "O") ? CATS : ["W", "M"];
    const labels = { W: "Women", M: "Men", O: "Open" };
    for (const cat of cats) {
      const label = labels[cat];
      out.push([], [label], ["Rank", "Relay", "Lane", "Team", "Name", ...Array.from({ length: n }, (_, i) => "S" + (i + 1)), "Total", "X"]);
      ranked(athletes, cat, key).forEach((r) => {
        const st = normStatus(r.a.status);
        out.push([
          r.rank || st || "", r.a.relay, r.a.lane, r.a.uni, r.a.name,
          ...r.st.ser.map((s) => (s.has ? fmtT(s.t, e.mode) : "")),
          r.st.any && !isOutStatus(st) ? fmtT(r.st.total, e.mode) : st || "", r.st.x]);
      });
      out.push([], [label + " team"], ["Rank", "Team", "Total", "X", "Counted"]);
      teams(athletes, cat, key, teamSize, opts).forEach((t) => out.push([t.rank || "", t.uni, fmtT(t.total, e.mode), t.x, t.counted.map((r) => r.a.name).join(" / ")]));
    }
    return out;
  }
  // Typed result tables (numbers stay numbers) for spreadsheet export. {W:{ind:[], team:[]}, M:{...}, O:{...}}
  function resultTables(athletes, key, teamSize, opts) {
    const out = {};
    for (const cat of CATS) {
      out[cat] = {
        ind: ranked(athletes, cat, key).map((r) => {
          const st = normStatus(r.a.status);
          return {
            rank: r.rank || (st || null), status: st, penalty: r.st.pen ? r.st.pen / 10 : 0,
            relay: r.a.relay || "", lane: r.a.lane || "", team: r.a.uni || "", name: r.a.name,
            ser: r.st.ser.map((s) => (s.has ? s.t / 10 : null)),
            total: r.st.any && !isOutStatus(st) ? r.st.total / 10 : null,
            x: r.st.any && !isOutStatus(st) ? r.st.x : null, shots: r.st.count
          };
        }),
        team: teams(athletes, cat, key, teamSize, opts).map((t) => ({
          rank: t.rank || null, incomplete: !!t.incomplete, team: t.uni, total: t.total / 10, x: t.x, counted: t.counted.map((r) => r.a.name).join(" / "), members: t.mem.length
        }))
      };
    }
    return out;
  }

  // Text that starts with = + - @ (or a tab / line break) would run as a formula in Excel / Sheets: prefix it with '.
  // Only text is touched; numbers stay as they are.
  const safeCell = (v) => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? "'" + v : v);
  const joinRows = (rows, sep, needsQuote) => rows.map((r) => r.map((v) => { v = safeCell(v); return needsQuote.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v; }).join(sep)).join("\n");
  const rowsToCSV = (rows) => joinRows(rows, ",", /[",\n]/);
  const rowsToTSV = (rows) => joinRows(rows, "\t", /["\t\n]/);
  const toCSV = (athletes, key, teamSize, title, opts) => rowsToCSV(resultRows(athletes, key, teamSize, title, opts));
  // Tab-separated: pastes straight into separate cells in Google Sheets / Excel.
  const toTSV = (athletes, key, teamSize, title, opts) => rowsToTSV(resultRows(athletes, key, teamSize, title, opts));

  const api = { EVENTS, CATS, TABS, STATUSES, ev, nSer, normStatus, isOutStatus, parsePenalty, parseShot, parseSeries, fmtT, serHas, stats, cmp, ranked, teams, normCat, parseImport, findDuplicates, resultRows, toCSV, toTSV, rowsToCSV, rowsToTSV, safeCell, medals, tidyTeam, teamKey, resultTables };
  root.Scoring = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
