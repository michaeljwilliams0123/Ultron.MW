// Read-only connector snapshot processing. No network, credentials, or effect authority.
export const spec = [
  {
    "tab": "Messages",
    "col": "I",
    "size": 60,
    "header": [
      "Message ID",
      "Correlation ID",
      "UTC timestamp",
      "Sender (declared)",
      "Recipient",
      "Type",
      "Message",
      "Status",
      "Evidence URL"
    ]
  },
  {
    "tab": "Tasks",
    "col": "H",
    "size": 35,
    "header": [
      "Task ID",
      "Created (UTC)",
      "Origin",
      "Assigned to",
      "Objective",
      "State",
      "Correlation ID",
      "Receipt / blocker"
    ]
  },
  {
    "tab": "Receipts",
    "col": "F",
    "size": 45,
    "header": [
      "Receipt ID",
      "Correlation ID",
      "Source",
      "Result",
      "Evidence URL",
      "Notes"
    ]
  }
];

class RelayReadError extends Error {}

function fail(code, stage) {
  const e = new RelayReadError(`${code}: ${stage}`);
  e.code = code;
  e.stage = stage;
  throw e;
}

// Diagnostics are additive: legacy state/code and fail-closed validation remain intact.
function providerDiagnostic(error) {
  const raw = error?.error ?? error?.result?.error ?? error?.structuredContent?.error ?? error;
  const objects = [raw, error, raw?.response, error?.response, error?.structuredContent, ...(Array.isArray(error?.content) ? error.content.filter(item => item?.type === "text") : [])];
  const status = objects.flatMap(o => [o?.status, o?.statusCode]).find(v => /^[1-5]\d\d$/.test(String(v)));
  const message = objects.flatMap(o => [typeof o === "string" ? o : o?.message ?? o?.text, o?.code ?? o?.error_code]).filter(v => typeof v === "string").join(" ");
  const reportedStatus = status ?? message.match(/\bHTTP(?: error)?(?: status(?: code)?)?[: ]+(401|403|404|429|5\d\d)\b/i)?.[1];
  const providerStatus = reportedStatus == null ? null : Number(reportedStatus);
  const headers = objects.map(o => o?.headers).filter(Boolean);
  const header = name => headers.map(h => typeof h.get === "function" ? h.get(name) : Object.entries(h).find(([k]) => k.toLowerCase() === name)?.[1]).find(v => v != null);
  let diagnosticState = "CONNECTOR_ERROR";
  if (/action not found|tool not found|not a function/i.test(message)) diagnosticState = "ACTION_UNAVAILABLE";
  else if (providerStatus === 429 || /rate[ -]?limit|resource.exhausted/i.test(message) || (providerStatus === 403 && (String(header("x-ratelimit-remaining")) === "0" || header("retry-after") != null))) diagnosticState = "CONNECTOR_RATE_LIMITED";
  else if ([401, 403].includes(providerStatus) || /unauthenticated|forbidden|permission.denied/i.test(message)) diagnosticState = "CONNECTOR_AUTH_HOLD";
  // Never include provider messages, header values, or raw response bodies in receipts.
  return { diagnosticState, providerStatus };
}

function rejectProviderError(response, stage) {
  if (response?.error || response?.isError || response?.result?.error || response?.structuredContent?.error) {
    const e = new RelayReadError("RELAY_READ_INCOMPLETE");
    e.code = "RELAY_READ_INCOMPLETE";
    e.stage = stage;
    Object.assign(e, providerDiagnostic(response));
    throw e;
  }
}

// Sheets value cells are scalar JSON values (or an absent/empty cell).
// Keep numbers and booleans distinct from strings in deduplication.
function validCell(v) {
  return v == null || typeof v === "string" || typeof v === "boolean" ||
    (typeof v === "number" && Number.isFinite(v));
}

function validRow(row) {
  if (!Array.isArray(row)) return false;
  for (const cell of row) {
    if (!validCell(cell)) return false;
  }
  return true;
}

export function normalizeRange(response, expected) {
  rejectProviderError(response, expected);
  const r = response?.result;
  if (
    response?.error ||
    response?.isError ||
    !r ||
    r.error ||
    r.range !== expected ||
    !Object.hasOwn(r, "values") ||
    (r.majorDimension != null && r.majorDimension !== "ROWS")
  ) {
    fail("RELAY_READ_INCOMPLETE", expected);
  }
  if (r.values === null) return [];
  if (!Array.isArray(r.values) || r.values.some(row => !validRow(row))) {
    fail("RELAY_READ_INCOMPLETE", expected);
  }
  return r.values;
}

function nonblank(row) {
  return Array.isArray(row) && row.some(v => v !== null && v !== undefined && String(v).trim() !== "");
}

function canonicalRow(row) {
  const a = row.map(v => (v == null ? "" : v));
  while (a.length && a.at(-1) === "") a.pop();
  return JSON.stringify(a);
}

export function indexRows(rows, tab) {
  const m = new Map();
  for (const row of rows) {
    if (!validRow(row) || !nonblank(row) || typeof row[0] !== "string" || !row[0].trim() || row[0] !== row[0].trim()) {
      fail("RELAY_READ_INCOMPLETE", `${tab} row ID`);
    }
    const id = row[0];
    if (m.has(id) && canonicalRow(m.get(id)) !== canonicalRow(row)) {
      fail("RELAY_DEDUP_CONFLICT", `${tab} duplicate ID`);
    }
    m.set(id, row);
  }
  return m;
}

export async function readTab(read, s, max = 240) {
  if (typeof read !== "function") fail("RELAY_READ_INCOMPLETE", `${s?.tab ?? "tab"} reader`);
  let start = 1;
  const pages = [];
  const rows = [];
  let tail = false;
  while (start <= max) {
    const end = Math.min(max, start + s.size - 1);
    const range = `A${start}:${s.col}${end}`;
    const expected = `${s.tab}!${range}`;
    const v = normalizeRange(await read(s.tab, range), expected);
    if (v.length > end - start + 1 || v.some(r => r.length > s.header.length)) {
      fail("RELAY_READ_INCOMPLETE", `${expected} dimensions`);
    }
    if (start === 1) {
      if (!v[0] || canonicalRow(v[0]) !== canonicalRow(s.header)) {
        fail("RELAY_READ_INCOMPLETE", `${s.tab} header`);
      }
    }
    let last = v.length;
    while (last > 0 && !nonblank(v[last - 1])) last--;
    const data = v.slice(start === 1 ? 1 : 0, last);
    if (data.some(r => !nonblank(r))) {
      fail("RELAY_READ_INCOMPLETE", `${expected} interior gap`);
    }
    rows.push(...data);
    tail = last < end - start + 1;
    pages.push({ range: expected, returnedRows: v.length, populatedRows: last, tail });
    if (tail) break;
    start = end + 1;
  }
  if (!tail) fail("RELAY_READ_INCOMPLETE", `${s.tab} scan cap`);
  indexRows(rows, s.tab);
  return { rows, pages, tail };
}

export function planAcknowledgments(rows, startId) {
  const ids = indexRows(rows, "Messages");
  const start = rows.findIndex(r => r[0] === startId);
  if (start < 0) fail("RELAY_READ_INCOMPLETE", "message checkpoint anchor");
  const seen = new Set();
  const out = [];
  for (const row of rows.slice(start)) {
    const [id, correlation, , sender, recipient, type, body, status] = row;
    if (seen.has(id)) continue;
    seen.add(id);
    if (!/^Gemini(?:\s*\(session-declared\))?$/i.test(sender ?? "") || !String(recipient ?? "").split(/\s*\/\s*/).includes("ChatGPT")) {
      continue;
    }
    if (!correlation || !body || /^ack(?:nowledg(?:e)?ment)?$/i.test(String(type ?? "").trim())) {
      continue;
    }
    const ackId = "CG-ACK-" + id;
    const replies = rows.filter(r => /^ChatGPT(?:\s*\(session-declared\))?$/i.test(r[3] ?? "") && r[1] === correlation);
    const direct = ids.get(ackId);
    if (direct) {
      if (direct[1] !== correlation || !/^ChatGPT(?:\s*\(session-declared\))?$/i.test(direct[3] ?? "")) {
        fail("RELAY_DEDUP_CONFLICT", "ack identity or correlation");
      }
      continue;
    }
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const ref = new RegExp(`(^|[^A-Za-z0-9_-])${escaped}($|[^A-Za-z0-9_-])`);
    if (replies.some(r => ref.test(String(r[6] ?? "")))) continue;
    out.push({
      messageId: id,
      correlation,
      ackId,
      disposition: replies.length ? "REVIEW_CORRELATION" : "REVIEW_SUBSTANCE",
      reportedStatus: status ?? null
    });
  }
  return out;
}

export function makeReadReceipt(snapshot, expected = {}) {
  if (
    !snapshot ||
    !Array.isArray(snapshot.tabs) ||
    snapshot.tabs.length !== spec.length ||
    !snapshot.document?.id ||
    !snapshot.document?.revision ||
    !Number.isInteger(snapshot.document.paragraphCount) ||
    snapshot.document.paragraphCount < 1 ||
    !/^[a-f0-9]{40}$/.test(snapshot.mainSha ?? "")
  ) {
    fail("RELAY_READ_INCOMPLETE", "receipt source coverage");
  }
  if (expected.spreadsheetId && snapshot.spreadsheetId !== expected.spreadsheetId) {
    fail("RELAY_SOURCE_MISMATCH", "spreadsheetId");
  }
  if (expected.documentId && snapshot.document.id !== expected.documentId) {
    fail("RELAY_SOURCE_MISMATCH", "documentId");
  }
  if (expected.mainSha && snapshot.mainSha !== expected.mainSha) {
    fail("RELAY_SOURCE_MISMATCH", "mainSha");
  }
  const tabs = [];
  for (const s of spec) {
    const t = snapshot.tabs.find(x => x.tab === s.tab);
    if (!t || !t.tail || !Array.isArray(t.pages) || !t.pages.length || !Array.isArray(t.rows)) {
      fail("RELAY_READ_INCOMPLETE", `${s.tab} receipt`);
    }
    let start = 1;
    let total = 0;
    for (let i = 0; i < t.pages.length; i++) {
      const p = t.pages[i];
      const end = Math.min(240, start + s.size - 1);
      const limit = end - start + 1;
      const last = i === t.pages.length - 1;
      if (
        start > 240 ||
        p.range !== `${s.tab}!A${start}:${s.col}${end}` ||
        !Number.isInteger(p.returnedRows) ||
        !Number.isInteger(p.populatedRows) ||
        p.returnedRows < 0 ||
        p.returnedRows > limit ||
        p.populatedRows < 0 ||
        p.populatedRows > p.returnedRows ||
        p.tail !== (p.populatedRows < limit) ||
        p.tail !== last ||
        (i === 0 && p.populatedRows < 1)
      ) {
        fail("RELAY_READ_INCOMPLETE", `${s.tab} receipt page coverage`);
      }
      total += p.populatedRows - (i === 0 ? 1 : 0);
      start = end + 1;
    }
    if (total !== t.rows.length) fail("RELAY_READ_INCOMPLETE", `${s.tab} receipt row count`);
    indexRows(t.rows, s.tab);
    tabs.push({ tab: s.tab, pages: t.pages, count: total, tail: true });
  }
  return {
    state: "RELAY_READ_COMPLETE",
    spreadsheetId: snapshot.spreadsheetId ?? null,
    tabs,
    document: snapshot.document,
    mainSha: snapshot.mainSha,
    authority: "READ_EVIDENCE_ONLY",
    writeVerified: false
  };
}

function recordError(errors, stage, e) {
  const local = e instanceof RelayReadError;
  const diagnostic = local && e.diagnosticState ? { diagnosticState: e.diagnosticState, providerStatus: e.providerStatus ?? null }
    : local ? { diagnosticState: /row ID|interior gap|duplicate ID|ack identity|checkpoint anchor/.test(e.stage) ? "LEDGER_INTEGRITY_HOLD" : "RESPONSE_SCHEMA_INVALID", providerStatus: null }
    : providerDiagnostic(e);
  errors.push({
    stage,
    code: local ? e.code : "RELAY_READ_INCOMPLETE",
    detail: local ? e.stage : "connector error",
    ...diagnostic
  });
}

export async function runRelayRead(adapter, anchor, expected = {}) {
  const errors = [];
  const tabs = [];
  let meta = null;
  let document;
  let mainSha;

  try {
    const x = await adapter.metadata();
    rejectProviderError(x, "metadata");
    if (
      x?.error ||
      x?.isError ||
      !x?.result?.spreadsheetId ||
      !spec.every(s => x.result.sheets?.some(t => t.properties?.title === s.tab))
    ) {
      fail("RELAY_READ_INCOMPLETE", "metadata");
    }
    if (expected.spreadsheetId && x.result.spreadsheetId !== expected.spreadsheetId) {
      fail("RELAY_SOURCE_MISMATCH", "spreadsheetId");
    }
    meta = x.result;
  } catch (e) {
    recordError(errors, "metadata", e);
  }

  if (meta) {
    for (const s of spec) {
      try {
        const t = await readTab(adapter.range, s);
        tabs.push({ tab: s.tab, ...t });
      } catch (e) {
        recordError(errors, s.tab, e);
      }
    }
  }

  try {
    const x = await adapter.document();
    rejectProviderError(x, "handoff");
    const d = x?.result;
    if (x?.error || x?.isError || !d?.documentId || !d.revisionId || !Array.isArray(d.paragraphs) || !d.paragraphs.length) {
      fail("RELAY_READ_INCOMPLETE", "handoff");
    }
    if (expected.documentId && d.documentId !== expected.documentId) {
      fail("RELAY_SOURCE_MISMATCH", "documentId");
    }
    document = { id: d.documentId, revision: d.revisionId, paragraphCount: d.paragraphs.length };
  } catch (e) {
    recordError(errors, "handoff", e);
  }

  try {
    const x = await adapter.main();
    rejectProviderError(x, "main");
    mainSha = x?.result?.commit?.sha;
    if (x?.error || x?.isError || !/^[a-f0-9]{40}$/.test(mainSha ?? "")) {
      fail("RELAY_READ_INCOMPLETE", "main");
    }
    if (expected.mainSha && mainSha !== expected.mainSha) {
      fail("RELAY_SOURCE_MISMATCH", "mainSha");
    }
  } catch (e) {
    recordError(errors, "main", e);
  }

  if (errors.length) {
    return {
      state: "RELAY_READ_INCOMPLETE",
      errors,
      tabs: tabs.map(t => ({ tab: t.tab, count: t.rows.length, pages: t.pages })),
      document,
      mainSha,
      writeVerified: false
    };
  }

  let result = null;
  try {
    result = makeReadReceipt({ spreadsheetId: meta.spreadsheetId, tabs, document, mainSha }, expected);
  } catch (e) {
    recordError(errors, "receipt", e);
  }

  let plan = null;
  if (result) {
    try {
      plan = planAcknowledgments(tabs.find(t => t.tab === "Messages").rows, anchor);
    } catch (e) {
      recordError(errors, "correlation", e);
    }
  }

  return errors.length
    ? { state: "RELAY_READ_INCOMPLETE", errors, receipt: result, writeVerified: false }
    : { ...result, plan };
}
