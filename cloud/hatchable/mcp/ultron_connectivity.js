import {collectConnectivity} from 'lib/connectivity-view.js';
import {config} from 'hatchable';
import {createGithubAppReadCall} from 'lib/github-app-read-broker.js';
import {createAuthenticatedGithubReleaseFetch} from 'lib/github-operator-release-fetch.js';
export const access='admin';
export default {
 name:'ultron_connectivity',
 description:'Inspect the live Hatchable/PostgreSQL task state, exact GitHub main SHA, current-main CI and recent PRs. Read-only and bounded; missing external observations remain unavailable rather than inferred green.',
 inputSchema:{type:'object',properties:{}},
 async handler(_args,ctx){
  const call=createGithubAppReadCall({config});
  return collectConnectivity({db:ctx.db,fetchGithub:createAuthenticatedGithubReleaseFetch({call})});
 }
};
