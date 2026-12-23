# CI audit baselines

| id | page, width | finding | severity | disposition | evidence or reason | owner | review date |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CI1 | Site-wide CSS and legacy head styles | The token-coverage audit reports 171 literal colours and font declarations. | warning | deferred | `npm run audit:token-coverage` exits 1 on the pre-CI main commit `bc19de0`. Resolve the baseline before making this audit blocking. | integrator | 2027-02-19 |
| CI2 | All public routes at the configured widths | The standalone site audit reports existing text-measure and spacing findings. | warning | deferred | [V4–V7 in the harness adoption ledger](../2026-12-22-site-harness/visual-ledger.md) record these layout constraints. The required Playwright suite fails if findings grow beyond its [per-route and viewport baseline](../../../nextjs-site/tests/e2e/site-harness-layout-baseline.json). The standalone audit reports findings and still blocks CI on tool or browser errors. | integrator | 2027-02-19 |
| CI3 | Production dependency lockfile | The production npm audit reports seven affected packages on the pre-CI main commit. | high | fixed | `npm audit --omit=dev` reported one critical, four high, and two moderate affected packages on `bc19de0` and zero after updating the lockfile to Next.js 16.5.3. CI now requires the production audit to pass. | | |
