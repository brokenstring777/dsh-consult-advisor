# dsh-consult-advisor

> Language policy (D3): **Chinese documentation is authoritative.** This English README is a short overview; see [中文 README](README.zh.md) and [中文设计说明](docs/DESIGN.zh.md) for complete behavior and configuration details.

`dsh-consult-advisor` is a DeepSeek Harness plugin that pairs your main model with a second, independent advisor model. The main model does the work; the advisor is read-only, has no tools, never executes actions, and only returns written advice.

## What it is for

- **Consultation (`consult_advisor` tool)**: checkpoint review, hard-problem consultation and cross-model review.
- **Explicit independent audit (`/advisor audit`)**: user-marked blind review with a mandatory full-pack confirmation and disposition receipts.
- **Optional automation**: turn-end review (`finalReview`) and the MiniMax-compatible periodic `proactive` mode. Final-review defaults and confirmation defaults are product decisions, not set by this repository's slimming work.

## Quick use

1. Install the plugin in DSH Desktop or DSH Go.
2. Open Settings → 顾问, enable the advisor and choose an advisor model.
3. The main model may call `consult_advisor`; in the chat input capsule you can also set **This chat only** overrides for enabled/disabled state, strategy and pinned advisor model. Session overrides inherit global settings by default and do not modify global configuration.
4. `/advisor status` shows effective values and whether each field comes from the session or global configuration.

## Safety boundary

Outbound context goes through one shared pipeline: secret/identifier redaction, privacy tier, image controls, preview confirmation when enabled, size budgets, visible failures and metadata-only decision logs. Explicit audit always requires confirmation and is isolated from ordinary turn-end review. The project does **not** claim absolute security and does **not** claim token or money savings.

## Configuration

Since 0.13.0, O6 defines **28 publicly active configuration keys**: 16 in the main settings area, 9 under collapsed Advanced options, and 3 deployment-only keys documented for maintainers. The previous 71 keys remain in `DEFAULTS` for compatibility and observation-period freeze guards; 43 are hidden compatibility keys and are not public configuration commitments. See [配置分档](docs/CONFIG-TIERS.zh.md).

## Development

- `npm test` — full offline suite.
- `npm run check` — bundle sync and syntax checks.
- `npm run build:client` — rebuild `client.js` from `client-src/`.

The behavior baseline preserves model-visible reminder text, trigger intensity and thresholds during the live observation period. See [中文路线图](docs/ROADMAP.zh.md) for phased slimming decisions.
