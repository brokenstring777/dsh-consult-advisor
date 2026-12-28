# dsh-consult-advisor

> Language policy (D3): **Chinese documentation is authoritative.** This English README is a short overview; see [中文 README](README.zh.md) and [中文设计说明](docs/DESIGN.zh.md) for complete behavior and configuration details.

`dsh-consult-advisor` is a DeepSeek Harness plugin that pairs your main model with a second, independent advisor model. The main model does the work; the advisor is read-only, has no tools, never executes actions, and only returns written advice.

## What it is for

- **Consultation (`consult_advisor` tool)**: checkpoint review, hard-problem consultation and cross-model review.
- **Explicit independent audit (`/advisor audit`)**: user-marked blind review with a mandatory full-pack confirmation and disposition receipts.
- **Domain checklists**: `/advisor audit [general|security|architecture|release]` injects five-item checklists into the `stage` tail slot only (never the system prompt prefix), with a `checklist_incomplete` guard for omitted required items.
- **One-shot temporary advisor route**: `/advisor ask <provider>/<model> [--effort <level>] <focus>` is read-only, with zero session/global state mutation and no tool calls.
- **Optional read-only `[NEED_EVIDENCE]` follow-up requests**: up to 3 structured requests (`target` / `why` / `check`), zero tools and no auto-continuation.
- **Optional per-chat automation**: manual `breakthrough` (default when enabled in a chat), `minimax`, or `proactive`, plus a per-chat `finalReview` switch (default off). `fallbackRoute` has been removed.

## Quick use

1. Install the plugin in DSH Desktop or DSH Go.
2. In the chat where you want advice, open the composer's 顾问 capsule (icon + status dot; opens a single page with this chat's on/off switch, model, strategy, reasoning effort, and `finalReview` toggle; default strategy is manual-consult `breakthrough`) and choose an advisor model different from the main model. Choosing a model only saves this chat's configuration; it does not turn the advisor on. The same route as the main model is skipped and shows an immediate warning. New chats start off with no model and inherit nothing (they pre-fill your last selection for manual enablement).
3. **Every chat decides for itself.** A new chat starts off (`enabled=false`); nothing is inherited automatically from global settings or another chat's enabled state. The input capsule is a single page (this chat's switch, model, strategy, reasoning effort, `finalReview` default off); there is no global tab, global write entry, inherit button, or jump-to-settings button. The Settings → 顾问 section is slimmed down to four global advanced entries: `confirmBeforeSend`, `redactBeforeSend`, `privacyTier`, and `decisionLogEnabled`. The global `enabled` hard brake is removed: it neither blocks nor pre-clears a chat. Old overlays with `enabled=true` migrate fail-closed and require the user to re-enable that chat once.
4. Bare `/advisor` only reports this chat's status. `/advisor on|off` only toggles this chat (`on` requires a model already chosen here) and never writes global `enabled`; other chats are unaffected. `/advisor status` shows effective values and their source. `finalReview` is controlled per chat (default off); `fallbackRoute` has been removed.
5. One-click connectivity probe: the desktop composer capsule runs an in-place probe via `POST /plugins/consult-advisor/test` (with 7-level failure hints and `Retry-After`), while DSH Go `advisor-model` / `advisor-stats` panels dispatch `/advisor test` synchronously in 0ms (zero session mutation, no false green on empty replies). Provider reasoning blocks are observed by count only, leading `<think>` tags are stripped, unclosed thinking chains are discarded, and 429 `Retry-After` values are parsed for bounded retries messaging.
6. When `maxOutputTokens` is not explicitly configured, the plugin does not send `maxTokens`; budget reservation uses `ceil(inputBytes/3)+4096` rather than zero. After `prepareCall` it records the host-effective `hostMaxTokens` / `hostMaxTokensSource` in diagnostics, decision logs and last dispatch (including proactive truncation), so the UI does not claim an unlimited output when the host fills a model default. An explicit `maxOutputTokens` is sent verbatim; a low value may truncate and is the user's responsibility.

## Safety boundary

Outbound context goes through one shared pipeline: secret/identifier redaction, privacy tier, image controls, preview confirmation, size budgets, visible failures and metadata-only decision logs. `confirmBeforeSend` defaults to `false` in both code and the install patch: ordinary single-payload requests go out silently after redaction on fresh installs, and turning the switch on in the desktop Settings page restores per-send preview confirmation. Explicit audit (`/advisor audit`) always requires confirmation regardless of the switch, and is isolated from ordinary turn-end review. Multi-batch chunked review has been removed: the tool channel is single-payload only (dynamic budget, coverage reporting and truncation notices remain). The advisor stays read-only and tool-free: single-packet `tool-call` stream events are hard-blocked, and `[NEED_EVIDENCE]` requests never auto-continue or write body text to `decisions.jsonl`. The project does **not** claim absolute security and does **not** claim token or money savings.

Connectivity probe: `/advisor test` probes only this chat's selected advisor route. The host HTTP endpoint `POST /plugins/consult-advisor/test` requires a real `sessionId` and probes that chat's effective route (`routeScope=session`); empty bodies, malformed JSON and missing `sessionId` are rejected with 400, unknown sessions return 404, and there is no fallback to the global legacy route.

## Configuration

In 0.15.0, `fallbackRoute` was removed, and after the 0.15.2 cleanup O6 defines **25 publicly active configuration keys**: 16 in the main group, 8 under advanced, and 1 deployment-only key (`pilotPreset`) documented for maintainers. `DEFAULTS` holds **58 keys** total: those 25 active keys plus **33 legacy keys** kept for compatibility and freeze guards. Twelve obsolete/retired keys have been removed — `multiBatchEnabled`, `maxBatchesPerReview`, `maxChunkRetries`, `refineEnabled`, `refineThreshold`, `maxRefinements`, `maxInputTokens`, `auditDepth`, `auditTemplate`, `routeContract`, `routeTransport`, `routeSandbox` — and old configs that still carry them are silently ignored without error or behavior. `maxOutputTokens`, `maxConversationBytes`, `maxEvents` and all seven `stuck*` thresholds remain. The desktop Settings → 顾问 UI exposes only four global advanced items (`confirmBeforeSend`, `redactBeforeSend`, `privacyTier`, `decisionLogEnabled`); `enabled`, `strategy` and `finalReview` are hidden there and controlled per chat via the capsule, the DSH Go panel or `/advisor`. See [配置分档](docs/CONFIG-TIERS.zh.md).

## Host compatibility

- Supports the **DSH 0.3 line** and **DSH 0.4.0-rc.1+** (`engines.dsh`: `>=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`; unverified `0.4.0-alpha.*` and `0.5.0+` are excluded).
- Verified with isolated smoke checks on `0.3.0-rc.3` and `0.4.0-rc.1` (Node `24.22.3`, 12 host contract checks passing, `cordis@4.3.0` P19 shim, `tokenUsage` v3 parity, HTTP guards, and headless UI), plus live desktop `0.4.0-rc.1` verification of `consult_advisor`, `finalReview`, multiline unclosed-credential redaction, and decision logging.
- Deferred live-matrix coverage: `compaction-basic` interaction, `auxiliary-model` edge cases, and `pi-ai 1.11.0` removed reasoning-effort options on affected routes.

## Development

- `npm test` — full offline suite.
- `npm run check` — bundle sync and syntax checks.
- `npm run build:client` — rebuild `client.js` from `client-src/`.

The behavior baseline preserves model-visible reminder text, trigger intensity and thresholds during the live observation period. See [中文路线图](docs/ROADMAP.zh.md) for phased slimming decisions.
