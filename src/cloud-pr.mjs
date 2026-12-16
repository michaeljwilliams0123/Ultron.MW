import { launchCodePr, CODE_PR_TITLE, CODE_PR_MARKER } from './code-pr.mjs';
import { parseCodexObjective } from '../docs/core/codex-authors.mjs';
import { buildCodexCall, formatCodexCall, parseCodexCall } from './codex-call.mjs';
import { dispatchAndObserveVerify, observeVerifyRun } from './pr-brain-verify.mjs';
import { createHash } from 'node:crypto';
import { readFile, appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const PR_REPOSITORY = 'michaeljwilliams0123/Ultron.MW';
export const PR_OWNER = 'michaeljwilliams0123';
export const PR_ISSUE_TITLE = '[Ultron PR] Create proposal';
export const PR_MARKER = 'ULTRON_PR_V1';
const SHA = /^[0-9a-f]{40}$/;
const PR_BODY_LIMIT = 1000;
const REPO_API = '/repos/' + PR_REPOSITORY;
const SECRET_LIKE = /(?:password|passcode|otp|api[_ -]?key|private[_ -]?key)\s*[:=]|\bgh[pousr]_[A-Za-z0-9_]{20,}\b/i;

export function parsePrRequest(event, actor, repository) {
  const issue = event?.issue;
  if (repository !== PR_REPOSITORY || actor !== PR_OWNER ||
      event?.action !== 'opened' || issue?.user?.login !== PR_OWNER ||
      issue?.title !== PR_ISSUE_TITLE || issue?.pull_request ||
      issue?.state !== 'open' || !Number.isSafeInteger(issue?.number) ||
      issue.number <= 0 || typeof issue.body !== 'string' ||
      !issue.body.startsWith(PR_MARKER + '\n'))
    throw Error('PR request is not an owner-confirmed Ultron issue');
  const objective = issue.body.slice(PR_MARKER.length + 1);
  if (!objective.trim() || objective !== objective.trim() ||
      objective.length > PR_BODY_LIMIT || /[\r\n\u0000-\u001f]/.test(objective))
    throw Error('PR request must contain one line of 1–1000 public characters');
  const codex = parseCodexObjective(objective);
  return {
    codex,
    issueNumber: issue.number, objective, eventIssue: issue,
    branch: 'ultron/issue-' + issue.number,
    filePath: 'docs/proposals/issue-' + issue.number + '.md',
    title: codex ? '[Ultron Codex] ' + codex.author.id + ' · issue ' + issue.number :
      'ultron: ' + objective.slice(0, 76),
    requestedDigest: createHash('sha256').update(objective).digest('hex'),
  };
}

export function parseIssueCommentPrRequest(event, actor, repository) {
  const issue = event?.issue;
  const comment = event?.comment;
  if (repository !== PR_REPOSITORY || actor !== PR_OWNER ||
      event?.action !== 'created' || issue?.user?.login !== PR_OWNER ||
      issue?.state !== 'open' || issue?.pull_request ||
      !Number.isSafeInteger(issue?.number) || issue.number <= 0 ||
      !Number.isSafeInteger(comment?.id) || comment.id <= 0 ||
      comment?.user?.login !== PR_OWNER || typeof comment.body !== 'string')
    throw Error('Issue implementation request is not owner-confirmed');
  const match = comment.body.match(/^\s*@ultron implement ([^\r\n]+)\s*$/i);
  const objective = match?.[1]?.trim();
  if (!objective || objective.length < 5 || objective.length > PR_BODY_LIMIT ||
      /[\u0000-\u001f]/.test(objective) || SECRET_LIKE.test(objective))
    throw Error('Issue implementation request must be one bounded, secret-free line');
  return Object.freeze({ issue, comment, objective });
}

export function proposalContent(request, mainSha) {
  if (!SHA.test(mainSha)) throw Error('Unverified main SHA');
  if (request.codex) return [
    '# ' + request.codex.author.name + ' task #' + request.issueNumber, '',
    'Owner request: https://github.com/' + PR_REPOSITORY + '/issues/' + request.issueNumber,
    'Request digest: ' + request.requestedDigest, '',
    'A named Work executor must validate this request and persist its own completion receipt.',
    'Enrollment is not execution proof. No automatic merge is authorized.', '',
    formatCodexCall(buildCodexCall({ ...request, sourceSha: mainSha })), '',
  ].join('\n');
  return [
    '# Ultron implementation proposal #' + request.issueNumber, '',
    'Source task: https://github.com/' + PR_REPOSITORY + '/issues/' + request.issueNumber,
    'Target branch: main', 'Source main SHA: ' + mainSha, '',
    '## Requested capability', '',
    '> ' + request.objective.replaceAll('<', '&lt;').replaceAll('>', '&gt;'), '',
    '## Scope and acceptance', '',
    '- This PR records a bounded owner-confirmed implementation proposal.',
    '- No source-code behavior changes are asserted until an implementation commit is verified.',
    '- All future code changes must pass the existing required test check.',
    '- No model API, arbitrary shell, or workstation access is implied.', '',
    'Request digest: ' + request.requestedDigest, '',
  ].join('\n');
}

function apiPath(path) { return REPO_API + path; }
function validPr(pr, request) {
  return Number.isSafeInteger(pr?.number) && pr.number > 0 &&
    pr.head?.ref === request.branch && pr.base?.ref === 'main' &&
    SHA.test(pr.head?.sha || '') &&
    pr.head?.repo?.full_name === PR_REPOSITORY &&
    pr.base?.repo?.full_name === PR_REPOSITORY &&
    pr.body?.includes('Ultron issue #' + request.issueNumber);
}

/**
 * Owner-confirmed, deterministic GitHub-native PR launcher. One documentation
 * proposal PR targeting main. No workstation, model or shell execution.
 */
export async function launchCloudPr({ event, actor, repository, executorSha,
  get, getOptional, post, put, verifyExactHead, observeExactHead,
  onArtifact, onBeforeVerify, readOnly = false } = {}) {
  const request = parsePrRequest(event, actor, repository);
  if (!SHA.test(executorSha || '') || typeof get !== 'function' ||
      typeof getOptional !== 'function' || typeof post !== 'function' ||
      typeof put !== 'function') throw Error('PR launcher missing trusted GitHub context');

  const current = await get(apiPath('/issues/' + request.issueNumber));
  if (current?.number !== request.issueNumber || current.state !== 'open' ||
      current.user?.login !== PR_OWNER || current.title !== PR_ISSUE_TITLE ||
      current.body !== request.eventIssue.body)
    throw Error('Owner PR request changed since admission');

  const ref = await get(apiPath('/git/ref/heads/main'));
  if (ref?.object?.sha !== executorSha)
    throw Error('PR creation rejected: runner is not current main');
  const expectedFile = proposalContent(request, executorSha);
  const codexCall = request.codex ? buildCodexCall({ ...request, sourceSha: executorSha }) : null;
  const query = '?state=all&head=' + encodeURIComponent(PR_OWNER + ':' + request.branch) +
    '&per_page=100';
  const existing = await get(apiPath('/pulls' + query));
  if (!Array.isArray(existing)) throw Error('PR duplicate check was not available');
  const found = existing.find(pr => validPr(pr, request));
  if (!found && readOnly) return {status:'not-found',created:false,
    issueNumber:request.issueNumber,branch:request.branch};
  if (found) {
    const verified = await get(apiPath('/pulls/' + found.number));
    if (!validPr(verified, request)) throw Error('Existing PR read-back failed');
    const existingFile = await get(apiPath('/contents/' + request.filePath) +
      '?ref=' + encodeURIComponent(request.branch));
    const contents = Buffer.from(existingFile?.content || '', 'base64').toString('utf8');
    if (existingFile?.encoding !== 'base64' ||
        !contents.includes('Request digest: ' + request.requestedDigest))
      throw Error('Existing PR proposal content does not match original owner request');
    if (codexCall && (parseCodexCall(verified.body).digest !== codexCall.digest ||
        parseCodexCall(contents).digest !== codexCall.digest || verified.title !== request.title))
      throw Error('Existing Codex request envelope changed');
    if(!readOnly&&onArtifact)await onArtifact(verified);
    const verification = observeExactHead ? await observeExactHead({
      get, branch: request.branch, headSha: verified.head.sha,
    }) : null;
    return { status: 'already-created', issueNumber: request.issueNumber,
      prNumber: verified.number, prUrl: verified.html_url, branch: request.branch,
      base: 'main', executorSha, headSha: verified.head.sha,
      contentVerified: true, created: false,
      verification,
      ...(codexCall ? { codexAuthor: codexCall.authorId, codexTaskId: codexCall.taskId } : {}) };
  }

  const branchRefPath = apiPath('/git/ref/heads/' + request.branch);
  const oldRef = await getOptional(branchRefPath);
  if (!oldRef) {
    const created = await post(apiPath('/git/refs'), {
      ref: 'refs/heads/' + request.branch, sha: executorSha,
    });
    if (created?.ref !== 'refs/heads/' + request.branch)
      throw Error('Branch creation response not verified');
  }
  const currentBranch = await get(branchRefPath);
  if (!SHA.test(currentBranch?.object?.sha || ''))
    throw Error('Branch SHA was not independently verified');
  const contentPath = apiPath('/contents/' + request.filePath);
  const fileRef = contentPath + '?ref=' + encodeURIComponent(request.branch);
  const oldFile = await getOptional(fileRef);
  if (oldFile) {
    const decoded = Buffer.from(oldFile.content || '', 'base64').toString('utf8');
    if (oldFile.encoding !== 'base64' || decoded !== expectedFile)
      throw Error('Existing proposal content differs from owner request');
  } else {
    if (currentBranch.object.sha !== executorSha)
      throw Error('Existing PR branch has unrelated changes; refusing to write');
    await put(contentPath, {
      message: 'docs: create Ultron owner proposal #' + request.issueNumber,
      content: Buffer.from(expectedFile, 'utf8').toString('base64'),
      branch: request.branch,
    });
  }
  const confirmed = await get(fileRef);
  if (confirmed?.encoding !== 'base64' ||
      Buffer.from(confirmed.content || '', 'base64').toString('utf8') !== expectedFile)
    throw Error('Proposed file could not be independently read back');

  const nextMain = await get(apiPath('/git/ref/heads/main'));
  if (nextMain?.object?.sha !== executorSha)
    throw Error('Main changed before PR creation; no PR was published');
  const after = await get(apiPath('/pulls' + query));
  if (!Array.isArray(after)) throw Error('PR read-back query unavailable');
  let pr = after.find(item => validPr(item, request));
  let created = false;
  if (!pr) {
    const body = [
      '## Ultron issue #' + request.issueNumber,
      '', 'Requested change: ' + request.objective,
      '', 'This PR adds a reviewable documentation proposal under ' + request.filePath + '.',
      codexCall ? 'Named Work task; execution awaits an independent executor receipt.' :
        'Implementation code is not yet generated.',
      'Base: main @ ' + executorSha + '.',
      'Owner confirmed submission through a GitHub Issue.',
      'No automatic merge or deployment is requested.',
      ...(codexCall ? ['', formatCodexCall(codexCall)] : []),
    ].join('\n');
    pr = await post(apiPath('/pulls'), {
      title: request.title, head: request.branch, base: 'main', body,
      draft: false, maintainer_can_modify: true,
    });
    created = true;
  }
  if (!validPr(pr, request))
    throw Error('Pull request did not match expected branch and main base');
  const verifiedPr = await get(apiPath('/pulls/' + pr.number));
  if (!validPr(verifiedPr, request) ||
      verifiedPr.head.sha === executorSha ||
      !/^https:\/\/github\.com\/michaeljwilliams0123\/Ultron\.MW\/pull\/\d+$/.test(
        verifiedPr.html_url || ''))
    throw Error('Created PR failed GitHub read-back verification');
  if (codexCall && (verifiedPr.title !== request.title ||
      parseCodexCall(verifiedPr.body).digest !== codexCall.digest))
    throw Error('Created Codex PR envelope failed read-back');
  if(onArtifact)await onArtifact(verifiedPr);

  // The workflow token is allowed to dispatch the existing exact-head
  // verification job even though a GITHUB_TOKEN-created PR may not emit
  // a normal pull_request workflow event.
  if(onBeforeVerify)await onBeforeVerify(verifiedPr);
  const verification = verifyExactHead ? await verifyExactHead({
    get, post, branch: request.branch, headSha: verifiedPr.head.sha,
  }) : (await post(apiPath('/actions/workflows/verify.yml/dispatches'),
    {ref: request.branch}), {state:'pending',conclusion:null,sha:verifiedPr.head.sha,
      reason:'Verify dispatch requested; terminal result not observed'});

  const note = [
    '<!-- ULTRON_PR_RECEIPT_V1 -->',
    '### Ultron PR created targeting main',
    '',
    'Pull request: ' + verifiedPr.html_url,
    'Branch: ' + request.branch,
    'Target: main',
    'Verified source main: ' + executorSha,
    'Verified proposal file: ' + request.filePath,
    'Exact-head verification: '+(verification.state==='completed'?
      verification.conclusion+' ('+verification.url+')':'pending; '+verification.reason),
    '',
    codexCall ? 'Named executor requested: ' + request.codex.author.name +
      '. Enrollment is not execution proof. Inspect the Work receipt on the PR branch.' :
      'This PR proposes documentation; it does not implement arbitrary code or merge automatically.',
    ...(codexCall ? ['If no Work run appears, the owner can comment exactly: /codex run ' +
      codexCall.authorId] : []),
  ].join('\n');
  const issued = await post(apiPath('/issues/' + request.issueNumber + '/comments'),
    {body:note});
  if (!Number.isSafeInteger(issued?.id) || issued.id <= 0)
    throw Error('PR receipt comment not acknowledged');
  const confirmedNote = await get(apiPath('/issues/comments/' + issued.id));
  if (confirmedNote?.id !== issued.id || confirmedNote.body !== note ||
      confirmedNote.user?.login !== 'github-actions[bot]')
    throw Error('PR receipt read-back verification failed');
  return { status: 'created', issueNumber: request.issueNumber,
    prNumber: verifiedPr.number, prUrl: verifiedPr.html_url,
    branch: request.branch, base: 'main', executorSha, headSha: verifiedPr.head.sha,
    contentVerified: true, verificationDispatched: true,
    receiptCommentId: issued.id, created, verification,
    ...(codexCall ? { codexAuthor: codexCall.authorId, codexTaskId: codexCall.taskId } : {}) };
}

export async function launchIssueCommentPr({ event, actor, repository, executorSha,
  get, getOptional, post, put, verifyExactHead, observeExactHead,
  onArtifact, onBeforeVerify, readOnly = false } = {}) {
  const request = parseIssueCommentPrRequest(event, actor, repository);
  if (typeof get !== 'function') throw Error('Issue implementation GitHub reader unavailable');
  const issuePath = apiPath('/issues/' + request.issue.number);
  const issueSnapshot = await get(issuePath);
  if (issueSnapshot?.number !== request.issue.number ||
      issueSnapshot.state !== 'open' || issueSnapshot.user?.login !== PR_OWNER ||
      issueSnapshot.pull_request ||
      issueSnapshot.title !== request.issue.title ||
      issueSnapshot.body !== request.issue.body)
    throw Error('Owner issue changed since implementation request');

  const syntheticBody = PR_MARKER + '\n' + request.objective;
  const proposalEvent = {
    action: 'opened',
    issue: {
      number: request.issue.number,
      title: PR_ISSUE_TITLE,
      state: 'open',
      body: syntheticBody,
      user: { login: PR_OWNER },
    },
  };
  const guardedGet = async path => {
    if (path === issuePath) {
      const current = await get(path);
      if (current?.number !== request.issue.number ||
          current.state !== 'open' || current.user?.login !== PR_OWNER ||
          current.pull_request ||
          current.title !== request.issue.title ||
          current.body !== request.issue.body)
        throw Error('Owner issue changed before GitHub handoff');
      return proposalEvent.issue;
    }
    return get(path);
  };
  const result = await launchCloudPr({
    event: proposalEvent,
    actor,
    repository,
    executorSha,
    get: guardedGet,
    getOptional,
    post,
    put,
    verifyExactHead,
    observeExactHead,
    onArtifact,
    onBeforeVerify,
    readOnly,
  });
  return Object.freeze({
    ...result,
    requestCommentId: request.comment.id,
    requestObjective: request.objective,
    handoffOnly: true,
  });
}

function sanitizeDiagnosticText(value, { preserveSpaces = true } = {}) {
  let text = String(value ?? '');
  text = preserveSpaces
    ? text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ')
    : text.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, '');
  return text
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1[REDACTED]@')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,})\b/g, '[REDACTED]')
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '[REDACTED]')
    .replace(/\b(?:token|access_token|api[_ -]?key|secret|password|passcode|private[_ -]?key)\s*[:=]\s*[^\s,;'"`]+/gi, '[REDACTED]')
    .replace(/\bx-access-token:[^\s@]+/gi, '[REDACTED]')
    .trim();
}

export async function githubRequest(path, { method = 'GET', body, optional = false } = {}) {
  if (!path.startsWith(REPO_API + '/') || !process.env.GITHUB_TOKEN)
    throw Error('Untrusted repository API request');
  const result = await fetch('https://api.github.com' + path, {
    method, signal: AbortSignal.timeout(16000),
    headers: { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body === undefined ? {} : {'Content-Type':'application/json'}) },
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  if (optional && result.status === 404) return null;
  if (!result.ok) {
    const cleanPath = sanitizeDiagnosticText(String(path).split('?')[0], { preserveSpaces: false });
    let detail = '';
    try {
      const errBody = await result.json();
      if (typeof errBody?.message === 'string') detail = sanitizeDiagnosticText(errBody.message).slice(0, 160);
    } catch {}
    throw Error('GitHub API ' + method + ' ' + cleanPath + ' failed with HTTP ' + result.status + (detail ? ': ' + detail : ''));
  }
  if (result.status === 204) return {};
  return result.json();
}

export async function githubReadWithRecovery(path,{
  request=githubRequest,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
  optional=false
}={}){
 if(typeof path!=='string'||typeof request!=='function'||typeof sleep!=='function')
  throw Error('Invalid bounded GitHub read');
 for(let attempt=0;attempt<2;attempt++){
  try{return await request(path,{optional});}
  catch(error){
   if(attempt!==0||!/^GitHub API GET(?: [^\s]+)? failed with HTTP 403(?::|$)/.test(error?.message||''))throw error;
   await sleep(500);
  }
 }
 throw Error('GitHub read recovery exhausted');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,'utf8'));
    const request = {
      event, actor: process.env.GITHUB_ACTOR,
      repository: process.env.GITHUB_REPOSITORY,
      executorSha: process.env.GITHUB_SHA,
      get: p => githubRequest(p),
      getOptional: p => githubRequest(p, { optional: true }),
      post: (p,body) => githubRequest(p, {method:'POST',body}),
      put: (p,body) => githubRequest(p, {method:'PUT',body}),
    };
    const result = event?.issue?.title === CODE_PR_TITLE &&
      event?.issue?.body?.startsWith(CODE_PR_MARKER + '\n') ? await launchCodePr(request) :
      process.env.GITHUB_EVENT_NAME === 'issue_comment' ? await launchIssueCommentPr({
        ...request,
        verifyExactHead: dispatchAndObserveVerify,
        observeExactHead: observeVerifyRun,
      }) : await launchCloudPr(request);
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(process.env.GITHUB_STEP_SUMMARY,
        '## Ultron Create PR to main\n\nResult: ' + result.status +
        '\nPR: ' + (result.prUrl || result.url) +
        '\nVerified main SHA: ' + (result.executorSha || result.commitSha) +
        '\nExact-head Verify: ' + (result.verification?.conclusion ||
          result.verification?.state || 'not observed') +
        (result.verification?.url ? '\nVerify run: ' + result.verification.url : '') +
        '\nPC required: No\n\n' +
        'Code manifest issues commit real source changes; plain objectives remain documentation proposals.\n');
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error('Ultron PR action failed: ' + error.message);
    process.exitCode = 1;
  }
}
