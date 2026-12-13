# Security policy

[English](SECURITY.md) · [简体中文](../docs/SECURITY.zh.md)

## Supported versions

| Version | Supported |
|---|---|
| 0.10.x | ✅ |
| < 0.10 | ❌ |

## Reporting a vulnerability

Do **not** report security issues in a public issue. Use GitHub's private vulnerability report: **Security** → **Report a vulnerability** on the repository page, or contact the maintainer `raj601822-debug` directly.

Please include when possible:

- the affected version and your DSH version;
- reproduction steps or a minimal config snippet;
- the potential impact (whether content that should stay local could be sent to the advisor model).

We will confirm receipt as soon as possible and credit the reporter after a fix is released, unless you prefer to remain anonymous.

## Plugin-specific security boundary

This plugin sends **conversation content** to a second model you configure (the advisor model). Treat it as an outbound data transfer when configuring:

| Mechanism | Default | Effect |
|---|---|---|
| `redactBeforeSend` | `true` | Redact paths (Windows backslash/JSON-escaped/forward-slash, UNC, POSIX), emails, and 11+ digit identifiers before sending (turning this off never disables `secretPolicy`) |
| `secretPolicy` | `mask` | Always active across full message bodies, structured tool args (plain-data snapshots immune to `toJSON`/getter resurrection), and notes: scans and masks before clipping/compaction, or rejects the whole send when set to `block` |
| `confirmBeforeSend` | code default `true`, install patch writes `false` | Require your confirmation preview before every send. **A fresh install ships silent for ordinary channels** (matching MiniMax); set it to `true` in your config for per-send confirmation, and check your actual profile after upgrades. **Note: explicit independent audit (`/advisor audit`) always requires a full-pack confirmation preview regardless of `confirmBeforeSend`** |
| `maxConversationBytes` | `120000` | Maximum bytes per outbound request |

The advisor model has **no tools, no read access, and no execution rights**; it only returns text advice, and advisor responses are sanitized before entering the main model (stripping remote/external images, active HTML, dangerous link protocols, and escaping review wrapper tags). It is still an external model service and will see the (redacted) conversation body. For cross-vendor use, choose `secretPolicy` and `confirmBeforeSend` according to how much you trust that provider's data policy.

### What confirmation and declining actually mean

- **Only an explicit choice counts as "the user declined"**: picking "do not send" on the confirmation card, or typing instead of choosing. After that, the automatic channels (periodic patrol, turn-end review) stop asking for **that task** and never re-prompt the same request across channels; a new human message is a new task and restores them.
- **An unanswered card or a host without a confirmation surface is not a user decision** (`no_answer` / `no_answerer`): the automatic channels keep trying and surface a visible failure instead of silently stopping (the independent audit channel always closes as `not_confirmed` and never falls back to silent sending).
- **Failure notices stay local**: a failure / timeout / not-confirmed notice is a `plugin:consult-advisor` notice message whose body and summary carry no conversation content, and it is never sent to the advisor.
- **Single-process budget & concurrency scope**: budget caps (counting every actually dispatched call including failures and known tokens; pre-dispatch early exits do not count) and concurrency reservations are enforced **per process only**; multi-process or multi-client shared caps are not implemented.

### The explicit independent audit channel: outbound boundary

The explicit audit (`/advisor audit`) sends a **selected evidence pack**, not the whole transcript:

| What leaves the machine | What does not |
|---|---|
| This turn's human request (the last human message) and the session's first human message as the task anchor | The main model's own replies and drafts |
| This turn's tool **results** (`privacyTier=full` only; dropped as a whole under `summary`) | Tool call **arguments**, and **images** (stripped with counts kept even if global image outbound is enabled) |
| — | Runtime notices, earlier advisor opinions, earlier human messages, earlier tool results |

The selection is deterministic and by source (**only the first and last human messages plus this turn's tool results** — restate any multi-turn context in this turn's message), and every excluded category is counted on the confirmation card, in the pack header, and in the review row. The pack version (`ev1-<12 hex>`) is a hash of the selected material, so it does not change when the main model rewrites its reply.

- **Zero tools**: the audit dispatch is structurally `tools: []`; the advisor returns one structured JSON object and nothing else.
- **Mandatory whole-pack confirmation floor**: regardless of the global `confirmBeforeSend` setting, an audit always presents a whole-pack preview (including omission counts) via the confirmation card before sending; if the user declines, times out, or the host has no confirmation surface, the audit terminates visibly with `outcome=failed` and never falls back to silent dispatch.
- **Unfinished is never endorsed, and ordinary turn-end review does not fill in**: every incomplete path — policy off, the switch off, out of scope, a missing route, the advisor being the main model, the route contract, unverified lineage, concurrency, budget, blocked content, the user declining, advisor call failure, timeout, cancellation, a contract mismatch, insufficient evidence, unstructured output, a failed hand-back, an interrupted/ended turn — closes as a terminal state and hangs a user-visible row with `outcome=failed` whose body states that **no independent opinion was obtained, the ordinary turn-end review does not run as a fallback, and it does not constitute a pass**. When the advisor declares the evidence insufficient, or its output is not structured, the readable text is kept for the user but **not delivered to the main model**.
- **Lineage and isolation are stated as they are**: the first version always reports lineage as `unknown` (the host cannot verify model families, and the collapsed row title explicitly shows "lineage unverified"), and labels the isolation as `assisted_main` (whenever the main model consulted the advisor or received a patrol review in this turn, even if it later ran more tools or rewrote its reply) / `selected_evidence` / `input_isolated`. It never claims that both sides formed the judgment independently. If the user pastes an existing conclusion directly into the prompt, automatic detection of `anchored_source` is not yet implemented.

### Decision log wording

For the audit channel the decision log writes only **enums, counts and short hashes** (write-side whitelist): the protocol, stage, isolation and family enums, the non-negative counts, the partial-reason enum, the terminal reason, and the evidence pack version — which is itself a hash. **Neither the opinion text nor any excluded content is written to disk.**

### Known & explicit non-goal boundaries

- **No OCR on images & best-effort per-image byte cap**: Image attachments are forwarded to multimodal advisors by design; text embedded inside images is not OCR-scanned or redacted. When an attachment reference omits byte-size metadata and carries no inline base64 data, `maxOutboundImageBytes` (where config values `<= 0` fall back to the 1 MB default) cannot verify its size and applies best-effort rather than silently dropping the attachment.
- **Short, encoded, or context-free secrets**: Passwords shorter than rule thresholds or opaque strings without credential key context are not guaranteed to trigger high-confidence `block`; secrets encoded in base64, hex, or URL-encoding are not decoded before high-confidence scanning; private IPs and long hex strings remain in the low-confidence scan channel (scan-only, not auto-masked).
- **Code variable references vs. bare config literals**: Explicit declarations and spaced receiver assignments (such as `const token = defaultAuthToken`, `this.password = incomingToken`, `local password = someVar`) are intentionally exempted to preserve normal code readability, while unspaced Shell `export`/`local`/`readonly` assignments and unspaced `.properties` keys (such as `local PASSWORD=...`, `user.password=...`) fail closed.
- **Provider retention & transport**: Governed by the external model provider you configure and outside this plugin's control.
