import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {prepareCouncilLiveReviewToken} from '../src/council-live-review-token.mjs';

const SOURCE='a'.repeat(40);

test('live review token can read its exact PR target and has review-write scope',async()=>{
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,
  privateKeyEncoding:{type:'pkcs8',format:'pem'},
  publicKeyEncoding:{type:'spki',format:'pem'}});
 let granted=null;
 const fetchImpl=async(url,init={})=>{
  if(url.endsWith('/installation'))
   return{ok:true,status:200,json:async()=>({id:123,app_id:5633654})};
  if(url.endsWith('/access_tokens')){
   granted=JSON.parse(init.body).permissions;
   return{ok:true,status:201,json:async()=>({token:'scoped-token',
    repositories:[{full_name:'michaeljwilliams0123/Ultron.MW'}],permissions:granted})};
  }
  if(url.endsWith('/issues/816')){
   if(!['read','write'].includes(granted?.issues))return{ok:false,status:403};
   return{ok:true,status:200,json:async()=>({state:'open',pull_request:{}})};
  }
  if(url.endsWith('/pulls/816')){
   if(!['read','write'].includes(granted?.pull_requests))return{ok:false,status:403};
   return{ok:true,status:200,json:async()=>({head:{sha:SOURCE}})};
  }
  throw Error('Unexpected GitHub request: '+url);
 };
 const token=await prepareCouncilLiveReviewToken({appId:'5633654',privateKey},
  {number:816,sourceSha:SOURCE},fetchImpl);
 assert.equal(token,'scoped-token');
 assert.deepEqual(granted,{metadata:'read',issues:'read',pull_requests:'write'});
});
