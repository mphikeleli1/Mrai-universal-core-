# Mandatory Build Sequence

Stages are completed and verified in order. Do not begin a dependent stage until the current stage passes its exit checks.

1. Repository foundation.
2. User interface and communication (Batch B: WhatsApp ingress, normalization, deduplication, conversations, protected payloads, outbound reliability).
3. Universal AI intelligence gate.
4. Universal Core engine.
5. Rule-book system.
6. Universal capability system.
7. External adapters.
8. Vault, security and evidence.
9. Knowledge and memory.
10. Complete task execution and recovery.
11. First destination.
12. Remaining destinations.
13. Full platform verification.
14. Controlled production launch.

## Stage 1 foundation verification

Run the same checks locally and in the Cloudflare build environment:

```sh
npm ci
npm run check
npm run test:d1
```

`npm run check` runs the complete Node test suite and migration validation. `npm run test:d1` separately verifies the migrations and atomic database guarantees against Wrangler's local D1 runtime. The Wrangler D1 test must use local state only; it must never enable remote bindings or target production.

## Working rules

- No destination-specific engines.
- No shortcuts around the AI gate or Core.
- Batch related work sensibly; avoid speculative features and broad refactors.
- Integrate and test continuously. If a foundation is wrong, stop and repair it before proceeding.
- Never claim a check passed without actual output.
- No production connection, migration, merge, or deployment without explicit authorization.
- A stage is complete only when its written exit requirements are met and evidence is recorded.

## Batch B exit requirements

- `npm test`
- `npm run validate:migrations`
- `npm run test:d1` against Wrangler's isolated local D1 runtime.
- A real provider round trip is separately required before Batch B is called operational.
- The Batch B Core stub is test-only. No production deployment until Batch C replaces it with the universal AI gate.
- No media file may be downloaded or stored until Batch F scanning is available.
