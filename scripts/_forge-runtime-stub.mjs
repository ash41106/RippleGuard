// Minimal stand-in so @forge/* modules can be imported outside the Forge runtime (smoke scripts only).
globalThis.__forge_runtime__ = globalThis.__forge_runtime__ || { tracing: { traceId: 'smoke', spanId: 'smoke' } };
