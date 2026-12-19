# Design overview (English summary)

> Chinese documentation is authoritative (D3). For the full architecture, boundaries and historical decisions, read [设计说明（中文）](DESIGN.zh.md).

## Architecture in one page

- **Entry (`index.js`)** wires configuration, tools, slash commands, hooks and client UI. Configuration is read live on each call; all runtime behavior is derived from normalized configuration.
- **Single outbound path**: every channel passes through shared read/privacy/redaction/budget rendering (`outbound.js`), consent and dispatch fingerprinting (`consent.js`, `dispatch.js`), the advisor request (`advisor-client.js`), protocol parsing and decision accounting.
- **Four channels, four triggers**: `tool` is model-initiated consultation; `proactive` is periodic automatic review; `finalReview` runs at turn end; `audit` is explicit, blind, user-marked review. Audit keeps an independent evidence pack, mandatory confirmation floor and disposition receipts.
- **Session scope**: sparse overrides for enabled/strategy/model pin inherit global values when absent. Commands are recorded as standard session `command/run` events; a read-only projection derives visible state. Session overrides are included in dispatch revision fingerprints and excluded from the frozen observation cohort marker.
- **Safety**: one physical egress path, confirmation and dispatch from the same source, redaction before send, privacy tiers, visible failures, budgets and metadata-only logs are non-negotiable boundaries.

For current configuration groups, compatibility keys, session commands and release phases, read the Chinese documents:
- [配置分档](CONFIG-TIERS.zh.md)
- [设计说明（中文）](DESIGN.zh.md)
- [输入覆盖与预算](INPUT-COVERAGE.zh.md)
- [安全说明](SECURITY.zh.md)
