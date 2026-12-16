import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePrRequest, parseIssueCommentPrRequest, proposalContent, launchCloudPr,
  launchIssueCommentPr,
  PR_OWNER, PR_REPOSITORY, PR_ISSUE_TITLE, PR_MARKER } from '../src/cloud-pr.mjs';
import { createCloudPrUrl } from '../docs/core/cloud-pr-submit.mjs';
import { readFile } from 'node:fs/promises';

const BASE = 'a'.repeat(40), NEW = 'b'.repeat(40);
const ROOT = '/repos/' + PR_REPOSITORY;
function event(number=51, objective='Add better cloud routing') {
  return {
    action:'opened',
    issue:{number, title:PR_ISSUE_TITLE, state:'open',
      body:PR_MARKER + '\n' + objective, user:{login:PR_OWNER}},
  };
}
function commentEvent(number=51, objective='Inspect the latest repository state') {
  return {
    action:'created',
    issue:{number,title:'[Continuum acceptance]',state:'open',
      body:'Owner-authored acceptance request.',user:{login:PR_OWNER}},
    comment:{id:12345,user:{login:PR_OWNER},body:'@ultron implement '+objective},
  };
}
function mockGitHub(evt=event(), main=BASE) {
  let currentMain=main, branchSha=null, fileText=null, pr=null, note=null;
  const calls=[], info={...evt.issue,user:{...evt.issue.user}};
  const fail=()=>{throw Error('Unexpected API call')};
  const get=async path=>{
    calls.push('GET '+path);
    if(path===ROOT+'/issues/'+info.number)return info;
    if(path===ROOT+'/git/ref/heads/main')return {object:{sha:currentMain}};
    if(path===ROOT+'/git/ref/heads/ultron/issue-'+info.number)
      return branchSha?{object:{sha:branchSha}}:fail();
    if(path.startsWith(ROOT+'/pulls?'))return pr?[pr]:[];
    if(pr && path===ROOT+'/pulls/'+pr.number)return pr;
    if(path.startsWith(ROOT+'/contents/docs/proposals/issue-'+info.number+'.md?ref='))
      return fileText?{encoding:'base64',content:Buffer.from(fileText).toString('base64')}:fail();
    if(note && path===ROOT+'/issues/comments/'+note.id)return note;
    return fail();
  };
  const getOptional=async path=>{
    if(path===ROOT+'/git/ref/heads/ultron/issue-'+info.number&&!branchSha)return null;
    if(path.startsWith(ROOT+'/contents/docs/proposals/issue-'+info.number+'.md?ref=')&&!fileText)return null;
    return get(path);
  };
  const post=async(path,body)=>{
    calls.push('POST '+path);
    if(path===ROOT+'/git/refs'){
      assert.equal(body.sha,currentMain);
      assert.equal(body.ref,'refs/heads/ultron/issue-'+info.number);
      branchSha=body.sha;
      return {ref:body.ref};
    }
    if(path===ROOT+'/pulls'){
      assert.equal(body.base,'main');
      assert.equal(body.draft,false);
      assert.equal(body.head,'ultron/issue-'+info.number);
      assert.ok(fileText.includes('Request digest: '));
      pr={number:88,html_url:'https://github.com/'+PR_REPOSITORY+'/pull/88',
        title:body.title,body:body.body,head:{ref:body.head,sha:branchSha,repo:{full_name:PR_REPOSITORY}},
        base:{ref:body.base,repo:{full_name:PR_REPOSITORY}}};
      return pr;
    }
    if(path===ROOT+'/actions/workflows/verify.yml/dispatches'){
      assert.equal(body.ref,'ultron/issue-'+info.number);
      return {};
    }
    if(path===ROOT+'/issues/'+info.number+'/comments'){
      note={id:101,body:body.body,user:{login:'github-actions[bot]'}};
      return {id:101};
    }
    return fail();
  };
  const put=async(path,body)=>{
    calls.push('PUT '+path);
    assert.equal(path,ROOT+'/contents/docs/proposals/issue-'+info.number+'.md');
    assert.equal(body.branch,'ultron/issue-'+info.number);
    assert.equal(branchSha,currentMain);
    fileText=Buffer.from(body.content,'base64').toString('utf8');
    branchSha=NEW;
    return {content:{path},commit:{sha:NEW}};
  };
  return {
    event:evt, get,getOptional,post,put,calls,
    setMain:v=>{currentMain=v;},
    setIssue:v=>Object.assign(info,v),
    setBranch:v=>{branchSha=v;},
    get state(){return {branchSha,fileText,pr,note,currentMain};},
  };
}
function params(mock,executorSha=BASE){
  return {event:mock.event, actor:PR_OWNER,repository:PR_REPOSITORY,
    executorSha,get:mock.get,getOptional:mock.getOptional,post:mock.post,put:mock.put,
    verifyExactHead:async({post,branch,headSha})=>{
      await post(ROOT+'/actions/workflows/verify.yml/dispatches',{ref:branch});
      return {state:'completed',conclusion:'success',sha:headSha,runId:700,
        url:'https://github.com/'+PR_REPOSITORY+'/actions/runs/700'};
    },
    observeExactHead:async({branch,headSha})=>({state:'completed',conclusion:'success',
      sha:headSha,runId:700,url:'https://github.com/'+PR_REPOSITORY+'/actions/runs/700'}),
  };
}
test('Pages PR action requires GitHub owner confirmation and no token',()=>{
  const url=new URL(createCloudPrUrl('Implement cloud PR creation'));
  assert.equal(url.hostname,'github.com');
  assert.equal(url.searchParams.get('title'),PR_ISSUE_TITLE);
  assert.equal(url.searchParams.get('body'),PR_MARKER+'\nImplement cloud PR creation');
  assert.equal(url.searchParams.has('token'),false);
  assert.throws(()=>createCloudPrUrl('anything\nsecond line'),/one public PR objective/);
  assert.throws(()=>createCloudPrUrl(''),/one public PR objective/);
  assert.throws(()=>createCloudPrUrl('a'.repeat(1001)),/one public PR objective/);
});

test('owner-created issue routes to exact immutable branch proposal and PR to main',async()=>{
  const mock=mockGitHub();
  const result=await launchCloudPr(params(mock));
  assert.equal(result.status,'created');
  assert.equal(result.prNumber,88);
  assert.equal(result.base,'main');
  assert.equal(result.contentVerified,true);
  assert.equal(result.verificationDispatched,true);
  assert.equal(mock.state.currentMain,BASE);
  assert.equal(mock.state.branchSha,NEW);
  assert.match(mock.state.fileText,/Requested capability/);
  assert.match(mock.state.fileText,/Add better cloud routing/);
  assert.match(mock.state.fileText,/No source-code behavior changes are asserted/);
  assert.match(mock.state.note.body,/PR created targeting main/);
  assert.match(mock.state.note.body,/github\.com\/michaeljwilliams0123\/Ultron\.MW\/pull\/88/);
  assert.deepEqual(mock.calls.filter(x=>x.startsWith('PUT ')),
    [ 'PUT '+ROOT+'/contents/docs/proposals/issue-51.md' ]);
  assert.equal(mock.calls.filter(x=>x.startsWith('POST '+ROOT+'/pulls')).length,1);
  assert.equal(mock.calls.filter(x=>x.includes('/dispatches')).length,1);
  assert.equal(mock.calls.filter(x=>x.includes('/issues/51/comments')).length,1);
});

test('repeated owner issue is idempotent and never writes a second proposal',async()=>{
  const mock=mockGitHub();
  await launchCloudPr(params(mock));
  const before=mock.calls.length;
  const result=await launchCloudPr(params(mock));
  assert.equal(result.status,'already-created');
  assert.equal(result.prNumber,88);
  assert.equal(result.contentVerified,true);
  assert.ok(mock.calls.slice(before).every(x=>x.startsWith('GET ')));
});

test('owner issue comment routes to one proposal PR and repeated dispatch is read-only',async()=>{
  const mock=mockGitHub(commentEvent());
  const result=await launchIssueCommentPr(params(mock));
  assert.equal(result.status,'created');
  assert.equal(result.handoffOnly,true);
  assert.equal(result.requestCommentId,12345);
  assert.equal(result.requestObjective,'Inspect the latest repository state');
  assert.equal(result.prUrl,'https://github.com/'+PR_REPOSITORY+'/pull/88');
  assert.equal(result.verification.conclusion,'success');
  assert.equal(result.verification.sha,NEW);
  const before=mock.calls.length;
  const replay=await launchIssueCommentPr(params(mock));
  assert.equal(replay.status,'already-created');
  assert.equal(replay.prNumber,88);
  assert.ok(mock.calls.slice(before).every(call=>call.startsWith('GET ')));
  assert.equal(mock.calls.filter(call=>call==='POST '+ROOT+'/pulls').length,1);
  assert.equal(mock.calls.filter(call=>call.includes('/dispatches')).length,1);
});

test('owner issue comment recovers a lost PR-create response by readback, not a second PR',async()=>{
  const mock=mockGitHub(commentEvent());
  const post=mock.post;
  let loseResponse=true;
  const wrapped={...params(mock),post:async(path,body)=>{
    const value=await post(path,body);
    if(path===ROOT+'/pulls'&&loseResponse){
      loseResponse=false;
      throw Error('connection lost after GitHub committed PR');
    }
    return value;
  }};
  await assert.rejects(()=>launchIssueCommentPr(wrapped),/connection lost/);
  const result=await launchIssueCommentPr(wrapped);
  assert.equal(result.status,'already-created');
  assert.equal(result.prNumber,88);
  assert.equal(mock.calls.filter(call=>call==='POST '+ROOT+'/pulls').length,1);
  assert.equal(mock.calls.filter(call=>call==='PUT '+ROOT+'/contents/docs/proposals/issue-51.md').length,1);
});

test('issue-comment execution rejects non-owner, closed, PR and secret-bearing requests before writes',()=>{
  for(const evt of [
    {...commentEvent(),comment:{...commentEvent().comment,user:{login:'outsider'}}},
    {...commentEvent(),issue:{...commentEvent().issue,state:'closed'}},
    {...commentEvent(),issue:{...commentEvent().issue,pull_request:{url:'spoof'}}},
    commentEvent(51,'Set api_key=example-value'),
  ]){
    assert.throws(()=>parseIssueCommentPrRequest(evt,PR_OWNER,PR_REPOSITORY));
  }
  assert.throws(()=>parseIssueCommentPrRequest(commentEvent(), 'outsider', PR_REPOSITORY));
  assert.throws(()=>parseIssueCommentPrRequest(commentEvent(), PR_OWNER, 'other/repo'));
});

test('named call publishes the same identity-bound envelope in proposal and task PR', async () => {
  const mock = mockGitHub(event(105, '/codex destiny-codex Inspect README.md'));
  const result = await launchCloudPr(params(mock));
  assert.equal(result.codexAuthor, 'destiny-codex');
  assert.equal(mock.state.pr.title, '[Ultron Codex] destiny-codex · issue 105');
  assert.match(mock.state.pr.body, /ULTRON_CODEX_CALL_V1/);
  assert.match(mock.state.fileText, /ULTRON_CODEX_CALL_V1/);
  assert.match(mock.state.pr.body, /"sourceSha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"/);
  assert.match(mock.state.note.body, /enrollment is not execution proof/i);
  const before = mock.calls.length;
  const replay = await launchCloudPr(params(mock));
  assert.equal(replay.status, 'already-created');
  assert.ok(mock.calls.slice(before).every(call => call.startsWith('GET ')));
});

test('existing named PR with altered call envelope is rejected without replay', async () => {
  const mock = mockGitHub(event(106, '/codex destiny-codex Inspect README.md'));
  await launchCloudPr(params(mock));
  mock.state.pr.body = mock.state.pr.body.replaceAll('Inspect README.md', 'Inspect SECURITY.md');
  const before = mock.calls.length;
  await assert.rejects(() => launchCloudPr(params(mock)), /Codex|envelope|request/i);
  assert.ok(mock.calls.slice(before).every(call => call.startsWith('GET ')));
});

test('unauthorized, malformed or edited public issue is rejected before a write',async()=>{
  for(const invalid of [
    {actor:'outsider'},
    {repository:'someone/other'},
    {issue:{...event().issue,user:{login:'outsider'}}},
    {issue:{...event().issue,title:'[Ultron Cloud] Objective'}},
    {issue:{...event().issue,state:'closed'}},
    {issue:{...event().issue,body:PR_MARKER+'\nBad\nsecond line'}},
    {issue:{...event().issue,pull_request:{url:'spoof'}}},
  ]){
    const evt={...event(),...(invalid.issue?{issue:invalid.issue}:{})};
    const mock=mockGitHub(evt);
    await assert.rejects(()=>launchCloudPr({
      ...params(mock),actor:invalid.actor??PR_OWNER,
      repository:invalid.repository??PR_REPOSITORY,
    }),/PR request|one line/);
    assert.equal(mock.calls.filter(x=>x.startsWith('POST ')||x.startsWith('PUT ')).length,0);
  }
  const changed=mockGitHub();
  changed.setIssue({body:PR_MARKER+'\nModified after opening'});
  await assert.rejects(()=>launchCloudPr(params(changed)),/owner|PR request|changed/);
});

test('stale main and unrelated existing PR branch fail before source mutation',async()=>{
  const mismatch=mockGitHub();
  mismatch.setMain(NEW);
  await assert.rejects(()=>launchCloudPr(params(mismatch)),/not current main/);
  assert.equal(mismatch.calls.filter(x=>x.startsWith('POST ')).length,0);
  const hijack=mockGitHub();
  hijack.setBranch(NEW);
  await assert.rejects(()=>launchCloudPr(params(hijack)),/unrelated changes/);
  assert.equal(hijack.calls.filter(x=>x.startsWith('POST ')).length,0);
});

test('no browser token or automatic merge route is exposed by workflow',async()=>{
  const script=await readFile(new URL('../.github/workflows/cloud-pr.yml',import.meta.url),'utf8');
  const verify=await readFile(new URL('../.github/workflows/verify.yml',import.meta.url),'utf8');
  const html=await readFile(new URL('../docs/index.html',import.meta.url),'utf8');
  const app=await readFile(new URL('../docs/app.js',import.meta.url),'utf8');
  assert.match(script,/github\.actor == 'michaeljwilliams0123'/);
  assert.match(script,/pull-requests: write/);
  assert.match(script,/contents: write/);
  assert.match(script,/persist-credentials: false/);
  assert.match(script,/run: node src\/cloud-pr\.mjs/);
  assert.doesNotMatch(script,/issue\.body\s*\}\}/);
  assert.match(verify,/workflow_dispatch:/);
  assert.match(html,/id="cloud-pr"/);
  assert.match(app,/createCloudPrUrl/);
  assert.doesNotMatch(app,/GITHUB_TOKEN/);
});

test('githubRequest includes sanitized path and GitHub error message on non-2xx and preserves GET 403 retry', async () => {
  const { githubRequest, githubReadWithRecovery } = await import('../src/cloud-pr.mjs');
  const prevFetch = globalThis.fetch;
  const prevToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'fixture-token';
  try {
    globalThis.fetch = async () => new Response(
      JSON.stringify({ message: 'GitHub Actions is not permitted to create or approve pull requests.' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
    await assert.rejects(
      () => githubRequest('/repos/michaeljwilliams0123/Ultron.MW/pulls?state=open', { method: 'POST', body: {} }),
      /GitHub API POST \/repos\/michaeljwilliams0123\/Ultron\.MW\/pulls failed with HTTP 403: GitHub Actions is not permitted to create or approve pull requests\./
    );
    let attempts = 0;
    const recovered = await githubReadWithRecovery('/repos/michaeljwilliams0123/Ultron.MW/pulls', {
      sleep: async () => {},
      request: async (p) => {
        attempts++;
        if (attempts === 1) throw Error('GitHub API GET ' + p + ' failed with HTTP 403: rate limit');
        return { ok: true };
      },
    });
    assert.equal(attempts, 2);
    assert.deepEqual(recovered, { ok: true });
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
  }
});

test('githubRequest strips C0/C1/DEL control chars and redacts credential-shaped text in error diagnostics', async () => {
  const { githubRequest } = await import('../src/cloud-pr.mjs');
  const prevFetch = globalThis.fetch;
  const prevToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'fixture-token';
  try {
    globalThis.fetch = async () => new Response(
      JSON.stringify({
        message: 'Denied\u0000\u001b[31m\u007f\u009b for ghp_syntheticToken00000000 and github_pat_syntheticToken00000000 Bearer syntheticBearerValue123 api_key=syntheticKey123 https://alice:syntheticPass@example.com/cb'
      }),
      { status: 422, headers: { 'Content-Type': 'application/json' } }
    );
    let caught;
    try {
      await githubRequest('/repos/michaeljwilliams0123/Ultron.MW/pulls\u0007\u001b/ghp_syntheticPathToken00000?token=secret');
    } catch (err) {
      caught = err;
    }
    assert.ok(caught, 'expected githubRequest to throw');
    assert.doesNotMatch(caught.message, /[\u0000-\u001f\u007f-\u009f]/);
    assert.doesNotMatch(caught.message, /ghp_synthetic/);
    assert.doesNotMatch(caught.message, /github_pat_synthetic/);
    assert.doesNotMatch(caught.message, /syntheticBearerValue123/);
    assert.doesNotMatch(caught.message, /syntheticKey123/);
    assert.doesNotMatch(caught.message, /syntheticPass/);
    assert.match(caught.message, /\[REDACTED\]/);
    assert.match(caught.message, /GitHub API GET \/repos\/michaeljwilliams0123\/Ultron\.MW\/pulls\/\[REDACTED\] failed with HTTP 422:/);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
  }
});
