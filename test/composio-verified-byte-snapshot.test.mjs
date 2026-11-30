import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {verifyComposioWake} from '../cloud/hatchable/lib/signed-event-inbox.js';
test('verified Composio byte snapshot cannot be replaced during asynchronous authentication', async()=>{
 const subtle=webcrypto.subtle, enc=new TextEncoder();
 const secret='fixture-composio-signing-secret-not-production';
 const delivery='msg_fixture_123456', timestamp='1795968000';
 const binding={triggerId:'ti_fixture',slug:'GITHUB_COMMIT_EVENT',accountId:'ca_fixture',authConfigId:'ac_fixture',userId:'user-fixture'};
 const metadata={trigger_id:binding.triggerId,trigger_slug:binding.slug,connected_account_id:binding.accountId,auth_config_id:binding.authConfigId,user_id:binding.userId};
 const original=JSON.stringify({id:delivery,type:'composio.trigger.message',metadata,data:{value:'original'}});
 const changed=JSON.stringify({id:delivery,type:'composio.trigger.message',metadata,data:{value:'modified'}});
 const raw=enc.encode(original);
 const key=await subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signature='v1,'+Buffer.from(await subtle.sign('HMAC',key,enc.encode(delivery+'.'+timestamp+'.'+original))).toString('base64');
 const expected=Buffer.from(await subtle.digest('SHA-256',enc.encode(original))).toString('hex');
 const cryptoBoundary={
   async importKey(...args){raw.set(enc.encode(changed));return subtle.importKey(...args)},
   verify:subtle.verify.bind(subtle),digest:subtle.digest.bind(subtle)
 };
 const event=await verifyComposioWake({raw,delivery,timestamp,signature,secret,bindingsJson:JSON.stringify([binding]),now:Number(timestamp)*1000,subtle:cryptoBoundary});
 assert.equal(event.payloadSha256,expected);
});
