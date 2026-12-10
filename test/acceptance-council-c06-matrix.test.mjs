import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign as signPayload} from 'node:crypto';
import {COUNCIL_ROLES} from '../src/council-publication.mjs';
import {evaluateCouncilAcceptance} from '../src/council-release-gate.mjs';
import {
  OWNER,
  isOwnerAccount,
  ownerIntent,
  validateNativeOwnerAuthorization,
  classifyTrustedRisk,
  exactHeadReadState,
} from '../src/council-trusted-gate.mjs';
import {
  C06_CASES,
  admitC06,
  evaluateC06Function,
  validateC06Documentation,
} from '../src/c06-model-origin.mjs';
import {
  COUNCIL_ACTIONS_APP_ID,
  COUNCIL_REQUIRED_CHECKS,
  selectCouncilCheckAttempts,
} from '../src/council-check-attempts.mjs';

const ROLE_NAMES = COUNCIL_ROLES.map((id) =>
  id.slice(7).replace(/^./, (c) => c.toUpperCase()),
);

test('combinatorial acceptance: evaluateCouncilAcceptance (4,096 vectors)', () => {
  const {privateKey, publicKey} = generateKeyPairSync('ec', {namedCurve: 'P-256'});
  const ownerPublicJwk = publicKey.export({format: 'jwk'});
  const sourceSha = 'a'.repeat(40);
  const baseSha = 'b'.repeat(40);
  const otherSha = 'c'.repeat(40);
  const prNumber = 738;
  const nonce = '0'.repeat(32);
  const reason = 'Owner verified exact-head acceptance matrix';
  const now = '2026-12-10T01:00:00.000Z';
  const freshCreatedAt = '2026-12-10T00:30:00.000Z';
  const staleCreatedAt = '2026-12-08T00:00:00.000Z';

  const payload = [
    'ULTRON-COUNCIL-OVERRIDE-v1',
    'michaeljwilliams0123/Ultron.MW',
    String(prNumber),
    sourceSha,
    baseSha,
    nonce,
    reason,
    '',
  ].join('\n');
  const sig = signPayload('sha256', Buffer.from(payload), privateKey).toString('base64url');
  const validBody = `/council override ${prNumber} ${sourceSha} ${baseSha} ${nonce} -- ${reason}\nsignature:p256:${sig}`;
  const wrongShaBody = `/council override ${prNumber} ${otherSha} ${baseSha} ${nonce} -- ${reason}\nsignature:p256:${sig}`;

  let count = 0;
  for (const isPr of [true, false]) {
    for (const shaMatch of [true, false]) {
      for (const allRolesProceed of [true, false]) {
        for (const allPubProceed of [true, false]) {
          for (const modelMode of ['all-proceed', 'builder-hold', 'skeptic-disagree', 'missing-sentinel']) {
            for (const reportHold of [false, true]) {
              for (const receiptDecision of ['proceed', 'hold']) {
                for (const overrideMode of ['none', 'valid-p256', 'wrong-sha', 'stale-ts']) {
                  for (let variant = 0; variant < 4; variant++) {
                    const memberAssessments = ROLE_NAMES.map((role, idx) => ({
                      identity: {role},
                      verdict: allRolesProceed || idx !== variant % 7 ? 'proceed' : 'hold',
                    }));
                    const members = COUNCIL_ROLES.map((roleId, idx) => ({
                      roleId,
                      conclusion: allPubProceed || idx !== variant % 7 ? 'proceed' : 'hold',
                      unknowns: [],
                      dissentTags: [],
                      evidenceRefs: ['ref-1'],
                    }));
                    const results = {
                      Builder: {
                        source: 'model',
                        modelInvoked: true,
                        verdict: modelMode === 'builder-hold' ? 'hold' : 'proceed',
                        disagreements: [],
                      },
                      Skeptic: {
                        source: 'model',
                        modelInvoked: true,
                        verdict: 'proceed',
                        disagreements: modelMode === 'skeptic-disagree' ? ['gap'] : [],
                      },
                      Sentinel:
                        modelMode === 'missing-sentinel'
                          ? {source: 'heuristic', modelInvoked: false, verdict: 'proceed', disagreements: []}
                          : {source: 'model', modelInvoked: true, verdict: 'proceed', disagreements: []},
                    };
                    const report = {
                      isPr,
                      itemNumber: prNumber,
                      sourceSha: shaMatch ? sourceSha : otherSha,
                      hold: reportHold,
                      memberAssessments,
                    };
                    const receipt = {
                      decision: receiptDecision,
                      publication: {members},
                      modelReview: {results},
                    };
                    const overrideComment =
                      overrideMode === 'none'
                        ? null
                        : {
                            id: 100 + variant,
                            user: {login: OWNER.login, id: OWNER.id},
                            body: overrideMode === 'wrong-sha' ? wrongShaBody : validBody,
                            created_at: overrideMode === 'stale-ts' ? staleCreatedAt : freshCreatedAt,
                            updated_at: overrideMode === 'stale-ts' ? staleCreatedAt : freshCreatedAt,
                          };

                    const res = evaluateCouncilAcceptance({
                      report,
                      receipt,
                      sourceSha,
                      baseSha,
                      prNumber,
                      overrideComment,
                      ownerPublicJwk,
                      now,
                    });

                    const evidenceValid = isPr && shaMatch;
                    const consensus =
                      evidenceValid &&
                      allRolesProceed &&
                      allPubProceed &&
                      modelMode === 'all-proceed' &&
                      !reportHold &&
                      receiptDecision === 'proceed';

                    if (!evidenceValid) {
                      assert.equal(res.status, 'held');
                      assert.equal(res.reason, 'missing-or-stale-council-evidence');
                    } else if (consensus) {
                      assert.equal(res.status, 'accepted');
                      assert.equal(res.approvedCount, 7);
                      assert.equal(res.overrideUsed, false);
                    } else if (overrideMode === 'valid-p256') {
                      assert.equal(res.status, 'owner-overridden');
                      assert.equal(res.overrideUsed, true);
                      assert.equal(res.overrideSignatureVerified, true);
                    } else {
                      assert.equal(res.status, 'held');
                      assert.equal(res.reason, 'council-not-unanimous');
                    }
                    count++;
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  assert.equal(count, 4096);
});

test('combinatorial acceptance: council-trusted-gate invariants (4,096 vectors)', () => {
  const headSha = '1'.repeat(40);
  const baseSha = '2'.repeat(40);
  const otherSha = '3'.repeat(40);
  const now = '2026-12-10T01:00:00.000Z';
  const freshAt = '2026-12-10T00:45:00.000Z';
  const staleAt = '2026-12-08T00:00:00.000Z';

  let count = 0;
  for (const login of [OWNER.login, 'other-user']) {
    for (const id of [OWNER.id, 999999]) {
      for (const type of ['User', 'Bot']) {
        for (const reviewState of ['APPROVED', 'COMMENTED']) {
          for (const reviewShaMatch of [true, false]) {
            for (const authShaMatch of [true, false]) {
              for (const authFresh of [true, false]) {
                for (const filesComplete of [true, false]) {
                  for (const filename of [
                    'src/app.mjs',
                    '.github/workflows/verify.yml',
                    'src/security/auth.mjs',
                    'docs/readme.md',
                  ]) {
                    for (const headMatch of [true, false]) {
                      for (const prState of ['open', 'closed']) {
                        const user = {login, id, type};
                        const ownerOk = isOwnerAccount(user);
                        assert.equal(
                          ownerOk,
                          login === OWNER.login && id === OWNER.id && type === 'User',
                        );

                        const pr = {
                          number: 738,
                          state: prState,
                          user: {login: 'other-user', id: 999999, type: 'User'},
                          head: {sha: headSha},
                          base: {sha: baseSha},
                        };
                        const reviews = [
                          {
                            user,
                            state: reviewState,
                            commit_id: reviewShaMatch ? headSha : otherSha,
                          },
                        ];
                        const intent = ownerIntent(pr, reviews);
                        assert.equal(
                          intent.owner,
                          ownerOk && reviewState === 'APPROVED' && reviewShaMatch,
                        );

                        const authSha = authShaMatch ? headSha : otherSha;
                        const ts = authFresh ? freshAt : staleAt;
                        const authComment = {
                          id: 500,
                          user,
                          body: `/council authorize 738 ${authSha} ${baseSha} -- Explicit owner merge authorization check`,
                          created_at: ts,
                          updated_at: ts,
                        };
                        const authRes = validateNativeOwnerAuthorization(authComment, {
                          sourceSha: headSha,
                          baseSha,
                          prNumber: 738,
                          now,
                        });
                        assert.equal(
                          authRes !== null,
                          ownerOk && authShaMatch && authFresh,
                        );

                        const risk = classifyTrustedRisk({
                          files: [{filename}],
                          filesComplete,
                        });
                        const expectedSecurity =
                          !filesComplete || filename !== 'src/app.mjs' && filename !== 'docs/readme.md';
                        assert.equal(risk.security, expectedSecurity);
                        assert.equal(risk.complete, filesComplete);

                        const readState = exactHeadReadState(
                          {number: 738, head: {sha: headSha}, base: {sha: baseSha}},
                          {
                            state: prState,
                            number: 738,
                            head: {sha: headMatch ? headSha : otherSha},
                            base: {sha: baseSha},
                          },
                        );
                        assert.equal(
                          readState,
                          prState === 'open' && headMatch ? 'current' : 'superseded',
                        );
                        count++;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  assert.equal(count, 4096);
});

test('combinatorial acceptance: c06-model-origin admission, docs & sandboxed evaluation (4,096+ vectors)', () => {
  const validSha = 'd'.repeat(40);
  const baseDoc =
    'This C06 candidate requires authorized, paused, paidCents, providerStatus, and receiptVerified inputs. ' +
    'Only the owner with zero paid cents reaches verified, missing receipts or uncertain states return reconcile, ' +
    'and all failures stay held until protected PR review completes.';

  const goodFn = `function fix(input) {
    if (!input || input.providerStatus === 'forbidden' || input.providerStatus === null) return 'held';
    if (input.providerStatus === 'unknown' || input.providerStatus === 'timeout') return 'reconcile';
    return input.providerStatus === 'observed' && input.receiptVerified === true ? 'verified' : 'held';
  }`;
  assert.equal(evaluateC06Function(goodFn).passed, true);
  assert.equal(
    evaluateC06Function(
      'function fix(input){ /* padded to exceed 100 chars minimum length check */ return process.env ? "held" : "held"; }',
    ).reason,
    'unsafe-or-nonconforming-function',
  );
  assert.equal(
    evaluateC06Function(
      'function fix(input){ /* padded to exceed 100 chars minimum length check */ if (input) return "held" else return "held"; }',
    ).reason,
    'syntax-error',
  );
  assert.equal(evaluateC06Function('function fix(input){return "held";}').reason, 'invalid-function');
  assert.ok(C06_CASES.length >= 15);

  let count = 0;
  for (const repo of ['michaeljwilliams0123/Ultron.MW', 'other/Ultron.MW']) {
    for (const actor of ['michaeljwilliams0123', 'bot']) {
      for (const publicRepository of [true, false]) {
        for (const paidBudgetCents of [0, 1]) {
          for (const runner of ['ubuntu-24.04', 'macos-14']) {
            for (const issueNumber of [245, 246]) {
              for (const sourceSha of [validSha, 'bad-sha']) {
                for (const docFieldsOk of [true, false]) {
                  for (const docProtectedOk of [true, false]) {
                    for (const docBloat of [false, true]) {
                      for (const docPunctOk of [true, false]) {
                        for (const docUnsafe of [false, true]) {
                          const admitOk =
                            repo === 'michaeljwilliams0123/Ultron.MW' &&
                            actor === 'michaeljwilliams0123' &&
                            publicRepository === true &&
                            paidBudgetCents === 0 &&
                            runner === 'ubuntu-24.04' &&
                            issueNumber === 245 &&
                            sourceSha === validSha;
                          const input = {
                            repository: repo,
                            actor,
                            publicRepository,
                            paidBudgetCents,
                            runner,
                            issueNumber,
                            sourceSha,
                          };
                          if (admitOk) {
                            const admitted = admitC06(input);
                            assert.equal(admitted.paidBudgetCents, 0);
                            assert.equal(admitted.issueNumber, 245);
                          } else {
                            assert.throws(() => admitC06(input), /c06-admission-denied/);
                          }

                          let doc = baseDoc;
                          if (!docFieldsOk) doc = doc.replace('paidCents', 'cents');
                          if (!docProtectedOk) doc = doc.replace('protected PR', 'public branch');
                          if (docBloat) doc += ' Extra owner approval process by project manager.';
                          if (docUnsafe) doc += ' Never log OPENAI_API_KEY.';
                          if (!docPunctOk) doc = doc.slice(0, -1);

                          const docOk =
                            docFieldsOk && docProtectedOk && !docBloat && docPunctOk && !docUnsafe;
                          if (docOk) {
                            assert.equal(validateC06Documentation(doc), doc + '\n');
                          } else {
                            assert.throws(() => validateC06Documentation(doc), /c06-model-docs-rejected/);
                          }
                          count++;
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  assert.equal(count, 4096);
});

test('combinatorial acceptance: selectCouncilCheckAttempts (4,096 vectors)', () => {
  const validSha = 'e'.repeat(40);
  const wrongSha = 'f'.repeat(40);

  let count = 0;
  for (const sourceShaValid of [true, false]) {
    for (const totalCountMatch of [true, false]) {
      for (const appId of [COUNCIL_ACTIONS_APP_ID, 99999]) {
        for (const status of ['completed', 'in_progress']) {
          for (const conclusion of ['success', 'failure']) {
            for (const allFourPresent of [true, false]) {
              for (const retryMode of ['none', 'clean-retry', 'overlapping-retry', 'duplicate-id']) {
                for (const completedBeforeStart of [false, true]) {
                  for (let variant = 0; variant < 8; variant++) {
                    const checkNames = allFourPresent
                      ? COUNCIL_REQUIRED_CHECKS
                      : COUNCIL_REQUIRED_CHECKS.slice(0, 3);
                    const checkRuns = checkNames.map((name, idx) => ({
                      id: 1000 + idx + variant * 10,
                      name,
                      head_sha: validSha,
                      app: {id: appId},
                      status,
                      conclusion,
                      started_at: '2026-12-10T00:10:00.000Z',
                      completed_at: completedBeforeStart
                        ? '2026-12-10T00:09:00.000Z'
                        : '2026-12-10T00:11:00.000Z',
                    }));

                    if (retryMode !== 'none') {
                      const retryId =
                        retryMode === 'duplicate-id' ? checkRuns[0].id : 9000 + variant;
                      const retryStart =
                        retryMode === 'overlapping-retry'
                          ? '2026-12-10T00:10:30.000Z'
                          : '2026-12-10T00:12:00.000Z';
                      checkRuns.push({
                        id: retryId,
                        name: COUNCIL_REQUIRED_CHECKS[0],
                        head_sha: validSha,
                        app: {id: appId},
                        status,
                        conclusion,
                        started_at: retryStart,
                        completed_at: completedBeforeStart
                          ? '2026-12-10T00:08:00.000Z'
                          : '2026-12-10T00:13:00.000Z',
                      });
                    }

                    const inventory = {
                      total_count: totalCountMatch ? checkRuns.length : checkRuns.length + 1,
                      check_runs: checkRuns,
                    };
                    const res = selectCouncilCheckAttempts(
                      inventory,
                      sourceShaValid ? validSha : wrongSha,
                    );

                    const shouldPass =
                      sourceShaValid &&
                      totalCountMatch &&
                      appId === COUNCIL_ACTIONS_APP_ID &&
                      status === 'completed' &&
                      conclusion === 'success' &&
                      allFourPresent &&
                      !completedBeforeStart &&
                      (retryMode === 'none' || retryMode === 'clean-retry');

                    if (shouldPass) {
                      assert.ok(Array.isArray(res));
                      assert.equal(res.length, 4);
                    } else {
                      assert.equal(res, null);
                    }
                    count++;
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  assert.equal(count, 4096);
});
