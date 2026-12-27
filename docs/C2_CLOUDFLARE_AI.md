# C2 — Cloudflare Workers AI interpreter adapter

## Scope and safety

C2 connects the existing InterpreterPort to Cloudflare Workers AI through the Worker's `env.AI.run()` binding. It does not add an SDK, another provider, a capability pack, a migration, or a second execution engine. The model proposes a schema-bound interpretation only; the Core validator and capability registry remain authoritative.

The adapter requires `USAGE_ENFORCEMENT=enforce`, a real D1 UsageGate, and the exact held reservation created for the interpretation job. The runner reserves the combined worst-case cost for all three attempt roles before it invokes the adapter. No reservation means no provider call. Missing/invalid model configuration and missing AI binding fail closed.

The development/test runtime continues to use the fake interpreter when no real model variables are configured. In preview/production, the real adapter is selected and missing configuration fails closed; it does not silently fall back to a fake model.

## Runtime configuration

Set these as Worker variables only when separately approved:

- `AI_PRIMARY_MODEL=@cf/meta/llama-3.3-70b-instruct-fp8-fast`
- `AI_FALLBACK_MODEL=@cf/meta/llama-3.3-70b-instruct-fp8-fast`

The same model is intentionally used for both slots. The fallback slot provides another attempt for transient request failures; it does not protect against model withdrawal or a model-wide outage. The runner records the model ID actually selected for every attempt. No model ID is hard-coded in executable adapter code.

The Wrangler `AI` binding is declared in `wrangler.jsonc`. This change does not deploy the Worker or set Worker variables.

## Cloudflare facts checked 2026-12-27

- Cloudflare's Workers AI JSON Mode documentation describes `response_format.type = "json_schema"` and a JSON Schema object. Cloudflare also cautions that generated output still requires application-side validation. The Core's existing closed validator remains mandatory.
- Cloudflare's Workers AI binding documentation confirms that the binding is declared as `"ai": { "binding": "AI" }` and is called as `env.AI.run(model, inputs)`.
- The model catalogue lists the selected Llama 3.3 70B FP8 Fast model and its published neuron rates: 26,668 input Neurons per million tokens and 204,805 output Neurons per million tokens.
- The standard synchronous `env.AI.run()` binding reference does not document token-usage metadata on its ordinary inference result. The separate Batch API documentation does show a `usage` object, but that is not evidence that ordinary synchronous calls expose the same metadata. C2 therefore does not depend on returned token counts; UsageGate's conservative reservations remain authoritative.

References:
- https://developers.cloudflare.com/workers-ai/features/json-mode/
- https://developers.cloudflare.com/workers-ai/configuration/bindings/
- https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/
- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://developers.cloudflare.com/workers-ai/features/batch-api/workers-binding/

## Neuron capacity estimate

The D1 UsageGate reserves the configured worst-case bound for all three roles before any provider call. At the published model rates and the existing bound of 21,008 input tokens plus 400 output tokens, one attempt is approximately:

- Input: 21,008 × 26,668 / 1,000,000 ≈ 560 Neurons.
- Output: 400 × 204,805 / 1,000,000 ≈ 82 Neurons.
- One attempt: approximately 642 Neurons.
- Three reserved attempt roles: approximately 1,927 Neurons held while a job is in flight.

Cloudflare's Free allowance is 10,000 Neurons per day. At roughly 642 Neurons actually consumed for a one-attempt completed message, the theoretical ceiling is about 15 such messages per day. If every message uses all three attempts, the theoretical ceiling is about 5 messages per day. Actual consumption depends on prompt/output token counts and retries. This is a conservative capacity estimate, not a throughput guarantee. Do not weaken the reservation or UsageGate to increase volume.

The approved D1 configuration publisher must convert platform Neuron limits and reviewed model prices into integer micro-ZAR, publish append-only configuration rows, and write matching `config_audit` hashes in the same reviewed transaction. C2 only documents this requirement; it does not insert, update, or apply any usage configuration rows. The SQL examples remain placeholders and must not be executed.

## Explicit exclusions

No migrations; no changes to migrations 0001–0005; no usage configuration changes; no secrets; no deployment; no remote D1; no webhook changes; no live WhatsApp testing; no voice implementation; no new model provider.
