(function (root) {
  "use strict";

  function applyAthleteEvent(map, payload, cid, tf) {
    const t = tf || ((r) => r);
    if (payload.eventType === "DELETE") {
      const id = payload.old && payload.old.id;
      return id !== undefined && map.delete(id);
    }
    const row = payload.new;
    if (!row || row.competition_id !== cid) return false;
    map.set(row.id, t(row));
    return true;
  }

  const api = { applyAthleteEvent };
  root.AthleteEvents = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
