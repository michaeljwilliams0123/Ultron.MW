// Pure, offline compatibility gate for the existing Hatchable project-native MCP.
// A passing gate NEVER represents a connected ChatGPT or Gemini OAuth session.
const MCP_ENDPOINT = 'https://ultron-mw-cloud.hatchable.site/mcp';
const OAUTH_ISSUER = 'https://hatchable.com/oauth/ultron-mw-cloud';
const GEMINI_REQUIRED_PROTOCOL = '2025-11-25';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const contains = (array, item) => Array.isArray(array) && array.includes(item);
const httpsUrl = value => {
  try { return typeof value === 'string' && new URL(value).protocol === 'https:'; }
  catch { return false; }
};
const issuerOriginUrl = value => httpsUrl(value) && new URL(value).origin === new URL(OAUTH_ISSUER).origin;
const report = (state, blockers = []) => ({state, connected:false, blockers});

export function getDualClientConnectionTargets() {
  return {
    chatgpt: {client:'ChatGPT Plugins', endpoint:MCP_ENDPOINT, authentication:'oauth'},
    gemini: {client:'Gemini Custom Apps', endpoint:MCP_ENDPOINT, authentication:'oauth'},
  };
}

export function assessDualClientMcp({
  protectedResource,
  authServer,
  protocolVersions,
  geminiPreRegisteredClientVerified = false,
  clientOAuthVerified = {},
  toolDiscoveryVerified = false,
} = {}) {
  if (!isRecord(protectedResource)) return report('HOLD_RESOURCE_METADATA', ['Missing protected resource metadata']);
  if (
    protectedResource.resource !== MCP_ENDPOINT ||
    !Array.isArray(protectedResource.authorization_servers) ||
    protectedResource.authorization_servers.length !== 1 ||
    protectedResource.authorization_servers[0] !== OAUTH_ISSUER ||
    !contains(protectedResource.bearer_methods_supported, 'header') ||
    !contains(protectedResource.scopes_supported, 'project:full') ||
    ['access_token', 'refresh_token', 'client_secret', 'private_key'].some(key => Object.hasOwn(protectedResource, key))
  ) return report('HOLD_RESOURCE_METADATA', ['Resource URL, issuer, bearer scope or sensitive metadata invalid']);

  if (!isRecord(authServer)) return report('NEED_OAUTH_METADATA', ['Fetch authorization server discovery from the published issuer']);
  if (
    authServer.issuer !== OAUTH_ISSUER ||
    !issuerOriginUrl(authServer.authorization_endpoint) ||
    !issuerOriginUrl(authServer.token_endpoint) ||
    !contains(authServer.response_types_supported, 'code') ||
    !contains(authServer.code_challenge_methods_supported, 'S256')
  ) return report('HOLD_AUTHORIZATION_SERVER', ['OAuth issuer, endpoints, authorization-code grant or PKCE S256 invalid']);

  if (protocolVersions === undefined) return report('NEED_GEMINI_PROTOCOL_PROOF', ['Authenticated MCP initialize protocol readback is missing']);
  if (!contains(protocolVersions, GEMINI_REQUIRED_PROTOCOL)) return report('HOLD_GEMINI_PROTOCOL', ['Gemini requires verified MCP protocol 2025-11-25 support']);
  if (!httpsUrl(authServer.registration_endpoint) && geminiPreRegisteredClientVerified !== true) return report('NEED_GEMINI_CLIENT_REGISTRATION', ['DCR endpoint absent: configure Gemini pre-registered OAuth client through protected UI']);
  if (clientOAuthVerified?.chatgpt !== true || clientOAuthVerified?.gemini !== true) return report('READY_FOR_INTERACTIVE_OAUTH', ['Each client must independently complete OAuth']);
  if (toolDiscoveryVerified !== true) return report('NEED_AUTHENTICATED_TOOL_DISCOVERY', ['After both OAuth grants, verify authenticated tools/list separately']);

  return report('READY_FOR_ACCEPTANCE_REVIEW');
}
