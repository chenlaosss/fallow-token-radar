# fallow-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/chenlaosss/fallow-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/chenlaosss/fallow-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Fallow is a token launch radar: it prices protocols that have not issued a token yet from listed peers in the same DefiLlama snapshot (a Theil-Sen fit of market-cap/TVL against TVL over 102 listed peers, with category, seasoning, momentum and chain adjustments), ranks 198 pre-token protocols, and gives every row a confidence score, a written rationale and a concrete farm plan. The dashboard is fully offline and self-contained.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

---

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
