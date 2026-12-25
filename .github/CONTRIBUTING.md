# Contributing to dsh-consult-advisor

[English](CONTRIBUTING.md) · [简体中文](../docs/CONTRIBUTING.zh.md)

This is the DSH advisor-mode plugin: pair any two models as a main model plus an independent advisor that reviews conversation context (bounded by byte budget and compaction mode) and only returns written advice. The codebase is small, but cross-vendor routing, redaction, contract observation, and UI hot updates regress easily, so read this page before contributing.

## Local development

```bash
git clone https://github.com/brokenstring777/dsh-consult-advisor.git
cd dsh-consult-advisor
npm install          # required for the full test suite: installs @deepseek-ai/schemastery (peer/runtime dep) + devDependencies
npm test             # offline unit tests (test files importing index.js fail to load without npm install)
npm run check        # client bundle sync check + syntax checks
npm run build:client # regenerate client.js after editing client-src/
```

Install into a local profile for development (linked, not published):

```bash
dsh plugin --profile desktop add "link:$PWD"
```

## Code layout

| Location | Responsibility |
|---|---|
| `index.js` | Host entry: registers the tool, slash command, system prompt section, proactive patrol, probe and stats routes |
| `src/` | Logic modules (config normalization, conversation rebuild, redaction, route contract, state, runtime) |
| `client-src/` | 7 browser-side source modules (text / styles / catalog / model browser / single-page capsule / review row / entry; no settings section is registered) |
| `client.js` | **Generated artifact**, assembled by `npm run build:client` from `client-src/`; do not edit by hand |
| `scripts/build-client.mjs` | Dependency-free frontend bundler; `--check` verifies the artifact matches the sources |
| `evaluation/` | Evaluation scripts and historical validation records; not part of the runtime |

## Hard constraints (confirm before changing code)

1. **`client.js` is generated**. Edit `client-src/` only, then run `npm run build:client`; `npm run check` blocks commits with a stale bundle.
2. **The advisor has no tools and no execution rights**. It receives only the rebuilt conversation text and a system prompt; never give it tools.
3. **All outbound sends go through `src/outbound.js`**. Redaction (`redactBeforeSend`) and credential policy (`secretPolicy`) live in that shared pipeline; do not duplicate them elsewhere.
4. **UTF-8 truncation must be O(1)**. Use `cutToBytes` / `cutToBytesKeepingEnds` from `src/redaction.js`; never write a per-character `slice` loop.
5. **The system prompt uses `order: 10300`** (tail) to avoid breaking the main model's prefix cache.
6. **Tool-free advisor boundary**. The advisor uses a standard tool-free LLM route by default (`tools: []` plus a hard tool-call guard in `src/advisor-client.js`); sandboxing and retries of third-party CLI bridge plugins are owned by those plugins.
7. **`cordis.patch.yml` stays pure ASCII** so GBK-locale shells cannot corrupt YAML quotes.

## Before opening a PR

```bash
npm run check
npm test
```

Use imperative first lines in commit messages (`Fix: ...` / `Feat: ...` / `Docs: ...`) and explain why, not just what. One PR does one thing; if the change touches redaction, route contracts, or conversation rebuild, state in the PR body what you verified.

## Want to help but not sure where to start

These areas are friendly to newcomers; open an issue to claim one:

| Area | Description |
|---|---|
| Docs / translation | Keep README and `docs/DETAIL*.md` consistent across English and Chinese; add UI text locales |
| Evaluation samples | Add cross-scenario samples to `evaluation/samples-v3.json` (writing, trade-offs, data analysis) |
| Provider adapters | Let more model routes serve as the advisor and fill in route-contract observation branches |
| UI experience | Usability, keyboard access, and dark theme in the single-page capsule and model menu |
| Regression coverage | Add edge cases for `src/redaction.js` and `src/conversation.js` |

Just leave a comment on the issue to claim it; no assignment is needed.

## Code of conduct

Participation means agreeing to the [Code of Conduct](CODE_OF_CONDUCT.md) ([简体中文](../docs/CODE_OF_CONDUCT.zh.md)).
