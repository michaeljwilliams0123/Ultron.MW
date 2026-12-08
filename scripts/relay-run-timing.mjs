// Read observed automation metadata only. No scheduler, connector or write authority.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function instant(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(match[1] + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== match[1]) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

const { last_run: run, latest_result: output } = JSON.parse(readFileSync(0, 'utf8')) ?? {};
const slot = instant(run?.scheduled_for);
const started = instant(run?.started_at);
const finished = instant(run?.completed_at);
const produced = instant(output?.created_at);
const outputFinished = instant(output?.completed_at);
const startOffsetMs = slot === null || started === null ? null : started - slot;
const hasIdentity = typeof run?.id === 'string' && run.id.length > 0;
const attemptDigest = !hasIdentity || slot === null || started === null ? null
  : createHash('sha256').update(JSON.stringify(['relay-run-attempt-v1', run.id, slot, started])).digest('hex');
const runDurationMs = started === null || finished === null || finished < started ? null : finished - started;
const matched = hasIdentity && run.recorded_status === 'completed' && run.id === output?.run_id
  && slot !== null && instant(output.scheduled_for) === slot
  && started !== null && finished !== null && finished === outputFinished && produced !== null
  && started <= produced && produced <= finished;
process.stdout.write(JSON.stringify({
  slotUtc: slot === null ? null : new Date(slot).toISOString(),
  attemptDigest,
  startOffsetMs,
  runDurationMs,
  timing: startOffsetMs === null ? 'unknown' : startOffsetMs < 0 ? 'early' : startOffsetMs > 0 ? 'late' : 'on-target',
  result: matched ? 'matched' : 'unattributed',
  triggerVerified: false,
  toolCallsVerified: false,
}) + '\n');
