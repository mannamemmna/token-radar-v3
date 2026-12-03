# token-radar-v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mannamemmna/token-radar-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mannamemmna/token-radar-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: 198 pre-token DeFi protocols ranked by the value a token would carry if the
protocol were priced like its peers. One sealed DefiLlama snapshot in, one ranked board plus a
static, filterable dashboard out. Every row also carries a farm plan written from that protocol's
own chains, category and trend — what to deposit, on which venue, what pays the points, and when to
leave.

The model knows no protocol names. One rule scores every protocol, so a row cannot be promoted by
being famous; the watchlist is the floor of the board, not the whole board (40 watchlist rows plus
the 158 most valuable protocols outside it that record no token yet).

## The model

For every protocol that already has a token (`mcap_usd > 0` and `tvl_usd > 0`), the ratio is
`market cap / TVL`. The radar takes the median of that ratio inside each category, using only
categories with at least five tokenized samples; every other category falls back to the global
median over all tokenized protocols. The row's multiple and its sample count are printed in the
detail view, and the Method panel lists the medians actually used.

```
base    = tvl_usd × median(peer multiple)
implied = base × chains × trend × age        (clamped to 0 < value ≤ 1e14 dollars)
```

| factor | rule |
| --- | --- |
| chains | 1 chain → 1.00, 2–3 → 1.05, 4+ → 1.10 |
| trend | `change_7d` missing → 1.00, else `1 + clamp(change_7d, −15, +15) / 100 × 0.6` |
| age | listed under 180 days ago → 1.10, over 1500 days → 0.95, missing → 1.00 |

Wrapped and restaked products of an already-live token are left off the board: they would rank high
on TVL while their blank token fields are an artefact of the wrapper.

## The dashboard

`dashboard/` is three files and no network: no fetch, no framework, no inline image. `data.js` is
written by the build, so the page renders from one payload. Sticky header with the four headline
numbers, an always-visible filter bar (search, category, chain, sort, minimum TVL, watchlist only),
a sticky-header board with tabular numbers, a detail drawer with the factor arithmetic, the five
largest tokenized peers and the numbered farm plan, and a Method panel at the bottom.

## Run it

```sh
node main.ts
```

The build reads the sealed snapshot at `/input/snapshot.json`, writes `board.json`, `data.js` and
`dossier.json` to `/output` (set `MAKEFUN_OUTPUT_DIR=out` to keep them in the repository instead),
and copies `dashboard/` and `screenshots/` alongside them. The snapshot is competition data, mounted
by the grader and never committed here; point a local run at it with `--input <snapshot.json>`.
`node main.ts --input ../input/snapshot.json --output out` is the reproduction command used for the
entry in this repository.

| file | what it is |
| --- | --- |
| `main.ts` | CLI: parse the snapshot, build the radar, assert the rank and value invariants, write the outputs |
| `lib/model.ts` | the scoring model, the peer medians and the farm-plan generator |
| `dashboard/` | `index.html`, `app.css`, `app.js` — the static board, 28 KB of source |
| `out/board.json` | the ranked board: rank, implied value, multiple, factors, farm steps |
| `out/dossier.json` | the build dossier, with the dashboard source and the three screenshots |
| `screenshots/` | the board, a detail view and a filtered view |

## Caveat

A token may never be issued. The multiple is the entry's claim, not a forecast: the board ranks
which protocol would be worth the most *if* it launched, not which one is most likely to launch.
