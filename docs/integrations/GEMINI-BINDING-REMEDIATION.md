# Gemini MCP binding remediation

## Observed failure (2026-12-02)

Hatchable v185 advertised `ultron_gemini_message`, and ordinary ChatGPT invoked it, returning `gemini-unavailable`. A non-inference GET of `/v1beta/models` through the same `gemini_message` binding reproduced `gateway internal/api/call 412: API "gemini_message" is not connected.` The owner free-project flag was true, but the API binding was not connected. No model generation was used for diagnosis.

The isolate serialized the missing binding as an ordinary Error without a structured `SetupRequired` code. The handler now recognizes only the observed gateway-specific missing-binding message or the documented structured setup error, returning `gemini-connection-required`. Unrelated failures remain sanitized and no retries or provider fallbacks are added.

## Owner setup and acceptance

1. In Google AI Studio, verify the dedicated project has billing disabled and create or select its Gemini API key. Do not expose the key in chat, GitHub or logs.
2. In Hatchable's Ultron MW Cloud Brain console, clear the free-project verification flag before connecting or rotating the credential. Connect `gemini_message` on the Setup page using the key. Confirm the key belongs to the verified unbilled project before setting `ULTRON_GEMINI_FREE_PROJECT_VERIFIED` to `true` again.
3. Through the configured binding, GET `/v1beta/models/gemini-3.5-flash-lite` and verify `generateContent` support. A successful metadata read does not prove inference or free-tier eligibility.
4. After protected release and verified source parity, execute one explicitly authorized `Reply with GEMINI_OK` canary. Record non-secret evidence only; do not use a fallback or paid tier. Missing configuration or quota must fail closed.

## Primary references

- Hatchable skill `integrations/connect-an-external-api`: https://hatchable.com (project Setup, `api.call`, `SetupRequired` contract).
- Google Gemini API keys: https://ai.google.dev/gemini-api/docs/api-key
- Google Gemini model discovery: https://ai.google.dev/api/models
- Google Gemini pricing and model-specific tier availability: https://ai.google.dev/gemini-api/docs/pricing

This change fixes error classification, not the disconnected credential itself. Production acceptance remains held until the owner connects the binding and a real Gemini response is verified.
