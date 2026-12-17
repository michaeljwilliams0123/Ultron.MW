import {db,config} from 'hatchable';
import {createAuthenticatedGithubReleaseFetch} from 'lib/github-operator-release-fetch.js';
import {createGithubAppReadCall} from 'lib/github-app-read-broker.js';
import {collectConnectivity} from 'lib/connectivity-view.js';

// Owner-only status. GitHub is sampled through the bounded authenticated read-only broker;
// mutable operational state is read from the durable Hatchable ledger.
export const access='admin';
export const methods=['GET'];
export default async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 try {
  const result=await collectConnectivity({db,fetchGithub:createAuthenticatedGithubReleaseFetch({call:createGithubAppReadCall({config})})});
  return res.json(result);
 }catch{
  return res.status(503).json({schema:'ultron.connectivity.v1',ok:false,
   error:'connection-observation-unavailable'});
 }
}
