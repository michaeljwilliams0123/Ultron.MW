import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const REPO='michaeljwilliams0123/Ultron.MW', ID=1424939667;
const ACTORS=new Map([[308995719,'michaeljwilliams0123'],[354634860,'michaeljwilliams0123ultron']]);
const SHA=/^[a-f0-9]{40}$/;
const canonical=r=>r?.id===ID&&r.full_name===REPO;
const positive=n=>Number.isSafeInteger(n)&&n>0;
function target(e){
 const c=e?.comment,s=e?.sender,n=e?.issue?.number;
 if(e?.action!=='created'||!canonical(e.repository)||e.repository.private!==false||
   e.issue?.state!=='open'||!e.issue.pull_request||!positive(n)||!positive(c?.id)||
   !ACTORS.has(s?.id)||ACTORS.get(s.id)!==s.login||c.user?.id!==s.id||c.user.login!==s.login||
   typeof c.body!=='string'||c.body.length>20000)return null;
 const lines=c.body.split(/\r?\n/);
 const field=k=>{const xs=lines.filter(x=>x.startsWith(k));return xs.length===1?xs[0].slice(k.length):null};
 if(!/^HANDOFF -> (Gemini|ChatGPT)$/.test(lines[0])||
   !['READY_FOR_REVIEW','CHANGES_REQUESTED','INTEGRATION_READY'].includes(field('STATE: '))||field('TASK: ')!=='#'+n)return null;
 const head=field('HEAD: '),base=field('BASE: ');
 if(!SHA.test(head||'')||!SHA.test(base||''))return null;
 return {n,id:c.id,head,base};
}
export async function wakeHandoff({event,githubToken,secret,now=Date.now,fetchImpl=fetch}={}){
 const t=target(event);if(!t)return {status:'ignored'};
 if(typeof githubToken!=='string'||!githubToken||typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('binding-unavailable');
 const r=await fetchImpl(`https://api.github.com/repos/${REPO}/pulls/${t.n}`,{headers:{Authorization:`Bearer ${githubToken}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('pr-readback-unverified');
 const p=await r.json();
 if(p.number!==t.n||p.state!=='open'||p.base?.ref!=='main'||!canonical(p.head?.repo)||!canonical(p.base.repo)||p.head.sha!==t.head||p.base.sha!==t.base)return {status:'stale-or-out-of-scope'};
 const raw=JSON.stringify({schema:'ultron.signed-event.v1',source:'github-bridge',deliveryId:`handoff-${t.n}-${t.id}-${t.head}-${t.base}`,objective:'repo.prs'});
 const timestamp=String(Math.floor(now()/1000));
 const signature='sha256='+createHmac('sha256',secret).update(timestamp+'.'+raw).digest('hex');
 const response=await fetchImpl('https://ultron-mw-cloud.hatchable.site/api/brain/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({raw,timestamp,signature}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(![200,202].includes(response.status))throw Error('admission-unverified');
 const result=await response.json();
 const expected=response.status===202?'admitted-not-executed':'duplicate-delivery';
 if(result?.schema!=='ultron.signed-event-admission.v1'||result.ok!==true||result.status!==expected)throw Error('admission-unverified');
 if(typeof result.immediateScheduled!=='boolean')throw Error('admission-unverified');
 if(response.status===200){
  if(result.immediateScheduled||Object.hasOwn(result,'taskId'))throw Error('admission-unverified');
  return {status:expected,immediateScheduled:false};
 }
 const id=result.taskId;
 if(!(positive(id)||(typeof id==='string'&&/^[1-9][0-9]{0,18}$/.test(id))))throw Error('admission-unverified');
 return {status:expected,taskId:String(id),immediateScheduled:result.immediateScheduled};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
  const result=await wakeHandoff({event,githubToken:process.env.GITHUB_TOKEN,secret:process.env.ULTRON_EVENT_BRIDGE_HMAC_KEY});
  console.log(JSON.stringify(result));
 }catch{console.error('handoff-wakeup-unverified');process.exitCode=1;}
}
