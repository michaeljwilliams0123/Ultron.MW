import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prConversationAdmission,
  classifyLegacyFailure,
  laneConclusion,
} from '../src/workflow-lane-rules.mjs';
import {
  GITHUB_OPERATION_PROFILES,
  ULTRON_GITHUB_PRINCIPAL,
  ULTRON_REPOSITORY,
  ULTRON_REPOSITORY_ID,
  parseInstant,
  operationProfile,
  requiredTokenPermissions,
  assertUnifiedGitHubIdentity,
  assertOperationAuthorization,
} from '../src/github-principal-policy.mjs';
import {
  deriveCouncilRolePublicKeys,
  signCouncilRoleVerdict,
  verifyCouncilRoleVerdict,
} from '../src/council-role-attestation.mjs';
import {
  providerAuthorizationPlan,
  supportedProviders,
} from '../src/provider-authority.mjs';

const REPO = 'michaeljwilliams0123/Ultron.MW';
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const DIGEST_A = 'c'.repeat(64);
const DIGEST_B = 'd'.repeat(64);
const ROOT_SEED = '0123456789abcdef'.repeat(4);
const BASE_NOW = '2026-12-09T20:00:00.000Z';

test('4096 workflow-lane-rules admission, failure classification & conclusion vectors', () => {
  const states = ['open', 'closed'];
  const refs = ['ultron/fix-1', 'ultron/framework-2', 'feature/other', ''];
  const bodies = [
    '<!-- ULTRON_SELF_SCAN_PR_V1 -->\nok',
    'Manifest digest: abc123',
    '## Ultron issue #42',
    'plain pr body',
  ];
  const workflows = [
    'owner-comment-router.yml',
    'pr-brain.yml',
    'codex-trigger-audit.yml',
    'verify.yml',
  ];
  const logs = [
    'Unadmitted PR cannot access Ultron brain',
    'C03 trigger admission not established',
    'The hosted runner encountered an error while running',
    'AssertionError: expected 1 to equal 2',
  ];

  let count = 0;
  for (let i = 0; i < 4096; i++) {
    const state = states[i & 1];
    const ref = refs[(i >> 1) & 3];
    const body = bodies[(i >> 3) & 3];
    const baseRef = (i >> 5) & 1 ? 'main' : 'dev';
    const shaOk = ((i >> 6) & 1) === 1;
    const numMatch = ((i >> 7) & 1) === 1;
    const wf = workflows[(i >> 8) & 3];
    const log = logs[(i >> 10) & 3];
    const jobCount = (i >> 11) & 1 ? 0 : 1;

    const pr = {
      number: numMatch ? 700 : 701,
      state,
      body,
      base: { ref: baseRef, repo: { full_name: REPO } },
      head: { ref, sha: shaOk ? SHA_A : 'bad-sha', repo: { full_name: REPO } },
    };
    const adm = prConversationAdmission(pr, { number: 700 });
    if (!numMatch) {
      assert.equal(adm.admit, false);
      assert.equal(adm.status, 'skipped-unreadable');
    } else if (state === 'closed') {
      assert.equal(adm.admit, false);
      assert.equal(adm.status, 'ignored-closed');
    } else if (!ref.startsWith('ultron/')) {
      assert.equal(adm.admit, false);
      assert.equal(adm.status, 'ignored-unmanaged');
    } else if (baseRef !== 'main' || !shaOk) {
      assert.equal(adm.admit, false);
      assert.equal(adm.status, 'skipped-not-ultron-branch');
    } else if (
      body.startsWith('<!-- ULTRON_SELF_SCAN_PR_V1 -->') ||
      body.includes('Manifest digest: ') ||
      body.includes('## Ultron issue #') ||
      ref.startsWith('ultron/framework-')
    ) {
      assert.equal(adm.admit, true);
      assert.equal(adm.status, 'admitted');
    } else {
      assert.equal(adm.admit, false);
      assert.equal(adm.status, 'skipped-unadmitted');
    }

    const cls = classifyLegacyFailure({ workflow: wf, log, jobCount });
    if (jobCount === 0) {
      assert.equal(cls.projected, 'rerun');
    } else if (
      (wf === 'owner-comment-router.yml' || wf === 'pr-brain.yml') &&
      log.includes('Unadmitted PR cannot access Ultron brain')
    ) {
      assert.equal(cls.projected, 'skipped');
    } else if (
      wf === 'codex-trigger-audit.yml' &&
      log.includes('C03 trigger admission not established')
    ) {
      assert.equal(cls.projected, 'neutral');
    } else if (log.includes('hosted runner encountered an error')) {
      assert.equal(cls.projected, 'rerun');
    } else {
      assert.equal(cls.projected, 'red');
    }

    const expectedConclusion =
      cls.projected === 'red'
        ? 'failure'
        : adm.admit
          ? 'success'
          : 'neutral';
    assert.equal(
      laneConclusion([adm.admit ? 'admitted' : 'skipped', cls.projected]),
      expectedConclusion,
    );
    count++;
  }
  assert.equal(count, 4096);
});

test('4096 github-principal-policy instant, identity & authorization vectors', () => {
  const instants = [
    ['2024-02-29T12:00:00Z', true],
    ['2026-02-29T12:00:00Z', false],
    ['2026-02-30T12:00:00Z', false],
    ['2026-12-09T20:00:00+14:00', true],
    ['2026-12-09T20:00:00+14:01', false],
    ['2026-12-09T20:00:00+15:00', false],
    ['2026-12-09T20:00:00-14:00', true],
    ['not-a-timestamp', false],
  ];
  const nowMs = Date.parse(BASE_NOW);

  let count = 0;
  for (let i = 0; i < 4096; i++) {
    const [ts, tsValid] = instants[i & 7];
    const parsed = parseInstant(ts);
    assert.equal(Number.isFinite(parsed), tsValid);

    const op = GITHUB_OPERATION_PROFILES[(i >> 3) % GITHUB_OPERATION_PROFILES.length];
    const prof = operationProfile(op);
    const perms = requiredTokenPermissions(op);
    assert.deepEqual(perms, prof.permissions);

    const idDeltaMs = ((i >> 7) & 3) === 0 ? -1000 : ((i >> 7) & 3) === 1 ? 30 * 60 * 1000 : ((i >> 7) & 3) === 2 ? 60 * 60 * 1000 : 60 * 60 * 1000 + 1;
    const extraPerm = ((i >> 9) & 1) === 1;
    const identity = {
      source: 'github-installation-token-readback',
      verified: true,
      principal: ULTRON_GITHUB_PRINCIPAL,
      repository: ULTRON_REPOSITORY,
      repositoryId: ULTRON_REPOSITORY_ID,
      installationId: 100 + (i & 15),
      actorRef: 'github-app:ultron-worker',
      operation: op,
      expiresAt: new Date(nowMs + idDeltaMs).toISOString(),
      permissions: extraPerm ? { ...perms, admin: 'write' } : { ...perms },
    };
    const idOk = idDeltaMs > 0 && idDeltaMs <= 60 * 60 * 1000 && !extraPerm;
    if (idOk) {
      const res = assertUnifiedGitHubIdentity(identity, { operation: op, now: BASE_NOW });
      assert.equal(res.operation, op);
      assert.equal(res.repositoryId, ULTRON_REPOSITORY_ID);
    } else {
      assert.throws(() => assertUnifiedGitHubIdentity(identity, { operation: op, now: BASE_NOW }), /invalid/);
    }

    const authDeltaMs = ((i >> 10) & 1) === 0 ? 5 * 60 * 1000 : 10 * 60 * 1000 + 1;
    const wrongSource = ((i >> 11) & 1) === 1;
    const expectedSource = prof.authorization === 'step-up' ? 'owner-step-up-authorization' : 'owner-standing-authorization';
    const auth = {
      verified: true,
      source: wrongSource ? 'owner-wrong-authorization' : expectedSource,
      actor: 'michaeljwilliams0123',
      repository: ULTRON_REPOSITORY,
      operation: op,
      planDigest: DIGEST_A,
      idempotencyKey: `idem-${i}`,
      installationId: 42,
      grantId: `grant_${String(i).padStart(8, '0')}`,
      expiresAt: new Date(nowMs + authDeltaMs).toISOString(),
    };
    const authOk = authDeltaMs > 0 && authDeltaMs <= 10 * 60 * 1000 && !wrongSource;
    if (authOk) {
      const out = assertOperationAuthorization(auth, {
        operation: op,
        planDigest: DIGEST_A,
        idempotencyKey: `idem-${i}`,
        installationId: 42,
        now: BASE_NOW,
      });
      assert.equal(out.authorization, prof.authorization);
    } else {
      assert.throws(
        () =>
          assertOperationAuthorization(auth, {
            operation: op,
            planDigest: DIGEST_A,
            idempotencyKey: `idem-${i}`,
            installationId: 42,
            now: BASE_NOW,
          }),
        /invalid or missing/,
      );
    }
    count++;
  }
  assert.equal(count, 4096);
});

test('4096 council-role-attestation Ed25519 signing, verification & tamper vectors', () => {
  const roles = ['Builder', 'Skeptic', 'Steward', 'Predictor', 'Generator', 'Sentinel', 'Companion'];
  const verdicts = ['proceed', 'hold', 'revise'];
  const sources = ['model', 'deterministic-fallback'];
  const trustedKeys = deriveCouncilRolePublicKeys(ROOT_SEED);
  assert.equal(Object.keys(trustedKeys).length, 7);

  // Pre-sign canonical fixtures for all (role x verdict x source) = 42 combinations,
  // then evaluate 4,096 verification & tamper-detection combinations deterministically.
  const signedPool = new Map();
  for (const role of roles) {
    for (const verdict of verdicts) {
      for (const source of sources) {
        const signed = signCouncilRoleVerdict(
          {
            role,
            prNumber: 738,
            sourceSha: SHA_A,
            verdict,
            confidence: 0.85,
            source,
            inputDigest: DIGEST_A,
            rationale: `${role}:${verdict}`,
            findings: ['deterministic-check'],
          },
          ROOT_SEED,
          { issuedAt: BASE_NOW },
        );
        signedPool.set(`${role}:${verdict}:${source}`, signed);
      }
    }
  }

  let count = 0;
  for (let i = 0; i < 4096; i++) {
    const role = roles[i % roles.length];
    const verdict = verdicts[(i >> 3) % verdicts.length];
    const source = sources[(i >> 5) & 1];
    const base = signedPool.get(`${role}:${verdict}:${source}`);

    const shaMismatch = ((i >> 6) & 1) === 1;
    const prMismatch = ((i >> 7) & 1) === 1;
    const flipIndep = ((i >> 8) & 1) === 1;
    const mutateVerdict = ((i >> 9) & 1) === 1;
    const wrongKeyRole = ((i >> 10) & 1) === 1;
    const corruptSig = ((i >> 11) & 1) === 1;

    const candidate = {
      ...base,
      verdict: mutateVerdict ? (verdict === 'proceed' ? 'hold' : 'proceed') : base.verdict,
      attestation: {
        ...base.attestation,
        independentGithubReview: flipIndep ? true : false,
        signature: corruptSig ? `${base.attestation.signature.slice(0, -4)}AAAA` : base.attestation.signature,
      },
    };
    const keys = wrongKeyRole
      ? { ...trustedKeys, [role]: trustedKeys[roles[(roles.indexOf(role) + 1) % roles.length]] }
      : trustedKeys;

    const expectedValid =
      !shaMismatch && !prMismatch && !flipIndep && !mutateVerdict && !wrongKeyRole && !corruptSig;
    const actual = verifyCouncilRoleVerdict(candidate, {
      trustedPublicKeys: keys,
      expectedSha: shaMismatch ? SHA_B : SHA_A,
      expectedPr: prMismatch ? 739 : 738,
    });
    assert.equal(actual, expectedValid);
    count++;
  }
  assert.equal(count, 4096);
});

test('128 unique provider-authority authorization plan & credential-redaction vectors', () => {
  assert.deepEqual(supportedProviders(), ['github', 'datadog', 'huggingface']);
  const providers = ['github', 'GitHub', 'datadog', 'DATADOG', 'huggingface', 'HuggingFace', 'openai', ''];
  const keyLengths = [0, 15, 16, 32];
  const flags = [undefined, '0', '1', 'true'];

  let count = 0;
  for (let i = 0; i < 128; i++) {
    const rawProvider = providers[i & 7];
    const keyLen = keyLengths[(i >> 3) & 3];
    const flag = flags[(i >> 5) & 3];
    const env = {
      ULTRON_DATADOG_API_KEY: keyLen === 0 ? '' : 'k'.repeat(keyLen),
      ...(flag !== undefined ? { ULTRON_ENABLE_DATADOG: flag } : {}),
    };

    const norm = rawProvider.toLowerCase();
    if (!['github', 'datadog', 'huggingface'].includes(norm)) {
      assert.throws(() => providerAuthorizationPlan(rawProvider, { env }), /Unsupported provider/);
    } else {
      const plan = providerAuthorizationPlan(rawProvider, { env });
      assert.equal(plan.provider, norm);
      assert.equal(plan.credentialValue, null);
      if (norm === 'github') {
        assert.equal(plan.status, 'workflow-identity');
      } else if (norm === 'huggingface') {
        assert.equal(plan.status, 'local-public');
      } else {
        const expectedStatus = keyLen >= 16 && flag === '1' ? 'configured-not-verified' : 'requires-owner-authorization';
        assert.equal(plan.status, expectedStatus);
      }
    }
    count++;
  }
  assert.equal(count, 128);
});
