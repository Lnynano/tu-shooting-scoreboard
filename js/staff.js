/* Staff page: login, staff check, competitions, athletes, score entry, import, CSV. */
(function () {
  "use strict";
  const sb = TU.sb, S = Scoring, esc = Render.esc, L = I18n.L;
  const $ = (id) => document.getElementById(id);
  const UKEY = "tu-staff-ui-v1", QKEY = "tu-staff-pending-v1:";

  let UI = { tab: 0, sel: null, entry: "series", comp: null };
  try { Object.assign(UI, JSON.parse(localStorage.getItem(UKEY)) || {}); } catch (e) {}
  const saveUI = () => { try { localStorage.setItem(UKEY, JSON.stringify(UI)); } catch (e) {} };
  const SF = { q: "", relay: "" };

  let comps = [], W = null, userId = null, appRunning = false;
  // Edits are sent as small patches (only what changed) so two staff never overwrite each other's entries.
  // pending: not yet sent (also persisted to localStorage per competition); sending: currently in flight.
  const pending = new Map(), sending = new Map(), timers = new Map(), chains = new Map();
  const qKey = () => (UI.comp ? QKEY + UI.comp : "");
  const persistPending = () => { const k = qKey(); if (k) Patch.saveQueue(localStorage, k, pending); };
  const dirtyCount = () => new Set([...pending.keys(), ...sending.keys()]).size;
  let inflight = 0, lastOk = 0, errMsg = "";

  /* ---------- helpers ---------- */
  const state = () => (W ? W.state : null);
  const comp = () => (state() && state().comp) || null;
  const isLocked = () => !!(comp() && comp().locked);
  const athletes = () => (state() ? state().athletes : new Map());
  const evKey = () => (comp() ? comp().event : "ap60");
  const ev = () => S.ev(evKey());
  const teamSize = () => (comp() ? comp().team_size : 3);
  const allowPartial = () => !!(comp() && comp().allow_partial_team);

  function view(name) {
    for (const v of ["loadingView", "authView", "deniedView", "appView"]) $(v).hidden = v !== name;
    $("userBox").hidden = name !== "appView" && name !== "deniedView";
  }
  function showNotice(msg) {
    const n = $("notice");
    n.hidden = !msg;
    n.innerHTML = msg ? `<div class="notice err">${esc(msg)}</div>` : "";
  }
  function confirmUI(box, msg, yes, fn) {
    box.hidden = false;
    box.innerHTML = `<div class="confirm"><span>${msg}</span><button type="button" class="primary" data-a="y">${yes}</button><button type="button" data-a="n">${L("ยกเลิก", "Cancel")}</button></div>`;
    box.querySelector('[data-a="y"]').onclick = () => { box.hidden = true; box.innerHTML = ""; fn(); };
    box.querySelector('[data-a="n"]').onclick = () => { box.hidden = true; box.innerHTML = ""; };
  }

  /* ---------- save status ---------- */
  function setSave() {
    const el = $("saveStatus");
    el.className = "save";
    if (errMsg) {
      el.classList.add("err");
      el.textContent = L("✕ บันทึกไม่สำเร็จ: ", "✕ Save failed: ") + errMsg;
    } else if (inflight) {
      el.textContent = L("กำลังบันทึก…", "Saving…");
    } else if (dirtyCount()) {
      el.textContent = L("รอบันทึก…", "Pending…");
    } else if (lastOk) {
      el.classList.add("ok");
      el.textContent = L("✓ บันทึกแล้ว ", "✓ Saved ") + new Date(lastOk).toLocaleTimeString(L("th-TH", "en-GB"));
    } else el.textContent = "";
    $("retryBtn").hidden = !(errMsg && dirtyCount());
  }
  // Wrap one write. Supabase returns {error}; RLS-denied updates return no error but no rows.
  async function run(fn) {
    inflight++; setSave();
    try {
      const res = await fn();
      if (res && res.error) throw res.error;
      lastOk = Date.now(); errMsg = "";
      return res || {};
    } catch (e) {
      errMsg = (e && e.message) || String(e);
      return null;
    } finally { inflight--; setSave(); }
  }
  window.addEventListener("beforeunload", (e) => { if (dirtyCount() || inflight) { e.preventDefault(); e.returnValue = ""; } });

  /* ---------- athlete saves (debounced per athlete, patch-based) ---------- */
  // save helpers (queue / requeue / overlay) are pure functions in js/patch.js
  // Put not-yet-confirmed local edits on top of a row from the server (used for realtime updates and save results).
  const overlay = (row) => Patch.overlay(row, [sending.get(row.id), pending.get(row.id)]);

  // part: {fields:{k:v}} | {shots:{i:v}} | {ser:{k:v}}
  function queueSave(id, part, delay = 400) {
    if (isLocked()) return;
    pending.set(id, Patch.queue(pending.get(id), part));
    persistPending();
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => flush(id), delay));
    setSave();
  }
  function flush(id) {
    clearTimeout(timers.get(id));
    const prev = chains.get(id) || Promise.resolve();
    const p = prev.then(async () => {
      const patch = pending.get(id);
      if (!patch) return;
      pending.delete(id); sending.set(id, patch);
      // qualification edits -> patch_athlete, final shots / shoot-offs -> patch_final (each only when there is something to send)
      let res = {};
      if (Patch.hasQual(patch)) res = await run(() => sb.rpc("patch_athlete", { aid: id, fields: patch.fields, shot_patch: patch.shots, ser_patch: patch.ser }));
      if (res && Patch.hasFinal(patch)) res = await run(() => sb.rpc("patch_final", { aid: id, shot_patch: patch.fin, so_patch: patch.so }));
      sending.delete(id);
      if (!res) {
        if (/not found/i.test(errMsg)) { errMsg = L("นักกีฬานี้ถูกลบไปแล้วหรือไม่มีสิทธิ์แก้ไข", "This athlete was deleted or you have no permission"); persistPending(); return; }
        if (/locked/i.test(errMsg)) { errMsg = L("การแข่งขันนี้ถูกล็อกอยู่ — ปลดล็อกก่อนแก้ไข", "Competition is locked — unlock before editing"); persistPending(); return; }
        pending.set(id, Patch.requeue(patch, pending.get(id))); // keep for retry; newer edits win
        persistPending();
        return;
      }
      persistPending();
      if (res.data && athletes().has(id)) athletes().set(id, overlay(res.data)); // also picks up other staff's edits
    }).finally(() => { if (chains.get(id) === p) chains.delete(id); setSave(); });
    chains.set(id, p);
    return p;
  }
  const flushAll = () => Promise.all([...pending.keys()].map(flush));
  $("retryBtn").onclick = () => { errMsg = ""; flushAll(); };
  window.addEventListener("online", () => { if (appRunning && pending.size) { errMsg = ""; flushAll(); } });

  /* ---------- final (10m Air Pistol / Air Rifle) ---------- */
  // Start list: top 8 from qualification, or picked by hand (a fun final without qualification). Starting freezes it
  // (final_pos 1-8). Shots go through the save engine like qualification scores (patch_final).
  const F = Finals;
  const finCat = () => (UI.fcat === "M" || UI.fcat === "O" ? UI.fcat : "W");
  // ticked boxes in the setup pickers live here, so a live redraw (poll, realtime, TH/EN) never unticks them
  const finPick = new Set(), finTie = new Set();
  let finDraw = false;   // "draw start positions" box in the setup
  function renderFinal() {
    const p = $("finalPanel");
    if (p.hidden) return;
    const c = comp();
    // keep the cursor where it was when the panel is redrawn (live updates arrive while typing)
    const ae = document.activeElement, keep = ae && p.contains(ae) && ae.dataset ? (ae.dataset.fin || ae.dataset.so || "") : "";
    const head = (sub) => `<h2>${L("รอบชิงชนะเลิศ", "Final")} <small>${sub}</small></h2>`;
    if (!c) { p.innerHTML = head(""); return; }
    if (!F.hasFinal(c.event)) { p.innerHTML = head("") + `<p class="empty">${L("รอบชิงมีเฉพาะ 10m Air Pistol และ 10m Air Rifle", "Finals are only for 10m Air Pistol and 10m Air Rifle")}</p><div class="rowbtns"><button type="button" class="ghost" data-fa="close">${L("ปิด", "Close")}</button></div>`; return; }
    const cat = finCat(), list = [...athletes().values()], mode = F.modeOf(c.event), lockedComp = isLocked();
    const fins = F.finalists(list, cat);
    const catBtns = `<div class="rowbtns" style="margin:0 0 10px">${[["W", "หญิง", "Women"], ["M", "ชาย", "Men"], ["O", "ทั่วไป", "Open"]].map(([k, th, en]) =>
      `<button type="button" data-fcat="${k}" aria-pressed="${cat === k}">${L(th, en)}</button>`).join("")}
      <label class="chk"><input type="checkbox" id="showFinalChk"${c.show_final ? " checked" : ""}${lockedComp ? " disabled" : ""}> ${L("แสดงรอบชิงบนจอใหญ่และหน้าสาธารณะ", "Show the final on the projector and public page")}</label>
      <span class="spacer"></span><button type="button" class="ghost" data-fa="close">${L("ปิด", "Close")}</button></div>`;
    const sub = L(mode === "dec" ? "ทศนิยม เช่น 10.4" : "จำนวนเต็ม 0–10 (X = 10)", mode === "dec" ? "decimals, e.g. 10.4" : "whole numbers 0–10 (X = 10)");
    if (!fins.length) { p.innerHTML = head(sub) + catBtns + (lockedComp ? `<p class="empty">${L("การแข่งขันนี้ถูกล็อกอยู่ — ปลดล็อกก่อนเริ่มรอบชิง", "Competition is locked — unlock to start a final")}</p>` : finalSetupHTML(list, cat, c.event)); return; }

    const st = F.standing(fins, mode), byId = new Map(st.rows.map((r) => [r.a.id, r]));
    const n = F.FINAL.shots, next = st.nextShot - 1;
    let th1 = `<tr><th class="l" rowspan="2">#</th><th class="l" rowspan="2">${L("ชื่อ", "Name")}</th><th rowspan="2">${L("รวม", "Total")}</th><th class="l" rowspan="2">${L("ผล", "Result")}</th>`, th2 = "<tr>";   // total + result first: always visible
    let shot = 0;
    for (const [i, size] of F.FINAL.series.entries()) { th1 += `<th colspan="${size}">S${i + 1}</th>`; shot += size; }
    th1 += `<th colspan="${n - shot}">${L("นัดเดี่ยว", "Single shots")}</th></tr>`;
    for (let i = 0; i < n; i++) th2 += `<th class="${i === next ? "next" : ""}">${i + 1}</th>`;
    th2 += "</tr>";
    const body = fins.map((a) => {
      const r = byId.get(a.id), shots = a.final_shots || [];
      let tds = "";
      for (let i = 0; i < n; i++) {
        const v = shots[i] || "", locked = lockedComp || (r.outAt && i >= r.outAt), bad = v && F.shotVals([v], mode).length === 0;
        tds += `<td class="${i === next && !r.out && !r.place ? "next" : ""}"><input type="text" inputmode="decimal" autocomplete="off" data-fin="${esc(a.id)}:${i}" value="${esc(v)}"${locked ? " disabled" : ""} class="${bad ? "bad" : ""}" aria-label="${esc(a.name)} ${L("นัด", "shot")} ${i + 1}"></td>`;
      }
      const res = !r.place ? "" : r.place === 1 ? L("🥇 ชนะเลิศ", "🥇 Gold") : r.place === 2 ? L("🥈 อันดับ 2", "🥈 Silver")
        : r.place === 3 ? L(`🥉 อันดับ 3 (ตกรอบนัด ${r.outAt})`, `🥉 Bronze (out at ${r.outAt})`) : L(`อันดับ ${r.place} (ตกรอบนัด ${r.outAt})`, `${r.place}th (out at ${r.outAt})`);
      return `<tr class="${r.out ? "out" : ""}${r.place === 1 ? " gold" : ""}"><td class="l">${a.final_pos}</td><td class="l name">${esc(a.name)}${a.uni ? `<span class="name-uni">${esc(a.uni)}</span>` : ""}</td><td class="total">${S.fmtT(r.total, mode)}</td><td class="l res">${res}</td>${tds}</tr>`;
    }).join("");

    let status;
    if (st.status === "shootoff") {
      const so = st.shootoff, who = so.ids.map((id) => fins.find((a) => a.id === id));
      status = `<div class="notice err"><b>${so.forGold ? L(`คะแนนเท่ากันเพื่อเหรียญทอง — ยิงตัดสิน (shoot-off) นัดที่ ${so.round + 1}`, `Tie for gold — shoot-off shot ${so.round + 1}`) : L(`คะแนนเท่ากันที่นัด ${so.at} — ยิงตัดสิน (shoot-off) นัดที่ ${so.round + 1} คนที่ได้น้อยกว่าตกรอบ`, `Tie at shot ${so.at} — shoot-off shot ${so.round + 1}; the lower score is out`)}</b>
        <div class="sorow">${who.map((a) => `<label class="f">${esc(a.name)}<input type="text" inputmode="decimal" autocomplete="off" data-so="${esc(a.id)}:${so.at}:${so.round}" value="${esc(((a.final_so || {})[so.at] || [])[so.round] || "")}"${lockedComp ? " disabled" : ""}></label>`).join("")}</div></div>`;
    } else if (st.status === "done") status = `<div class="notice past">${L("รอบชิงจบแล้ว — โพเดียมและเกียรติบัตรใช้ผลรอบชิงนี้", "The final is finished — the podium and certificates use this result")}</div>`;
    else status = `<p class="meta">${L(`นัดถัดไป: ${st.nextShot} · ตกรอบหลังนัด ${F.elimPoints(fins.length).join(", ") || "—"} · Enter = ลงไปคนถัดไป`, `Next shot: ${st.nextShot} · eliminations after shots ${F.elimPoints(fins.length).join(", ") || "—"} · Enter = next athlete`)}</p>`;

    // shot timer for the projector board: start the time that fits the next shot, or stop it (uses server clock)
    const tf = F.timerFor(st.nextShot, st.status === "shootoff"), tl = F.timerLeft(c.final_timer, TU.serverNow());
    const timerRow = st.status === "done" || lockedComp ? "" : `<div class="rowbtns ftimer">
      <button type="button" class="primary" data-fa="timer" data-label="${tf.label}" data-secs="${tf.secs}">⏱ ${L(`เริ่มจับเวลา ${tf.label === "SO" ? "ยิงตัดสิน" : tf.label.startsWith("S") ? "ชุด " + tf.label : "นัด " + tf.label} (${tf.secs} วิ)`, `Start timer: ${tf.label === "SO" ? "shoot-off" : tf.label.startsWith("S") ? "series " + tf.label : "shot " + tf.label} (${tf.secs}s)`)}</button>
      ${tl ? `<button type="button" data-fa="timerStop">■ ${L("หยุดเวลา", "Stop timer")}</button><span class="meta">${L("กำลังจับเวลา", "Running")}: ${esc(tl.label)} ${F.fmtClock(tl.left)}</span>` : `<span class="meta">${L("เวลาแสดงบนจอใหญ่ (ต้องติ๊กแสดงรอบชิง)", "Shown on the projector board (with the final view on)")}</span>`}</div>`;
    p.innerHTML = head(sub) + catBtns + status + timerRow +
      `<div class="tablebox"><table class="fgrid"><thead>${th1}${th2}</thead><tbody>${body}</tbody></table></div>
      ${lockedComp ? "" : `<div class="rowbtns"><button type="button" class="ghost" data-fa="cancel">${L("ยกเลิกรอบชิงประเภทนี้", "Cancel this final")}</button></div>`}`;
    if (keep) {
      const el = [...p.querySelectorAll("[data-fin],[data-so]")].find((x) => (x.dataset.fin || x.dataset.so) === keep);
      if (el && !el.disabled) { el.focus(); const len = el.value.length; el.setSelectionRange(len, len); }
    }
  }

  // Not started yet: from qualification (top 8; staff pick when 8th place is an exact tie) or picked by hand.
  function finalSetupHTML(list, cat, key) {
    const sl = F.startList(list, cat, key), name = (id) => esc((athletes().get(id) || {}).name || "?");
    const max = F.FINAL.maxFinalists, room = max - sl.ids.length, total = sl.ids.length + sl.tie.length;
    const qual = total >= F.FINAL.minFinalists
      ? `<p>${sl.ids.map((id, i) => `<span class="fchip">${i + 1}. ${name(id)}</span>`).join(" ")}</p>` +
        (sl.tie.length ? `<p class="notice">${L(`อันดับ 8 คะแนนเท่ากันทุกอย่าง — เลือก ${room} คน`, `Exact tie for 8th place — choose ${room}`)}<br>${sl.tie.map((id) => `<label class="chk"><input type="checkbox" data-tie="${esc(id)}"${finTie.has(id) ? " checked" : ""}> ${name(id)}</label>`).join(" ")}</p>` : "") +
        `<button type="button" class="primary" data-fa="startQual">${L(`เริ่มรอบชิงจากรอบคัดเลือก (${Math.min(max, total)} คน)`, `Start from qualification (${Math.min(max, total)})`)}</button>`
      : `<p class="meta">${L("ยังไม่มีคะแนนรอบคัดเลือกพอ", "Not enough qualification scores yet")}</p>`;
    const people = list.filter((a) => (a.cat || "W") === cat).sort((p, q) => String(p.name).localeCompare(String(q.name), "th"));
    const manual = people.length
      ? `<p>${people.map((a) => `<label class="chk"><input type="checkbox" data-pick="${esc(a.id)}"${finPick.has(a.id) ? " checked" : ""}> ${esc(a.name)}</label>`).join(" ")}</p>
        <button type="button" data-fa="startManual">${L("เริ่มรอบชิงกับคนที่เลือก (2–8 คน)", "Start with the selected athletes (2–8)")}</button>`
      : `<p class="meta">${L("ยังไม่มีนักกีฬาในประเภทนี้ — เพิ่มชื่อในตารางด้านล่างก่อน", "No athletes in this category yet — add them in the table below first")}</p>`;
    return `<p><label class="chk"><input type="checkbox" id="drawChk"${finDraw ? " checked" : ""}> ${L("สุ่มตำแหน่งเริ่มยิง (แบบ ISSF) — ไม่ติ๊ก = เรียงตามอันดับ / ลำดับที่เลือก", "Draw start positions at random (ISSF style) — unticked = rank / pick order")}</label></p>
      <div class="fsetup"><div><h3>${L("1. จากรอบคัดเลือก (8 อันดับแรก)", "1. From qualification (top 8)")}</h3>${qual}</div>
      <div><h3>${L("2. เลือกเอง (เช่น รอบชิงเพื่อความสนุก ไม่ต้องมีรอบคัดเลือก)", "2. Pick athletes (e.g. a fun final without qualification)")}</h3>${manual}</div></div>`;
  }

  async function startFinal(ids) {
    if (finDraw) ids = F.draw(ids);
    finPick.clear(); finTie.clear();
    for (const [i, id] of ids.entries()) {
      const res = await run(() => sb.from("athletes").update({ final_pos: i + 1, final_shots: [], final_so: {} }).eq("id", id).select("id"));
      if (!res) return;
    }
    if (W) await W.refresh();
    renderFinal();
  }
  async function cancelFinal(cat) {
    for (const a of F.finalists([...athletes().values()], cat)) {
      if (pending.has(a.id)) { pending.get(a.id).fin = {}; pending.get(a.id).so = {}; }
      const res = await run(() => sb.from("athletes").update({ final_pos: null, final_shots: [], final_so: {} }).eq("id", a.id).select("id"));
      if (!res) return;
    }
    if (W) await W.refresh();
    renderFinal();
  }
  // one entry: update the row we show right away and queue the save (the redraw happens on change / Enter)
  function finalInput(el) {
    const key = el.dataset.fin || el.dataset.so, a = athletes().get(key.split(":")[0]);
    if (!a) return;
    const v = el.value.trim();
    if (el.dataset.fin) {
      const i = +key.split(":")[1];
      a.final_shots = Array.from(a.final_shots || [], (x) => x || "");
      while (a.final_shots.length <= i) a.final_shots.push("");
      a.final_shots[i] = v;
      queueSave(a.id, { fin: { [i]: v } });
    } else {
      const [, at, round] = key.split(":");
      a.final_so = { ...(a.final_so || {}) };
      const arr = Array.from(a.final_so[at] || [], (x) => x || "");
      while (arr.length <= +round) arr.push("");
      arr[+round] = v; a.final_so[at] = arr;
      queueSave(a.id, { so: { [at]: { [round]: v } } });
    }
  }
  $("finalBtn").onclick = () => { const p = $("finalPanel"); p.hidden = !p.hidden; renderFinal(); };
  $("finalPanel").addEventListener("change", (e2) => {
    if (e2.target.id === "showFinalChk") patchComp({ show_final: e2.target.checked });
    else if (e2.target.id === "drawChk") finDraw = e2.target.checked;
    else if (e2.target.dataset.pick) { e2.target.checked ? finPick.add(e2.target.dataset.pick) : finPick.delete(e2.target.dataset.pick); }
    else if (e2.target.dataset.tie) { e2.target.checked ? finTie.add(e2.target.dataset.tie) : finTie.delete(e2.target.dataset.tie); }
    else if (e2.target.dataset.fin || e2.target.dataset.so) setTimeout(renderFinal, 0);
  });
  $("finalPanel").addEventListener("input", (e2) => { if (e2.target.dataset.fin || e2.target.dataset.so) finalInput(e2.target); });
  $("finalPanel").addEventListener("keydown", (e2) => {
    const el = e2.target;
    if (e2.key !== "Enter" || !el.dataset || !el.dataset.fin) return;
    e2.preventDefault();
    // everyone fires the same shot: Enter goes down the column, then to the top of the next column
    const i = +el.dataset.fin.split(":")[1], id = el.dataset.fin.split(":")[0];
    const order = [...$("finalPanel").querySelectorAll(`[data-fin$=":${i}"]:not(:disabled)`)].map((x) => x.dataset.fin.split(":")[0]);
    renderFinal();
    const cell = (aid, col) => [...$("finalPanel").querySelectorAll("[data-fin]")].find((x) => x.dataset.fin === `${aid}:${col}` && !x.disabled);
    const nextId = order[order.indexOf(id) + 1];
    const target = (nextId && cell(nextId, i)) || [...$("finalPanel").querySelectorAll(`[data-fin$=":${i + 1}"]`)].find((x) => !x.disabled);
    if (target) { target.focus(); target.select(); }
  });
  $("finalPanel").addEventListener("click", (e2) => {
    const b = e2.target.closest("[data-fcat],[data-fa]");
    if (!b) return;
    if (b.dataset.fcat) { UI.fcat = b.dataset.fcat; saveUI(); finPick.clear(); finTie.clear(); renderFinal(); return; }
    const act = b.dataset.fa, cat = finCat(), c = comp();
    if (act === "close") { $("finalPanel").hidden = true; return; }
    if (!c) return;
    if (act === "timer") {
      run(() => sb.rpc("start_final_timer", { cid: c.id, cat, label: b.dataset.label, secs: +b.dataset.secs })).then((res) => {
        if (res && res.data) { c.final_timer = res.data; renderFinal(); }
        else if (!res) patchComp({ final_timer: { cat, label: b.dataset.label, secs: +b.dataset.secs, start: new Date(TU.serverNow()).toISOString() } }).then(renderFinal);
      });
      return;
    }
    if (act === "timerStop") { patchComp({ final_timer: null }).then(renderFinal); return; }
    if (act === "startQual") {
      const sl = F.startList([...athletes().values()], cat, c.event);
      const over = sl.ids.length + sl.tie.length > F.FINAL.maxFinalists, room = F.FINAL.maxFinalists - sl.ids.length;
      const picked = sl.tie.filter((id) => finTie.has(id));
      if (over && picked.length !== room) { showNotice(L(`เลือกผู้เข้ารอบจากคนที่คะแนนเท่ากัน ${room} คน`, `Choose ${room} of the tied athletes`)); return; }
      showNotice("");
      startFinal(sl.ids.concat(over ? picked : sl.tie));
    } else if (act === "startManual") {
      const ids = [...finPick].filter((id) => { const a = athletes().get(id); return a && (a.cat || "W") === cat; });
      if (ids.length < F.FINAL.minFinalists || ids.length > F.FINAL.maxFinalists) { showNotice(L("เลือก 2–8 คน", "Choose 2 to 8 athletes")); return; }
      showNotice("");
      startFinal(ids);
    } else if (act === "cancel") {
      confirmUI($("confirmBox"), L("ยกเลิกรอบชิงประเภทนี้? คะแนนรอบชิงของประเภทนี้จะถูกลบทั้งหมด (คะแนนรอบคัดเลือกไม่หาย)", "Cancel this final? All final shots of this category are deleted (qualification scores are kept)."), L("ยกเลิกรอบชิง", "Cancel final"), () => cancelFinal(cat));
      $("confirmBox").scrollIntoView({ block: "nearest" });
    }
  });

  /* ---------- auth ---------- */
  let deniedErr = null;
  function paintDenied() {
    $("deniedMsg").textContent = deniedErr ? L("ตรวจสอบสิทธิ์ไม่ได้: ", "Could not verify access: ") + deniedErr : L("บัญชีนี้ไม่มีสิทธิ์กรอกคะแนน", "This account is not allowed to enter scores");
  }
  $("loginForm").addEventListener("submit", async (f) => {
    f.preventDefault();
    $("loginBtn").disabled = true; $("loginErr").hidden = true;
    const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    $("loginBtn").disabled = false;
    if (error) {
      $("loginErr").hidden = false;
      $("loginErr").textContent = /invalid/i.test(error.message) ? L("อีเมลหรือรหัสผ่านไม่ถูกต้อง", "Incorrect email or password") : L("เข้าสู่ระบบไม่ได้: ", "Could not sign in: ") + error.message;
    } else $("password").value = "";
  });
  async function doLogout() { stopApp(); await sb.auth.signOut(); }
  async function logout() {
    try { await flushAll(); } catch (e) {}
    const n = dirtyCount();                       // edits that still could not be saved
    if (n) {
      confirmUI($("confirmBox"),
        L(`ยังมีการแก้ไขที่บันทึกไม่สำเร็จ ${n} นักกีฬา — ถ้าออกจากระบบตอนนี้จะหายไป`, `${n} athlete(s) have unsaved edits — logging out now will lose them`),
        L("ออกจากระบบอยู่ดี", "Log out anyway"), doLogout);
      return;
    }
    await doLogout();
  }
  $("logoutBtn").onclick = logout;
  $("deniedLogout").onclick = logout;

  async function route(session) {
    if (!session) { userId = null; stopApp(); view("authView"); return; }
    if (appRunning && session.user.id === userId) return; // token refresh
    userId = session.user.id;
    $("userEmail").textContent = session.user.email || "";
    view("loadingView");
    const { data, error } = await sb.from("staff").select("user_id").eq("user_id", userId).maybeSingle();
    if (error) {
      deniedErr = error.message; paintDenied();
      view("deniedView"); return;
    }
    if (!data) {
      deniedErr = null; paintDenied();
      view("deniedView"); return;
    }
    view("appView");
    startApp();
  }
  // Do not await supabase calls inside this callback (auth lock); defer.
  sb.auth.onAuthStateChange((evt, session) => { setTimeout(() => route(session), 0); });

  /* ---------- app lifecycle ---------- */
  let compPoll = null;
  async function loadComps() {
    try { comps = await TU.listCompetitions(); renderCompSel(); } catch (e) { showNotice(L("โหลดรายการแข่งขันไม่ได้: ", "Could not load competitions: ") + e.message); }
  }
  async function startApp() {
    appRunning = true;
    TU.syncClock();
    await loadComps();
    compPoll = setInterval(loadComps, 30000);
    const pick = comps.find((c) => c.id === UI.comp) || comps.find((c) => c.is_active) || comps[0];
    if (pick) selectComp(pick.id); else renderAll();
  }
  function stopApp() {
    appRunning = false;
    clearInterval(compPoll);
    closeHistory();
    if (W) { W.stop(); W = null; }
    comps = []; pending.clear(); sending.clear(); UI.sel = null;
  }
  function selectComp(id) {
    if (W) W.stop();
    closeHistory();
    pending.clear(); sending.clear();
    UI.comp = id; UI.sel = null; saveUI();
    SF.q = ""; SF.relay = ""; $("staffQ").value = "";
    // Restore any offline edits queued for this competition before a tab reload
    const saved = Patch.loadQueue(localStorage, qKey());
    for (const [aid, p] of saved.entries()) pending.set(aid, p);
    let restoredFlushed = false;
    W = TU.watch({
      id,
      transform: overlay,
      onChange: (s) => {
        onData(s);
        if (!restoredFlushed && s.loaded && pending.size) { restoredFlushed = true; flushAll(); }
      },
      onStatus: (s, m) => Render.setLive($("liveDot"), $("liveText"), s, m)
    });
    renderAll();
  }
  function onData(s) {
    const c = s.comp;
    if (c) { const i = comps.findIndex((x) => x.id === c.id); if (i >= 0) comps[i] = c; else comps.unshift(c); }
    if (UI.sel && !s.athletes.has(UI.sel)) UI.sel = null;
    renderCompSel(); renderMeta(); renderTabs(); renderBoard();
    if (!$("card").contains(document.activeElement) && !$("keypad").contains(document.activeElement)) renderCard(); else updateCardTotals();
    renderFinal();
  }

  /* ---------- competitions ---------- */
  function renderCompSel() {
    const sel = $("compSel");
    sel.innerHTML = comps.length
      ? comps.map((c) => `<option value="${esc(c.id)}">${c.is_active ? "★ " : ""}${esc(c.name)}</option>`).join("")
      : `<option value="">${L("— ยังไม่มีการแข่งขัน —", "— No competitions —")}</option>`;
    if (UI.comp) sel.value = UI.comp;
  }
  function renderMeta() {
    const c = comp(), locked = isLocked();
    for (const id of ["activeBtn", "lockBtn", "copyBtn", "histBtn", "printBtn2", "certBtn", "finalBtn", "xlsxBtn", "podiumChk"]) $(id).disabled = !c;
    for (const id of ["compName", "event", "teamSize", "partialTeamChk", "nowSel", "delCompBtn", "importBtn"]) $(id).disabled = !c || locked;
    $("addForm").hidden = !c || locked;
    $("lockBanner").hidden = !locked;
    if (locked) $("lockBanner").textContent = L("🔒 การแข่งขันนี้ถูกล็อกเป็นผลทางการแล้ว — แก้ไขคะแนน/รายชื่อ/ลบไม่ได้จนกว่าจะกดปลดล็อก", "🔒 This competition is locked as official — scores, roster and deletion are protected until unlocked");
    if (!c) { $("subline").textContent = L("สร้างการแข่งขันก่อน · Create a competition to begin", "Create a competition to begin"); $("links").innerHTML = ""; $("activeBadge").hidden = true; return; }
    $("event").value = c.event;
    $("teamSize").value = String(Math.min(4, Math.max(2, c.team_size)));
    $("partialTeamChk").checked = !!c.allow_partial_team;
    $("lockBtn").textContent = locked ? L("🔒 ปลดล็อก", "🔒 Unlock") : L("🔓 ล็อกผล", "🔓 Lock");
    drawNowSel(c);
    $("podiumChk").checked = !!c.show_podium;
    if (document.activeElement !== $("compName")) $("compName").value = c.name;
    $("subline").textContent = `${c.name} · ${Render.evName(evKey())}`;
    $("activeBtn").hidden = c.is_active;
    $("activeBadge").hidden = !c.is_active;
    $("links").innerHTML = `<a href="index.html?c=${esc(c.id)}" target="_blank" rel="noopener">${L("หน้าสาธารณะ", "Public page")}</a> · <a href="board.html?c=${esc(c.id)}" target="_blank" rel="noopener">${L("จอใหญ่", "Projector")}</a>`;
  }
  async function patchComp(patch) {
    const c = comp(); if (!c) return;
    Object.assign(c, patch);
    const res = await run(() => sb.from("competitions").update(patch).eq("id", c.id).select("id"));
    if (res && !res.data.length) { errMsg = L("ไม่มีสิทธิ์แก้ไขการแข่งขัน (RLS)", "No permission to edit the competition (RLS)"); setSave(); }
    loadComps();
  }
  $("compSel").addEventListener("change", () => { if ($("compSel").value) selectComp($("compSel").value); });
  $("newCompBtn").onclick = async () => {
    const res = await run(() => sb.from("competitions").insert({}).select("*").single());
    if (!res) return;
    comps.unshift(res.data); renderCompSel(); selectComp(res.data.id);
    $("compName").focus(); $("compName").select();
  };
  let nameTimer = null;
  $("compName").addEventListener("input", () => {
    clearTimeout(nameTimer);
    const v = $("compName").value.trim();
    nameTimer = setTimeout(() => { if (v) patchComp({ name: v }); }, 400);
    if (comp() && v) { comp().name = v; $("subline").textContent = `${v} · ${Render.evName(evKey())}`; renderCompSel(); }
  });
  // "Now shooting": pick the relay that is on the line; the public page and the board highlight it
  function drawNowSel(c) {
    const sel = $("nowSel"), cur = c.current_relay || "";
    const relays = [...new Set([...athletes().values()].map((a) => String(a.relay || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (cur && !relays.includes(cur)) relays.push(cur);
    const html = `<option value="">${L("— ไม่ระบุ —", "— none —")}</option>` + relays.map((r) => `<option value="${esc(r)}">${L("ผลัด ", "Relay ")}${esc(r)}</option>`).join("");
    if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
    sel.value = cur;
  }
  $("nowSel").addEventListener("change", () => { patchComp({ current_relay: $("nowSel").value }); renderBoard(); });
  // Podium: the projector board switches to the top 3 of each category (award ceremony); untick to go back to the table
  $("podiumChk").addEventListener("change", () => patchComp({ show_podium: $("podiumChk").checked }));
  $("partialTeamChk").addEventListener("change", () => { patchComp({ allow_partial_team: $("partialTeamChk").checked }); renderBoard(); });
  $("lockBtn").onclick = async () => {
    const c = comp(); if (!c) return;
    if (c.locked) {
      confirmUI($("confirmBox"), L(`ปลดล็อกการแข่งขัน “${esc(c.name)}” เพื่อให้แก้ไขคะแนนและรายชื่อได้อีกครั้ง?`, `Unlock “${esc(c.name)}” to allow editing scores and athletes again?`), L("ปลดล็อก", "Unlock"), async () => {
        await patchComp({ locked: false });
        renderAll();
      });
    } else {
      await flushAll();
      await patchComp({ locked: true });
      $("importPanel").hidden = true;
      renderAll();
    }
  };
  $("teamSize").addEventListener("change", () => { patchComp({ team_size: +$("teamSize").value }); renderBoard(); });
  $("delCompBtn").onclick = () => {
    const c = comp(); if (!c) return;
    const n = athletes().size;
    confirmUI($("confirmBox"), L(`ลบการแข่งขัน “${esc(c.name)}” พร้อมนักกีฬา ${n} คนและคะแนนทั้งหมด? กู้คืนไม่ได้`, `Delete competition “${esc(c.name)}” with its ${n} athletes and all scores? This cannot be undone.`), L("ลบการแข่งขัน", "Delete competition"), async () => {
      const res = await run(() => sb.from("competitions").delete().eq("id", c.id).select("id"));
      if (res && !res.data.length) { errMsg = L("ลบไม่สำเร็จ (ไม่พบแถวหรือไม่มีสิทธิ์)", "Delete failed (row not found or no permission)"); setSave(); return; }
      if (!res) return;
      for (const id of [...pending.keys()]) { clearTimeout(timers.get(id)); pending.delete(id); }
      persistPending();
      if (W) { W.stop(); W = null; }
      await loadComps();
      const next = comps.find((x) => x.is_active) || comps[0];
      UI.comp = null; UI.sel = null;
      if (next) selectComp(next.id); else renderAll();
    });
  };
  $("activeBtn").onclick = async () => {
    const c = comp(); if (!c) return;
    const res = await run(() => sb.rpc("set_active_competition", { cid: c.id }));
    await loadComps();
    const now = comps.find((x) => x.id === c.id);
    if (res && now && !now.is_active) { errMsg = L("ตั้งเป็นรายการที่แสดงไม่สำเร็จ (ไม่มีสิทธิ์?)", "Could not set as displayed (no permission?)"); setSave(); }
    else if (now) { c.is_active = true; }
    renderMeta();
  };

  function fillSelects() {
    const ek = $("event").value, tk = $("teamSize").value;
    $("event").innerHTML = Object.entries(S.EVENTS).map(([k, v]) => `<option value="${k}">${L(v.name, v.nameEn)}</option>`).join("");
    $("teamSize").innerHTML = [2, 3, 4].map((n) => `<option value="${n}">${L(`ดีที่สุด ${n} คน`, `Best ${n} count`)}</option>`).join("");
    if (ek) $("event").value = ek;
    if (tk) $("teamSize").value = tk;
  }
  fillSelects();
  $("event").addEventListener("change", () => {
    const c = comp(); if (!c) return;
    const nk = $("event").value, old = c.event, same = S.EVENTS[nk].mode === S.EVENTS[old].mode;
    const has = [...athletes().values()].some((a) => (a.shots || []).some(Boolean) || (a.ser || []).some(Boolean));
    const apply = async () => {
      await patchComp({ event: nk });
      if (!same && has) {
        for (const a of athletes().values()) { a.shots = []; a.ser = []; } pending.clear();
        await run(() => sb.from("athletes").update({ shots: [], ser: [] }).eq("competition_id", c.id));
      }
      renderAll();
    };
    if (has && !same) {
      $("event").value = old;
      confirmUI($("confirmBox"), L("รายการนี้ใช้ระบบคะแนนต่างกัน — เปลี่ยนแล้วคะแนนทั้งหมดจะถูกล้าง (รายชื่อยังอยู่)", "This event uses a different scoring system — changing it clears all scores (athletes stay)"), L("เปลี่ยนและล้างคะแนน", "Change and clear scores"), () => { $("event").value = nk; apply(); });
    } else apply();
  });

  /* ---------- board ---------- */
  function drawStaffRelays(list) {
    const relays = [...new Set(list.map((a) => String(a.relay || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (SF.relay && !relays.includes(SF.relay)) relays.push(SF.relay);
    const sel = $("staffRelay");
    const html = `<option value="">${L("ทุกผลัด", "All relays")}</option>` + relays.map((r) => `<option value="${esc(r)}">${L("ผลัด ", "Relay ")}${esc(r)}</option>`).join("");
    if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
    sel.value = SF.relay;
    $("staffRelayWrap").hidden = relays.length < 2 && !SF.relay;
  }
  let sqTimer = null;
  $("staffQ").addEventListener("input", () => { clearTimeout(sqTimer); sqTimer = setTimeout(() => { SF.q = $("staffQ").value; renderBoard(); }, 100); });
  $("staffRelay").addEventListener("change", () => { SF.relay = $("staffRelay").value; renderBoard(); });
  $("staffClearF").addEventListener("click", () => { SF.q = ""; SF.relay = ""; $("staffQ").value = ""; renderBoard(); });

  function renderTabs() { $("tabs").innerHTML = Render.tabsHTML(UI.tab, [...athletes().values()], { showAll: true }); }
  function renderBoard() {
    const s = state(), list = [...athletes().values()];
    drawStaffRelays(list);
    const h = Render.paint(
      { title: $("boardTitle"), info: $("evInfo"), thead: $("thead"), tbody: $("tbody") },
      { athletes: list, event: evKey(), teamSize: teamSize(), allowPartial: allowPartial(), nowRelay: comp() ? comp().current_relay || "" : "", tab: UI.tab, selectedId: UI.sel, clickable: true, filter: SF,
        loading: W && !(s && s.loaded),
        emptyHint: comp() ? L("เพิ่มชื่อด้านล่าง หรือกด <b>วางจาก Excel</b> เพื่อนำเข้าทั้งรายชื่อ", "Add names below, or press <b>Paste from Excel</b> to import the whole list") : "" });
    const on = !!(SF.q.trim() || SF.relay);
    $("staffClearF").hidden = !on;
    $("staffFCount").textContent = on && h.count.total ? L(`แสดง ${h.count.shown} จาก ${h.count.total}`, `Showing ${h.count.shown} of ${h.count.total}`) : "";
    if (!comp() && !(W && !(s && s.loaded))) $("tbody").innerHTML = `<tr><td colspan="20" class="empty">${L("ยังไม่มีการแข่งขัน — กด “+ สร้างการแข่งขัน”", "No competition yet — press “+ New competition”")}</td></tr>`;
  }
  function renderAll() { renderCompSel(); renderMeta(); renderTabs(); renderBoard(); renderCard(); renderFinal(); setSave(); }
  $("tabs").addEventListener("click", (c) => { const b = c.target.closest("[data-t]"); if (b) { UI.tab = +b.dataset.t; saveUI(); renderTabs(); renderBoard(); } });
  function select(id) {
    UI.sel = id; saveUI(); renderBoard(); renderCard();
    const first = $("card").querySelector(".serin:not([value]),.serin[value=''],.shots input[value='']") || $("card").querySelector(".serin,.shots input");
    if (first && window.innerWidth > 980) first.focus({ preventScroll: true });
  }
  $("tbody").addEventListener("click", (c) => { const tr = c.target.closest("tr[data-id]"); if (tr) select(tr.dataset.id); });
  $("tbody").addEventListener("keydown", (k) => { if (k.key === "Enter") { const tr = k.target.closest("tr[data-id]"); if (tr) select(tr.dataset.id); } });

  /* ---------- score card ---------- */
  const card = $("card");
  function renderCard() {
    const e = ev(), a = athletes().get(UI.sel), n = S.nSer(evKey()), locked = isLocked(), dis = locked ? " disabled" : "";
    if (!a) { card.innerHTML = `<p class="empty">${L("เลือกนักกีฬาจากตารางเพื่อบันทึกคะแนน", "Select an athlete in the table to enter scores")}</p>`; $("hint").textContent = ""; renderKeypad(); return; }
    const kp = !locked && kpOn();
    const st = S.stats(a, evKey()), curSt = S.normStatus(a.status);
    const penVal = Number(a.penalty) ? String(e.mode === "dec" ? Number(a.penalty).toFixed(1) : Math.round(Number(a.penalty))) : "";
    let h = `<div class="fields">
      <label class="f" for="fName" style="grid-column:1/-1">${L("ชื่อ / Name", "Name")}<input type="text" id="fName" data-k="name" value="${esc(a.name)}"${dis}></label>
      <label class="f" for="fUni">${L("สังกัด / Team", "Team")}<input type="text" id="fUni" data-k="uni" value="${esc(a.uni || "")}"${dis}></label>
      <label class="f" for="fCat">${L("ประเภท", "Category")}<select id="fCat" data-k="cat"${dis}><option value="W"${(a.cat || "W") === "W" ? " selected" : ""}>${L("หญิง / W", "Women / W")}</option><option value="M"${a.cat === "M" ? " selected" : ""}>${L("ชาย / M", "Men / M")}</option><option value="O"${a.cat === "O" ? " selected" : ""}>${L("ทั่วไป / O", "Open / O")}</option></select></label>
      <label class="f" for="fRelay">${L("ผลัด / Relay", "Relay")}<input type="text" id="fRelay" data-k="relay" value="${esc(a.relay || "")}"${dis}></label>
      <label class="f" for="fLane">${L("ลู่ / Lane", "Lane")}<input type="text" id="fLane" data-k="lane" value="${esc(a.lane || "")}"${dis}></label>
      <label class="f" for="fStatus">${L("สถานะ / Status", "Status")}<select id="fStatus" data-k="status"${dis}><option value=""${!curSt ? " selected" : ""}>${L("ปกติ", "Normal")}</option><option value="DNS"${curSt === "DNS" ? " selected" : ""}>DNS (${L("ไม่มาแข่ง", "Did not start")})</option><option value="DNF"${curSt === "DNF" ? " selected" : ""}>DNF (${L("ยิงไม่จบ", "Did not finish")})</option><option value="DSQ"${curSt === "DSQ" ? " selected" : ""}>DSQ (${L("ตัดสิทธิ์", "Disqualified")})</option></select></label>
      <label class="f" for="fPen">${L("หักคะแนนโทษ / Penalty", "Penalty (-pts)")}<input type="text" id="fPen" data-k="penalty" inputmode="${e.mode === "dec" ? "decimal" : "numeric"}" value="${esc(penVal)}" placeholder="0" autocomplete="off"${dis}></label>
    </div>
    <div class="cardtop"><div class="big" id="bigTotal"></div>
      <button type="button" id="kpBtn" class="ghost" aria-pressed="${kp}" title="${L("แป้นกดบนจอ", "On-screen keypad")}" aria-label="${L("แป้นกดบนจอ", "On-screen keypad")}"${dis}>⌨</button><div class="seg" role="group" aria-label="Entry mode"><button type="button" data-m="series" aria-pressed="${UI.entry === "series"}">${L("รวมชุด", "Series total")}</button><button type="button" data-m="shot" aria-pressed="${UI.entry === "shot"}">${L("ทีละนัด", "Per shot")}</button></div></div>`;
    for (let k = 0; k < n; k++) {
      h += `<div class="series"><span class="lab">S${k + 1}</span>`;
      if (UI.entry === "shot") {
        h += `<div class="shots">`;
        for (let j = 0; j < 10; j++) {
          const i = k * 10 + j; if (i >= e.shots) break;
          const raw = (a.shots || [])[i] || "", p = S.parseShot(raw, e.mode);
          h += `<input type="text" id="shot-${i}" data-i="${i}" value="${esc(raw)}" inputmode="${kp ? "none" : e.mode === "dec" ? "decimal" : "text"}" autocomplete="off" aria-label="S${k + 1} shot ${j + 1}" class="${p && p.x ? "x" : ""}"${p === false ? ' aria-invalid="true"' : ""}${dis}>`;
        }
        h += `</div>`;
      } else if (S.serHas(a, k)) {
        h += `<span class="locked">${L("กรอกทีละนัดไว้แล้ว — สลับเป็น “ทีละนัด” เพื่อแก้", "Entered per shot — switch to “Per shot” to edit")}</span>`;
      } else {
        const raw = (a.ser || [])[k] || "", p = S.parseSeries(raw, e.mode);
        h += `<input type="text" class="serin" id="ser-${k}" data-k2="${k}" value="${esc(raw)}"${kp ? ' inputmode="none"' : ""} placeholder="${e.mode === "int" ? L("เช่น 89-1x", "e.g. 89-1x") : L("เช่น 102.4", "e.g. 102.4")}" autocomplete="off" aria-label="Series ${k + 1} total"${p === false ? ' aria-invalid="true"' : ""}${dis}>`;
      }
      h += `<span class="st" id="st-${k}"></span></div>`;
    }
    h += locked ? "" : `<div class="rowbtns"><button type="button" id="delBtn" class="ghost">${L("ลบนักกีฬา", "Delete athlete")}</button></div><div id="cardConfirm"></div>`;
    card.innerHTML = h;
    updateCardTotals(st);
    renderKeypad();
    $("hint").textContent = locked ? L("ปลดล็อกการแข่งขันเพื่อแก้ไขคะแนน", "Unlock the competition to edit scores") : UI.entry === "series"
      ? (e.mode === "int" ? L("พิมพ์คะแนนรวมชุดกับจำนวน X เช่น 89-1x หรือ 89 แล้วกด Enter", "Type the series total and X count, e.g. 89-1x or 89, then press Enter") : L("พิมพ์คะแนนรวมชุดทศนิยม เช่น 102.4 แล้วกด Enter", "Type the decimal series total, e.g. 102.4, then press Enter"))
      : (e.mode === "int" ? L("พิมพ์ 0–10 หรือ X ทีละนัด ระบบเลื่อนช่องให้อัตโนมัติ · Backspace ในช่องว่างเพื่อย้อนกลับ", "Type 0–10 or X per shot; focus advances automatically · Backspace in an empty box goes back") : L("พิมพ์ 0.0–10.9 ทีละนัด ระบบเลื่อนช่องให้อัตโนมัติ · Backspace ในช่องว่างเพื่อย้อนกลับ", "Type 0.0–10.9 per shot; focus advances automatically · Backspace in an empty box goes back"));
    if ($("delBtn")) $("delBtn").onclick = () => confirmUI($("cardConfirm"), L(`ลบ “${esc(a.name)}” และคะแนนทั้งหมด?`, `Delete “${esc(a.name)}” and all scores?`), L("ลบ", "Delete"), async () => {
      const id = UI.sel; UI.sel = null; saveUI();
      clearTimeout(timers.get(id)); pending.delete(id); sending.delete(id); persistPending();
      athletes().delete(id);
      renderAll();
      const res = await run(() => sb.from("athletes").delete().eq("id", id).select("id"));
      if (res && !res.data.length) { errMsg = L("ลบไม่สำเร็จ (ไม่พบแถวหรือไม่มีสิทธิ์)", "Delete failed (row not found or no permission)"); setSave(); }
      if (W) W.refresh();
    });
  }
  function updateCardTotals(st) {
    const e = ev(), a = athletes().get(UI.sel);
    if (!a || !$("bigTotal")) return;
    st = st || S.stats(a, evKey());
    const status = S.normStatus(a.status);
    const pen = st.pen ? `<span class="pen">-${S.fmtT(st.pen, e.mode)}</span>` : "";
    $("bigTotal").innerHTML = `${S.isOutStatus(status) ? status : S.fmtT(st.total, e.mode)}${!S.isOutStatus(status) && (e.mode === "int" || st.x) ? `<span class="x">${st.x}X</span>` : ""}${pen}<small>${st.count}/${e.shots} ${L("นัด", "shots")}</small>`;
    st.ser.forEach((s, k) => { const el = $("st-" + k); if (el) el.innerHTML = s.has ? S.fmtT(s.t, e.mode) + (e.mode === "int" || s.x ? `<span class="x">-${s.x}x</span>` : "") : "·"; });
  }
  function refreshLive() { renderTabs(); renderBoard(); updateCardTotals(); }

  function commitShot(inp) {
    const e = ev(), a = athletes().get(UI.sel); if (!a) return false;
    const i = +inp.dataset.i, p = S.parseShot(inp.value, e.mode);
    if (p === false) { inp.setAttribute("aria-invalid", "true"); return false; }
    inp.removeAttribute("aria-invalid");
    if (p && p.norm !== inp.value) inp.value = p.norm;
    inp.classList.toggle("x", !!(p && p.x));
    a.shots = a.shots || [];
    const nv = p ? p.norm : "";
    if ((a.shots[i] || "") !== nv) { a.shots[i] = nv; queueSave(UI.sel, { shots: { [i]: nv } }); }
    refreshLive(); return true;
  }
  function commitSer(inp) {
    const e = ev(), a = athletes().get(UI.sel); if (!a) return false;
    const k = +inp.dataset.k2, p = S.parseSeries(inp.value, e.mode);
    if (p === false) { inp.setAttribute("aria-invalid", "true"); return false; }
    inp.removeAttribute("aria-invalid");
    if (p && p.norm !== inp.value) inp.value = p.norm;
    a.ser = a.ser || [];
    const nv = p ? p.norm : "";
    if ((a.ser[k] || "") !== nv) { a.ser[k] = nv; queueSave(UI.sel, { ser: { [k]: nv } }); }
    refreshLive(); return true;
  }
  card.addEventListener("input", (x) => {
    const t = x.target, a = athletes().get(UI.sel); if (!a || isLocked()) return;
    if (t.dataset.k) {
      if (t.dataset.k === "name" && !t.value.trim()) { t.setAttribute("aria-invalid", "true"); return; }
      if (t.dataset.k === "penalty") {
        const p = S.parsePenalty(t.value, ev().mode);
        if (p === false) { t.setAttribute("aria-invalid", "true"); return; }
        t.removeAttribute("aria-invalid");
        a.penalty = p / 10;
        queueSave(UI.sel, { fields: { penalty: p / 10 } });
        refreshLive();
        return;
      }
      t.removeAttribute("aria-invalid");
      a[t.dataset.k] = t.value; queueSave(UI.sel, { fields: { [t.dataset.k]: t.value } }); renderTabs(); renderBoard(); return;
    }
    if (t.dataset.i) {
      const v = t.value.trim();
      const done = ev().mode === "int" ? /^([xX]|10|[2-9])$/.test(v) : /^(10\.\d|[0-9]\.\d)$/.test(v);
      if (done && commitShot(t)) { const nx = $("shot-" + (+t.dataset.i + 1)); if (nx) { nx.focus(); nx.select(); } }
    }
  });
  card.addEventListener("change", (x) => {
    const t = x.target, a = athletes().get(UI.sel);
    if (!a || isLocked()) return;
    if (t.dataset.k === "cat" || t.dataset.k === "status") {
      a[t.dataset.k] = t.value;
      queueSave(UI.sel, { fields: { [t.dataset.k]: t.value } }, 0);
      refreshLive();
    }
  });
  card.addEventListener("keydown", (k) => {
    const t = k.target;
    if (t.dataset.i) {
      const i = +t.dataset.i;
      if (k.key === "Enter") { k.preventDefault(); if (commitShot(t)) { const nx = $("shot-" + (i + 1)); if (nx) { nx.focus(); nx.select(); } } }
      else if (k.key === "Backspace" && t.value === "" && i > 0) { k.preventDefault(); const pv = $("shot-" + (i - 1)); pv.focus(); pv.select(); }
    }
    if (t.dataset.k2 !== undefined && k.key === "Enter") {
      k.preventDefault();
      if (commitSer(t)) { const nx = $("ser-" + (+t.dataset.k2 + 1)); if (nx) { nx.focus(); nx.select(); } else t.blur(); }
    }
  });
  card.addEventListener("focusout", (f) => {
    const t = f.target;
    if (t.dataset && t.dataset.i) commitShot(t); else if (t.dataset && t.dataset.k2 !== undefined) commitSer(t);
  });
  card.addEventListener("click", (c) => {
    const b = c.target.closest("[data-m]");
    if (b) { UI.entry = b.dataset.m; saveUI(); renderCard(); return; }
    if (c.target.closest("#kpBtn")) { UI.keypad = !kpOn(); saveUI(); renderCard(); }
  });

  /* ---------- on-screen keypad (phones / tablets) ---------- */
  // Pistol: one tap per shot (0-10, X). Rifle: whole number, then tenths. Series totals: digits - x . and Next.
  const coarse = !!(window.matchMedia && matchMedia("(pointer: coarse)").matches);
  function kpOn() { return UI.keypad === true || (UI.keypad == null && (coarse || window.innerWidth <= 700)); }
  let kpWhole = null, lastIn = null, freshId = null; // freshId: box just selected, so the first key REPLACES its old value
  const inputs = () => [...card.querySelectorAll(UI.entry === "shot" ? ".shots input" : ".serin")];
  function kpTarget() {
    const all = inputs();
    const ae = document.activeElement;
    let el = all.includes(ae) ? ae : lastIn && $(lastIn);   // the box that has focus wins
    if (!el || !card.contains(el) || !all.includes(el)) el = all.find((i) => !i.value) || all[0] || null;
    return el;
  }
  const nextOf = (el) => { const all = inputs(), i = all.indexOf(el); return i >= 0 ? all[i + 1] || null : null; };
  const prevOf = (el) => { const all = inputs(), i = all.indexOf(el); return i > 0 ? all[i - 1] : null; };
  card.addEventListener("focusin", (e) => {
    if (!e.target.matches("input[data-i],input[data-k2]")) return;
    freshId = e.target.id;
    if (e.target.id !== lastIn) { lastIn = e.target.id; kpWhole = null; renderKeypad(); }
  });

  function renderKeypad() {
    const kp = $("keypad"), a = athletes().get(UI.sel), t = a && !isLocked() && kpOn() ? kpTarget() : null;
    document.body.classList.toggle("has-kp", !!t);
    if (!t) { kp.hidden = true; kp.innerHTML = ""; return; }
    const e = ev(), isShot = t.dataset.i !== undefined, btn = (cls, k, label, extra = "") => `<button type="button" class="kp ${cls}" data-kp="${k}"${extra}>${label}</button>`;
    let keys = "", head = `${esc(t.getAttribute("aria-label") || "")}`;
    // phone-dial layout: 1 2 3 / 4 5 6 / 7 8 9 / 0 under the 8, extra keys in the 4th column
    const sp = "<span></span>", back = btn("kp-w", "back", "⌫", ' aria-label="Backspace"');
    const dial = (key, label, col4) => ["123", "456", "789"].map((r, i) => [...r].map((d) => btn("", key(d), label(d))).join("") + (col4[i] || sp)).join("");
    if (isShot && e.mode === "int") {
      keys = dial((d) => d, (d) => d, [back, btn("kp-x", "X", "X"), btn("", "10", "10")]) + sp + btn("", "0", "0");
    } else if (isShot) {
      if (kpWhole == null) {
        keys = dial((d) => "w" + d, (d) => d, [back, btn("", "w10", "10")]) + sp + btn("", "w0", "0");
      } else {
        head += ` · ${kpWhole}.`;
        keys = dial((d) => "t" + d, (d) => "." + d, [btn("kp-w", "undo", "←", ' aria-label="Back"')]) + sp + btn("", "t0", ".0");
      }
    } else {
      const dec = e.mode === "dec";
      keys = dial((d) => d, (d) => d, [back, btn("", "-", "-"), btn("", "x", "x")]) +
        (dec ? btn("", ".", ".") : sp) + btn("", "0", "0") + btn("kp-n", "next", L("ถัดไป ▸", "Next ▸"), ' style="grid-column:span 2"');
    }
    kp.hidden = false;
    kp.innerHTML = `<div class="kp-head">${head}</div><div class="kp-grid ${isShot && e.mode === "int" ? "kp-int" : isShot && kpWhole == null ? "kp-dec" : isShot ? "kp-ten" : "kp-ser"}">${keys}</div>`;
  }

  function kpCommitShot(el, val) {
    el.value = val; kpWhole = null;
    if (commitShot(el)) { const nx = nextOf(el); if (nx) { lastIn = nx.id; nx.focus(); } else lastIn = null; renderKeypad(); }
  }
  $("keypad").addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); }); // keep focus where it is
  $("keypad").addEventListener("click", (c) => {
    const b = c.target.closest("[data-kp]");
    const el = kpTarget();
    if (!b || !el) return;
    const k = b.dataset.kp, isShot = el.dataset.i !== undefined;
    if (isShot) {
      if (k === "back") {
        kpWhole = null;
        if (el.value) { el.value = ""; commitShot(el); renderKeypad(); }
        else { const pv = prevOf(el); if (pv) { lastIn = pv.id; pv.focus(); pv.value = ""; commitShot(pv); renderKeypad(); } }
      } else if (k === "undo") { kpWhole = null; renderKeypad(); }
      else if (k[0] === "w") { kpWhole = +k.slice(1); renderKeypad(); }
      else if (k[0] === "t") kpCommitShot(el, `${kpWhole}.${k.slice(1)}`);
      else kpCommitShot(el, k);
      return;
    }
    // series total box
    if (k === "next") { if (commitSer(el)) { const nx = nextOf(el); if (nx) { lastIn = nx.id; nx.focus(); freshId = nx.id; } else { lastIn = null; el.blur(); } renderKeypad(); } }
    else if (k === "back") el.value = el.value.slice(0, -1);
    else { if (freshId === el.id) el.value = ""; el.value += k; }
    if (k !== "next") { el.focus(); el.removeAttribute("aria-invalid"); freshId = null; }
  });
  window.addEventListener("resize", () => { if (UI.sel && UI.keypad == null) renderCard(); });

  /* ---------- add athlete ---------- */
  $("addForm").addEventListener("submit", async (f) => {
    f.preventDefault();
    const c = comp(), name = $("newName").value.trim();
    if (!c || !name || isLocked()) return;
    const row = { competition_id: c.id, name, uni: $("newUni").value.trim(), cat: (S.TABS[UI.tab] || S.TABS[0])[0], relay: "", lane: "" };
    const res = await run(() => sb.from("athletes").insert(row).select("*").single());
    if (!res) return;
    athletes().set(res.data.id, res.data);
    $("newName").value = ""; $("newUni").value = "";
    renderTabs(); select(res.data.id);
  });

  /* ---------- import ---------- */
  $("importBtn").onclick = () => {
    const p = $("importPanel");
    p.hidden = !p.hidden; if (p.hidden) return;
    p.innerHTML = `<h2>${L("วางข้อมูลจาก Excel / Google Sheets", "Paste from Excel / Google Sheets")} <small>${L("คัดลอกทั้งตารางแล้ววางด้านล่าง (แถวหัวตารางจะถูกข้ามอัตโนมัติ)", "Copy the whole table and paste below (a header row is skipped automatically)")}</small></h2>
    <p class="rules">${L("ลำดับคอลัมน์:", "Column order:")} <b>${L("ชื่อ · สังกัด · ประเภท (W/M/O หรือ หญิง/ชาย/ทั่วไป) · ผลัด · ลู่ · S1 · S2 · …", "name · team · category (W/M/O) · relay · lane · S1 · S2 · …")}</b> — ${L("คอลัมน์ S เว้นว่างได้ ใส่ได้ทั้ง", "S columns may be empty; use")} <code>89-1x</code> ${L("หรือ", "or")} <code>89</code></p>
    <p class="rules"><a href="templates/athlete-import-template.xlsx" download>${L("⬇ ดาวน์โหลดเทมเพลต Excel", "⬇ Download the Excel template")}</a></p>
    <pre>name\tteam\tcat\trelay\tlane\tS1\tS2
Somying Jaidee\tTU\tW\t1\t3\t89-1x\t87-0x
Somchai Yingtrong\tTU\tM\t1\t4</pre>
    <textarea id="impText" rows="7" aria-label="Pasted rows"></textarea>
    <div class="rowbtns"><button type="button" class="primary" id="impGo">${L("นำเข้า", "Import")}</button><label class="chk"><input type="checkbox" id="impSkipDup" checked> ${L("ข้ามรายชื่อที่ซ้ำ (ชื่อ+สังกัด+ประเภท)", "Skip duplicate names (name+team+category)")}</label><button type="button" class="ghost" id="impClose">${L("ปิด", "Close")}</button><span class="meta" id="impMsg"></span></div>`;
    $("impClose").onclick = () => { p.hidden = true; };
    const previewImp = () => {
      const r = S.parseImport($("impText").value, evKey());
      if (!r.rows.length) { $("impMsg").textContent = ""; return; }
      const sp = S.findDuplicates(r.rows, [...athletes().values()]);
      const dupTxt = sp.dupes.length ? L(` · ซ้ำ ${sp.dupes.length} คน`, ` · ${sp.dupes.length} duplicate(s)`) : "";
      const badTxt = r.bad ? L(` · ค่าคะแนนอ่านไม่ได้ ${r.bad} ช่อง (จะเว้นว่าง)`, ` · ${r.bad} unreadable score cells (left empty)`) : "";
      $("impMsg").textContent = L(`พบ ${r.rows.length} คน`, `Found ${r.rows.length} athletes`) + dupTxt + badTxt;
    };
    $("impText").addEventListener("input", previewImp);
    $("impGo").onclick = async () => {
      if (isLocked()) return;
      const c = comp(), r = S.parseImport($("impText").value, evKey());
      if (!r.rows.length) { $("impMsg").textContent = L("ไม่พบข้อมูล — วางจากตารางที่มีคอลัมน์ชื่อก่อน", "No data found — paste a table whose first column is the name"); return; }
      const sp = S.findDuplicates(r.rows, [...athletes().values()]);
      const toAdd = $("impSkipDup").checked ? sp.fresh : r.rows;
      const skipped = $("impSkipDup").checked ? sp.dupes.length : 0;
      if (!toAdd.length) { $("impMsg").textContent = L(`ทุกรายชื่อซ้ำกับที่มีอยู่แล้ว (${skipped} คน) — ไม่มีรายการใหม่`, `All ${skipped} rows already exist — nothing new to import`); return; }
      $("impGo").disabled = true;
      let done = 0;
      for (let i = 0; i < toAdd.length; i += 100) {
        const chunk = toAdd.slice(i, i + 100).map((x) => ({ ...x, competition_id: c.id }));
        const res = await run(() => sb.from("athletes").insert(chunk).select("*"));
        if (!res) { $("impMsg").textContent = L(`นำเข้าไม่สำเร็จ (นำเข้าแล้ว ${done}/${toAdd.length}) — ดูข้อความผิดพลาดด้านบน`, `Import failed (${done}/${toAdd.length} imported) — see the error above`); $("impGo").disabled = false; if (W) W.refresh(); return; }
        res.data.forEach((row) => athletes().set(row.id, row));
        done += chunk.length;
        $("impMsg").textContent = L(`นำเข้าแล้ว ${done}/${toAdd.length}${skipped ? ` (ข้ามชื่อซ้ำ ${skipped} คน)` : ""}`, `Imported ${done}/${toAdd.length}${skipped ? ` (${skipped} duplicates skipped)` : ""}`);
      }
      $("impGo").disabled = false; $("impText").value = "";
      renderTabs(); renderBoard();
    };
  };

  /* ---------- change history ---------- */
  let histRows = [], histOnly = false, histTimer = null;
  const hv = (x) => (x === "" || x == null ? "—" : x);
  const fieldLabel = (f) => ({ name: L("ชื่อ", "Name"), uni: L("สังกัด", "Team"), cat: L("ประเภท", "Category"), relay: L("ผลัด", "Relay"), lane: L("ลู่", "Lane"), status: L("สถานะ", "Status"), penalty: L("หักคะแนนโทษ", "Penalty") }[f] || f);
  // shoot-off history is stored as JSON text {"12": ["10.1", "9.8"]} -> "12: 10.1 / 9.8"
  function soText(t) {
    try { return Object.entries(JSON.parse(t || "{}")).map(([k, v]) => `${k}: ${v.filter(Boolean).join(" / ")}`).join(", "); } catch (e) { return t || ""; }
  }
  function describeChange(c) {
    if (c.f === "shots") return `S${Math.floor(c.i / 10) + 1} ${L("นัดที่", "shot")} ${(c.i % 10) + 1}: ${hv(c.old)} → ${hv(c.new)}`;
    if (c.f === "ser") return `S${c.i + 1} ${L("รวมชุด", "total")}: ${hv(c.old)} → ${hv(c.new)}`;
    if (c.f === "final_shots") return `${L("รอบชิง นัดที่", "Final shot")} ${c.i + 1}: ${hv(c.old)} → ${hv(c.new)}`;
    if (c.f === "final_pos") return `${L("รอบชิง ตำแหน่ง", "Final position")}: ${hv(c.old)} → ${hv(c.new)}`;
    if (c.f === "final_so") return `${L("รอบชิง ยิงตัดสิน", "Final shoot-off")}: ${hv(soText(c.old))} → ${hv(soText(c.new))}`;
    return `${fieldLabel(c.f)}: ${hv(c.old)} → ${hv(c.new)}`;
  }
  function renderHistory() {
    const p = $("historyPanel");
    if (p.hidden) return;
    const c = comp();
    const rows = histRows.map((e) => {
      const who = esc((e.changed_by_email || L("ระบบ / SQL", "system / SQL")).split("@")[0]);
      const when = esc(new Date(e.changed_at).toLocaleString(L("th-TH", "en-GB"), { dateStyle: "short", timeStyle: "medium" }));
      let what, act = "";
      if (e.action === "insert") what = `<span class="tag add">${L("เพิ่ม", "Added")}</span>`;
      else if (e.action === "delete") {
        what = `<span class="tag del">${L("ลบ", "Deleted")}</span>`;
        if (c && !isLocked() && !athletes().has(e.athlete_id) && e.snapshot) act = `<button type="button" class="ghost" data-restore="${e.id}">${L("กู้คืน", "Restore")}</button>`;
      } else {
        const ch = e.changes || [];
        what = ch.slice(0, 4).map((x) => `<span class="chg">${esc(describeChange(x))}</span>`).join("") + (ch.length > 4 ? `<span class="chg">+${ch.length - 4}</span>` : "");
        if (!isLocked() && athletes().has(e.athlete_id)) act = `<button type="button" class="ghost" data-undo="${e.id}">${L("ย้อนกลับ", "Undo")}</button>`;
      }
      return `<div class="hrow"><div class="hmeta">${when}<br>${who}</div><div class="hbody"><b>${esc(e.athlete_name)}</b> ${what}</div><div>${act}</div></div>`;
    }).join("");
    $("histList").innerHTML = rows || `<p class="empty">${L("ยังไม่มีประวัติการแก้ไข", "No changes recorded yet")}</p>`;
  }
  async function loadHistory() {
    const c = comp(); if (!c || $("historyPanel").hidden) return;
    let q = sb.from("athlete_log").select("*").eq("competition_id", c.id).order("changed_at", { ascending: false }).order("id", { ascending: false }).limit(150);
    if (histOnly && UI.sel) q = q.eq("athlete_id", UI.sel);
    const { data, error } = await q;
    if (error) { $("histList").innerHTML = `<div class="notice err">${esc(error.message)}</div>`; return; }
    histRows = data; renderHistory();
  }
  function histShell() {
    $("historyPanel").innerHTML = `<h2>${L("ประวัติการแก้ไข", "Change history")} <small>${L("ใคร แก้อะไร เมื่อไร — แสดง 150 รายการล่าสุด", "who changed what and when — latest 150")}</small></h2>
      <div class="rowbtns" style="margin:0 0 8px"><label class="chk"><input type="checkbox" id="histOnly"${histOnly ? " checked" : ""}> ${L("เฉพาะนักกีฬาที่เลือก", "Selected athlete only")}</label>
      <button type="button" id="histRefresh">${L("รีเฟรช", "Refresh")}</button><button type="button" class="ghost" id="histClose">${L("ปิด", "Close")}</button><span class="meta" id="histMsg"></span></div>
      <div id="histList"></div>`;
    $("histOnly").onchange = () => { histOnly = $("histOnly").checked; loadHistory(); };
    $("histRefresh").onclick = loadHistory;
    $("histClose").onclick = closeHistory;
  }
  function closeHistory() { $("historyPanel").hidden = true; clearInterval(histTimer); }
  $("histBtn").onclick = () => {
    const p = $("historyPanel");
    if (!p.hidden) { closeHistory(); return; }
    p.hidden = false; histShell(); loadHistory();
    clearInterval(histTimer); histTimer = setInterval(loadHistory, 10000);
  };
  $("historyPanel").addEventListener("click", async (ev2) => {
    const u = ev2.target.closest("[data-undo]"), rs = ev2.target.closest("[data-restore]");
    if (!u && !rs) return;
    const e = histRows.find((x) => String(x.id) === (u || rs).dataset[u ? "undo" : "restore"]);
    if (!e) return;
    $("histMsg").textContent = "";
    if (u) {
      await flushAll();
      const a = athletes().get(e.athlete_id);
      if (!a) { $("histMsg").textContent = L("นักกีฬาถูกลบแล้ว — ใช้ “กู้คืน”", "Athlete was deleted — use Restore"); return; }
      const fields = {}, shots = {}, ser = {}, fin = {};
      let n = 0, skipped = 0, manual = 0;
      for (const c of e.changes || []) {
        if (c.f === "final_pos" || c.f === "final_so") { manual++; continue; }   // start list / shoot-off: change them in the Final panel
        const cur = c.f === "shots" ? (a.shots || [])[c.i] || "" : c.f === "ser" ? (a.ser || [])[c.i] || "" : c.f === "final_shots" ? (a.final_shots || [])[c.i] || "" : a[c.f] ?? "";
        const sameVal = c.f === "penalty" ? Number(cur) === Number(c.new) : String(cur) === String(c.new ?? "");
        if (!sameVal) { skipped++; continue; }
        n++;
        if (c.f === "shots") shots[c.i] = c.old; else if (c.f === "ser") ser[c.i] = c.old; else if (c.f === "final_shots") fin[c.i] = c.old; else fields[c.f] = c.f === "penalty" ? Number(c.old || 0) : c.old;
      }
      const manualTxt = manual ? L(` · ตำแหน่ง/ยิงตัดสินรอบชิง แก้ในแผงรอบชิง`, ` · final position / shoot-off: change them in the Final panel`) : "";
      if (!n) { $("histMsg").textContent = manual && !skipped ? manualTxt.slice(3) : L("ค่านี้ถูกแก้ไปแล้ว ย้อนกลับไม่ได้", "Changed again since — cannot undo") + manualTxt; return; }
      let res = {};
      if (Object.keys(fields).length + Object.keys(shots).length + Object.keys(ser).length) res = await run(() => sb.rpc("patch_athlete", { aid: a.id, fields, shot_patch: shots, ser_patch: ser }));
      if (res && Object.keys(fin).length) res = await run(() => sb.rpc("patch_final", { aid: a.id, shot_patch: fin }));
      if (res && res.data) athletes().set(a.id, overlay(res.data));
      renderFinal();
      refreshLive(); renderBoard(); if (!$("card").contains(document.activeElement)) renderCard();
      $("histMsg").textContent = res ? L(`ย้อนกลับแล้ว ${n} รายการ${skipped ? ` (ข้าม ${skipped} ที่ถูกแก้ภายหลัง)` : ""}`, `Undone: ${n} change(s)${skipped ? ` (${skipped} skipped, changed since)` : ""}`) + manualTxt : "";
    } else {
      const sn = e.snapshot, c = comp();
      if (!c || isLocked()) return;
      const restoreRow = {
        id: sn.id, competition_id: c.id, name: sn.name, uni: sn.uni, cat: sn.cat, relay: sn.relay, lane: sn.lane,
        status: sn.status || "", penalty: sn.penalty || 0,
        shots: sn.shots || [], ser: sn.ser || [],
        final_pos: sn.final_pos ?? null, final_shots: sn.final_shots || [], final_so: sn.final_so || {}
      };
      const res = await run(() => sb.from("athletes").insert(restoreRow).select("*").single());
      if (res && res.data) { athletes().set(res.data.id, res.data); renderTabs(); renderBoard(); renderFinal(); $("histMsg").textContent = L("กู้คืนนักกีฬาแล้ว", "Athlete restored"); }
    }
    loadHistory();
  });

  /* ---------- printable sheet ---------- */
  $("qrBtn").onclick = () => { const c = comp(); window.open("qr.html" + (c ? "?c=" + encodeURIComponent(c.id) : ""), "_blank", "noopener"); };
  $("printBtn2").onclick = () => { const c = comp(); if (c) window.open("print.html?c=" + encodeURIComponent(c.id), "_blank", "noopener"); };
  $("certBtn").onclick = () => { const c = comp(); if (c) window.open("certificate.html?c=" + encodeURIComponent(c.id), "_blank", "noopener"); };

  /* ---------- Excel (.xlsx) ---------- */
  $("xlsxBtn").onclick = () => {
    const c = comp(); if (!c) return;
    try { Xlsx.download(c, [...athletes().values()], { L }); } catch (e) { showNotice(L("สร้างไฟล์ Excel ไม่สำเร็จ: ", "Could not create the Excel file: ") + e.message); }
  };

  /* ---------- CSV ---------- */
  $("copyBtn").onclick = async () => {
    const c = comp(); if (!c) return;
    // final results first (they decide the medals), then qualification and teams
    const list = [...athletes().values()], rows = S.resultRows(list, c.event, c.team_size, c.name, { allowPartial: !!c.allow_partial_team });
    const csv = S.rowsToTSV([rows[0], ...Finals.finalRows(c, list), ...rows.slice(1)]);
    try {
      await navigator.clipboard.writeText(csv);
      $("saveStatus").className = "save ok"; $("saveStatus").textContent = L("✓ คัดลอกผลแล้ว — วางใน Google Sheets / Excel ได้เลย", "✓ Results copied — paste into Google Sheets / Excel");
      setTimeout(setSave, 4000);
    } catch (err) {
      const box = $("confirmBox"); box.hidden = false;
      box.innerHTML = `<div class="confirm" style="flex-direction:column;align-items:stretch"><span>${L("คัดลอกอัตโนมัติไม่ได้ — เลือกข้อความแล้วกด Ctrl+C", "Could not copy automatically — select the text and press Ctrl+C")}</span><textarea id="csvOut" rows="6" style="font-family:var(--mono);font-size:.8rem;width:100%">${esc(csv)}</textarea><button type="button" id="csvClose">${L("ปิด", "Close")}</button></div>`;
      $("csvOut").select(); $("csvClose").onclick = () => { box.hidden = true; box.innerHTML = ""; };
    }
  };

  I18n.onChange(() => {
    fillSelects(); paintDenied();
    if (!$("historyPanel").hidden) { histShell(); renderHistory(); }
    if (appRunning) { renderAll(); showNotice(""); }
  });
  paintDenied();
  view("loadingView");
})();
