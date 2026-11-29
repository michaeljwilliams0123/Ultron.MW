import test from 'node:test';
import { spec, normalizeRange, indexRows, readTab, planAcknowledgments, makeReadReceipt, runRelayRead } from '../src/relay-checkpoint.mjs';

function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw Error("assertion failed: " + JSON.stringify(a) + " != " + JSON.stringify(b));
  }
}

async function rejects(fn, code) {
  try {
    await fn();
  } catch (e) {
    if (e.code === code) return;
    throw e;
  }
  throw Error("expected rejection " + code);
}

function makeAdapter(overrides = {}) {
  return {
    metadata: async () => ({ result: { spreadsheetId: "s", sheets: spec.map(s => ({ properties: { title: s.tab } })) } }),
    range: async (tab, range) => ({
      result: {
        range: `${tab}!${range}`,
        values: [
          spec.find(s => s.tab === tab).header,
          ...(tab === "Messages" ? [["start", "c", "date", "Gemini", "ChatGPT", "report", "body", "EXECUTED"]] : [])
        ]
      }
    }),
    document: async () => ({ result: { documentId: "d", revisionId: "r", paragraphs: [{ text: "x" }] } }),
    main: async () => ({ result: { commit: { sha: "a".repeat(40) } } }),
    ...overrides
  };
}

test("normalizes explicit null and empty array", async () => {
  eq(normalizeRange({ result: { range: "Tasks!A36:H70", values: null } }, "Tasks!A36:H70"), []);
  eq(normalizeRange({ result: { range: "Tasks!A36:H70", values: [] } }, "Tasks!A36:H70"), []);
});

test("rejects missing values, error and wrong range", async () => {
  for (const r of [
    { result: { range: "X!A1:A2" } },
    { error: "denied", result: { range: "X!A1:A2", values: null } },
    { result: { range: "Y!A1:A2", values: null } }
  ]) {
    await rejects(() => normalizeRange(r, "X!A1:A2"), "RELAY_READ_INCOMPLETE");
  }
});

test("pages full boundary then confirms null tail", async () => {
  const s = { tab: "T", col: "A", size: 2, header: ["ID"] };
  const t = await readTab(async (tab, range) => ({
    result: { range: tab + "!" + range, values: range === "A1:A2" ? [["ID"], ["a"]] : null }
  }), s, 4);
  eq(t.rows, [["a"]]);
  eq(t.pages.map(p => p.tail), [false, true]);
});

test("rejects non-function read callback and throwing callback in runRelayRead", async () => {
  await rejects(() => readTab(null, { tab: "T", col: "A", size: 2, header: ["ID"] }), "RELAY_READ_INCOMPLETE");
  const r = await runRelayRead(makeAdapter({
    range: async () => { throw new Error("timeout"); }
  }), "start");
  eq(r.state, "RELAY_READ_INCOMPLETE");
  eq(r.errors.length, 3);
  eq(r.errors.map(e => e.stage), ["Messages", "Tasks", "Receipts"]);
});

test("rejects missing header and interior blank row", async () => {
  const s = { tab: "T", col: "A", size: 4, header: ["ID"] };
  for (const values of [[["Wrong"]], [["ID"], [], ["a"]]]) {
    await rejects(() => readTab(async (t, r) => ({ result: { range: t + "!" + r, values } }), s), "RELAY_READ_INCOMPLETE");
  }
});

test("does not claim completeness at full scan cap", async () => {
  await rejects(() => readTab(async (t, r) => ({ result: { range: t + "!" + r, values: [["ID"], ["a"]] } }), { tab: "T", col: "A", size: 2, header: ["ID"] }, 2), "RELAY_READ_INCOMPLETE");
});

test("rejects conflicting duplicate receipt IDs", async () => {
  await rejects(() => indexRows([["r", "x"], ["r", "y"]], "Receipts"), "RELAY_DEDUP_CONFLICT");
});

test("ignores existing exact and legacy correlated acknowledgments", async () => {
  const a = ["start", "c", "date", "Gemini", "ChatGPT", "report", "body", "EXECUTED"];
  const b = ["next", "d", "date", "Gemini", "ChatGPT", "report", "body", "EXECUTED"];
  eq(planAcknowledgments([a, b, ["CG-ACK-start", "c", "date", "ChatGPT", "Gemini", "ack", "ok"], ["old", "d", "date", "ChatGPT", "Gemini", "report", "Received next."]], "start"), []);
});

test("holds shared correlation without exact reply and ignores pure ACK", async () => {
  const a = ["start", "c", "date", "Gemini", "ChatGPT", "report", "body", "EXECUTED"];
  const p = planAcknowledgments([a, ["other", "c", "date", "ChatGPT", "Gemini", "report", "unrelated"], ["pure", "e", "date", "Gemini", "ChatGPT", "ACK", "ok"]], "start");
  eq(p.map(x => x.disposition), ["REVIEW_CORRELATION"]);
});

test("receipt cannot claim completion on missing tab coverage", async () => {
  await rejects(() => makeReadReceipt({ tabs: [], document: { id: "d", revision: "r", paragraphCount: 1 }, mainSha: "a".repeat(40) }), "RELAY_READ_INCOMPLETE");
});

test("runner confirms read only receipt from real adapter responses", async () => {
  const pinned = { spreadsheetId: "s", documentId: "d", mainSha: "a".repeat(40) };
  const r = await runRelayRead(makeAdapter(), "start", pinned);
  eq(r.state, "RELAY_READ_COMPLETE");
  eq(r.spreadsheetId, "s");
  eq(r.writeVerified, false);
  eq(r.plan.map(x => x.messageId), ["start"]);
});

test("rejects mismatched pinned spreadsheetId, documentId, and mainSha", async () => {
  const r1 = await runRelayRead(makeAdapter(), "start", { spreadsheetId: "other-sheet" });
  eq(r1.state, "RELAY_READ_INCOMPLETE");
  eq(r1.errors[0].code, "RELAY_SOURCE_MISMATCH");
  eq(r1.errors[0].stage, "metadata");

  const r2 = await runRelayRead(makeAdapter(), "start", { documentId: "other-doc" });
  eq(r2.state, "RELAY_READ_INCOMPLETE");
  eq(r2.errors[0].code, "RELAY_SOURCE_MISMATCH");
  eq(r2.errors[0].stage, "handoff");

  const r3 = await runRelayRead(makeAdapter(), "start", { mainSha: "b".repeat(40) });
  eq(r3.state, "RELAY_READ_INCOMPLETE");
  eq(r3.errors[0].code, "RELAY_SOURCE_MISMATCH");
  eq(r3.errors[0].stage, "main");
});

test("runner records discovery-only and continues other reads", async () => {
  let called = 0;
  const r = await runRelayRead({
    metadata: async () => undefined,
    document: async () => { called++; return undefined; },
    main: async () => { called++; return undefined; }
  }, "start");
  eq(r.state, "RELAY_READ_INCOMPLETE");
  eq(called, 2);
  eq(r.errors.length, 3);
});

test("equal duplicate rows including omitted blank tail coalesce; conflicting typed values do not", async () => {
  const exact = indexRows([["r", "x"], ["r", "x", "", null]], "Receipts");
  eq(exact.size, 1);
  await rejects(() => indexRows([["r", 1], ["r", "1"]], "Receipts"), "RELAY_DEDUP_CONFLICT");
  await rejects(() => indexRows([["r", false], ["r", "false"]], "Receipts"), "RELAY_DEDUP_CONFLICT");
});
test("malformed non-scalar cells cannot become legitimate duplicate or correlation evidence", async () => {
  for (const value of [{}, [], NaN, Infinity]) {
    await rejects(() => normalizeRange({ result: { range: "T!A1:B2", values: [["r", value]] } }, "T!A1:B2"), "RELAY_READ_INCOMPLETE");
    await rejects(() => indexRows([["r", value]], "Receipts"), "RELAY_READ_INCOMPLETE");
  }
});
