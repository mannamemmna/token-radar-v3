# token-radar-v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mannamemmna/token-radar-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mannamemmna/token-radar-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: the 200 most valuable pre-token DeFi protocols, ranked by a peer-multiple model over one sealed DefiLlama snapshot, with a filterable board, a per-protocol dossier and a farm plan for each row.

## Run it

```sh
node main.ts
```

The build reads `input/snapshot.json`, writes `board.json`, `data.js` and `dossier.json` to `/output` (set `MAKEFUN_OUTPUT_DIR=out` to keep them in the repository instead), and copies `dashboard/` and `screenshots/` alongside them. The page needs no network: `dashboard/app.js` renders only what `data.js` carries.

---

<sub>Entered on [make.fun](https://make.fun/?ref=y7cjn3nn&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
