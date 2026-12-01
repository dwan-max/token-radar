# Token Radar — model fit-1

## What the board ranks

Every protocol in the sealed snapshot (758, as of 2026-11-14) that records no
token and is not a wrapped, staked or bridged product of a token that already
trades: **198 rows**, including all 40 on the snapshot's watchlist (TVL ≥ $50M).
The 24 largest live-token protocols are shown apart at market value; every
other protocol the board leaves out is listed in the Audit tab with its reason.

## The value model

```
log(mcap) = intercept + slope × log(TVL)
implied   = exp(log(mcap))
```

Fitted on every run by least squares on the 128 protocols that record a
market cap. On this snapshot: intercept **6.96**, slope **0.52**, R² **0.19**,
residual σ **2.09** log points. No protocol, category or chain is ever
special-cased, and no constant is hand-set — the intercept, slope and spread
are all read off the snapshot at run time.

The 90% interval is implied × exp(±1.645 × σ), about ×31 either way. It is
wide because live multiples scatter from 0.01× to over 10× TVL. A board that
pretended otherwise would be lying.

A per-category effect was tried and dropped: it lifts in-sample R² to 0.32
but hurts leave-one-out (miss ×3.81 with it, ×3.40 without) and does not help
walk-forward. Growth, age, chain count and a listing-date trend as fitted
terms were tried too, with and without ridge shrinkage — none of them beat
the plain global curve out of sample, so the board uses it.

## Launch odds (separate from value)

The empirical rate at which protocols of a given age already have a token,
shrunk k=5 toward the global rate: 0–180 days 26%, 180–365 days 40%,
365–730 days 38%, 730–1100 days 55%, over 1100 days 79%. Expected value =
implied × odds. The board ranks by implied value; the page also sorts by
expected value, and the Farm planner lists the top 10 by expected value.

## Validation (computed on every run, from the snapshot alone)

- **Walk-forward miss ×3.25** (pooled): dated comps ordered by listing date,
  expanding-window folds at 50/60/70/80% train, fit on the earlier protocols,
  predict the later ones; the median |log(pred/actual)| as a multiple.
  Per fold: ×3.06 / ×2.89 / ×3.41 / ×4.98. The last fold is the worst: its
  19 newest protocols include several wild multiples (one at 400× TVL, one
  at 36×), which no curve fitted on earlier data can foresee.
- **Leave-one-out miss ×3.40** over all 128 comps; the 90% interval covers
  **89.8%** of comps leave-one-out (target 90%).
- **Brier 0.219** for the launch odds (5-fold by listing date), vs 0.250 for
  a flat 0.5 and 0.251 for the global rate.

## Ablation — the same walk-forward folds

| model | walk-forward miss |
|---|---|
| starter: TVL × 0.25 × growth × maturity (fixed constants) | ×5.29 |
| category median mcap/TVL multiple, shrunk k=5 | ×5.11 |
| **fit-1: global log-log curve (chosen)** | **×3.25** |

## Farm plans

Seven steps per protocol, derived from its own category, chains, TVL and age:
a fresh wallet, the category's main action (capital $50–$250 by TVL, gas by
main chain), a second, different qualifying action, one action a week, a
30–60 day hold by age, a check of the protocol's own points page, and the
category's due diligence before exit and logging.

## Limits, stated plainly

The model does not predict whether or when a protocol launches a token — the
snapshot carries no launch dates, and the odds are a historical rate, not a
forecast. It does not see points programmes, team plans or venture terms.
Implied values are the model's own arithmetic, never a promise, and nothing
here is financial advice. A protocol "records no token" when its DefiLlama
record carries none; it may still have one the record does not carry.
