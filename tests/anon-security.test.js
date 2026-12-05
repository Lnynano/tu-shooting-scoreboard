const fs = require("fs");
const path = require("path");
const assert = require("assert");

if (process.env.SKIP_NETWORK_TESTS) { console.log("SKIPPED — SKIP_NETWORK_TESTS is set"); process.exit(0); }

const cfg = fs.readFileSync(path.join(__dirname, "../js/config.js"), "utf8");
const URL_ = /url:\s*"([^"]+)"/.exec(cfg)[1], KEY = /key:\s*"([^"]+)"/.exec(cfg)[1];
const NOROW = "00000000-0000-0000-0000-000000000000";

async function call(method, p, body) {
  const res = await fetch(URL_ + p, {
    method, headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return res.status;
}

(async () => {
  const failures = [];
  const expect = (label, got, ok) => { const pass = ok.includes(got); console.log(`${pass ? "ok  " : "FAIL"} ${label} -> ${got}`); if (!pass) failures.push(`${label}: got ${got}, expected ${ok.join("/")}`); };
  const DENY = [401, 403];

  expect("anon read competitions", await call("GET", "/rest/v1/competitions?select=id&limit=1"), [200]);
  expect("anon read podium switch", await call("GET", "/rest/v1/competitions?select=show_podium&limit=1"), [200]);
  expect("anon read athletes", await call("GET", "/rest/v1/athletes?select=id&limit=1"), [200]);

  expect("anon read staff", await call("GET", "/rest/v1/staff?select=*"), DENY);
  expect("anon read athlete_log", await call("GET", "/rest/v1/athlete_log?select=*"), DENY);

  expect("anon insert athletes", await call("POST", "/rest/v1/athletes", {}), DENY);
  expect("anon insert competitions", await call("POST", "/rest/v1/competitions", { team_size: 99 }), DENY);
  expect("anon insert staff", await call("POST", "/rest/v1/staff", { user_id: "not-a-uuid" }), DENY);
  expect("anon insert athlete_log", await call("POST", "/rest/v1/athlete_log", {}), DENY);
  expect("anon update athletes", await call("PATCH", `/rest/v1/athletes?id=eq.${NOROW}`, { name: "x" }), DENY);
  expect("anon update competitions", await call("PATCH", `/rest/v1/competitions?id=eq.${NOROW}`, { name: "x" }), DENY);
  expect("anon turn on podium", await call("PATCH", `/rest/v1/competitions?id=eq.${NOROW}`, { show_podium: true }), DENY);
  expect("anon delete athletes", await call("DELETE", `/rest/v1/athletes?id=eq.${NOROW}`), DENY);
  expect("anon delete competitions", await call("DELETE", `/rest/v1/competitions?id=eq.${NOROW}`), DENY);
  expect("anon rpc patch_athlete", await call("POST", "/rest/v1/rpc/patch_athlete", { aid: NOROW }), DENY);
  expect("anon rpc patch_final", await call("POST", "/rest/v1/rpc/patch_final", { aid: NOROW }), DENY);
  expect("anon start a final", await call("PATCH", `/rest/v1/athletes?id=eq.${NOROW}`, { final_pos: 1 }), DENY);
  expect("anon read final columns", await call("GET", "/rest/v1/athletes?select=final_pos,final_shots,final_so&limit=1"), [200]);
  expect("anon read status and penalty", await call("GET", "/rest/v1/athletes?select=status,penalty&limit=1"), [200]);
  expect("anon read lock and partial-team flags", await call("GET", "/rest/v1/competitions?select=locked,allow_partial_team&limit=1"), [200]);
  expect("anon rpc server_time", await call("POST", "/rest/v1/rpc/server_time", {}), [200]);
  expect("anon rpc competition_summaries", await call("POST", "/rest/v1/rpc/competition_summaries", {}), [200]);
  expect("anon rpc start_final_timer", await call("POST", "/rest/v1/rpc/start_final_timer", { cid: NOROW, cat: "W", label: "S1", secs: 50 }), DENY);
  expect("anon rpc start_final", await call("POST", "/rest/v1/rpc/start_final", { cid: NOROW, ids: [NOROW, NOROW] }), DENY);
  expect("anon rpc comp_unlocked", await call("POST", "/rest/v1/rpc/comp_unlocked", { cid: NOROW }), DENY);

  const settings = await (await fetch(URL_ + "/auth/v1/settings", { headers: { apikey: KEY } })).json();
  const signupOff = settings.disable_signup === true;
  console.log(`${signupOff ? "ok  " : "FAIL"} auth sign-ups disabled -> ${settings.disable_signup}`);
  if (!signupOff) failures.push("auth sign-ups are enabled");

  assert.strictEqual(failures.length, 0, "\n" + failures.join("\n"));
  console.log("OK — anonymous visitors can read results and nothing else");
})().catch((e) => { console.error(e.message || e); process.exit(1); });
