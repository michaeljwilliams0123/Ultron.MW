import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const SANDBOX_TARGET = Object.freeze({
  owner: 'michaeljwilliams0123',
  name: 'Ultron.MW-Admin-Sandbox',
  id: 1475989901,
});

export function readConfiguration(env = process.env) {
  const appId = env.ADMIN_OPERATOR_APP_ID ?? env.ULTRON_ADMIN_OPERATOR_APP_ID;
  const installationId = env.ADMIN_OPERATOR_INSTALLATION_ID ?? env.ULTRON_ADMIN_OPERATOR_INSTALLATION_ID;
  const privateKey = env.ULTRON_ADMIN_OPERATOR_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!/^[1-9][0-9]*$/.test(appId ?? '') || !/^[1-9][0-9]*$/.test(installationId ?? '') || !privateKey) {
    throw new Error('Missing or invalid Admin Operator App configuration.');
  }
  return { appId, installationId, privateKey };
}

export function generateAppJwt(appId, privateKey, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: appId })).toString('base64url');
  const unsignedToken = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedToken);
  signer.end();
  return `${unsignedToken}.${signer.sign(privateKey, 'base64url')}`;
}

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`GitHub API request failed (${response.status}).`);
  return response.json();
}

function checkedExpiry(tokenData) {
  // Require GitHub's UTC timestamp format, not Date.parse's permissive
  // acceptance of incomplete dates or normalized impossible calendar dates.
  const rawExpiry = tokenData.expires_at;
  const expiresAt = typeof rawExpiry === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(rawExpiry)
    ? Date.parse(rawExpiry) : NaN;
  if (!Number.isFinite(expiresAt) ||
      new Date(expiresAt).toISOString() !== (rawExpiry.length === 20 ? rawExpiry.slice(0, -1) + '.000Z' : rawExpiry) ||
      expiresAt <= Date.now()) {
    throw new Error('GitHub returned an invalid or expired installation-token expiry.');
  }
  return expiresAt;
}

export async function verifyAdminOperatorSandbox(configuration) {
  const jwt = generateAppJwt(configuration.appId, configuration.privateKey);
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${jwt}`,
    'User-Agent': 'ultron-admin-operator-verifier',
  };
  const tokenData = await request(
    `https://api.github.com/app/installations/${configuration.installationId}/access_tokens`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        repositories: [SANDBOX_TARGET.name],
        permissions: { contents: 'read', administration: 'read' },
      }),
    },
  );
  if (!tokenData.token) {
    throw new Error('GitHub returned an invalid installation-token response.');
  }
  const expiresAt = checkedExpiry(tokenData);
  if (
    !Array.isArray(tokenData.repositories) ||
    tokenData.repositories.length !== 1 ||
    tokenData.repositories[0]?.id !== SANDBOX_TARGET.id
  ) {
    throw new Error('Scoped token repository binding mismatch.');
  }
  const permissions = tokenData.permissions;
  if (
    !permissions ||
    permissions.contents !== 'read' ||
    permissions.administration !== 'read' ||
    Object.entries(permissions).some(
      ([name, access]) => access !== 'read' || !['contents', 'administration', 'metadata'].includes(name),
    )
  ) {
    throw new Error('Scoped token permissions differ from the read-only sandbox request.');
  }
  const repository = await request(
    `https://api.github.com/repos/${SANDBOX_TARGET.owner}/${SANDBOX_TARGET.name}`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${tokenData.token}`,
        'User-Agent': 'ultron-admin-operator-verifier',
      },
    },
  );
  if (repository.id !== SANDBOX_TARGET.id || repository.full_name !== `${SANDBOX_TARGET.owner}/${SANDBOX_TARGET.name}`) {
    throw new Error('Readback did not resolve to the canonical Admin Sandbox repository.');
  }
  if (expiresAt <= Date.now()) {
    throw new Error('GitHub installation token expired before verification completed.');
  }
  return {
    repository: repository.full_name,
    repositoryId: repository.id,
    expiresAt: tokenData.expires_at,
    permissions: tokenData.permissions ?? {},
  };
}

/**
 * Explicit write-permission readiness probe. No repository mutation.
 * Scope a temporary credential to one repository ID, observe the intended
 * setting, then revoke the credential. Never return the token or raw errors.
 */
export async function verifyAdminSandboxWritePermission(configuration, {fetchImpl=globalThis.fetch}={}) {
  const jwt = generateAppJwt(configuration.appId, configuration.privateKey);
  const send = async (url, method, token, body) => {
    try {
      return await fetchImpl(url, {
        method, redirect:'error', signal:AbortSignal.timeout(15000),
        headers:{Accept:'application/vnd.github+json',Authorization:`Bearer ${token}`,
          'User-Agent':'ultron-admin-operator-verifier','Content-Type':'application/json'},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),
      });
    } catch {
      throw new Error('Admin write-permission probe transport failed.');
    }
  };
  const response = await send(
    `https://api.github.com/app/installations/${configuration.installationId}/access_tokens`,
    'POST',jwt,{repository_ids:[SANDBOX_TARGET.id],permissions:{administration:'write'}});
  if(!response?.ok)throw new Error('Admin write-permission token request failed.');
  let grant;
  try { grant=await response.json(); } catch { throw new Error('Admin token response unreadable.'); }
  if(typeof grant?.token!=='string'||!grant.token)throw new Error('Admin token missing.');
  let evidence;
  try {
    const expiry=checkedExpiry(grant);
    if(!Array.isArray(grant.repositories)||grant.repositories.length!==1||grant.repositories[0]?.id!==SANDBOX_TARGET.id)
      throw new Error('Admin write-permission repository scope mismatch.');
    const permissions=grant.permissions;
    if(permissions?.administration!=='write'||permissions.metadata!=='read'||Object.keys(permissions).length!==2)
      throw new Error('Admin write-permission scope mismatch.');
    const repositoryName=`${SANDBOX_TARGET.owner}/${SANDBOX_TARGET.name}`;
    const readback=await send(`https://api.github.com/repos/${repositoryName}`,'GET',grant.token);
    if(!readback?.ok)throw new Error('Admin Sandbox readback failed.');
    let repo;
    try{repo=await readback.json();}catch{throw new Error('Admin Sandbox readback unreadable.');}
    if(repo?.id!==SANDBOX_TARGET.id||repo.full_name!==repositoryName||typeof repo.delete_branch_on_merge!=='boolean')
      throw new Error('Admin Sandbox repository or setting readback mismatch.');
    if(expiry<=Date.now())throw new Error('Admin write-permission token expired before readback.');
    evidence={schema:'ultron.admin.sandbox-write-permission.v1',repository:repositoryName,
      repositoryId:SANDBOX_TARGET.id,installationId:configuration.installationId,
      observedAt:new Date().toISOString(),expiresAt:grant.expires_at,
      permissions:{administration:'write',metadata:'read'},
      observedSetting:repo.delete_branch_on_merge,repositoryMutationPerformed:false,
      productionAccepted:false};
  } finally {
    const revocation=await send('https://api.github.com/installation/token','DELETE',grant.token);
    if(!revocation?.ok||revocation.status!==204)
      throw new Error('Admin write-permission token revocation failed.');
  }
  return {...evidence,tokenRevoked:true};
}

export async function main() {
  try {
    const args=process.argv.slice(2);
    if(args.length===1&&args[0]==='--write-permission'){
      console.log(JSON.stringify(await verifyAdminSandboxWritePermission(readConfiguration())));
    }else if(args.length===0){
      console.log(JSON.stringify({ verified: true, ...(await verifyAdminOperatorSandbox(readConfiguration())) }));
    }else throw new Error('Unknown Admin Operator verification option.');
  } catch (error) {
    console.error(`Admin Operator verification failed: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
