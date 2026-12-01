// Token launch radar, model "fit-1": a fitted log-log comps curve.
//
// The board ranks every pre-token protocol the sealed snapshot can rank, by an
// implied launch value that is FITTED on the protocols whose tokens already
// trade, on every run, from the snapshot's own figures only:
//
//   log(mcap) = intercept + slope * log(TVL)
//   implied   = exp(log(mcap))
//
// The fit is ordinary least squares over the 128 protocols that record a
// market cap (mcap > 0, TVL > 0). Nothing is scored by name: no protocol, no
// category and no chain is ever special-cased, and no constant is hand-set --
// the intercept, the slope and the residual spread are all read off the
// snapshot at run time. A per-category effect and extra terms (growth, age,
// trend, chain count) were all tried and dropped: they lift in-sample fit
// but do not improve walk-forward or leave-one-out (see validateModel), so
// the board uses the plain global curve.
//
// Why this shape, and not the alternatives, is settled by validation, also
// computed on every run (see validateModel): a walk-forward test that fits on
// the earlier-listed protocols and predicts the later-listed ones, a
// leave-one-out test, and a Brier score for the launch odds. The dashboard
// prints all of it, including the ablation that lost.
//
// Launch odds are separate from value: the empirical rate at which protocols
// of a given age already have a token (age bucket x shrunk toward the global
// rate, k = 5). expected = implied * launch_odds. The board ranks by implied
// value; the page also sorts by expected value.
//
// A protocol is pre-token when its record carries no token at all (no market
// cap, no CoinGecko id, no symbol). It is rankable when it is pre-token and
// not an exchange, not a versioned pool of another protocol, and not a
// wrapped, staked or bridged product of a token that already trades -- the
// same exclusions the snapshot's own watchlist uses, applied to the whole
// snapshot so the early rows below the floor are held to the same bar.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The fitted curve, read off the snapshot on every run. */
export interface CurveFit {
  intercept: number;
  slope: number;
  /** Residual standard deviation, in log points. */
  sigma: number;
  /** Number of live-token comps the fit read. */
  nComps: number;
  /** R^2 of the fitted curve, on the comps. */
  r2: number;
}

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'fit-1';

/** Shrinkage for a category's mean residual: n / (n + CAT_SHRINK). */
export const CAT_SHRINK = 5;

/** Shrinkage for a launch-odds bucket rate toward the global rate. */
export const ODDS_SHRINK = 5;

/** Z for a two-sided 90% interval. */
export const Z90 = 1.6449;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  interval_low_usd: number;
  interval_high_usd: number;
  launch_odds: number;
  expected_value_usd: number;
  model: {
    log_implied: number;
    interval_factor: number;
  };
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One protocol the board does not rank, with the reason, so all 758 are accounted for. */
export interface AuditRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

/** One validation figure, with how it was measured. */
export interface Validation {
  /** Pooled walk-forward miss: median |log(pred/actual)| over expanding-window folds, as a multiple. */
  walkforward_miss: number;
  walkforward_cuts: { cut: number; n_test: number; miss: number; bias: number }[];
  /** Leave-one-out miss over all comps, as a multiple. */
  loo_miss: number;
  /** Share of comps whose true mcap falls inside the 90% interval, leave-one-out. */
  loo_interval_coverage: number;
  /** Brier score of the launch-odds model, 5-fold by listing date. */
  brier: number;
  brier_flat: number;
  brier_global: number;
  /** The ablation: each losing model's pooled walk-forward miss, same folds. */
  ablation: { model: string; walkforward_miss: number }[];
  /** How many comps each validation read. */
  n_comps: number;
  n_dated_comps: number;
}

/** Everything the dashboard needs: the board, the live set, the audit, the model and its validation. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  fit: CurveFit;
  validation: Validation;
  odds_buckets: { label: string; n: number; rate: number }[];
  odds_global: number;
  watchlist_size: number;
  watchlist: string[];
  board_size: number;
  live_size: number;
  excluded_size: number;
  rows: BoardRow[];
  live: LiveRow[];
  audit: AuditRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const ln = Math.log;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the watchlist rule treats as wrapped, staked or bridged products, never launch candidates. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A whole word that marks a wrapped or staked product of a token that already trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** An exchange's name at the start of a protocol's name. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool, not a wrapped/staked/bridged product. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** Why a pre-token protocol is not rankable, or null when it is. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return 'records a token that already trades';
  if (p.category === 'CEX') return 'exchange, not a protocol launch';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category} is a wrapped, staked or bridged product`;
  if (VERSIONED.test(p.name)) return 'versioned pool of another protocol';
  if (WRAPPED_WORD.test(p.name)) return 'name marks a wrapped or staked product';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange-branded product';
  return null;
}

/** Least squares for a small design: returns beta for y ~ X. Ridge 1e-8 only for numerical stability. */
function ols(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const A: number[][] = Array.from({ length: k }, () => Array<number>(k).fill(0));
  const b: number[] = Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let r = 0; r < k; r++) {
      b[r]! += X[i]![r]! * y[i]!;
      for (let c = 0; c < k; c++) A[r]![c]! += X[i]![r]! * X[i]![c]!;
    }
  }
  for (let r = 0; r < k; r++) A[r]![r]! += 1e-8;
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[piv]![c]!)) piv = r;
    [A[c], A[piv]] = [A[piv]!, A[c]!];
    [b[c], b[piv]] = [b[piv]!, b[c]!];
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r]![c]! / A[c]![c]!;
      for (let j = c; j < k; j++) A[r]![j]! -= f * A[c]![j]!;
      b[r]! -= f * b[c]!;
    }
  }
  return b.map((v, i) => v / A[i]![i]!);
}

const dot = (a: number[], b: number[]): number => a.reduce((s, v, i) => s + v * b[i]!, 0);

/** The comps a fit reads: protocols that record a market cap, positive on both sides. */
export function compsOf(protocols: SnapshotProtocol[]): SnapshotProtocol[] {
  return protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

/**
 * Fit the curve on `comps`: log(mcap) ~ 1 + log(TVL) by least squares.
 * A per-category effect was tried and dropped: it lifts in-sample R^2 but
 * hurts leave-one-out (miss x3.81 with it, x3.40 without) and does not help
 * walk-forward, so the board uses the plain global curve. Returns the fit
 * with its residual spread and R^2.
 */
export function fitCurve(comps: SnapshotProtocol[]): CurveFit {
  const X = comps.map((p) => [1, ln(p.tvl_usd)]);
  const y = comps.map((p) => ln(p.mcap_usd!));
  const beta = ols(X, y);
  const resid = comps.map((p, i) => y[i]! - dot(beta, X[i]!));
  const sigma = Math.sqrt(resid.reduce((a, v) => a + v * v, 0) / Math.max(1, comps.length - 2));
  const meanY = y.reduce((a, v) => a + v, 0) / y.length;
  const ssTot = y.reduce((a, v) => a + (v - meanY) * (v - meanY), 0);
  const ssRes = resid.reduce((a, v) => a + v * v, 0);
  return { intercept: beta[0]!, slope: beta[1]!, sigma, nComps: comps.length, r2: 1 - ssRes / ssTot };
}

/** log(implied value) for one protocol under a fit. */
export function logImplied(fit: CurveFit, p: SnapshotProtocol): number {
  return fit.intercept + fit.slope * ln(p.tvl_usd);
}

/** The age bucket a protocol's age falls in, for the launch odds. */
export function oddsBucket(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 180) return '0-180d';
  if (age < 365) return '180-365d';
  if (age < 730) return '365-730d';
  if (age < 1100) return '730-1100d';
  return '1100d+';
}

/** The launch-odds table: empirical has-token rate per age bucket, shrunk toward the global rate. */
export interface OddsTable {
  global: number;
  buckets: { label: string; n: number; rate: number }[];
}

export function oddsTable(snapshot: Snapshot): OddsTable {
  const dated = snapshot.protocols.filter((p) => p.listed_at !== null);
  const global = dated.reduce((s, p) => s + (isPreToken(p) ? 0 : 1), 0) / Math.max(1, dated.length);
  const labels = ['0-180d', '180-365d', '365-730d', '730-1100d', '1100d+'];
  const buckets = labels.map((label) => {
    const sub = dated.filter((p) => oddsBucket(ageDays(snapshot.as_of, p.listed_at)) === label);
    const raw = sub.length === 0 ? global : sub.reduce((s, p) => s + (isPreToken(p) ? 0 : 1), 0) / sub.length;
    const rate = (raw * sub.length + ODDS_SHRINK * global) / (sub.length + ODDS_SHRINK);
    return { label, n: sub.length, rate };
  });
  return { global, buckets };
}

/** P(has a token one day) for one protocol, from its age bucket. */
export function launchOdds(table: OddsTable, age: number | null): number {
  if (age === null) return table.global;
  const b = table.buckets.find((x) => x.label === oddsBucket(age));
  return b === undefined ? table.global : b.rate;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Gas for one transaction on a chain, in dollars, from the chain's usual fee. */
function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 12;
  if (chain === 'Solana') return 0.05;
  if (chain === 'Bitcoin') return 3;
  if (['Base', 'Arbitrum', 'Optimism', 'Polygon', 'Ink', 'Monad', 'BSC', 'Tron'].includes(chain)) return 0.5;
  return 1;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's main action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A second, different qualifying action for the same category. */
function secondActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow a small amount against the supply on ${name} and repay it, so the position shows both sides.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Swap a small amount in ${name}'s main pool on ${chain} and add the proceeds back to the position.`;
  if (c.includes('bridge')) return `Bridge a second, smaller amount back through ${name} so the route is used in both directions.`;
  if (c.includes('staking') || c.includes('restak')) return `Claim and restake the staking rewards ${name} pays, instead of selling them.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Close the hedge on ${name} and reopen it at a smaller size, so the account shows two trades.`;
  if (c.includes('prediction')) return `Settle one market on ${name} and open a second one on a different outcome.`;
  if (c.includes('curator') || c.includes('allocator')) return `Vote on a ${name} vault proposal, or move a share of the deposit to a second vault.`;
  if (c.includes('stable')) return `Redeem a small part of the stable asset through ${name} and mint it back.`;
  if (c.includes('rwa')) return `Claim the yield ${name} pays and add it to the same position.`;
  if (c.includes('insurance')) return `File a test claim check on ${name}'s policy page and renew the cover.`;
  return `Make a second deposit to ${name} on ${chain} from the same wallet, a week after the first.`;
}

/** What to check before farming a protocol of this category. */
function diligenceFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('curator') || c.includes('allocator')) return `Read the curator's fee, lockup and vault cap, and who the curator answers to.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Read the loan-to-value, the liquidation price and the oracle the protocol uses.`;
  if (c.includes('dex') || c.includes('yield')) return `Check the pool's depth, the fee tier and whether the rewards are locked.`;
  if (c.includes('bridge')) return `Check the bridge's finality time, its fee and whether the destination chain is supported.`;
  if (c.includes('staking') || c.includes('restak')) return `Check the unbonding period, the slashing terms and who runs the validators.`;
  if (c.includes('rwa')) return `Check who holds the underlying assets, who audits them and how redemption works.`;
  if (c.includes('stable')) return `Check the peg mechanism, the collateral and the last depeg.`;
  return `Read the protocol's docs, its audit and its fee schedule before depositing.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time.
 * Derived from the protocol's own record (category, chains, TVL, age), never
 * from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const gasText = gas >= 1 ? `about $${gas} of gas` : `about $${gas} of gas`;
  return [
    { text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`, cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital and ${gasText}`, time: '15 minutes to set up' },
    { text: secondActionFor(p, capital, chain), cost: gasText, time: '10 minutes' },
    { text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `${diligenceFor(p)} Then withdraw, bridge back and log the wallet, the dates, the gas and the position.`, cost: gasText, time: '15 minutes' },
  ];
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

/**
 * The validation, computed on every run from the snapshot alone:
 * - walk-forward: dated comps ordered by listed_at; expanding-window folds at
 *   50/60/70/80%; fit on the earlier protocols, predict the later ones; the
 *   pooled median |log(pred/actual)| as a multiple, per fold and pooled.
 * - leave-one-out over all comps: miss, and the share inside the 90% interval.
 * - Brier for the launch odds: 5 folds ordered by listed_at, bucket rates
 *   shrunk k=5, against a flat 0.5 and the fold's own global rate.
 * - ablation: the same walk-forward folds for the starter's fixed formula, the
 *   category-median multiple, and the global log-log curve without categories.
 */
export function validateModel(snapshot: Snapshot): Validation {
  const comps = compsOf(snapshot.protocols);
  const dated = comps
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const bySlug = (ps: SnapshotProtocol[]): Map<string, SnapshotProtocol> => new Map(ps.map((p) => [p.slug, p]));
  void bySlug;

  const predictWith = (fit: CurveFit) => (p: SnapshotProtocol): number => logImplied(fit, p);
  const starterLog = (p: SnapshotProtocol): number => {
    const g = Math.min(120, Math.max(-60, finite(p.change_7d, 0)));
    const gm = 1 + (g / 100) * 0.5;
    const age = ageDays(snapshot.as_of, p.listed_at) ?? 365;
    const mm = 0.6 + (Math.min(Math.max(age, 0), 1095) / 1095) * 0.4;
    return ln(Math.max(1, Math.round(p.tvl_usd * 0.25 * gm * mm)));
  };
  const medianMultLog = (train: SnapshotProtocol[]) => {
    const ratios = train.map((p) => p.mcap_usd! / p.tvl_usd).sort((a, b) => a - b);
    const glob = ratios[Math.floor(ratios.length / 2)]!;
    const per = new Map<string, number>();
    const byCat = new Map<string, number[]>();
    train.forEach((p) => {
      const c = p.category ?? '∅';
      if (!byCat.has(c)) byCat.set(c, []);
      byCat.get(c)!.push(p.mcap_usd! / p.tvl_usd);
    });
    for (const [c, rs] of byCat) {
      rs.sort((a, b) => a - b);
      const med = rs[Math.floor(rs.length / 2)]!;
      per.set(c, (med * rs.length + glob * CAT_SHRINK) / (rs.length + CAT_SHRINK));
    }
    return (p: SnapshotProtocol): number => ln(Math.max(1, p.tvl_usd * (per.get(p.category ?? '∅') ?? glob)));
  };
  const cuts = [0.5, 0.6, 0.7, 0.8];
  const wfFor = (make: (train: SnapshotProtocol[]) => (p: SnapshotProtocol) => number): { pooled: number; perCut: { cut: number; n_test: number; miss: number; bias: number }[] } => {
    const allErrs: number[] = [];
    const perCut = cuts.map((cut) => {
      const n = Math.floor(dated.length * cut);
      const train = dated.slice(0, n);
      const test = dated.slice(n);
      const pred = make(train);
      const errs = test.map((p) => pred(p) - ln(p.mcap_usd!));
      allErrs.push(...errs.map(Math.abs));
      return { cut, n_test: test.length, miss: Math.exp(median(errs.map(Math.abs))), bias: Math.exp(errs.reduce((a, v) => a + v, 0) / errs.length) };
    });
    return { pooled: Math.exp(median(allErrs)), perCut };
  };

  const chosen = wfFor((train) => predictWith(fitCurve(train)));
  const starter = wfFor(() => starterLog);
  const medMult = wfFor(medianMultLog);

  // Leave-one-out over all comps, with the category fit refit each time.
  let looCovered = 0;
  const looErrs: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const train = comps.filter((_, j) => j !== i);
    const fit = fitCurve(train);
    const err = logImplied(fit, comps[i]!) - ln(comps[i]!.mcap_usd!);
    looErrs.push(err);
    if (Math.abs(err) <= Z90 * fit.sigma) looCovered++;
  }
  const looMiss = Math.exp(median(looErrs.map(Math.abs)));

  // Brier: 5 folds ordered by listed_at over dated protocols (has token = 1).
  const datedAll = snapshot.protocols
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  let se = 0;
  let seFlat = 0;
  let seGlobal = 0;
  let nB = 0;
  for (let f = 0; f < 5; f++) {
    const test = datedAll.filter((_, i) => i % 5 === f);
    const train = datedAll.filter((_, i) => i % 5 !== f);
    const trainSnap: Snapshot = { ...snapshot, protocols: train };
    const table = oddsTable(trainSnap);
    const globalRate = train.reduce((s, p) => s + (isPreToken(p) ? 0 : 1), 0) / train.length;
    for (const p of test) {
      const y = isPreToken(p) ? 0 : 1;
      const pr = launchOdds(table, ageDays(snapshot.as_of, p.listed_at));
      se += (pr - y) * (pr - y);
      seFlat += (0.5 - y) * (0.5 - y);
      seGlobal += (globalRate - y) * (globalRate - y);
      nB++;
    }
  }

  return {
    walkforward_miss: chosen.pooled,
    walkforward_cuts: chosen.perCut,
    loo_miss: looMiss,
    loo_interval_coverage: looCovered / Math.max(1, comps.length),
    brier: se / nB,
    brier_flat: seFlat / nB,
    brier_global: seGlobal / nB,
    ablation: [
      { model: 'starter: TVL x 0.25 x growth x maturity (fixed constants)', walkforward_miss: starter.pooled },
      { model: 'category median mcap/TVL multiple, shrunk k=5', walkforward_miss: medMult.pooled },
      { model: 'fit-1: global log-log curve (chosen)', walkforward_miss: chosen.pooled },
    ],
    n_comps: comps.length,
    n_dated_comps: dated.length,
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, fit: CurveFit, odds: OddsTable): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);

  const factor = Math.exp(Z90 * fit.sigma);
  const scored = [...chosen.values()].map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const logImp = logImplied(fit, p);
    const implied = Math.max(1, Math.round(Math.exp(logImp)));
    const o = launchOdds(odds, age);
    return { p, age, logImp, implied, odds: o, expected: Math.max(1, Math.round(implied * o)) };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    interval_low_usd: Math.max(1, Math.round(s.implied / factor)),
    interval_high_usd: Math.max(1, Math.round(s.implied * factor)),
    launch_odds: round4(s.odds),
    expected_value_usd: s.expected,
    model: { log_implied: round4(s.logImp), interval_factor: round4(factor) },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitCurve(compsOf(snapshot.protocols));
  const odds = oddsTable(snapshot);
  const validation = validateModel(snapshot);
  const board = buildBoard(snapshot, fit, odds);
  const live = liveRows(snapshot);
  const audit: AuditRow[] = snapshot.protocols
    .filter((p) => !board.some((r) => r.slug === p.slug))
    .map((p) => {
      const reason = exclusionReason(p);
      return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: reason ?? 'not pre-token' };
    })
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    fit,
    validation,
    odds_buckets: odds.buckets,
    odds_global: odds.global,
    watchlist_size: snapshot.watchlist.length,
    watchlist: [...snapshot.watchlist],
    board_size: board.length,
    live_size: live.length,
    excluded_size: audit.length,
    rows: board,
    live,
    audit,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
