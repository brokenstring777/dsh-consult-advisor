# dsh-consult-advisor

> Language policy (D3): **Chinese documentation is authoritative.** This English README is a short overview; see [中文 README](README.zh.md) and [中文设计说明](docs/DESIGN.zh.md) for complete behavior and configuration details.

`dsh-consult-advisor` is a DeepSeek Harness plugin that pairs your main model with a second, independent advisor model. The main model does the work; the advisor is read-only, has no tools, never executes actions, and only returns written advice.

## What it is for

- **Consultation (`consult_advisor` tool)**: checkpoint review, hard-problem consultation and cross-model review.
- **Explicit independent audit (`/advisor audit`)**: user-marked blind review with a mandatory full-pack confirmation and disposition receipts.
- **Optional automation**: turn-end review (`finalReview`) and the MiniMax-compatible periodic `proactive` mode. Final-review defaults and confirmation defaults are product decisions, not set by this repository's slimming work.

## Quick use

1. Install the plugin in DSH Desktop or DSH Go.
2. Open Settings → 顾问 and choose an advisor model different from the main model. Choosing a model turns the global advisor on; until a model is chosen the switch stays off and explains why. The same route as the main model is skipped and shows an immediate warning.
3. Settings and `/advisor on|off` write the global defaults. The chat input capsule also has **This chat only** overrides for enabled/disabled state, strategy and a pinned advisor model; they never write back to global defaults. Unoverridden fields inherit global values.
4. `/advisor status` shows effective values and whether each field comes from the session or global configuration.

## Safety boundary

Outbound context goes through one shared pipeline: secret/identifier redaction, privacy tier, image controls, preview confirmation, size budgets, visible failures and metadata-only decision logs. Fresh installs use the patch default `confirmBeforeSend=false` (silent send for ordinary single-payload requests); the enabling decision point and privacy section show the active mode. Explicit audit and feasible multi-batch plans always require confirmation, and explicit audit is isolated from ordinary turn-end review. The project does **not** claim absolute security and does **not** claim token or money savings.

## Configuration

Since 0.13.0, O6 defines **28 publicly active configuration keys**: 16 in the main settings area, 9 under collapsed Advanced options, and 3 deployment-only keys documented for maintainers. The previous 71 keys remain in `DEFAULTS` for compatibility and observation-period freeze guards; 43 are hidden compatibility keys and are not public configuration commitments. See [配置分档](docs/CONFIG-TIERS.zh.md).

## Development

- `npm test` — full offline suite.
- `npm run check` — bundle sync and syntax checks.
- `npm run build:client` — rebuild `client.js` from `client-src/`.

The behavior baseline preserves model-visible reminder text, trigger intensity and thresholds during the live observation period. See [中文路线图](docs/ROADMAP.zh.md) for phased slimming decisions.
