# Roadmap overview (English summary)

> Chinese documentation is authoritative (D3). See [路线图（中文）](ROADMAP.zh.md) and [配置分档](CONFIG-TIERS.zh.md).

Current slimming and usability round (0.13.0 baseline; usability and capsule follow-ups in 0.14.0; multiBatch/legacy-key cleanup and docs alignment in 0.15.0 PR 3) follows the maintainer-approved decisions:

1. **Phase 1 — zero behavior change**: remove/archive dead or manual verification scripts, extract duplicated pure helpers such as route capacity lookup.
2. **Phase 2 — O6 configuration surface**: `DEFAULTS` holds **58 keys**: **25 active public keys** = 16 main + 8 advanced + 1 deployment-only (`pilotPreset`), plus **33 legacy compatibility keys** (kept for compatibility and freeze guards); **12 obsolete/retired keys removed** (`multiBatchEnabled`, `maxBatchesPerReview`, `maxChunkRetries`, `refineEnabled`, `refineThreshold`, `maxRefinements`, `maxInputTokens`, `auditDepth`, `auditTemplate`, `routeContract`, `routeTransport`, `routeSandbox`). Old configs carrying removed keys are silently ignored without error or behavior. `maxOutputTokens`, `maxConversationBytes`, `maxEvents` and all seven `stuck*` thresholds remain. The desktop Settings page exposes only four global advanced items; `enabled` / `strategy` / `finalReview` are hidden there and controlled per chat.
3. **Phase 3 — session scope**: per-chat self-determined — each new chat starts with the advisor off by default and no model selected, never auto-enabling or inheriting the global enable switch (the last model/strategy/effort choices are only prefilled as suggestions for new chats); enabling the advisor in a chat atomically locks model/strategy/effort for that chat only; standard command events + read-only session projection; visible status; observation excludes overridden turns.
4. **Phase 4 — pruning**: refinement deleted (D7); multiBatch chunked review removed entirely in 0.15.0 PR 3 (`src/chunk-planner.js` / `src/batch-review.js` deleted, tool channel single-payload only; `sumDispatchUsage` moved to `src/usage.js`); proactive and dsh-go remain frozen-compatible (D1/D4); observation instruments retained during observation (D8); evaluation isolated in-repo (D2); Chinese documentation authoritative (D3).

No new feature expansion is planned in this round beyond usability. Pull-model advisor, nextPrompt, strong-advisor arm and O1 gate guard are explicitly out of scope.

## Safety boundary (unchanged in this round)

- Outbound context continues through the shared redaction and credential policy before sending.
- `confirmBeforeSend` defaults to `false` in both code and the install patch: ordinary single-payload sends go out silently after redaction on fresh installs; turning it on restores per-send preview confirmation.
- Explicit audit keeps its mandatory whole-pack confirmation floor regardless of `confirmBeforeSend`; convenience changes do not lower it.
- Failures, timeouts and unconfirmed sends remain visible terminal outcomes and are never counted as delivered advice or a pass.
