(function (root) {
  "use strict";
  const S = root.Scoring || (typeof require !== "undefined" ? require("./scoring.js") : null);

  const FINAL = { shots: 24, series: [5, 5], step: 2, maxFinalists: 8, minFinalists: 2, seriesSecs: 250, singleSecs: 50 };

  const FINAL_MODE = { ap60: "int", ap40: "int", ap30: "int", ar60: "dec", ar40: "dec", ar30: "dec" };
  const hasFinal = (key) => key in FINAL_MODE;
  const modeOf = (key) => FINAL_MODE[key] || "dec";

  function elimPoints(n) {
    const out = [];
    for (let s = FINAL.shots - FINAL.step * (n - 2); s < FINAL.shots; s += FINAL.step) out.push(s);
    return out;
  }

  const parse = (raw, mode) => S.parseShot(raw, mode);

  function shotVals(arr, mode) {
    const out = [];
    for (const raw of arr || []) { const p = parse(raw, mode); if (!p) break; out.push(p.t); }
    return out;
  }
  const sum = (vals, upTo) => vals.slice(0, upTo).reduce((s, v) => s + v, 0);

  function shootOff(cands, at, mode, pick) {
    let left = cands, round = 0;
    while (left.length > 1) {
      const vals = left.map((a) => { const p = parse(((a.final_so || {})[at] || [])[round], mode); return p ? p.t : null; });
      if (vals.some((v) => v === null)) return { done: false, ids: left.map((a) => a.id), round };
      const best = pick === "low" ? Math.min(...vals) : Math.max(...vals);
      left = left.filter((_, i) => vals[i] === best);
      round++;
    }
    return { done: true, pick: left[0] };
  }

  function standing(finalists, mode) {
    const list = [...finalists].sort((p, q) => (p.final_pos || 99) - (q.final_pos || 99));
    const vals = new Map(list.map((a) => [a.id, shotVals(a.final_shots, mode)]));
    const cnt = (a) => vals.get(a.id).length;
    const place = new Map(), outAt = new Map();
    let alive = list.slice(), status = list.length < FINAL.minFinalists ? "waiting" : "running", so = null;

    if (status === "running") {
      for (const s of elimPoints(list.length)) {
        if (alive.some((a) => cnt(a) < s)) break;
        const t = alive.map((a) => sum(vals.get(a.id), s)), low = Math.min(...t);
        const tied = alive.filter((_, i) => t[i] === low);
        const r = tied.length === 1 ? { done: true, pick: tied[0] } : shootOff(tied, String(s), mode, "low");
        if (!r.done) { status = "shootoff"; so = { at: s, ids: r.ids, round: r.round, forGold: false }; break; }
        place.set(r.pick.id, alive.length); outAt.set(r.pick.id, s);
        alive = alive.filter((a) => a !== r.pick);
      }
      if (status === "running" && alive.length === 2 && alive.every((a) => cnt(a) >= FINAL.shots)) {
        const [p, q] = alive, tp = sum(vals.get(p.id), FINAL.shots), tq = sum(vals.get(q.id), FINAL.shots);
        const r = tp !== tq ? { done: true, pick: tp > tq ? p : q } : shootOff(alive, String(FINAL.shots), mode, "high");
        if (!r.done) { status = "shootoff"; so = { at: FINAL.shots, ids: r.ids, round: r.round, forGold: true }; }
        else { place.set(r.pick.id, 1); place.set((r.pick === p ? q : p).id, 2); outAt.set((r.pick === p ? q : p).id, FINAL.shots); status = "done"; }
      }
    }

    const rows = list.map((a) => {
      const v = vals.get(a.id), cap = outAt.has(a.id) ? outAt.get(a.id) : FINAL.shots;
      return { a, total: sum(v, cap), shots: Math.min(v.length, cap), place: place.get(a.id) || null, out: outAt.has(a.id) && place.get(a.id) !== 1, outAt: outAt.get(a.id) || null };
    });
    rows.sort((p, q) => (p.out - q.out) || (p.out ? p.place - q.place : (q.total - p.total) || ((p.a.final_pos || 99) - (q.a.final_pos || 99))));
    const shooting = rows.filter((r) => !r.out && !r.place);
    const nextShot = status === "done" ? FINAL.shots + 1 : shooting.length ? Math.min(...shooting.map((r) => r.shots)) + 1 : FINAL.shots + 1;
    return { rows, status, shootoff: so, nextShot };
  }

  function stageOf(shot) {
    let end = 0;
    for (let i = 0; i < FINAL.series.length; i++) { end += FINAL.series[i]; if (shot <= end) return "S" + (i + 1); }
    return "single";
  }

  function startList(athletes, cat, key) {
    const scored = S.ranked(athletes, cat, key).filter((r) => r.rank != null);
    const max = FINAL.maxFinalists;
    if (scored.length <= max || scored[max - 1].rank !== scored[max].rank) return { ids: scored.slice(0, max).map((r) => r.a.id), tie: [] };
    const cut = scored[max - 1].rank;
    return { ids: scored.filter((r) => r.rank < cut).map((r) => r.a.id), tie: scored.filter((r) => r.rank === cut).map((r) => r.a.id) };
  }

  const finalists = (athletes, cat) => athletes.filter((a) => (a.cat || "W") === cat && a.final_pos).sort((p, q) => p.final_pos - q.final_pos);

  function medals(comp, athletes) {
    const m = S.medals(athletes, comp.event, comp.team_size, { allowPartial: !!comp.allow_partial_team });
    const finalState = { W: null, M: null, O: null };
    if (hasFinal(comp.event)) for (const cat of S.CATS || ["W", "M", "O"]) {
      const f = finalists(athletes, cat);
      if (!f.length) continue;
      const st = standing(f, modeOf(comp.event));
      finalState[cat] = st.status === "done" ? "done" : "running";
      m[cat].ind = st.status !== "done" ? [] : st.rows.filter((r) => r.place && r.place <= 3).sort((p, q) => p.place - q.place)
        .map((r) => ({ place: r.place, name: r.a.name, uni: r.a.uni || "", total: r.total, x: 0, final: true }));
    }
    m.finalState = finalState;
    return m;
  }

  function draw(ids, rand) {
    const r = rand || Math.random, out = ids.slice();
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }

  function finalRows(comp, athletes) {
    const out = [];
    if (!hasFinal(comp.event)) return out;
    const mode = modeOf(comp.event), n = FINAL.shots;
    for (const [cat, label] of [["W", "Women final"], ["M", "Men final"], ["O", "Open final"]]) {
      const fins = finalists(athletes, cat);
      if (!fins.length) continue;
      const st = standing(fins, mode);
      out.push([], [label], ["Place", "Name", "Team", ...Array.from({ length: n }, (_, i) => "F" + (i + 1)), "Total", "Out after shot"]);
      for (const r of st.rows) {
        const v = shotVals(r.a.final_shots, mode).slice(0, r.outAt || n);
        out.push([r.place || "", r.a.name, r.a.uni || "", ...Array.from({ length: n }, (_, i) => (i < v.length ? S.fmtT(v[i], mode) : "")),
          v.length ? S.fmtT(r.total, mode) : "", r.place > 2 ? r.outAt : ""]);
      }
    }
    return out;
  }

  function timerFor(nextShot, shootoff) {
    if (shootoff) return { label: "SO", secs: FINAL.singleSecs };
    const stage = stageOf(Math.min(nextShot, FINAL.shots));
    return stage === "single" ? { label: String(Math.min(nextShot, FINAL.shots)), secs: FINAL.singleSecs } : { label: stage, secs: FINAL.seriesSecs };
  }

  function timerLeft(timer, now, linger = 5) {
    if (!timer || !timer.start || !(timer.secs > 0)) return null;
    const start = Date.parse(timer.start);
    if (isNaN(start)) return null;
    const left = timer.secs - (now - start) / 1000;
    if (left < -linger || left > timer.secs + 5) return null;
    const cat = timer.cat === "M" || timer.cat === "O" ? timer.cat : "W";
    return { left: Math.max(0, Math.ceil(left)), over: left <= 0, label: timer.label || "", cat };
  }
  const fmtClock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  const api = { FINAL, FINAL_MODE, hasFinal, modeOf, elimPoints, shotVals, shootOff, standing, stageOf, startList, finalists, medals, draw, finalRows, timerFor, timerLeft, fmtClock };
  root.Finals = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
