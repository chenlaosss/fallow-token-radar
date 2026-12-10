# fallow-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/chenlaosss/fallow-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/chenlaosss/fallow-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Fallow is a token-launch radar for protocols that still record no token. It fits a Theil-Sen size curve to the listed protocols in the sealed snapshot, reads each pre-token protocol's base multiple off that curve at its own TVL, then applies a peer premium shrunk from its category toward a family of related categories and the global pool, plus a chain factor estimated from listed peers on the chains it actually uses. The board ranks the full watchlist and the other pre-token names, each with a confidence score and a farm plan taken from that protocol's chains, seven-day change, TVL band, listing age, and confidence.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
