# PR B — Gemma 4 26B model switch

## Scope

- Set both primary and fallback model slots to `@cf/google/gemma-4-26b-a4b-it` in the isolated live-config preparation script.
- Keep prompt v1/v2 and the interpretation output schema unchanged.
- Use the documented Gemma chat-completion response shape (`choices[0].message.content`) while retaining existing Workers AI response compatibility.
- Send JSON Schema using the model's documented `response_format` structure: `{ type: "json_schema", json_schema: { name, schema, strict } }`.
- Use `max_completion_tokens` (documented current parameter) with the existing 400-token cap. No temperature or other sampling parameter is added.
- Keep enforced D1 UsageGate and all approval/execution controls unchanged.

## Cloudflare documentation evidence

Model page: https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/

Cloudflare documents `response_format` as a supported parameter. Its model schema specifies a JSON-schema object with a required `name` and a `schema` field; `strict` is supported.

Response example from Cloudflare's Workers AI REST guide:
```json
{
  "result": {
    "id": "<generated id>",
    "object": "chat.completion",
    "created": 0,
    "model": "@cf/google/gemma-4-26b-a4b-it",
    "choices": [
      {
        "index": 0,
        "message": {
          "role": "assistant",
          "content": "Hello, World ...",
          "refusal": null
        },
        "finish_reason": "stop",
        "logprobs": null
      }
    ]
  },
  "success": true,
  "errors": [],
  "messages": []
}
```

Source: https://developers.cloudflare.com/workers-ai/get-started/rest-api/

The adapter accepts the direct chat-completion result and the existing `response` / `output` / `result` variants. It does not trust the model output: the existing Core schema validator remains authoritative and malformed output remains retryable/fail-closed.

## Cost-bound arithmetic

Cloudflare model pricing: USD 0.10 per million input tokens and USD 0.30 per million output tokens.

Existing limits retained for each role: 21,008 input tokens and 400 output tokens.

- Input: ceil(0.10 / 0.011 × 1,000 × 200) = 1,818,182 micro-ZAR per million tokens.
- Output: ceil(0.30 / 0.011 × 1,000 × 200) = 5,454,546 micro-ZAR per million tokens.
- Per role: ceil((21,008 × 1,818,182 + 400 × 5,454,546) / 1,000,000) = **40,379 micro-ZAR**.
- Previous per-role bound: 128,433 micro-ZAR.

This is bookkeeping based on published list prices and the agreed conversion peg, not a billing guarantee. Append-only SQL is included for separate review; it is not applied by this PR.

Pricing source: https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/

## Explicit non-actions

No deploy, live SQL application, flag change, Cloudflare account change, paid service, or WhatsApp message is performed by this PR.
