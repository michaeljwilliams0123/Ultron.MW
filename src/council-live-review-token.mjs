// Scope the trusted-main Coordinator token to the live review's reads and
// one COMMENT review. GitHub's issue read needs issues:read; a PR review needs
// pull_requests:write. The shared issuer's metadata-only default is insufficient.
import {mintInstallationToken,verifyCouncilActionTarget} from './council-members.mjs';

export const COUNCIL_LIVE_REVIEW_PERMISSIONS=Object.freeze({
 metadata:'read',issues:'read',pull_requests:'write'
});

export async function prepareCouncilLiveReviewToken(credentials,{number,sourceSha},fetchImpl=fetch){
 const token=await mintInstallationToken(credentials,fetchImpl,{permissions:COUNCIL_LIVE_REVIEW_PERMISSIONS});
 await verifyCouncilActionTarget(token,{number,isPr:true,sourceSha},fetchImpl);
 return token;
}
