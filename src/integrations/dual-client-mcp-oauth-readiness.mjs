// Pure, offline compatibility gate for the existing Hatchable project-native MCP.
// A passing gate NEVER represents a connected ChatGPT or Gemini OAuth session.
const MCP_ENDPOINT = 'https://ultron-mw-cloud.hatchable.site/mcp';
const OAUTH_ISSUER = 'https://hatchable.com/oauth/ultron-mw-cloud';
const GEMINI_REQUIRED_PROTOCOL = '2025-11-25';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const contains = (array, item) => Array.isArray(array) && array.includes(item);
const issuerOrigin = new URL(OAUTH_ISSUER).origin;
const issuerOriginUrl = value => {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.origin === issuerOrigin && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
};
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
  geminiNegotiatedProtocol,
  geminiPreRegisteredClientVerified = false,
  clientOAuthVerified = {},
  toolDiscoveryVerified = {},
} = {}) {
  if (!isRecord(protectedResource)) return report('HOLD_RESOURCE_METADATA', ['Missing protected resource metadata']);
  if (
    protectedResource.resource !== MCP_ENDPOINT ||
    !Array.isArray(protectedResource.authorization_servers) ||
    protectedResource.authorization_servers.length !== 1 ||
    protectedResource.authorization_servers[0] !== OAUTH_ISSUER ||
    !contains(protectedResource.bearer_methods_supported, 'header') ||
    !contains(protectedResource.scopes_supported, 'project:full') ||
    Object.hasOwn(protectedResource, 'access_token') ||
    Object.hasOwn(protectedResource, 'refresh_token') ||
    Object.hasOwn(protectedResource, 'client_secret') ||
    Object.hasOwn(protectedResource, 'private_key')
  ) return report('HOLD_RESOURCE_METADATA', ['Resource URL, issuer, bearer scope or sensitive metadata invalid']);

  if (!isRecord(authServer)) return report('NEED_OAUTH_METADATA', ['Fetch authorization server discovery from the published issuer']);
  if (
    authServer.issuer !== OAUTH_ISSUER ||
    !issuerOriginUrl(authServer.authorization_endpoint) ||
    !issuerOriginUrl(authServer.token_endpoint) ||
    (authServer.registration_endpoint !== undefined && !issuerOriginUrl(authServer.registration_endpoint)) ||
    !contains(authServer.response_types_supported, 'code') ||
    !contains(authServer.grant_types_supported, 'authorization_code') ||
    !contains(authServer.code_challenge_methods_supported, 'S256')
  ) return report('HOLD_AUTHORIZATION_SERVER', ['OAuth issuer, endpoints, authorization-code grant or PKCE S256 invalid']);

  if (!authServer.registration_endpoint && geminiPreRegisteredClientVerified !== true) {
    return report('NEED_GEMINI_CLIENT_REGISTRATION', ['DCR endpoint absent: configure Gemini pre-registered OAuth client through protected UI']);
  }
  if (clientOAuthVerified?.chatgpt !== true || clientOAuthVerified?.gemini !== true) {
    return report('READY_FOR_INTERACTIVE_OAUTH', ['Each client must independently complete OAuth']);
  }
  if (geminiNegotiatedProtocol === undefined) {
    return report('NEED_GEMINI_PROTOCOL_PROOF', ['Authenticated Gemini MCP initialize protocol readback is missing']);
  }
  if (geminiNegotiatedProtocol !== GEMINI_REQUIRED_PROTOCOL) {
    return report('HOLD_GEMINI_PROTOCOL', ['Gemini requires verified MCP protocol 2025-11-25 support']);
  }
  if (toolDiscoveryVerified?.chatgpt !== true || toolDiscoveryVerified?.gemini !== true) {
    return report('NEED_AUTHENTICATED_TOOL_DISCOVERY', ['After both OAuth grants, verify authenticated tools/list separately']);
  }

  return report('READY_FOR_ACCEPTANCE_REVIEW');
}
