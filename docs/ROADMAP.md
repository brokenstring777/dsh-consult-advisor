# Roadmap overview (English summary)

> Chinese documentation is authoritative (D3). See [路线图（中文）](ROADMAP.zh.md) and [配置分档](CONFIG-TIERS.zh.md).

Current slimming and usability round (0.13.0 baseline; usability and capsule follow-ups in 0.14.0) follows the maintainer-approved decisions:

1. **Phase 1 — zero behavior change**: remove/archive dead or manual verification scripts, extract duplicated pure helpers such as route capacity lookup.
2. **Phase 2 — O6 configuration surface**: 71 compatibility keys retained in `DEFAULTS`, 28 active public keys (16 main + 9 Advanced + 3 deployment-only); settings grouped for ordinary users; defaults and model-visible copy unchanged.
3. **Phase 3 — session scope**: enabled/strategy/model pin can override only the current chat; absent fields inherit global; standard command events + read-only session projection; visible status; observation excludes overridden turns.
4. **Phase 4 — pruning**: refinement deleted (D7); multiBatch remains frozen and disabled by default; proactive and dsh-go remain frozen-compatible (D1/D4); observation instruments retained during observation (D8); evaluation isolated in-repo (D2); Chinese documentation authoritative (D3).

No new feature expansion is planned in this round beyond usability. Pull-model advisor, nextPrompt, strong-advisor arm and O1 gate guard are explicitly out of scope.

## Safety boundary (unchanged in this round)

- Outbound context continues through the shared redaction and credential policy before sending.
- Explicit audit keeps its mandatory whole-pack confirmation floor, and feasible multi-batch plans keep mandatory confirmation; convenience changes do not lower either.
- Failures, timeouts and unconfirmed sends remain visible terminal outcomes and are never counted as delivered advice or a pass.
