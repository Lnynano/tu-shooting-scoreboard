const assert = require("assert");

const els = new Map();
function makeEl(id) {
  const listeners = new Map();
  const el = {
    id, hidden: false, disabled: false, checked: false, value: "", textContent: "", className: "",
    dataset: {}, innerHTML: "",
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
    dispatch(t, ev = {}) { for (const fn of listeners.get(t) || []) fn({ target: el, preventDefault() {}, ...ev }); },
    querySelector(sel) {
      if (sel === '[data-a="y"]') return el._yes;
      if (sel === '[data-a="n"]') return el._no;
      return null;
    },
    querySelectorAll() { return []; },
    contains() { return false; },
    focus() {}, select() {}, blur() {}, scrollIntoView() {},
    setAttribute() {}, removeAttribute() {}, getAttribute() { return ""; },
    _yes: { onclick: null }, _no: { onclick: null }
  };
  return el;
}
const getEl = (id) => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); };

const store = new Map();
const storage = {
  get length() { return store.size; },
  key: (i) => [...store.keys()][i] ?? null,
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k)
};

const winListeners = new Map();
global.window = global;
global.localStorage = storage;
global.location = { search: "" };
global.innerWidth = 1200;
global.addEventListener = (t, fn) => { if (!winListeners.has(t)) winListeners.set(t, []); winListeners.get(t).push(fn); };
global.document = {
  getElementById: getEl,
  activeElement: null,
  body: { classList: { toggle() {} } }
};

global.I18n = { L: (_th, en) => en, onChange() {} };
global.Scoring = require("../js/scoring.js");
global.Finals = require("../js/finals.js");
global.Patch = require("../js/patch.js");
require("../js/render.js");

const COMP_A = { id: "comp-a", name: "Comp A", event: "ar60", team_size: 3, is_active: true, locked: false, allow_partial_team: false, current_relay: "", show_final: false, show_podium: false };
const COMP_B = { id: "comp-b", name: "Comp B", event: "ap60", team_size: 3, is_active: false, locked: false, allow_partial_team: false, current_relay: "", show_final: false, show_podium: false };

let authCb = null, signOutCalls = 0;
const rpcCalls = [], dbUpdates = [];
let rpcHandler = async (fn, args) => ({ data: null, error: null });
let updateHandler = async (table, patch, filter) => ({ data: [{ id: "ok" }], error: null });

const dbAthletes = {
  "comp-a": [
    { id: "a1", competition_id: "comp-a", name: "Alice", uni: "TU", cat: "W", relay: "1", lane: "1", status: "", penalty: 1.5, shots: [], ser: ["100.0"], final_pos: 1, final_shots: ["10.4"], final_so: {} },
    { id: "a2", competition_id: "comp-a", name: "Bea", uni: "TU", cat: "W", relay: "1", lane: "2", status: "", penalty: 0, shots: [], ser: ["99.0"], final_pos: 2, final_shots: ["10.1"], final_so: {} }
  ],
  "comp-b": [
    { id: "b1", competition_id: "comp-b", name: "Bob", uni: "KU", cat: "M", relay: "1", lane: "1", status: "", penalty: 0, shots: [], ser: ["90"], final_pos: null, final_shots: [], final_so: {} }
  ]
};
const compsById = { "comp-a": COMP_A, "comp-b": COMP_B };

function makeQuery(table) {
  let op = "select", payload = null, filter = {};
  const exec = async () => {
    if (table === "staff") return { data: { user_id: "u1" }, error: null };
    if (op === "update") {
      dbUpdates.push({ table, payload, filter });
      return updateHandler(table, payload, filter);
    }
    return { data: [], error: null };
  };
  const q = {
    select() { return q; },
    update(p) { op = "update"; payload = p; return q; },
    eq(k, v) { filter[k] = v; return q; },
    in(k, v) { filter[k + "_in"] = v; return q; },
    order() { return q; },
    limit() { return q; },
    maybeSingle: exec,
    single: exec,
    then(ok, bad) { return exec().then(ok, bad); }
  };
  return q;
}

let activeWatch = null;
global.TU = {
  sb: {
    auth: {
      onAuthStateChange(cb) { authCb = cb; },
      signOut: async () => { signOutCalls++; return { error: null }; },
      signInWithPassword: async () => ({ error: null })
    },
    from: makeQuery,
    rpc: async (fn, args) => { rpcCalls.push({ fn, args }); return rpcHandler(fn, args); }
  },
  listCompetitions: async () => [COMP_A, COMP_B],
  syncClock: async () => 0,
  serverNow: () => Date.now(),
  watch({ id, onChange, transform }) {
    const map = new Map();
    for (const r of dbAthletes[id] || []) map.set(r.id, transform ? transform({ ...r }) : { ...r });
    const state = { comp: compsById[id], athletes: map, loaded: true, list: () => [...map.values()] };
    const w = { state, refresh: async () => { onChange(state); }, stop() {} };
    activeWatch = w;
    setImmediate(() => onChange(state));
    return w;
  }
};

require("../js/staff.js");

const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

(async () => {
  authCb("SIGNED_IN", { user: { id: "u1", email: "staff@tu.ac.th" } });
  await wait(40);
  assert.strictEqual(activeWatch.state.comp.id, "comp-a", "logged in and opened Comp A");

  // 1. Select a1, queue both qual (penalty) and final edit; patch_athlete succeeds, patch_final fails
  getEl("tbody").dispatch("click", { target: { closest: () => ({ dataset: { id: "a1" } }) } });
  rpcCalls.length = 0;
  let failFinal = true;
  rpcHandler = async (fn, args) => {
    if (fn === "patch_athlete") return { data: { ...activeWatch.state.athletes.get(args.aid) }, error: null };
    if (fn === "patch_final") return failFinal ? { data: null, error: { message: "network down" } } : { data: { ...activeWatch.state.athletes.get(args.aid) }, error: null };
    return { data: null, error: null };
  };
  getEl("card").dispatch("input", { target: { dataset: { k: "uni" }, value: "TU-NEW", removeAttribute() {} } });
  getEl("finalPanel").dispatch("input", { target: { dataset: { fin: "a1:1" }, value: "10.6" } });
  await wait(450);

  assert.deepStrictEqual(rpcCalls.map((c) => c.fn), ["patch_athlete", "patch_final"], "both RPCs attempted once");
  const savedAfterPartial = Patch.loadQueue(storage, "tu-staff-pending-v1:comp-a").get("a1");
  assert.ok(!Patch.hasQual(savedAfterPartial), "already-saved qualification edit was NOT requeued");
  assert.deepStrictEqual(savedAfterPartial.fin, { 1: "10.6" }, "only unsent final edit remains in queue");

  // Retry online: only patch_final should fire
  rpcCalls.length = 0;
  failFinal = false;
  getEl("retryBtn").onclick();
  await wait(30);
  assert.deepStrictEqual(rpcCalls.map((c) => c.fn), ["patch_final"], "retry sends only patch_final, never replays qual");
  assert.strictEqual(storage.getItem("tu-staff-pending-v1:comp-a"), null, "queue cleared after retry succeeds");

  // 2. Switching competitions flushes pending edits and never misfiles late failures into the new comp
  let resolveSlow;
  rpcCalls.length = 0;
  rpcHandler = (fn) => new Promise((r) => { resolveSlow = () => r({ data: null, error: { message: "timeout" } }); });
  getEl("card").dispatch("input", { target: { dataset: { k: "lane" }, value: "7", removeAttribute() {} } });
  getEl("compSel").value = "comp-b";
  getEl("compSel").dispatch("change");
  await wait(20);
  assert.strictEqual(rpcCalls.length, 1, "switching comp triggered flushAll before leaving Comp A");
  resolveSlow();
  await wait(30);
  assert.strictEqual(activeWatch.state.comp.id, "comp-b", "switched to Comp B after flush settled");
  assert.ok(Patch.loadQueue(storage, "tu-staff-pending-v1:comp-a").has("a1"), "failed Comp A edit stayed in Comp A storage");
  assert.strictEqual(storage.getItem("tu-staff-pending-v1:comp-b"), null, "Comp B storage was NOT polluted by Comp A");

  // 3a. Switching event mode while offline must NOT wipe scores or localStorage queue
  rpcHandler = async () => ({ data: null, error: { message: "offline" } });
  getEl("compSel").value = "comp-a";
  getEl("compSel").dispatch("change");
  await wait(40);
  assert.ok(Patch.loadQueue(storage, "tu-staff-pending-v1:comp-a").has("a1"), "Comp A offline edit restored");
  dbUpdates.length = 0;
  updateHandler = async () => ({ data: null, error: { message: "offline" } });
  getEl("event").value = "ap60";
  getEl("event").dispatch("change");
  getEl("confirmBox")._yes.onclick();
  await wait(30);
  assert.strictEqual(COMP_A.event, "ar60", "failed mode switch reverts comp.event");
  assert.ok(Patch.loadQueue(storage, "tu-staff-pending-v1:comp-a").has("a1"), "offline queue preserved when mode switch fails");
  assert.strictEqual(activeWatch.state.athletes.get("a1").final_pos, 1, "athlete finals untouched when mode switch fails");

  // 3b. Switching event scoring mode when online (ar60 -> ap60) clears finals, penalty, and queue
  updateHandler = async () => ({ data: [{ id: "ok" }], error: null });
  dbUpdates.length = 0;
  getEl("event").value = "ap60";
  getEl("event").dispatch("change");
  assert.strictEqual(typeof getEl("confirmBox")._yes.onclick, "function", "event mode switch asks confirmation");
  getEl("confirmBox")._yes.onclick();
  await wait(30);
  const athReset = dbUpdates.find((u) => u.table === "athletes");
  assert.ok(athReset, "athletes reset update sent");
  assert.deepStrictEqual(athReset.payload, { shots: [], ser: [], final_pos: null, final_shots: [], final_so: {}, penalty: 0 }, "finals and penalty cleared on mode switch");
  assert.strictEqual(storage.getItem("tu-staff-pending-v1:comp-a"), null, "localStorage queue cleared on mode switch");

  // 4. Atomic startFinal RPC + bulk cancelFinal flushes pending final shot before clearing
  rpcCalls.length = 0;
  rpcHandler = async (fn, args) => ({ data: 2, error: null });
  activeWatch.state.athletes.get("a1").ser = ["95"];
  activeWatch.state.athletes.get("a2").ser = ["94"];
  getEl("finalPanel").dispatch("click", { target: { closest: () => ({ dataset: { fa: "startQual" } }) } });
  await wait(30);
  assert.strictEqual(rpcCalls[0].fn, "start_final", "startFinal uses single atomic start_final RPC");
  assert.deepStrictEqual(rpcCalls[0].args, { cid: "comp-a", ids: ["a1", "a2"] });

  activeWatch.state.athletes.get("a1").final_pos = 1;
  activeWatch.state.athletes.get("a2").final_pos = 2;
  const order = [];
  rpcHandler = async (fn) => { order.push("rpc:" + fn); return { data: activeWatch.state.athletes.get("a1"), error: null }; };
  updateHandler = async (t) => { order.push("upd:" + t); return { data: [{ id: "ok" }], error: null }; };
  dbUpdates.length = 0;
  getEl("finalPanel").dispatch("input", { target: { dataset: { fin: "a1:0" }, value: "9" } });
  getEl("finalPanel").dispatch("click", { target: { closest: () => ({ dataset: { fa: "cancel" } }) } });
  getEl("confirmBox")._yes.onclick();
  await wait(450);
  const cancelUpd = dbUpdates.find((u) => u.table === "athletes");
  assert.strictEqual(dbUpdates.filter((u) => u.table === "athletes").length, 1, "cancelFinal sends one bulk update");
  assert.deepStrictEqual(cancelUpd.filter.id_in, ["a1", "a2"]);
  assert.deepStrictEqual(order, ["rpc:patch_final", "upd:athletes"], "pending final shot flushed BEFORE cancelFinal clears DB");
  updateHandler = async () => ({ data: [{ id: "ok" }], error: null });

  // 4b. Renaming Comp A and switching to Comp B within 400ms must NOT rename Comp B
  dbUpdates.length = 0;
  getEl("compName").value = "Wrong Rename";
  getEl("compName").dispatch("input");
  getEl("compSel").value = "comp-b";
  getEl("compSel").dispatch("change");
  await wait(450);
  assert.strictEqual(dbUpdates.filter((u) => u.table === "competitions").length, 0, "pending nameTimer cancelled on comp switch");
  assert.strictEqual(COMP_B.name, "Comp B", "Comp B name untouched");
  getEl("compSel").value = "comp-a";
  getEl("compSel").dispatch("change");
  await wait(30);

  // 5. Logout with unsaved edits clears timers and ALL localStorage queues
  rpcHandler = async () => ({ data: null, error: { message: "offline" } });
  storage.setItem("tu-staff-pending-v1:comp-b", JSON.stringify([["b1", Patch.queue(undefined, { fields: { lane: "9" } })]]));
  getEl("tbody").dispatch("click", { target: { closest: () => ({ dataset: { id: "a1" } }) } });
  getEl("card").dispatch("input", { target: { dataset: { k: "lane" }, value: "8", removeAttribute() {} } });
  await getEl("logoutBtn").onclick();
  assert.strictEqual(typeof getEl("confirmBox")._yes.onclick, "function", "logout confirms when offline edits exist");
  await getEl("confirmBox")._yes.onclick();
  await wait(30);
  assert.strictEqual(signOutCalls, 1, "signed out");
  assert.strictEqual(storage.getItem("tu-staff-pending-v1:comp-a"), null, "Comp A queue wiped on logout");
  assert.strictEqual(storage.getItem("tu-staff-pending-v1:comp-b"), null, "Comp B queue wiped on logout");

  console.log("OK — staff.js queue, partial flush, comp switch, mode reset, atomic finals, and logout cleanup verified");
})().catch((e) => { console.error(e); process.exit(1); });
