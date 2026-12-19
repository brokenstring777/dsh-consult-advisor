# Publishing overview (English summary)

> Chinese documentation is authoritative (D3). Read [发布手册（中文）](PUBLISHING.zh.md) for the complete checklist.

- Release artifacts come from the npm package whitelist in `package.json` (`files`); source, tests, evaluation and scripts directories are not all shipped.
- Market detail pages require `assets/` preview images, `icon.svg`, `screenshots.json`, `locale/*.json` and README files; do not remove them as "non-runtime" files without validating market rendering.
- `npm test`, `npm run check`, `npm pack --dry-run --json --ignore-scripts` and market index validation are the minimum release gates.
- The market index entry should point at a published npm version; release notes and version metadata must match the package version.
- D2 decision: evaluation remains in this repository, isolated from runtime; it is not moved by this slimming round.

## Safety boundary (unchanged by packaging)

- Outbound context still goes through the shared redaction and credential policy before sending.
- Explicit audit always requires whole-pack confirmation, and a feasible multi-batch plan always requires confirmation; packaging and release settings do not lower these floors.
- Failures, timeouts and unconfirmed sends remain visible terminal outcomes; they are never recorded as delivered advice or a pass.

For exact commands, workflows and rollback steps, see [PUBLISHING.zh.md](PUBLISHING.zh.md).
