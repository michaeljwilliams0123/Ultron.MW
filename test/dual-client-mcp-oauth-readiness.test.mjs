import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDualClientMcp, getDualClientConnectionTargets } from '../src/integrations/dual-client-mcp-oauth-readiness.mjs';

const resource = 'https://ultron-mw-cloud.hatchable.site/mcp';
const issuer = 'https://hatchable.com/oauth/ultron-mw-cloud';
const protectedResource = {
  resource,
  authorization_servers: [issuer],
  bearer_methods_supported: ['header'],
  scopes_supported: ['project:full'],
};
const authServer = {
  issuer,
  authorization_endpoint: issuer + '/authorize',
  token_endpoint: issuer + '/token',
  registration_endpoint: issuer + '/register',
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
};
const oauth = {chatgpt:true, gemini:true};
const discovery = {chatgpt:true, gemini:true};
const base = { protectedResource, authServer, geminiNegotiatedProtocol: '2025-11-25', toolDiscoveryVerified: discovery };

test('connection targets share the same project resource but independent OAuth client flows', () => {
  const targets = getDualClientConnectionTargets();
  assert.equal(targets.chatgpt.endpoint, resource);
  assert.equal(targets.gemini.endpoint, resource);
  assert.equal(targets.chatgpt.authentication, 'oauth');
  assert.equal(targets.gemini.authentication, 'oauth');
  assert.notEqual(targets.chatgpt.client, targets.gemini.client);
  assert.equal(JSON.stringify(targets).includes('client_secret'), false);
  assert.equal(JSON.stringify(targets).includes('access_token'), false);
});

test('valid evidence is only ready for separate interactive authorization, never connected', () => {
  const result = assessDualClientMcp(base);
  assert.equal(result.state, 'READY_FOR_INTERACTIVE_OAUTH');
  assert.equal(result.connected, false);
  assert.match(result.blockers.join(' '), /independently complete OAuth/);
});

test('OAuth resource issuer and token audience boundaries fail closed', () => {
  const wrong = {...protectedResource, resource: 'https://other.example/mcp'};
  assert.equal(assessDualClientMcp({...base, protectedResource: wrong}).state, 'HOLD_RESOURCE_METADATA');
  const wrongIssuer = {...authServer, issuer: 'https://other.example'};
  assert.equal(assessDualClientMcp({...base, authServer: wrongIssuer}).state, 'HOLD_AUTHORIZATION_SERVER');
});

test('OAuth discovery must prove PKCE S256, authorization code and issuer metadata', () => {
  const result = assessDualClientMcp({...base, authServer: {...authServer, code_challenge_methods_supported: ['plain']}});
  assert.equal(result.state, 'HOLD_AUTHORIZATION_SERVER');
  assert.match(result.blockers.join(' '), /PKCE/);
});

test('missing issuer discovery and unknown protocol cannot be marked ready', () => {
  assert.equal(assessDualClientMcp({...base, authServer: undefined}).state, 'NEED_OAUTH_METADATA');
  assert.equal(assessDualClientMcp({...base, geminiNegotiatedProtocol: undefined, clientOAuthVerified: oauth}).state, 'NEED_GEMINI_PROTOCOL_PROOF');
  assert.equal(assessDualClientMcp({...base, geminiNegotiatedProtocol: '2025-03-26', clientOAuthVerified: oauth}).state, 'HOLD_GEMINI_PROTOCOL');
});

test('missing DCR requires pre-registered Gemini OAuth client, not inferred support', () => {
  const result = assessDualClientMcp({...base, authServer: {...authServer, registration_endpoint: undefined}});
  assert.equal(result.state, 'NEED_GEMINI_CLIENT_REGISTRATION');
});

test('tool discovery is required and private credentials must never enter diagnostics', () => {
  assert.equal(assessDualClientMcp({...base, clientOAuthVerified:{chatgpt:true,gemini:true}, toolDiscoveryVerified: false}).state, 'NEED_AUTHENTICATED_TOOL_DISCOVERY');
  const poisoned = {...protectedResource, client_secret: 'fake-secret'};
  assert.equal(assessDualClientMcp({...base, protectedResource: poisoned}).state, 'HOLD_RESOURCE_METADATA');
  assert.equal(JSON.stringify(assessDualClientMcp({...base, protectedResource: poisoned})).includes('fake-secret'), false);
});

test('rejects an added untrusted OAuth issuer rather than accepting any matching issuer', () => {
  const modified = {...protectedResource, authorization_servers: [issuer, 'https://evil.example/oauth']};
  assert.equal(assessDualClientMcp({...base, protectedResource: modified}).state, 'HOLD_RESOURCE_METADATA');
});

test('rejects OAuth endpoints redirected to a different origin', () => {
  const modified = {...authServer, token_endpoint: 'https://evil.example/token'};
  assert.equal(assessDualClientMcp({...base, authServer: modified}).state, 'HOLD_AUTHORIZATION_SERVER');
});

test('OAuth connection occurs before post-consent tool discovery and acceptance review', () => {
  assert.equal(assessDualClientMcp({...base, clientOAuthVerified:{chatgpt:true,gemini:false}}).state,'READY_FOR_INTERACTIVE_OAUTH');
  const observed = assessDualClientMcp({...base, clientOAuthVerified:{chatgpt:true,gemini:true}, toolDiscoveryVerified:discovery});
  assert.equal(observed.state,'READY_FOR_ACCEPTANCE_REVIEW');
  assert.equal(observed.connected,false);
});

test('Gemini explicitly pre-registered OAuth client can replace unsupported DCR', () => {
  const result = assessDualClientMcp({
    ...base,
    authServer: {...authServer, registration_endpoint: undefined},
    geminiPreRegisteredClientVerified: true,
    clientOAuthVerified: {chatgpt:true,gemini:true},
  });
  assert.equal(result.state,'READY_FOR_ACCEPTANCE_REVIEW');
  assert.equal(result.connected,false);
});


test('interactive OAuth can start before authenticated Gemini initialization', () => {
  const result = assessDualClientMcp({protectedResource, authServer});
  assert.equal(result.state, 'READY_FOR_INTERACTIVE_OAUTH');
});

test('authenticated discovery requires separate observations for both clients', () => {
  for (const observation of [true, {chatgpt:true}, {gemini:true}]) {
    const result = assessDualClientMcp({...base, clientOAuthVerified:oauth, toolDiscoveryVerified:observation});
    assert.equal(result.state, 'NEED_AUTHENTICATED_TOOL_DISCOVERY');
  }
});

test('rejects an HTTPS registration endpoint outside the project issuer', () => {
  const modified = {...authServer, registration_endpoint: 'https://other.example/register'};
  assert.equal(assessDualClientMcp({...base, authServer:modified}).state, 'HOLD_AUTHORIZATION_SERVER');
});

test('rejects metadata that advertises code responses but omits the code grant', () => {
  const modified = {...authServer, grant_types_supported:['refresh_token']};
  assert.equal(assessDualClientMcp({...base, authServer:modified}).state, 'HOLD_AUTHORIZATION_SERVER');
});
