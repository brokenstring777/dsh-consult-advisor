# dsh-consult-advisor · DSH advisor mode

[English](README.md) · [简体中文](README.zh.md)

[![npm](https://img.shields.io/npm/v/dsh-consult-advisor?registry=https%3A%2F%2Fregistry.npmjs.org)](https://www.npmjs.com/package/dsh-consult-advisor)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![dsh](https://img.shields.io/badge/dsh-%3E%3D0.2.2--rc.1%20%3C0.3.0--0-blue)](package.json)

> **Give your main model an independent, read-only second opinion — with zero execution rights and silence by default.**
> While your main model works, a second model reviews the full transcript and tool arguments at key checkpoints and before delivery. It only interrupts to trigger a rewrite when something actually needs fixing (`NO_CONCERNS` stays silent). Aligned with [MiniMax Code advisor mode](https://code.minimax.cn/docs/code/agents/advisor) and extended to full-scenario consultation and proactive patrol.

![dsh-consult-advisor overview](assets/preview.png)

| What you might worry about | How this plugin handles it |
|---|---|
| Touching files or running tools | **Zero execution rights**: no tools, no read/write access — returns written advice only |
| Noisy interruptions every turn | **Silence-first**: final review passes silently on `NO_CONCERNS`; speaks up only on real issues |
| Leaking local paths or secrets | **Redacted by default**: paths, emails, long IDs, and credentials are masked or blocked ([`src/outbound.js`](src/outbound.js)) |
| Switching & device support | **Live config**: composer capsule, Settings, and `/advisor` stay in sync on Desktop and [DSH Go](#dsh-go-phone) |

**30-second quick start:**

```bash
dsh plugin --profile desktop add dsh-consult-advisor
```

> Enable it in **Plugins**, then click the **Advisor capsule** in the composer to pick your advisor model.
> Jump to: [Discover Market](#option-3-discover-plugin-market) · [Three Strategies](#three-collaboration-strategies) · [Three Entry Points](#three-entry-points-one-live-config) · [Explicit Independent Audit](#explicit-independent-audit-advisor-audit) · [Core Features](#core-features) · [DSH Go (Phone)](#dsh-go-phone) · [Data & Privacy](#data-and-privacy) · [Config Reference](#configuration-reference) · [Design](docs/DESIGN.md) · [Roadmap](docs/ROADMAP.md)

## Quick directory & use cases

| What you need | Recommended mode / control | Jump to |
|---|---|---|
| **Code review & debugging dead-ends** | `minimax` (checkpoint) or `breakthrough` (hard-case) | [Three collaboration strategies](#three-collaboration-strategies) |
| **Paper verification, slide structure & trade-offs** | `breakthrough` + pre-delivery `finalReview` | [Three collaboration strategies](#three-collaboration-strategies) |
| **Hands-off periodic patrol on long runs** | `proactive` (hides tool, checks every N steps) | [Three collaboration strategies](#three-collaboration-strategies) |
| **Attach an advisor only to selected main models** | `scope: selected` + `mainModels` filter | [Configuration reference](#configuration-reference) |
| **Toggle, probe routes, or list host models via CLI** | `/advisor` (`on\|off\|status\|test\|models\|reset`) | [Three entry points](#three-entry-points-one-live-config) |
| **Ask for one explicit independent review of your next turn** | `/advisor audit` (register / cancel / status) | [Explicit independent audit](#explicit-independent-audit-advisor-audit) |
| **Use across Desktop & mobile** | Composer capsule / Settings + DSH Go cards & pickers | [DSH Go (phone)](#dsh-go-phone) |
| **Outbound redaction, secret blocking & preview** | `redactBeforeSend` / `secretPolicy` / `confirmBeforeSend` | [Data and privacy](#data-and-privacy) |

## Install

### Option 1: npm (recommended)

Enable it in **Plugins** or configure it directly in your profile's `cordis.patch.yml`:

```yaml
- id: consult-advisor
  name: 'dsh-consult-advisor'
  config:
    enabled: true
    provider: your-provider
    model: your-model
    strategy: minimax
```

### Option 2: GitHub source

```bash
dsh plugin --profile desktop add github:raj601822-debug/dsh-consult-advisor
```

No build step is required (`client.js` ships with the repository), so there is no build script to approve.

### Option 3: Discover plugin market

This repository ships a format 1 index hosted on GitHub Pages:

```
https://raj601822-debug.github.io/dsh-consult-advisor/index.json
```

In DSH: **Plugins → Experimental plugins → Custom plugin market**, turn the switch on, then go to **Discover → Add index source** and paste the URL above.

Community indexes are also being updated: [Open Plugin Market](https://dshopen.org/en/), [DSH Marketplace](https://dshmarketplace.dev/) (auto-listed via the `dsh-plugin` topic), and [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin).

## Three entry points, one live config

The settings page, the composer model menu, and `/advisor` all write the same configuration. They stay in sync and take effect immediately, without restarting the host.

| MiniMax Code | This plugin | Where it lives |
|---|---|---|
| Settings → **Advisor (Beta)** global switch | Settings → Advisor section (switch, model, reasoning effort, three strategies, scope, test response) | `client.js` registers `settings.section` |
| Composer model menu → Advisor → pick a model | Composer toolbar Advisor capsule + floating control popover (switch, model picker, reasoning effort, mode, scope, probe, session stats) | `client.js` registers `conversation.input.right` |
| `/advisor` slash command | `/advisor`, `/advisor on\|off\|status\|test\|models\|reset\|provider/model`, `/advisor audit [off\|status]` | `src/advisor-command.js` |

### Explicit independent audit (`/advisor audit`)

`/advisor audit` registers **one independent review for your next human message**; `/advisor audit off|cancel|revoke|clear` cancels the registration, and `/advisor audit status|show` only reads its state. The command **only registers**: it does not dispatch anything, does not change the global switch, and is not consumed by background notifications. Registration is refused when the advisor switch is off, when no advisor route is configured, or when `auditPolicy` is `off`; the mark expires after 30 minutes by default (`auditMarkTtlMs=1800000`).

- **Channel and ordering**: at turn close the audit channel diverges on its own — it is registered **before** the ordinary final review and claims the turn in the synchronous segment, so the ordinary final review yields and does not run in that turn. Audit is an explicit entry point **orthogonal to the three strategies**: it is not a fourth strategy and not a seventh stage, and the fixed system prompts of silent-review and of the ordinary final review are unchanged.
- **Evidence pack (deterministic, selected by source)**: this turn's human request = the last human message, and everything after it belongs to this turn; task anchor = the first human message of the session (not selected again when it is this turn's request); this turn's tool results are included under `privacyTier=full` (dropped as a whole under `summary`), while tool call arguments and images never leave the machine (images are stripped with counts kept even if global image outbound is on); the main model's own replies and drafts, runtime notices, earlier advisor opinions, earlier human messages and earlier tool results are excluded and counted by category. The pack version looks like `ev1-<12 hex>` and changes only with the selected material — **rewriting the main reply does not change the pack version**.
- **Dispatch**: structurally zero tools (`tools: []`); the advisor returns a single JSON object of `audit-v1` (stage `blind`); the existing confirmation card is reused to preview the whole pack before sending.
- **Delivery**: the review row is injected into the main model, which must post one public receipt per risk id — `[audit-disposition] <ID> accept|partial|maintain|defer | reason | refs=… | check=…`. At turn end a disposition report is posted; an item with no receipt is shown as **not addressed** and stays unresolved.
- **Unfinished is never endorsed**: policy off, the switch being off, out of scope, a missing route, the advisor being the main model, the route contract, unverified lineage, concurrency, budget, blocked content, the user declining, advisor call failure, timeout, cancellation, a contract mismatch, insufficient evidence, unstructured output, a failed hand-back and an interrupted/ended turn all close as a terminal state and hang a user-visible row with `outcome=failed`, whose body states that **no independent opinion was obtained, so it does not constitute a pass**. When the advisor declares the evidence insufficient, or its output is not structured, the readable text is kept but **not delivered to the main model**.
- **Lineage and isolation are labelled as they are**: the first version always reports lineage as `unknown` (the host cannot verify model families); isolation is `assisted_main` (the main model asked the advisor in this turn) / `selected_evidence` (the pack contains tool results) / `input_isolated`. The plugin never claims that both sides formed the judgment independently.
- **Config** (not exposed in the settings page yet — the defaults and a profile patch are the only ways to change it): `auditPolicy` (`off`|`explicit`, default `explicit`), `auditDepth` (fixed `blind` in the first version), `auditTemplate` (fixed `general` in the first version), `auditFamilyPolicy` (`require_verified_different`|`prefer_different`, default `prefer_different`; `require_verified_different` does not send when the lineage cannot be verified locally and closes as `family_unverified`), `auditTimeoutMs` (default `100000`) and `auditMarkTtlMs` (default `1800000`).
- **Not in the first version**: the A2 verification request, cross-lineage constraints, domain templates and automatic queueing by risk.

Status: implemented in the working tree (uncommitted, unreleased); real-host acceptance passed on `advisor-pilot` (`dsh-web-app`) and `advisor-arm` (`HOST_SCHEMA_ERRORS: 0`). The offline unit tests are 612/612.

## Three collaboration strategies

| Strategy | Config value | When and how it fires |
|---|---|---|
| **Checkpoint review** | `minimax` (default) | Steps in before acting, when stuck, after a direction change, and before delivery; a concise ~300-word three-part review, up to 4 times per turn |
| **Hard-case consultation** | `breakthrough` | For coding, papers, slides, study, and trade-offs: silent normally, steps in on hard problems (`solve`/`decide`), conflicting evidence, or ≥2 consecutive tool failures; `compact` compresses early read-only output by default, up to 2 times per turn |
| **Periodic patrol** | `proactive` | Hides the `consult_advisor` tool; the runtime automatically asks for a review on `agent/pre-step` every `reviewEverySteps` steps (default 10), fail-open on errors so the main loop is never blocked |

On top of the three strategies sits a strategy-independent backstop: the **final review**
(`finalReview`, on by default). When a turn is about to close (`agent/turn-stopping`), the
runtime deterministically asks the advisor to review the work once — this is upstream
MiniMax Code 0.8.5's `createFinalReviewHook`. It is the answer to the "the model will not
call the tool on its own" problem: even when the model never asks, the advisor still sees
the deliverable. If there is advice, the advice goes back to the main model so it can
rewrite its reply; if the advisor has nothing to say (`NO_CONCERNS`), it stays silent.

> **Boundary & host-iteration note**: Because DSH's `agent/turn-stopping` fires after the initial
> reply is already committed, the initial draft remains in the session transcript (the final review
> runs **after the first reply is shown** — it is a post-delivery re-check, not a pre-delivery gate).
> On the client, the plugin claims its `<advisor-review>` notice as a collapsible "Advisor review" row
> and marks the closing reply with an "Advisor review attached · main model responded" tail indicator
> (without deleting host messages or overriding the user's Chat `foldedReplies` setting). The tail
> **no longer claims** "Revised after advisor review" — a later reply does not prove the main model
> revised anything per the advice. When the advisor produced no advice this turn (failure / timeout /
> not confirmed), the row is rendered **separately** as "Advisor gave no advice this turn" with the
> failure kind: there is no advice to quote or ignore, so neither action is offered and the tail never
> says "attached". Because DSH continues to iterate rapidly and `turn-stopping` or client slot
> semantics may change, re-run `node evaluation/probe-final-review.mjs` and verify the UI after host
> upgrades.

## Core features

- **Full conversation + tool arguments**: rebuilds user messages, assistant text, tool call arguments and results, and non-offloaded image blocks; `compact` compresses early read-only output but keeps argument summaries.
- **Final review before delivery** (upstream 0.8.5): the runtime asks the advisor once at turn close and hands any advice back to the main model so it rewrites its reply; silence by default (`NO_CONCERNS` does not disturb), with a per-turn cap that prevents feedback loops.
- **Coverage watermarks and strategy epoch**: a coverage baseline only advances when the advisor **actually returns successfully** (one watermark each for the tool channel and the final review); failures, timeouts and unconfirmed sends never advance it, otherwise unreviewed work would be recorded as "the advisor saw it". Switching strategy mid-flight increments `strategyEpoch`, which voids in-flight dispatches with zero delivery — but **already spent call quota is not refunded**.
- **A dedicated review prompt family**: reviews and tool consultations deliberately use two different prompts — the review family is silence-first and only reports what must change or be checked now; the mid-turn review and the final review share one byte-identical system prompt, with the stage note written after the transcript so the provider's prefix cache still hits.
- **Reviews are not user words**: advice handed back to the main model is wrapped in `<advisor-review>` tags and says plainly that it came from the runtime, not the user.
- **Unified outbound pipeline (`src/outbound.js`)**: applies path/email/long-number redaction and high-confidence credential handling to both text and tool arguments (`secretPolicy: 'mask' | 'block'`); `focus` hard-rejects on high-confidence credentials; optional per-send confirmation preview.
- **No self-consultation**: automatically skipped when the main and advisor models are exactly the same.
- **Connectivity test**: the settings "Test response" button and `/advisor test` share a real route probe.
- **Reads the host model catalog**: `/advisor models` lists the providers and models this host currently supports (read engine-side through `ctx.llm` — the same data the desktop picker uses).
- **Cross-vendor multimodal fallback**: if the advisor model does not support images, the payload is downgraded to text and retried once.
- **Lightweight runtime stats**: the settings "Runtime stats" card and `/advisor status` show call counts, success/failure, average latency and cumulative tokens (metadata only, no message text).
- **Decision log**: every call's metadata is written to `$DSH_HOME/consult-advisor/decisions.jsonl` — timestamp, session, channel, outcome, latency, tokens and the first 12 hex digits of the advice's SHA-256. **Neither the advice text nor any conversation content is written**; the file rotates by size and keeps 3 files by default, and the log can be switched off in the settings.
- **Adoption inference**: what the main model does after delivery decides whether the advice counted — a mutating action records `write`, a rewrite after a final review records `rewrite`, and a turn that ends without either records `none`.
- **Budget gate**: per-session and per-day caps on advisor calls (0 = unlimited); crossing a cap stops sending rather than blocking only the next call, the daily cap survives restarts, and the status panel says when sending stopped.
- **Effectiveness report**: `npm run report` summarizes the NO_CONCERNS rate, delivery rate, p50/p90 latency, tokens per delivered advice, adoption rate and a per-channel breakdown, with the final-review increment called out separately.
- **Visible failures**: every failure collapses into a decidable kind (rate-limited / 5xx / timeout / route unavailable / unparsable output / truncated output / cancelled / unknown), and each one says "no advice was given this turn" — an unrecognised failure is never silent. Failure rows are rendered **separately** on the client, with the quote / ignore actions and the "attached / revised after advisor review" wording disabled.
- **Failure notices: first one visible, same-cause repeats merged**: within one task, the same failure kind produces exactly one visible notice; repeats are merged into a count (diagnostics record `*-failure-notice-merged`). The cooldown clears on a new task, a different failure kind, or any successful advisor call.
- **No re-asking after the user declines**: once the user explicitly picks "do not send" (or types instead of choosing) on the confirmation card, the automatic channels (periodic patrol, final review) stop asking for **that task** and never re-prompt the same request across channels. A new human message is a new task and restores them. An unanswered card (`no_answer`) or a host without a confirmation surface (`no_answerer`) is not a user decision.
- **Patrol request timeout**: one periodic patrol request is bounded to 120s (`proactiveTimeoutMs`, patchable); a timeout is classified as `timeout` and fails open, never blocking the main loop.
- **Fallback route**: with `fallbackRoute` set, a rate-limited / 5xx / unavailable main route is retried once on that route (timeouts, unparsable output and cancellation never fall back; observable routes never fall back, so the single-dispatch contract holds).
- **Review row actions**: the review row can quote the advice into the composer or ignore it; "ignore" writes the user's explicit verdict to the decision log (metadata only) and takes precedence over inference in the report.
- **Privacy tiers and image gates**: `privacyTier=summary` sends only user and assistant text turns; in `full` tier images pass a master switch, a count cap and a per-image size cap.
- **Truncation visibility**: per-message, tool-arg, anchor-budget, whole-message and edited-payload clipping are all declared in the payload or the result instead of silently cutting the tail.
- **Zero-dependency modular frontend**: sources under `client-src/` are assembled into a single `client.js` by a dependency-free script.

## DSH Go (phone)

This plugin works with [DSH Go](https://github.com/ccch1mneyyy/dsh-Go), the third-party phone app for DSH. The adaptation has two layers:

| Surface | What it takes | Where it shows |
|---|---|---|
| **Native tool card** | `{"dsh-go/view": …}` in the tool's `output.presentationMeta` (`src/dsh-go/card.js`) | **Every host**: the advisor's written review renders as a card in the dsh-go app; other hosts keep the generic tool row |
| **Capsule → model picker** | the `dshGo` manifest in `package.json` plus the `ctx.dshGo` host half (`src/dsh-go/host.js`) | **Hosts with the dsh-go bridge**: the "Advisor" capsule in the composer opens a single-screen view with **advisor toggle, final-review toggle, segmented reasoning effort, and drill-down single-column provider/model lists**; full settings and stats live in Official Web → Settings → Advisor |
| **Advisor model picker** | the same, plus the host model catalog (`src/dsh-go/model-catalog.js`) | Same hosts: lists the provider / model **this host actually supports**; picking one writes the global config and enables it |

Notes:

- `ctx.dshGo` only exists on hosts with the bridge, so it is mounted with `ctx.inject(['dshGo'], …)` and **not** in the plugin's top-level `inject` — otherwise the plugin fails to start on hosts without the bridge.
- **The native config form on the phone has no model picker**: it renders the plugin's `Config` schema, so a free-text field can only be typed. The real picker lives in the "Pick Model" panel, which reads `ctx.llm.listProviders()` / `listModels()` **engine-side** — the same route the desktop `model-control` uses.
- Changing the provider in the panel also **corrects the model** (a model that is not in the new provider's catalog falls back to that provider's first model), so no mismatched route is ever written.
- The panel carries **aggregate numbers only**, never message text. The advisor's advice itself already enters the conversation as the tool result, so the tool card may show it.
- The panel has no "main model credits" row: the rate lives in the profile's `creditMultiplier`, which the host does not expose and the plugin has not wired up yet — better one row fewer than a fabricated zero.
- `/advisor models` lists what the host supports on any host, not just dsh-go.
- Installing on the phone's local engine: run `dsh plugin --profile web add /absolute/path/to/plugin` in the app's terminal; on a remote host, run it on that host.
- Verify with `node sdk/plugin-kit/bin/check.mjs . --load` (the dsh-go SDK lives in that repository and is not published to npm).


## Data and privacy

The advisor model receives your conversation content (redacted by default). Configure it according to how much you trust that model service:

| Config | Default | Effect |
|---|---|---|
| `redactBeforeSend` | `true` | Redact paths, emails, and long numbers before sending |
| `secretPolicy` | `mask` | Mask high-confidence credentials; `block` rejects the whole send |
| `confirmBeforeSend` | `false` written by the install patch (code default is `true`) | When `true`, every send requires your confirmation preview. Fresh installs ship silent via the patch; check your actual profile after upgrades |
| `maxConversationBytes` | `120000` | Maximum bytes per outbound request |

See [SECURITY.md](.github/SECURITY.md) for details.

## Configuration reference

| Field | UI writable | Description |
|---|---|---|
| `enabled` | Yes | Global switch; remembers the last advisor model when off |
| `provider` / `model` | Yes | Advisor route, required when enabled; no implicit fallback |
| `reasoningEffort` | Yes | Advisor reasoning effort; empty uses the adapter default |
| `strategy` | Yes | `minimax` / `breakthrough` / `proactive` |
| `reviewEverySteps` | Yes | Patrol interval for `proactive`, default `10` (1–100) |
| `finalReview` | Yes | Final review before delivery, default `true` (upstream 0.8.5 final review) |
| `finalReviewProactiveFallback` | No (patch) | Early-stop backstop for `proactive`, default `true`: review once at turn close when the turn ended before reaching the patrol interval and no patrol covered it this turn; turning it off leaves such short turns unreviewed |
| `scope` / `mainModels` | Yes | `all` or `selected` (only listed main models) |
| `decisionLogEnabled` | Yes | Decision log switch, default `true` (metadata only, never text) |
| `privacyTier` | Yes | `full` sends the whole turn; `summary` sends only user/assistant text turns (tool results, tool args and runtime notices never leave the machine) |
| `outboundImagesEnabled` / `maxOutboundImages` / `maxOutboundImageBytes` | Yes | Image gate: master switch, count cap (`0` = unlimited) and per-image byte cap |
| `fallbackRoute` | Yes | `provider/model` retried once when the main route is rate-limited, 5xx or unavailable; empty disables fallback |
| `budgetMaxCallsPerSession` / `budgetMaxCallsPerDay` | Yes | Per-session / per-day advisor call caps, `0` = unlimited |
| `pilotPreset` | No (patch) | Pilot preset; empty means no filtering |
| `maxConversationBytes` / `maxEvents` | No (patch) | Conversation byte budget / local event window limit |
| `redactBeforeSend` / `secretPolicy` | No (patch) | Redaction switch and credential policy |
| `contextMode` / `reviewProfile` | No (patch) | `full` / `compact`; `general` / `security`. **Actual source**: tool channel uses `args.context` → an explicitly configured `contextMode` → `compact` under the `breakthrough` strategy → otherwise `full`; the periodic patrol uses `compact` unless `contextMode` is set explicitly; the final review follows the tool channel |
| `confirmBeforeSend` | No (patch) | Per-send confirmation preview. **Actual source**: the code default is `true`, the install patch (`cordis.patch.yml`) writes `false`; once the user explicitly declines, automatic channels stop asking for that task |
| `routeContract` / `routeTransport` / `routeSandbox` | No (patch) | Single-dispatch contract, CLI transport pinning, sandbox toggle |
| `decisionLogPath` / `decisionLogMaxBytes` / `decisionLogMaxFiles` | No (patch) | Log path and rotation thresholds |
| `budgetMaxTokensPerSession` / `budgetMaxTokensPerDay` | No (patch) | Per-session / per-day advisor token caps, `0` = unlimited |
| `auditPolicy` / `auditDepth` / `auditTemplate` / `auditFamilyPolicy` / `auditTimeoutMs` / `auditMarkTtlMs` | No (patch) | Explicit independent audit channel settings (`off`\|`explicit`, fixed `blind`/`general`, lineage policy, 100s timeout, 30 min mark TTL); see [Explicit independent audit](#explicit-independent-audit-advisor-audit) |

## Contributing

Long-term usability needs more than one maintainer; contributions are welcome:

- **Report bugs / request features**: open an [issue](https://github.com/raj601822-debug/dsh-consult-advisor/issues). Please discuss new features in an issue first to avoid wasted work.
- **Pick up a task**: [CONTRIBUTING.md](.github/CONTRIBUTING.md) lists good starting points (documentation translation, evaluation samples, provider adapters, UI polish, regression coverage).
- **Roadmap**: [docs/ROADMAP.md](docs/ROADMAP.md) lists what is next and what is explicitly out of scope; PRs are welcome there.
- **Open a PR**: see the hard constraints and checklist in [CONTRIBUTING.md](.github/CONTRIBUTING.md); run `npm run check && npm test` locally.
- **Security issues**: do not open a public issue; report privately via [SECURITY.md](.github/SECURITY.md).
- **Code of conduct**: [CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md).

Release flow: push a `vX.Y.Z` tag → CI validates and publishes to npm → a GitHub Release is generated automatically → the Discover index is rebuilt. Maintainer details are in [docs/PUBLISHING.md](docs/PUBLISHING.md) ([中文](docs/PUBLISHING.zh.md)).

## Development

```bash
npm install
npm test            # offline unit tests
npm run check       # client bundle sync check + syntax checks
npm run build:client
```

## License

[MIT](LICENSE)
