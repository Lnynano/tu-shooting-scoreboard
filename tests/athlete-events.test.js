const assert = require("assert");
const { applyAthleteEvent } = require("../js/athlete-events.js");

const CID = "comp-1", OTHER = "comp-2";
const row = (id, cid, name) => ({ id, competition_id: cid, name });

const m = new Map([["a", row("a", CID, "A")], ["b", row("b", CID, "B")]]);

assert.strictEqual(applyAthleteEvent(m, { eventType: "INSERT", new: row("c", CID, "C") }, CID), true);
assert.strictEqual(m.size, 3);
assert.strictEqual(applyAthleteEvent(m, { eventType: "INSERT", new: row("x", OTHER, "X") }, CID), false);
assert.strictEqual(m.has("x"), false);

assert.strictEqual(applyAthleteEvent(m, { eventType: "UPDATE", new: row("a", CID, "A2") }, CID), true);
assert.strictEqual(m.get("a").name, "A2");
assert.strictEqual(applyAthleteEvent(m, { eventType: "UPDATE", new: row("y", OTHER, "Y") }, CID), false);

assert.strictEqual(applyAthleteEvent(m, { eventType: "DELETE", old: { id: "b" } }, CID), true);
assert.strictEqual(m.has("b"), false, "deleted athlete is gone");

assert.strictEqual(applyAthleteEvent(m, { eventType: "DELETE", old: { id: "zzz" } }, CID), false);
assert.strictEqual(applyAthleteEvent(m, { eventType: "DELETE", old: {} }, CID), false);
assert.strictEqual(applyAthleteEvent(m, { eventType: "DELETE" }, CID), false);
assert.strictEqual(m.size, 2);

const t = (r) => ({ ...r, name: r.name + "*" });
applyAthleteEvent(m, { eventType: "UPDATE", new: row("a", CID, "A3") }, CID, t);
assert.strictEqual(m.get("a").name, "A3*");

assert.strictEqual(applyAthleteEvent(m, { eventType: "INSERT" }, CID), false);

console.log("OK — realtime event handling verified (insert, update, delete-by-id, other competitions)");
