import {readReleaseProofForWorkflow} from '../src/release-readback';
import {dispatchReleaseAuthorization} from '../src/release-authorization';
import {ReleaseProofWorkflow} from '../src/workflows/release-proof';
const origin='https://ultron-mw-cloud.hatchable.site';
const secret='fixture-only-'+'x'.repeat(40);
const sha='a'.repeat(40);
export default {
 async fetch(req:Request,env:unknown,ctx:ExecutionContext){
  const mode=new URL(req.url).searchParams.get('mode');
  const actions:Record<string,unknown>[]=[];
  try{
   let result:unknown;
   if(mode==='get')result=await readReleaseProofForWorkflow({origin,secret});
   else if(mode==='post')result=await dispatchReleaseAuthorization({origin,secret,sourceSha:sha});
   else {
    const fixtureEnv={HATCHABLE_CORE_ORIGIN:origin,ORIGIN_LOCK_SECRET:secret,GITHUB_REPO:'michaeljwilliams0123/Ultron.MW',RATE_LIMITER:{
     idFromName:()=> 'fixture',get:()=>({fetch:async(_url:string,init:RequestInit)=>{
      const action=JSON.parse(String(init.body));actions.push(action);
      return Response.json({allowed:true,day:'2026-11-28'});
     }})
    }};
    const workflow=new ReleaseProofWorkflow(ctx as never,fixtureEnv as never);
    const event={payload:{mode:mode==='watch'?'watch':'sync',reason:'manual'},instanceId:'fixture'};
    const step={do:async(...args:unknown[])=>await (args.at(-1) as ()=>Promise<unknown>)()};
    result=await workflow.run(event as never,step as never);
   }
   return Response.json({result,actions});
  }catch(e){return Response.json({error:e instanceof Error?e.message:String(e),actions},{status:400});}
 }
};
