import test from "node:test";
import assert from "node:assert/strict";
import { applyWebRtcPolicy, chooseWebRtcAction } from "../lib/dnr.js";

test("default policy with no marker skips", () => {
  assert.equal(chooseWebRtcAction({ policy: "default", last: "", currentValue: "disable_udp" }), "skip");
  assert.equal(chooseWebRtcAction({ policy: "default", last: "", currentValue: "default" }), "skip");
});

test("default policy with a non-default marker clears", () => {
  assert.equal(chooseWebRtcAction({ policy: "default", last: "disable_udp", currentValue: "disable_udp" }), "clear");
  assert.equal(chooseWebRtcAction({ policy: "default", last: "disable_non_proxied_udp", currentValue: "default" }), "clear");
});

test("default policy with marker \"default\" skips", () => {
  assert.equal(chooseWebRtcAction({ policy: "default", last: "default", currentValue: "default" }), "skip");
});

test("non-default policy skips when marker and browser agree", () => {
  assert.equal(
    chooseWebRtcAction({ policy: "disable_udp", last: "disable_udp", currentValue: "disable_udp" }),
    "skip",
  );
  assert.equal(
    chooseWebRtcAction({ policy: "disable_non_proxied_udp", last: "disable_non_proxied_udp", currentValue: "disable_non_proxied_udp" }),
    "skip",
  );
});

test("non-default policy applies when marker agrees but browser was reset", () => {
  assert.equal(
    chooseWebRtcAction({ policy: "disable_udp", last: "disable_udp", currentValue: "default" }),
    "apply",
  );
});

test("non-default policy applies when marker differs", () => {
  assert.equal(
    chooseWebRtcAction({ policy: "disable_udp", last: "", currentValue: "disable_udp" }),
    "apply",
  );
  assert.equal(
    chooseWebRtcAction({ policy: "disable_udp", last: "disable_non_proxied_udp", currentValue: "disable_udp" }),
    "apply",
  );
});

test("non-default policy applies when currentValue is missing", () => {
  assert.equal(chooseWebRtcAction({ policy: "disable_udp", last: "disable_udp" }), "apply");
  assert.equal(chooseWebRtcAction({ policy: "disable_udp", last: "disable_udp", currentValue: undefined }), "apply");
});

test("empty policy skips", () => {
  assert.equal(chooseWebRtcAction({ policy: "", last: "disable_udp", currentValue: "disable_udp" }), "skip");
  assert.equal(chooseWebRtcAction({ policy: "", last: "", currentValue: "" }), "skip");
});

function withWebRtcSetting(setting, run) {
  const previous = globalThis.chrome;
  const network = { webRTCIPHandlingPolicy: setting };
  globalThis.chrome = { ...(previous || {}), privacy: { network } };
  try {
    return run();
  } finally {
    globalThis.chrome = previous;
  }
}

test("applyWebRtcPolicy returns ok:false when setting.get throws", async () => {
  const result = await withWebRtcSetting(
    {
      async get() { throw new Error("get boom"); },
      async set() {},
      async clear() {},
    },
    () => applyWebRtcPolicy("disable_non_proxied_udp"),
  );
  assert.equal(result.ok, false);
  assert.equal(typeof result.error, "string");
  assert.match(result.error, /get boom/);
});

test("applyWebRtcPolicy returns ok:false when setting.set throws", async () => {
  const result = await withWebRtcSetting(
    {
      async get() { return { value: "default", levelOfControl: "controllable_by_this_extension" }; },
      async set() { throw new Error("set boom"); },
      async clear() {},
    },
    () => applyWebRtcPolicy("disable_non_proxied_udp"),
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /set boom/);
});

test("applyWebRtcPolicy returns ok:false when setting.clear throws", async () => {
  const result = await withWebRtcSetting(
    {
      async get() { return { value: "disable_non_proxied_udp", levelOfControl: "controllable_by_this_extension" }; },
      async set() {},
      async clear() { throw new Error("clear boom"); },
    },
    () => applyWebRtcPolicy("default"),
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /clear boom/);
});

test("applyWebRtcPolicy returns ok:false when re-read after set fails verification", async () => {
  let setValue = null;
  const result = await withWebRtcSetting(
    {
      async get() { return { value: "default", levelOfControl: "controllable_by_this_extension" }; },
      async set(v) { setValue = v; },
      async clear() {},
    },
    () => applyWebRtcPolicy("disable_non_proxied_udp"),
  );
  assert.deepEqual(setValue, { value: "disable_non_proxied_udp" });
  assert.equal(result.ok, false);
});

test("applyWebRtcPolicy returns ok:false when re-read get throws", async () => {
  let calls = 0;
  const result = await withWebRtcSetting(
    {
      async get() {
        calls += 1;
        if (calls === 1) return { value: "default", levelOfControl: "controllable_by_this_extension" };
        throw new Error("re-read boom");
      },
      async set() {},
      async clear() {},
    },
    () => applyWebRtcPolicy("disable_non_proxied_udp"),
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /re-read boom/);
});

test("applyWebRtcPolicy returns ok:true only after re-read verifies applied value", async () => {
  let applied = "default";
  const result = await withWebRtcSetting(
    {
      async get() { return { value: applied, levelOfControl: "controllable_by_this_extension" }; },
      async set(v) { applied = v.value; },
      async clear() { applied = "default"; },
    },
    () => applyWebRtcPolicy("disable_non_proxied_udp"),
  );
  assert.deepEqual(result, { ok: true, value: "disable_non_proxied_udp" });
});

test("applyWebRtcPolicy returns ok:false when not controllable", async () => {
  const result = await withWebRtcSetting(
    {
      async get() { return { value: "default", levelOfControl: "not_controllable" }; },
      async set() {},
      async clear() {},
    },
    () => applyWebRtcPolicy("disable_non_proxied_udp"),
  );
  assert.equal(result.ok, false);
});

test("applyWebRtcPolicy returns ok:false when privacy api is unavailable", async () => {
  const previous = globalThis.chrome;
  globalThis.chrome = { ...(previous || {}), privacy: undefined };
  try {
    const result = await applyWebRtcPolicy("disable_non_proxied_udp");
    assert.equal(result.ok, false);
  } finally {
    globalThis.chrome = previous;
  }
});
