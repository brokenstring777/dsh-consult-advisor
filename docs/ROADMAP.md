# Roadmap

[English](ROADMAP.md) · [简体中文](ROADMAP.zh.md)

The direction of this plugin: **give any model combination an independent advisor**, with a safe, controllable, community-maintainable chain.

## Already in progress

- Three entry points (settings page / model menu / `/advisor`) write one live config and take effect immediately.
- Three collaboration strategies: checkpoint review, hard-case consultation, periodic patrol.
- **Turn-end review (initial reply may already be visible)** (upstream 0.8.5 counterpart): when a turn is about to close the runtime deterministically asks the advisor to review once; advice goes back to the main model so it follows up or rewrites its reply; silent by default on `NO_CONCERNS`.
- **A dedicated review prompt family**: reviews and tool consultations use two different prompts; the mid-turn review and the turn-end review share one byte-identical system prompt, with the stage note written after the transcript so the provider's prefix cache still hits.
- Rebuilt conversation context (bounded by byte budget and optional `compact` compression) plus tool arguments are sent out through unified redaction and credential policy.
- Single-dispatch contract: observing a second real spawn or a native tool step on the advisor side discards the whole advice.
- Cross-vendor multimodal fallback, connectivity probe, and lightweight runtime stats.
- **Decision log**: every advisor call's metadata is written to disk (counts, latency, tokens and an advice hash — never the text) so effects can be aggregated across sessions.
- **Adoption inference**: what the main model did after delivery decides whether the advice counted (a mutating action / a rewrite after a final review / no signal observed).
- **Budget gate**: per-session and per-day call caps; crossing one stops sending and the status panel says so.
- **Effectiveness report**: `npm run report` prints the NO_CONCERNS rate, delivery rate, p50/p90, cost per advice, adoption rate and the final-review increment.
- **Severity tiers** (0.8.3): structured findings; only blocker/concern send work back for a rewrite.
- **Error fallback chain** (0.9.0): `fallbackRoute` retries once on a user-configured route, and only for rate-limit / 5xx / route-unavailable. Every failure carries a decidable `failureKind` and a visible "no advice was given this turn" message.
- **Review row actions** (0.9.0): the row's "ignore" writes the user's explicit verdict to the decision log; "quote into composer" stays client-only.
- **Privacy tiers and image gates** (0.9.0): `privacyTier=summary` sends only user and assistant text turns; images have a master switch, a count cap and a per-image size cap.
- **Truncation visibility** (0.9.0): per-message / tool-arg / anchor clipping, whole-message omission and edited-payload truncation are all declared in the payload or the result instead of happening silently.
- **Explicit independent audit & reliability convergence** (0.10.0): adds `/advisor audit` explicit blind review (deterministic first/last + current-turn evidence pack, mandatory whole-pack confirmation preview, open disagreement visibility, and strict disposition receipt validation), unified dispatched-call budget accounting (single-process scope), and hardened evaluation metrics.
- **Dynamic context budget, evidence coverage & output truncation handling** (0.11.0): replaces fixed per-message clipping with request-scoped capacity budgeting, frozen evidence inventory & water-filling allocation, controlled opt-in multi-batch chunking, and configurable output truncation visibility.
- **DSH 0.3.x adaptation & final-review reliability convergence** (0.12.0): adapts to DeepSeek Harness 0.3.x runtime APIs, unifies final-review deliverable/adoption boundaries across channels, and completes reasoning-model dynamic output budgeting and diagnostics.
- Zero-dependency modular frontend and a full offline unit-test suite.

## Host support policy (DSH 0.3.x / 0.2.x)

- **`0.12.x` (`main` branch, npm `latest`)**: targets DeepSeek Harness `0.3.x` (`>=0.3.0-rc.1 <0.4.0-0`, verified on `0.3.0-rc.3`), adapting to local `AgentToolRegistry`, `remote.models.catalog()`, Cordis `AggregateError` event semantics, and `sessionProjections.getProjections()`. `0.12.0` is the first stable release on this line.
- **`0.11.x` (maintenance line for DSH `0.2.x`)**: continues serving DeepSeek Harness `0.2.x` (`>=0.2.2-rc.1 <0.3.0-0`) users with essential stability, security, and observability fixes; `0.11.4` is the last 0.2.x-compatible release. `0.12.x` does not support DSH 0.2.x.
- **Legacy maintenance review**: re-evaluate the `0.11.x` maintenance window 30 days after the stable DSH `0.3.0` release.

## Explicitly deferred (not in 0.12.0)

- Independent audit A2 two-stage comparison, domain templates, risk-based auto-triggering and formal R/S scoring, strict cross-lineage verification, multi-process atomic shared ledgers, and changing the default strategy to `breakthrough` (separate product decision).

## Next, by priority

| Priority | Item | Notes |
|---|---|---|
| High | More provider adapters | Let more model routes serve reliably as the advisor, especially routes that enable tools by default |
| High | Advisor effectiveness baseline | Build long-term metrics from `evaluation/samples-v3.json`: independent finding rate, restatement rate, miss rate, p90 latency, human adoption rate |
| Medium | In-session follow-up from the advisor | Let the advisor ask the main model for more context on one point (still no tools) |
| Medium | Strategy orchestration | Mix strategies within a session (e.g. checkpoint review early, hard-case consultation later) |
| Medium | More languages | Complete English UI text and docs; add Japanese, German and other locales |
| Low | Team mode | Attach multiple advisors (different vendors) to one session and let the main model choose |
| Low | Local-model advisor | Support purely local models as the advisor for privacy-sensitive scenarios |

## Explicitly out of scope

- **Never give the advisor tools.** It only returns text advice; once it can act, "independent review" becomes "another executor" and the plugin loses its purpose.
- **No silent uploads.** Advisor conversations always go through the existing redaction pipeline and can be turned off at any time.
- **No automatic iterative improvement** (the experimental capability in `src/refinement.js` stays frozen and off by default). Do not expand it until a real evaluation set proves net benefit.

## How to participate

See "Want to help but not sure where to start" in [CONTRIBUTING.md](../.github/CONTRIBUTING.md). Any item in the table above can be split into small issues to claim.
