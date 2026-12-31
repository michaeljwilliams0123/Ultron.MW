import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {scanWorkflow} from '../src/workflow-consolidation.mjs';

const dir = new URL('../.github/workflows/', import.meta.url);
const workflows = readdirSync(dir).filter(f => /\.ya?ml$/.test(f));
const read = name => readFileSync(new URL(name, dir), 'utf8');
const triggeredBy = event => workflows.filter(f => scanWorkflow(read(f)).triggers.includes(event)).sort();
const core = () => read('ultron-core.yml');
const job = name => core().split('\n  ' + name + ':\n')[1].split(/\n  [\w-]+:\n/)[0];

test('single scheduled entry, one main push verifier, no independent contract or advisory PR run', () => {
  assert.deepEqual(triggeredBy('schedule'), ['ultron-core.yml']);
  assert.deepEqual(triggeredBy('push'), ['verify.yml']);
  assert.deepEqual(triggeredBy('pull_request'), ['lane-ops-audit.yml','verify.yml']);
  assert.deepEqual(triggeredBy('workflow_run'), ['council-required-status.yml','ultron-core.yml']);
  assert.match(core(), /branches: \[main\]/);
  assert.match(core(), /workflow_id == 388875616/);
  assert.match(core(), /workflow_run\.head_repository\.id == 1424939667/);
  assert.match(core(), /workflow_run\.head_sha == github\.sha/);
  assert.match(core(), /workflow_run\.event == 'push'/);
  assert.doesNotMatch(core(), /pull_request_target|secrets: inherit|git push|git add -A/);
});

test('reuse the single six-hour cadence for read-only audit and bounded Council autonomy', () => {
  assert.match(core(), /cron: '23 \*\/6 \* \* \*'/);
  assert.match(job('audit'), /github\.event_name == 'schedule'/);
  assert.doesNotMatch(job('audit'), /write|secrets:/);
  for (const id of ['verify','sync']) assert.doesNotMatch(job(id), /== 'schedule'/);
  assert.match(job('repair'), /github\.event_name == 'schedule' && vars\.ULTRON_COUNCIL_REMEDIATION_MODE != 'off'/);
  assert.match(job('repair'), /github\.event_name == 'schedule' && 'council-autonomy' \|\| 'council-self-repair'/);
  assert.match(job('repair'), /ULTRON_COORDINATOR_PRIVATE_KEY: \$\{\{ github\.event_name == 'schedule'/);
  const lane=read('lane-ops-audit.yml');
  const hold=lane.split('\n  council-hold-remediation:\n')[1].split(/\n  [\w-]+:\n/)[0];
  assert.match(hold,/github\.workflow_ref == 'michaeljwilliams0123\/Ultron\.MW\/\.github\/workflows\/ultron-core\.yml@refs\/heads\/main'/);
  assert.match(hold,/automatic:context\.eventName==='schedule'/);
  assert.match(hold,/COUNCIL_REMEDIATION_MODE == 'act' && \(github\.event_name != 'schedule' \|\| vars\.ULTRON_SELF_REPAIR_MODE == 'act'\)/);
  for (const file of workflows) {
    for (const [,version] of read(file).matchAll(/node-version:\s*['"]?([\d.]+)/g))
      assert.equal(version,'24',file);
  }
});

test('verify-only is isolated, sync is opt-in after success, and self-heal has a separate permission boundary', () => {
  assert.match(job('verify'), /uses: \.\/\.github\/workflows\/verify.yml/);
  assert.doesNotMatch(job('verify'), /secrets:|contents: write|actions: write/);
  assert.match(job('sync'), /needs: \[verify, audit\]/);
  assert.match(job('sync'), /ULTRON_GITLAB_MIRROR_ENABLED == 'true'/);
  assert.match(job('sync'), /workflow_run\.conclusion == 'success'/);
  assert.match(job('sync'), /inputs\.mode == 'full'/);
  assert.match(job('sync'), /needs\.verify\.result == 'success'/);
  assert.match(job('sync'), /needs\.audit\.result == 'success'/);
  assert.doesNotMatch(job('sync'), /: write|ASSIGN_TOKEN/);
  assert.match(job('repair'), /inputs\.mode == 'self-heal'/);
  assert.match(job('repair'), /ULTRON_SELF_REPAIR_MODE/);
  assert.doesNotMatch(job('repair'), /MIRROR_TOKEN/);
  for (const id of ['verify','audit','sync','repair']) {
    assert.match(job(id), /github\.ref == 'refs\/heads\/main'/);
    assert.match(job(id), /github\.repository_id == '1424939667'/);
  }
});

test('manual checks and cancelled completions cannot take a production concurrency slot', () => {
  assert.match(core(), /group: .*github\.event\.workflow_run\.event, github\.event\.workflow_run\.conclusion/);
  assert.match(read('verify.yml'), /group: .*inputs\.mode/);
  assert.match(read('production-sync.yml'), /group: ultron-production-.*\n  cancel-in-progress: false/);
});

test('retargeting to main runs both proofs, plain metadata edits preserve their names and cancel neither', () => {
  for (const file of ['verify.yml','lane-ops-audit.yml']) {
    const body=read(file);
    assert.match(body,/branches: \[main\]\n    types: \[opened, reopened, synchronize, edited\]/);
    assert.match(body,/group: .*github\.event\.action == 'edited' && !github\.event\.changes\.base && github\.run_id/);
    assert.match(body,/github\.event\.action != 'edited' \|\| github\.event\.changes\.base != null/);
    for (const name of file==='verify.yml' ? ['test','fixed-comparison','attested-receipt'] : ['reef-runtime-probe']) {
      // GitHub Actions leaves dynamic job.name expressions un-interpolated when skipped.
      assert.match(body, new RegExp('^    name: ' + name + '$', 'm'));
      assert.ok(!body.includes('metadata-' + name), 'must not use dynamic metadata-' + name + ' job name');
    }
  }
});
