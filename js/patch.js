(function (root) {
  "use strict";

  const emptyPatch = () => ({ fields: {}, shots: {}, ser: {}, fin: {}, so: {} });
  const hasQual = (p) => !!p && (Object.keys(p.fields).length + Object.keys(p.shots).length + Object.keys(p.ser).length > 0);
  const hasFinal = (p) => !!p && (Object.keys(p.fin || {}).length + Object.keys(p.so || {}).length > 0);

  const mergeSo = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k] = { ...(o[k] || {}), ...v }; return o; };

  const mergePatch = (base, add) => ({
    fields: { ...base.fields, ...add.fields },
    shots: { ...base.shots, ...add.shots },
    ser: { ...base.ser, ...add.ser },
    fin: { ...(base.fin || {}), ...(add.fin || {}) },
    so: mergeSo(base.so || {}, add.so || {})
  });

  const queue = (existing, part) => mergePatch(existing || emptyPatch(), { ...emptyPatch(), ...part });

  const requeue = (failed, newer) => mergePatch(failed, newer || emptyPatch());

  function overlay(row, patches) {
    const o = { ...row, shots: Array.from(row.shots || [], (v) => v || ""), ser: Array.from(row.ser || [], (v) => v || "") };
    for (const patch of patches) {
      if (!patch) continue;
      Object.assign(o, patch.fields);
      for (const [i, v] of Object.entries(patch.shots)) { while (o.shots.length <= +i) o.shots.push(""); o.shots[+i] = v; }
      for (const [k, v] of Object.entries(patch.ser)) { while (o.ser.length <= +k) o.ser.push(""); o.ser[+k] = v; }
      if (Object.keys(patch.fin || {}).length) {
        o.final_shots = Array.from(o.final_shots || [], (v) => v || "");
        for (const [i, v] of Object.entries(patch.fin)) { while (o.final_shots.length <= +i) o.final_shots.push(""); o.final_shots[+i] = v; }
      }
      for (const [at, rounds] of Object.entries(patch.so || {})) {
        o.final_so = { ...(o.final_so || {}) };
        const arr = Array.from(o.final_so[at] || [], (v) => v || "");
        for (const [r, v] of Object.entries(rounds)) { while (arr.length <= +r) arr.push(""); arr[+r] = v; }
        o.final_so[at] = arr;
      }
    }
    return o;
  }

  function saveQueue(storage, key, map) {
    if (!storage) return;
    try {
      const entries = [];
      for (const [id, p] of map.entries()) if (hasQual(p) || hasFinal(p)) entries.push([id, p]);
      if (entries.length) storage.setItem(key, JSON.stringify(entries));
      else storage.removeItem(key);
    } catch (e) {}
  }
  function loadQueue(storage, key) {
    const out = new Map();
    if (!storage) return out;
    try {
      const raw = storage.getItem(key);
      if (!raw) return out;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return out;
      for (const item of arr) {
        if (!Array.isArray(item) || typeof item[0] !== "string" || !item[1] || typeof item[1] !== "object") continue;
        const p = mergePatch(emptyPatch(), item[1]);
        if (hasQual(p) || hasFinal(p)) out.set(item[0], p);
      }
    } catch (e) {}
    return out;
  }

  const api = { emptyPatch, mergePatch, queue, requeue, overlay, hasQual, hasFinal, saveQueue, loadQueue };
  root.Patch = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
