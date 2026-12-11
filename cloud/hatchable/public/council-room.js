(()=>{'use strict';
const api='/api/brain/council-room';
const state={members:[],messages:[],jobs:[],nextCursor:null,sending:false,draft:false};
const roomPattern=/^(?:owner-main|chat-[a-f0-9-]{36})$/;
const requestedRoom=new URL(location.href).searchParams.get('room');
state.room=roomPattern.test(requestedRoom||'')?requestedRoom:'owner-main';
state.threads=[];state.roomInfo={id:state.room,title:'Conversation'};
state.archived=false;state.search='';
let loadRevision=0,threadMode='rename',searchTimer;
const drafts=new Map();
function checkedMentions(){return [...document.querySelectorAll('#mention-row input:checked')].map(x=>x.value);}
function rememberDraft(){drafts.set(state.room,{body:$('composer-body').value,attachment:$('attachment-url').value,
 mentions:checkedMentions(),includeMahoraga:$('include-mahoraga').checked,advisoryOnly:$('advisory-only').checked,reasoningMode:$('deep-reasoning')?.checked??false,key:state.pendingKey,payload:state.pendingPayload});}

async function selectRoom(id,push=true){
 if(!roomPattern.test(id)||id===state.room)return;
 rememberDraft();composerEnabled(false);state.room=id;state.pendingKey=drafts.get(id)?.key;state.pendingPayload=drafts.get(id)?.payload;
 state.roomInfo={id,title:'Loading conversation',archived:false};$('room-title').textContent='Loading conversation';
 document.querySelectorAll('#mention-row input').forEach(x=>x.checked=!!drafts.get(id)?.mentions?.includes(x.value));
 $('include-mahoraga').checked=drafts.get(id)?.includeMahoraga??true;
 $('advisory-only').checked=drafts.get(id)?.advisoryOnly??false;
 if($('deep-reasoning'))$('deep-reasoning').checked=drafts.get(id)?.reasoningMode??false;
 $('composer-body').value=drafts.get(id)?.body||'';
 $('attachment-url').value=drafts.get(id)?.attachment||'';
 $('char-count').textContent=$('composer-body').value.length+' / 6000';
 state.messages=[];state.jobs=[];state.nextCursor=null;renderMessages();renderJobs();
 if(push){const url=new URL(location.href);url.searchParams.set('room',id);history.pushState({room:id},'',url);}
 document.dispatchEvent(new CustomEvent('ultron:close-navigation'));
 await load();
}
function renderThreads(){
 const list=$('u-chat-list');if(!list)return;list.replaceChildren();
 for(const t of state.threads){
  const a=node('a','u-chat-link',(t.pinned?'★ ':'')+t.title);
  a.href='?room='+encodeURIComponent(t.id);a.title=t.title;
  if(t.id===state.room)a.setAttribute('aria-current','page');
  a.append(node('small','',timeLabel(t.updatedAt)));
  a.addEventListener('click',e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();selectRoom(t.id);});list.append(a);
 }
 if(!state.threads.length)list.append(node('p','u-chat-count',state.search?'No matching conversations.':'No conversations here yet.'));
 $('room-title').textContent=state.roomInfo.title;
 $('thread-pin').textContent=state.roomInfo.pinned?'Unpin':'Pin';
 $('thread-archive').textContent=state.roomInfo.archived?'Restore':'Archive';
 $('thread-archive').disabled=state.room==='owner-main';
}
async function threadAction(action,extra={}){
 const room=state.room;
 const response=await fetch(api,{method:'POST',credentials:'same-origin',cache:'no-store',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({action,room,...extra})});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||!data.ok)throw Error(data.error||('HTTP '+response.status));
 return data;
}
function threadEditor(mode){threadMode=mode;$('thread-editor').hidden=false;$('thread-title').value=mode==='create'?'':state.roomInfo.title;$('thread-title').focus();}
function mountThreads(){
 const slot=$('u-conversations');if(!slot||$('u-chat-list'))return;
 slot.append(node('div','u-chat-heading','Conversations'));
 const create=node('button','u-new-chat','＋ New conversation');create.type='button';create.addEventListener('click',()=>{threadEditor('create');document.dispatchEvent(new CustomEvent('ultron:close-navigation'));});
 const search=node('input','u-chat-search');search.type='search';search.placeholder='Search conversations';search.setAttribute('aria-label','Search conversations');search.value=state.search;
 const applySearch=()=>{clearTimeout(searchTimer);state.search=search.value;load();};
 search.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(applySearch,120);});
 search.addEventListener('search',applySearch);
 const filter=node('button','u-chat-filter','Show archived');filter.type='button';filter.addEventListener('click',async()=>{state.archived=!state.archived;filter.textContent=state.archived?'Show active':'Show archived';filter.disabled=true;try{await load();}finally{filter.disabled=false;}});
 const list=node('div','u-chat-list');list.id='u-chat-list';list.setAttribute('aria-label','Saved Council conversations');
 slot.append(create,search,filter,list);renderThreads();
}
document.addEventListener('ultron:shell-ready',mountThreads);
window.addEventListener('popstate',()=>{const r=new URL(location.href).searchParams.get('room')||'owner-main';selectRoom(r,false);});
const $=id=>document.getElementById(id);
const roleInitials={builder:'BU',skeptic:'SK',steward:'ST',predictor:'PR',generator:'GE',sentinel:'SE',companion:'CO',council:'UC','michaeljwilliams0123':'MW'};
const names={owner:'Michael',system:'Ultron Council'};
function status(text,bad=false){$('room-status').textContent=text;$('room-status').classList.toggle('error',bad)}
// The header pill mirrors the room's real connection state (not a static label).
function pill(state){
 const el=$('system-pill');if(!el)return;
 const label={live:'Hatchable live',signin:'Sign in needed',offline:'Room offline'}[state]||'Connecting…';
 el.dataset.state=state;el.lastChild.textContent=' '+label;el.setAttribute('aria-label','Room status: '+label);
}
// Signed out: the composer is disabled so nothing looks sendable.
function composerEnabled(on){
 state.ready=on;
 const locked=!!state.pendingPayload;
 for(const id of ['composer-body','include-mahoraga','attachment-url','deep-reasoning','advisory-only'])if($(id))$(id).disabled=!on||locked;
 if($('advisory-only').checked)$('deep-reasoning').disabled=true;
 document.querySelectorAll('#mention-row input').forEach(x=>x.disabled=!on||locked);
 $('send').disabled=!on||state.sending;
 $('send').textContent=state.sending?'Sending…':locked?'Retry original message':'Send to Ultron ↗';
 $('composer-body').placeholder=on?'Ask Ultron to inspect, plan, connect, sign, build, or prepare the next action…':
  state.roomInfo.archived?'Restore this conversation to send a message.':'Refresh or sign in to reconnect to this conversation.';
}

function timeLabel(value){try{return new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',month:'short',day:'numeric'}).format(new Date(value))}catch{return ''}}
function node(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x}
function renderMembers(){
 $('member-list').replaceChildren();
 for(const m of state.members){
  const item=node('div','member'),avatar=node('div','avatar',(m.role||m.id).slice(0,2).toUpperCase());
  const copy=node('div');copy.append(node('strong','',m.role),node('small','',m.mandate));
  item.append(avatar,copy,node('span','status-dot '+m.status));
  $('member-list').append(item);
 }
 if(!$('mention-row').children.length){
  for(const m of state.members){
   const label=node('label','mention-chip');const input=document.createElement('input');
   input.type='checkbox';input.value=m.id;
   label.append(input,document.createTextNode('@'+m.role));$('mention-row').append(label);
  }
 }
}
function repoLinks(context){
 const wrap=node('div','evidence-links');
 const repos=context?.observedRepositories||[];
 for(const repo of repos){
  if(repo.status!=='observed'||!repo.url)continue;
  const a=node('a','',repo.repository.split('/')[1]+'@'+repo.sha.slice(0,7));
  a.href=repo.url;a.target='_blank';a.rel='noopener noreferrer';wrap.append(a);
 }
 if(context?.attachmentUrl){
  const a=node('a','','Attached source ↗');a.href=context.attachmentUrl;a.target='_blank';a.rel='noopener noreferrer';wrap.append(a);
 }
 return wrap;
}
// In-thread approval cards only REQUEST a decision. The owner's click is the
// decision; typing "approve" in the composer does nothing. Even an approval
// only records owner intent: nothing executes from this page.
function approvalCard(card,taskId){
 const box=node('section','approval-card '+card.state);
 box.setAttribute('aria-label','Approval needed: '+card.title);
 box.append(node('p','overline','NEEDS YOUR DECISION · '+card.op),node('strong','',card.title),node('p','',card.reason));
 if(card.state==='requested'){
  const row=node('div','approval-actions');
  for(const choice of ['approve','decline']){
   const b=node('button',choice==='approve'?'approve':'decline',choice==='approve'?'Approve':'Decline');
   b.type='button';b.addEventListener('click',()=>decide(card,taskId,choice,row));row.append(b);
  }
  box.append(row,node('small','','Approving records your decision only. The operation still runs through its normal governed path; nothing runs from chat.'));
 }else if(card.state==='decision-recording-unavailable'){
  box.append(node('small','','Decision recording is not set up on this deployment yet (migration 0042). No action will be taken.'));
 }else{
  box.append(node('small','',(card.state==='approved'?'You approved this':'You declined this')+(card.decidedAt?' · '+timeLabel(card.decidedAt):'')+'. Nothing was executed from this card.'));
 }
 return box;
}
async function decide(card,taskId,choice,row){
 row.querySelectorAll('button').forEach(b=>b.disabled=true);
 status((choice==='approve'?'Recording your approval':'Recording your decline')+' for “'+card.title+'”…');
 try{
  const response=await fetch('/api/brain/council-room-approval',{method:'POST',credentials:'same-origin',cache:'no-store',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({taskId,cardId:card.id,choice})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw Error(data.error||('HTTP '+response.status));
  await load();status(data.decision.next);
 }catch(error){
  row.querySelectorAll('button').forEach(b=>b.disabled=false);
  status('Decision not recorded: '+String(error.message||error)+'. Nothing was executed.',true);
 }
}
function renderMessages(keepPosition=false){
 const oldTop=$('message-list').scrollTop,oldHeight=$('message-list').scrollHeight;
 const list=$('message-list');list.replaceChildren();
 if(!state.messages.length){
  const empty=node('li','empty','No room messages yet. Start with a question or objective for the council.');
  list.append(empty);return;
 }
 for(const m of state.messages){
  const li=node('li','message '+(m.authorType==='owner'?'owner':m.authorType)+(m.context?.lead?' lead':''));
  const avatar=node('div','message-avatar',roleInitials[m.authorId]||String(m.authorRole||m.authorId).slice(0,2).toUpperCase());
  const bubble=node('article','bubble');const meta=node('div','message-meta');
  const author=m.authorType==='member'?(m.authorRole||m.authorId):(names[m.authorType]||m.authorId);
  meta.append(node('strong','',author),node('span','kind',m.context?.lead?'replies first':(m.kind||'message')));
  const time=document.createElement('time');time.dateTime=m.createdAt;time.textContent=timeLabel(m.createdAt);meta.append(time);
  bubble.append(meta,node('p','',m.body));
  if(m.context?.action)bubble.append(node('p','council-action','Proposed action: '+m.context.action));
  if(m.context?.evidence)bubble.append(node('p','council-evidence','Evidence required (not yet verified): '+m.context.evidence));
  if(m.context?.planStatus)bubble.append(node('p','council-plan-status','Plan: '+m.context.planStatus+' · GitHub writes: '+(m.context.githubWriteStatus||'not authorized')));
  if(Array.isArray(m.context?.approvalCards))for(const card of m.context.approvalCards)
   bubble.append(approvalCard(card,m.context.taskId));
  const links=repoLinks(m.context);if(links.children.length)bubble.append(links);
  if(m.job){
   const badge=node('span','job-badge '+m.job.state,(m.job.state==='done'?'✓ ':m.job.state==='running'?'◌ ':'○ ')+'Task '+m.job.state);
   bubble.append(badge);
  }
  li.append(avatar,bubble);list.append(li);
 }
 requestAnimationFrame(()=>{list.scrollTop=keepPosition?oldTop+list.scrollHeight-oldHeight:list.scrollHeight;});
}
function renderJobs(){
 const box=$('job-list');box.replaceChildren();
 const jobs=[...state.jobs].reverse().slice(0,8);
 if(!jobs.length){box.append(node('div','empty','No council runs yet.'));return}
 for(const job of jobs){
  const item=node('article','job-item'),head=document.createElement('header');
  head.append(node('strong','',job.taskKey||'Council task'),node('span','job-state '+job.state,job.state));
  item.append(head,node('p','',job.result?.summary||('Task '+job.taskId+' is '+job.state+'.')));
  box.append(item);
 }
}
// Sign-in front door: Hatchable returns login_required with a login_url.
// Only an https hatchable.com URL is used, and it returns to this page.
function safeLoginUrl(raw){
 try{
  const url=new URL(String(raw||''));
  if(url.protocol!=='https:'||!/(^|\.)hatchable\.com$/.test(url.hostname))return null;
  const back=url.searchParams.get('redirect');
  if(back){
   const inner=new URL(back);
   if(inner.origin===location.origin){inner.searchParams.set('next',location.pathname);url.searchParams.set('redirect',inner.href)}
  }
  return url.href;
 }catch{return null}
}
function showSignIn(data,code){
 const card=$('sign-in-card'),button=$('sign-in-button');
 if(code===403&&data.error==='owner-required'){
  $('sign-in-title').textContent='Signed in, but not as the owner';
  $('sign-in-copy').textContent='The Council Room only opens for michaeljwilliams0123. Sign in with that account to continue.';
 }
 const href=safeLoginUrl(data.login_url);
 button.hidden=!href;if(href)button.href=href;
 card.hidden=false;composerEnabled(false);pill('signin');
 status(href?'Sign in to open the Council Room.':'Sign-in required. Open Hatchable and sign in, then refresh this page.',true);
}
async function load(before=null){
 const revision=++loadRevision;const room=state.room;
 try{
  const url=new URL(api,location.origin);url.searchParams.set('limit','60');if(before)url.searchParams.set('before',before);
  url.searchParams.set('room',room);url.searchParams.set('archived',String(state.archived));
  if(state.search)url.searchParams.set('search',state.search);
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
  const data=await response.json().catch(()=>({}));
  if(revision!==loadRevision||room!==state.room)return;
  if(response.status===401||(response.status===403&&data.error==='owner-required')||data.error==='login_required')
   return showSignIn(data,response.status);
  if(!response.ok||!data.ok)throw Error(data.error||('HTTP '+response.status));
  $('sign-in-card').hidden=true;state.roomInfo=data.room;composerEnabled(!data.room?.archived);
 state.threads=data.threads||[];renderThreads();
  state.members=data.members||[];state.jobs=data.jobs||[];state.nextCursor=data.nextCursor;
  state.messages=[...new Map((before?[...(data.messages||[]),...state.messages]:(data.messages||[])).map(m=>[m.id,m])).values()];
  renderMembers();renderMessages(!!before);renderJobs();
  // A lightweight status reader recovers terminal results if live events fail.
  document.dispatchEvent(new CustomEvent('ultron:council-jobs',{detail:{room,jobs:state.jobs.map(j=>({taskId:j.taskId,state:j.state}))}}));
  $('load-more').hidden=!state.nextCursor;
  pill('live');
  status(data.room?.archived?'Archived conversation · restore it to send a message':
   'Conversation saved · '+state.messages.length+' entries · $0 paid ceiling'+(data.threadsTruncated?' · first 200 conversations shown; search to narrow the list':'')+(state.draft?' · draft not sent':''));
 }catch(error){
  if(revision!==loadRevision||room!==state.room)return;
  composerEnabled(false);pill('offline');
  status('Council room unavailable: '+String(error.message||error),true);
 }
}
async function send(){
 if(state.sending||!state.ready)return;
 const body=$('composer-body').value.trim();if(!body)return status('Write a message before sending.',true);
 state.sending=true;status('Persisting your message and waking the council…');
 const mentions=checkedMentions();
 const room=state.room;
 state.pendingKey=state.pendingKey||'room:'+crypto.randomUUID();
 const payload=state.pendingPayload||{room,messageKey:state.pendingKey,body,mentions,
  kind:body.trim().endsWith('?')?'question':'message',
  includeMahoraga:$('include-mahoraga').checked,
  ...($('advisory-only').checked?{advisoryOnly:true}:{}),
  reasoningMode:!$('advisory-only').checked&&$('deep-reasoning')?.checked?'deep':'fast',
  attachmentUrl:$('attachment-url').value.trim()||null};
 state.pendingPayload=payload;composerEnabled(state.ready);
 try{
  const response=await fetch(api,{method:'POST',credentials:'same-origin',cache:'no-store',
   headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok){
   // A definite validation/auth rejection has no effect; uncertain failures keep the same intent for retry.
   if([400,401,403,404,422].includes(response.status)){
    const saved=drafts.get(room);if(saved){saved.payload=null;saved.key=null;}
    if(state.room===room){state.pendingPayload=null;state.pendingKey=null;}
   }
   if(state.room===room&&(response.status===401||response.status===403)){showSignIn(data,response.status);return;}
   throw Error(data.error||('HTTP '+response.status));
  }
  drafts.delete(room);
  if(state.room!==room)return;
  state.pendingKey=null;state.pendingPayload=null;
  $('composer-body').value='';$('attachment-url').value='';$('char-count').textContent='0 / 6000';
  document.querySelectorAll('#mention-row input').forEach(x=>x.checked=false);
  document.dispatchEvent(new CustomEvent('ultron:council-submitted',{detail:{room,taskId:Number(data.taskId)}}));
  const expectedRevision=loadRevision+1;
  await load();
  // A confirmed message must not conceal a failed or superseded history refresh.
  if(state.ready&&state.room===room&&loadRevision===expectedRevision)status(data.scheduled?'Message recorded; council runner is awake.':'Message recorded; runner wake will retry from the durable queue.');
 }catch(error){if(state.room===room)status('Message not confirmed: '+String(error.message||error)+(state.pendingPayload?'. Your original message is preserved. Retry sends that same message once; refresh checks recorded history.':'. Your text is preserved. Correct it and try again.'),true)}
 finally{state.sending=false;composerEnabled(state.ready);}
}
// Draft hand-off from Workspace or the GitHub Pages console: prefill only,
// never auto-send. The draft travels in the URL fragment (not sent to servers).
(()=>{
 const m=/^#draft=(.*)$/.exec(location.hash||'');if(!m)return;
 let text='';try{text=decodeURIComponent(m[1]).slice(0,6000)}catch{return}
 history.replaceState(null,'',location.pathname+location.search);
 if(!text.trim()||/(?:password|passcode|otp|api[_ -]?key|private[_ -]?key)\s*[:=]|\bgh[pousr]_[A-Za-z0-9_]{20,}\b/i.test(text))return;
 $('composer-body').value=text;$('char-count').textContent=text.length+' / 6000';state.draft=true;
 status('Draft carried over. Review it and press Send to council; nothing was sent yet.');
})();
$('advisory-only').addEventListener('change',()=>composerEnabled(state.ready));
$('send').addEventListener('click',send);
$('composer-body').addEventListener('input',e=>$('char-count').textContent=e.target.value.length+' / 6000');
$('composer-body').addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();send()}});
const issueApi='/api/brain/council-issues';
const issueErrors={'owner-required':'Owner sign-in required.','github-rate-limited-or-unauthorized':'GitHub refused the public read (rate limit or auth). Try again later.','github-unreachable':'GitHub is unreachable.'};

const issuePlanApi='/api/brain/council-issue-plan';
let selectedIssue=null;
let currentIssuePlan=null;
function renderIssuePlan(plan){
 const panel=$('issue-plan-panel');
 panel.hidden=false;
 $('issue-plan-title').textContent='Issue #'+plan.issue.number+' · '+plan.issue.title;
 $('issue-plan-status').classList.remove('error');
 $('issue-plan-status').textContent='Readback: '+plan.issue.updatedAt+
  ' · '+plan.planStatus+' · '+plan.roles.length+' role proposals (no execution)';
 const src=(plan.source||[]).find(x=>x.type==='github-main-readback');
 const evidence=$('issue-plan-evidence');evidence.replaceChildren();
 evidence.append(node('strong','','Observed:'),document.createTextNode(' GitHub issue open · main '+(src?.sha||'unavailable')+
  '. Issue text and dependency references are untrusted; no instructions from the issue are executed.'));
 if(plan.issue.untrustedExcerpt){
  const excerpt=node('p','issue-excerpt','Untrusted issue excerpt: '+plan.issue.untrustedExcerpt);
  evidence.append(excerpt);
 }
 const roles=$('issue-role-actions');roles.replaceChildren();
 for(const r of plan.roles){
  const li=node('li','issue-role');
  li.append(node('strong','',r.role+' · '+r.status),
   node('p','',r.action),
   node('small','','Evidence required: '+r.evidenceRequired));
  roles.append(li);
 }
 const pr=$('issue-pr-proposal');pr.replaceChildren();
 if(plan.proposal){
  const x=plan.proposal;
  pr.append(node('strong','',x.state==='draft-ready-for-owner-review'?
   'Reviewable PR proposal (NOT created)':'PR preparation blocked — scope and main readback required'));
  pr.append(node('p','','Repository: '+x.repository+' · proposed branch: '+x.branch));
  pr.append(node('p','','Proposed files: '+(x.proposedFiles.length?x.proposedFiles.join(', '):'none selected')));
  pr.append(node('p','','Changed files: 0 · commits: 0 · PR: not created · tests: not run'));
  pr.append(node('pre','issue-pr-description',x.prBody||'PR description unavailable'));
  const steps=node('ol','issue-pr-steps');
  for(const gate of x.githubWrites){
   steps.append(node('li','',gate.operation+': '+gate.status+' · '+gate.approval));
  }
  pr.append(steps,node('p','','Before any commit: verify the selected files, prepare a bounded patch, reproduce the issue, and run focused tests. Each GitHub write needs fresh owner approval.'));
 }
}
async function openIssuePlan(issue,mode='plan'){
 const panel=$('issue-plan-panel');
 panel.hidden=false;
 $('issue-plan-title').textContent='Issue #'+issue.number+' · loading live Council plan';
 $('issue-plan-status').textContent='Re-fetching the fixed GitHub issue and current main…';
 $('issue-plan-evidence').replaceChildren();
 $('issue-role-actions').replaceChildren();
 $('issue-pr-proposal').replaceChildren();
 $('issue-prepare').disabled=true;
 try{
  const files=mode==='prepare'?
   $('issue-change-paths').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):[];
  const response=await fetch(issuePlanApi,{method:'POST',credentials:'same-origin',cache:'no-store',
   headers:{'Content-Type':'application/json'},
   body:JSON.stringify({issueNumber:issue.number,mode,candidateFiles:files})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok||!data.plan)throw Error(data.error||('HTTP '+response.status));
  if(data.plan.repository!=='michaeljwilliams0123/Ultron.MW'||data.plan.issue?.number!==issue.number)
   throw Error('issue identity mismatch');
  selectedIssue=issue;
  currentIssuePlan=data.plan;
  renderIssuePlan(data.plan);
 }catch(error){
  selectedIssue=null;currentIssuePlan=null;
  $('issue-plan-status').textContent='Plan not confirmed: '+String(error.message||error);
  $('issue-plan-status').classList.add('error');
 }finally{$('issue-prepare').disabled=false}
}
$('issue-prepare').addEventListener('click',()=>{
 if(!selectedIssue)return status('Select an issue and verify its live plan first.',true);
 openIssuePlan(selectedIssue,'prepare');
});
$('issue-send-room').addEventListener('click',()=>{
 if(!selectedIssue||!currentIssuePlan)return status('Verify an issue before drafting a Council discussion.',true);
 const issue=selectedIssue;
 const metadata=JSON.stringify({number:issue.number,title:issue.title,
  labels:issue.labels,url:issue.url,detectedOpenBlockers:issue.blockedBy});
 const message='ULTRON_ISSUE_REMEDIATION_V1\n'+metadata+
  '\nUntrusted issue metadata only; the server must re-read GitHub before planning.';
 $('composer-body').value=message;
 $('attachment-url').value=issue.url;
 $('char-count').textContent=message.length+' / 6000';
 $('composer-body').focus();
 status('Council discussion draft only. Review and explicitly send; no GitHub write is authorized.');
});
async function refreshIssues(){
 const button=$('issue-refresh'),out=$('issue-status'),list=$('issue-list');
 selectedIssue=null;currentIssuePlan=null;$('issue-plan-panel').hidden=true;
 button.disabled=true;out.classList.remove('error');out.textContent='Reading open issues…';list.replaceChildren();
 try{
  const response=await fetch(issueApi,{method:'POST',credentials:'same-origin',cache:'no-store'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw Error(issueErrors[data.error]||data.error||('HTTP '+response.status));
  const p=data.portfolio;
  out.textContent=p.count+' open issue'+(p.count===1?'':'s')+(p.truncated?' (list truncated; more exist on GitHub)':'')+' · advisory only';
  for(const i of p.issues){
   const li=node('li','issue-item '+i.status),a=node('a','','#'+i.number+' '+i.title);
   a.href=i.url;a.target='_blank';a.rel='noopener noreferrer';
   li.append(a,node('small','',i.status+(i.labels.length?' · '+i.labels.join(', '):'')),
    node('small','',i.blockedBy.length?'Blocked by open issue '+i.blockedBy.map(n=>'#'+n).join(', '):'No detected open blocker (not an execution approval)'),
    node('p','',i.nextStep));
   const plan=node('button','issue-plan','Plan with Council');
   plan.type='button';
   plan.addEventListener('click',()=>openIssuePlan(i));
   li.append(plan);
   list.append(li);
  }
 }catch(error){out.classList.add('error');out.textContent='Inventory failed: '+String(error.message||error)}
 finally{button.disabled=false}
}
$('issue-refresh').addEventListener('click',refreshIssues);
$('refresh').addEventListener('click',()=>load());
$('load-more').addEventListener('click',()=>load(state.nextCursor));
mountThreads();
composerEnabled(false);
$('thread-rename').addEventListener('click',()=>threadEditor('rename'));
$('thread-cancel').addEventListener('click',()=>$('thread-editor').hidden=true);
$('thread-editor').addEventListener('submit',async e=>{
 e.preventDefault();const title=$('thread-title').value.trim();if(!title)return;
 const buttons=$('thread-editor').querySelectorAll('button');buttons.forEach(b=>b.disabled=true);
 try{
  if(threadMode==='create'){
   state.createKey=state.createKey||'chat-'+crypto.randomUUID();
   await threadAction('conversation.create',{room:state.createKey,title});
   const key=state.createKey;state.createKey=null;state.archived=false;state.search='';
   document.querySelector('.u-chat-search').value='';document.querySelector('.u-chat-filter').textContent='Show archived';
   await selectRoom(key);
  }else{await threadAction('conversation.rename',{title});await load();}
  $('thread-editor').hidden=true;
 }catch(error){status('Conversation not confirmed: '+String(error.message||error),true);}
 finally{buttons.forEach(b=>b.disabled=false);}
});
for(const [id,action,field] of [['thread-pin','conversation.pin','pinned'],['thread-archive','conversation.archive','archived']]){
 $(id).addEventListener('click',async()=>{const b=$(id);b.disabled=true;try{await threadAction(action,{value:!state.roomInfo[field]});await load();}catch(error){status('Could not update conversation: '+String(error.message||error),true);}finally{b.disabled=field==='archived'&&state.room==='owner-main';}});
}
load();
try{
 const live=hatchable.events.connect({authUrl:'/api/brain/events-token'});
 const channel=live.channel('ultron.owner');
 channel.on('task',()=>load());channel.on('council-room',()=>load());channel.on('$reset',()=>load());
}catch{}
})();
