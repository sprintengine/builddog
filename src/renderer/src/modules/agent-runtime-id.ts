// The id of the always-on core module (agent-runtime-module.ts), on its own so
// that the kernel can gate the live-runtime methods on it without importing
// the module's surfaces.
export const AGENT_RUNTIME_MODULE_ID = 'agent-runtime'
