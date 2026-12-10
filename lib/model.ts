// Fallow's valuation model. One sealed snapshot in, one ranked board out.
//
// The board is only protocols that record no token (no market cap, no CoinGecko id, no symbol).
// Listed protocols — those with a market cap — are the comparable set. They price the curve and
// never take a rank. A protocol name is never an input.
//
//   size       = exp(intercept + slope * ln(TVL))
//                Theil-Sen fit of ln(mcap/TVL) on ln(TVL), CEX excluded,
//                multiples outside 0.02x..25x dropped, then clamped to 0.025x..2x
//   premium    = clamp(pull * categoryResidual + (1 - pull) * broaderResidual, 0.55, 2.2)
//                residual = peer multiple / size(peer TVL), each residual clamped to 0.4..2.5
//                pull is 0 at 0 or 1 category peer, 0.05 at 2, 0.14 at 3, 0.30 at 4,
//                and n/(n+2) once the category has 5 or more (capped at 0.90)
//                broaderResidual is the family median when the family is a real superset
//                of at least 4 priced peers, otherwise the global median (the size curve)
//   seasoning  = 0.92 when listed_at is missing, else 0.88 + 0.14 * min(age_days, 1460) / 1460
//   momentum   = 0.97 when the 7-day change is missing
//                0.92 when the change is above +250% or below -80% (a one-week shock)
//                otherwise clamp(0.82, 1.24, abs * relative)
//                abs = 1 + 0.35 * clamp(change, -40, 60) / 100
//                relative = 1 + 0.20 * clamp(change - categoryMedian, -25, 35) / 100
//                category median needs 3 prints; otherwise the snapshot median is used
//   chain      = geometric mean of the protocol's per-chain factors
//                each chain: weighted median residual of priced peers deployed on it,
//                a multi-chain peer weighted 1/n on each of its chains,
//                shrink = support/(support+4), and support under 3 is multiplied by (support/3)^2
//                factor clamped to 0.68..1.42; chains count equally (no per-chain TVL in the snapshot)
//   implied    = max(1, round(TVL * size * premium * seasoning * momentum * chain))
//
// peer_source is category when that category has at least 5 priced peers, family when the
// broader set is the family, and global when the size curve stands alone. peer_n is the count
// at that source. Confidence is a separate 0-100 score. A category with one priced peer cannot
// score as high confidence, and its pull is too small to outrank a well-covered protocol by itself.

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

/** The five factors the page multiplies, already rounded to 6 decimals. */
export interface Parts {
  size_multiple: number;
  category_premium: number;
  seasoning: number;
  momentum: number;
  chain: number;
}

/** One confidence component. The row's confidence is their sum. */
export interface Signal {
  label: string;
  points: number;
  note: string;
}

/** Which book a row sits in. The watchlist is the floor, not the whole board. */
export type Book = 'watchlist' | 'above-floor' | 'below-floor';

/** Where the premium's peers came from. */
export type PeerSource = 'category' | 'family' | 'global';

/** One chain's shrunk residual, as it entered the protocol's geometric mean. */
export interface ChainEvidence {
  chain: string;
  support: number;
  peers: number;
  residual: number;
  factor: number;
}

/** One ranked row. Extra keys are allowed on board.json; the page reads these. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  chain_count: number;
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  book: Book;
  implied_value_usd: number;
  confidence: number;
  confidence_label: 'high' | 'medium' | 'low';
  /** Weight on the category residual. 0 when the category has one priced peer or none. */
  category_quality: number;
  parts: Parts;
  peer_source: PeerSource;
  /** Priced peers at peer_source: the count that actually set the premium. */
  peer_n: number;
  peer_family: string;
  category_peer_n: number;
  family_peer_n: number;
  category_pull: number;
  category_residual: number;
  broader_residual: number;
  /** Blended residual before the premium clamp. */
  peer_residual: number;
  trend_median: number | null;
  trend_scope: 'category' | 'snapshot' | 'none';
  chain_evidence: ChainEvidence[];
  farm_chain: string;
  farm_second_chain: string | null;
  farm_capital_usd: number;
  farm_hold_days: number;
  farm_gas_usd: number;
  rationale: string;
  signals: Signal[];
  farm_steps: string[];
}

/** A listed protocol used to fit the curve. Not a farm target. */
export interface CompRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  change_7d: number | null;
  chain_count: number;
}

/** Fit published beside the board so the page can show the same numbers the ranks use. */
export interface Fit {
  peers: number;
  slope: number;
  intercept: number;
  cex_excluded: number;
  ratio_dropped: number;
  listed_with_mcap: number;
  multiple_low: number;
  multiple_high: number;
  global_median_multiple: number;
}

/** Counts for the page header. */
export interface Counts {
  protocols: number;
  watchlist: number;
  board: number;
  above_floor: number;
  below_floor: number;
  pre_token: number;
  structured_out: number;
  listed_with_mcap: number;
  comps: number;
  token_unpriced: number;
  high_confidence: number;
}

/** Everything the dashboard renders. */
export interface RadarData {
  model_version: string;
  as_of: string;
  source: string;
  floor_usd: number;
  counts: Counts;
  fit: Fit;
  chain_factors: ChainEvidence[];
  rows: BoardRow[];
  comps: CompRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The label the page shows. Bump it when the factors change. */
export const MODEL_VERSION = 'fallow-2';

const DAY_MS = 86_400_000;
const MULTIPLE_LOW = 0.02;
const MULTIPLE_HIGH = 25;
const SIZE_MIN = 0.025;
const SIZE_MAX = 2;
const RESIDUAL_MIN = 0.4;
const RESIDUAL_MAX = 2.5;
const PREMIUM_MIN = 0.55;
const PREMIUM_MAX = 2.2;
const CHAIN_SHRINK_K = 4;
const CHAIN_THIN = 3;
const CHAIN_MIN = 0.68;
const CHAIN_MAX = 1.42;

/**
 * Related categories share a peer family. A category with one priced name (Risk Curators
 * is the case this exists for) borrows the family's residual instead of that name's.
 * A category with no entry here is its own family, which is not broader than itself,
 * so the premium falls through to the global size curve.
 */
const FAMILY: Record<string, string> = {
  Lending: 'credit',
  'Uncollateralized Lending': 'credit',
  CDP: 'credit',
  'CDP Manager': 'credit',
  'Collateral Management': 'credit',
  'Collateral Markets': 'credit',
  'Risk Curators': 'credit',
  'Onchain Capital Allocator': 'credit',
  RWA: 'credit',
  Dexs: 'spot',
  Derivatives: 'derivatives',
  Options: 'derivatives',
  'Interest Rate Derivatives': 'derivatives',
  'Options Vault': 'derivatives',
  'Prediction Market': 'derivatives',
  'NFT Marketplace': 'collectibles',
  'OTC Marketplace': 'collectibles',
  Launchpad: 'collectibles',
  'Basis Trading': 'yield',
  Yield: 'yield',
  'Yield Aggregator': 'yield',
  Farm: 'yield',
  'Leveraged Farming': 'yield',
  'Liquidity Manager': 'yield',
  Indexes: 'yield',
  'Staking Pool': 'staking',
  'Liquid Staking': 'staking',
  Restaking: 'staking',
  'Liquid Restaking': 'staking',
  'Anchor BTC': 'staking',
  'Decentralized BTC': 'staking',
  'Restaked BTC': 'staking',
  Bridge: 'bridge',
  'Canonical Bridge': 'bridge',
  'Cross Chain Bridge': 'bridge',
  Payments: 'rails',
  'Crypto Card Issuer': 'rails',
  Chain: 'rails',
  'Stablecoin Wrapper': 'stable',
  'Dual-Token Stablecoin': 'stable',
};

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAP_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const BAD_CATEGORY = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * Desk gas card, USD for one simple transaction. These are fixed estimates: the snapshot has no
 * fee feed. A chain that is not listed falls through to "not on the card" in pickChain.
 */
const GAS_USD: Record<string, number> = {
  Ethereum: 14,
  Bitcoin: 4,
  Bitcoincash: 0.05,
  Litecoin: 0.02,
  Doge: 0.08,
  Tron: 1.5,
  Binance: 0.15,
  Solana: 0.05,
  Base: 0.2,
  Arbitrum: 0.35,
  Optimism: 0.3,
  Polygon: 0.04,
  Avalanche: 0.2,
  Scroll: 0.25,
  Linea: 0.35,
  'zkSync Era': 0.4,
  Starknet: 0.45,
  Mantle: 0.12,
  Blast: 0.18,
  Manta: 0.25,
  Metis: 0.3,
  xDai: 0.02,
  Celo: 0.04,
  Fantom: 0.08,
  Moonbeam: 0.12,
  Cronos: 0.15,
  Kava: 0.08,
  Aptos: 0.02,
  Sui: 0.03,
  Sei: 0.04,
  Near: 0.04,
  TON: 0.08,
  'Hyperliquid L1': 0.05,
  Monad: 0.25,
  Sonic: 0.1,
  Berachain: 0.15,
  Unichain: 0.2,
  Ink: 0.2,
  Soneium: 0.2,
  'World Chain': 0.18,
  Fraxtal: 0.22,
  Mode: 0.18,
  Zora: 0.2,
  'Polygon zkEVM': 0.4,
  'Arbitrum Nova': 0.08,
  Op_Bnb: 0.08,
  Cardano: 0.25,
  Algorand: 0.01,
  Hedera: 0.01,
  Stellar: 0.01,
  Ripple: 0.01,
  Polkadot: 0.12,
  Cosmos: 0.04,
  Osmosis: 0.02,
  Injective: 0.04,
  Celestia: 0.05,
  dYdX: 0.04,
  Thorchain: 0.15,
  Filecoin: 0.03,
  ICP: 0.01,
  Aurora: 0.08,
  Canto: 0.05,
  Moonriver: 0.1,
  Harmony: 0.01,
  Klaytn: 0.08,
  Ronin: 0.01,
  Taiko: 0.3,
  Morph: 0.2,
  Flare: 0.04,
  'X Layer': 0.12,
  'Plume Mainnet': 0.2,
  Plume: 0.2,
  Katana: 0.18,
  Hemi: 0.22,
  BOB: 0.3,
  Merlin: 0.2,
  Bitlayer: 0.18,
  Stacks: 0.4,
  ZetaChain: 0.15,
  CORE: 0.05,
  RSK: 0.08,
  Plasma: 0.2,
  'Robinhood Chain': 0.2,
  Mezo: 0.25,
  Noble: 0.03,
  Bittensor: 0.1,
  'Bittensor EVM': 0.3,
};

const COSMOS_WALLET = new Set(['Cosmos', 'Osmosis', 'Injective', 'Celestia', 'Sei', 'Kava', 'Noble', 'dYdX', 'Akash', 'Neutron', 'Secret']);

/** Round half away from zero at 6 decimals, the grid the page multiplies. */
function r6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Median of a freshly sorted copy. Even counts average the two middle values. */
function median(values: number[]): number {
  if (values.length === 0) throw new Error('fallow: median of an empty list');
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Linear quantile on an already sorted array. Used for dispersion, not for the rank. */
function quantile(sorted: number[], p: number): number {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! * (hi - i) + sorted[hi]! * (i - lo);
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whole days from listed_at to as_of. Null when the listing date is missing or unreadable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Records no token at all: the farm board's definition, and the only rows it ranks. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * The house's structural screen, applied to early rows. The watchlist is already the house's
 * result and is kept even if a future snapshot disagreed. Versioned names, exchange products,
 * and wrapped or staked names are pools of something that already trades.
 */
export function passesStructure(p: SnapshotProtocol): boolean {
  if (p.category !== null && BAD_CATEGORY.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAP_WORD.test(p.name)) return false;
  if (EXCHANGE.test(p.name)) return false;
  return true;
}

/** Implied dollars from the five stored factors. The page runs this same product. */
export function impliedFromParts(tvl: number, parts: Parts): number {
  let x = tvl;
  x *= parts.size_multiple;
  x *= parts.category_premium;
  x *= parts.seasoning;
  x *= parts.momentum;
  x *= parts.chain;
  const v = Math.round(x);
  return v < 1 ? 1 : v;
}

function seasoningOf(age: number | null): number {
  if (age === null) return 0.92;
  const t = Math.min(Math.max(age, 0), 1460) / 1460;
  return 0.88 + 0.14 * t;
}

function momentumOf(change: number | null, catMedian: number | null): number {
  if (change === null || !Number.isFinite(change)) return 0.97;
  if (change > 250 || change < -80) return 0.92;
  const c = clamp(change, -40, 60);
  let m = 1 + 0.35 * (c / 100);
  if (catMedian !== null && Number.isFinite(catMedian)) {
    const excess = clamp(change - catMedian, -25, 35);
    m *= 1 + 0.2 * (excess / 100);
  }
  return clamp(m, 0.82, 1.24);
}

interface Curve {
  slope: number;
  intercept: number;
  at: (tvl: number) => number;
}

/** Theil-Sen: median pairwise slope, then median intercept. Deterministic, no names. */
function fitCurve(comps: SnapshotProtocol[]): Curve {
  if (comps.length < 8) throw new Error(`fallow: only ${comps.length} comps, the size curve needs 8`);
  const xs = comps.map((p) => Math.log(p.tvl_usd));
  const ys = comps.map((p) => Math.log(p.mcap_usd! / p.tvl_usd));
  const slopes: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const dx = xs[j]! - xs[i]!;
      if (dx === 0) continue;
      slopes.push((ys[j]! - ys[i]!) / dx);
    }
  }
  if (slopes.length === 0) throw new Error('fallow: the size curve has no pairwise slope');
  const slope = median(slopes);
  const intercept = median(xs.map((x, i) => ys[i]! - slope * x));
  if (!Number.isFinite(slope) || !Number.isFinite(intercept)) throw new Error('fallow: the size curve is not finite');
  return {
    slope,
    intercept,
    at: (tvl: number) => Math.exp(intercept + slope * Math.log(tvl)),
  };
}

function familyOf(category: string | null): string {
  if (category === null) return 'uncategorized';
  return FAMILY[category] ?? `solo:${category}`;
}

/**
 * Weight on the category residual. One priced peer has pull 0: it is counted,
 * then ignored, so it cannot move the premium. Two peers keep a small pull.
 */
function categoryPull(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 0.05;
  if (n === 3) return 0.14;
  if (n === 4) return 0.3;
  return Math.min(0.9, n / (n + 2));
}

interface PeerBlend {
  source: PeerSource;
  peerN: number;
  family: string;
  categoryN: number;
  familyN: number;
  pull: number;
  categoryResidual: number;
  broaderResidual: number;
  blended: number;
  premium: number;
  /** Residuals of the set that actually set the premium, for the dispersion signal. */
  band: number[];
}

function peerBlend(family: string, categoryN: number, categoryResidual: number, categoryBand: number[], familyN: number, familyResidual: number, familyBand: number[], globalN: number, globalResidual: number): PeerBlend {
  const familyIsBroader = familyN >= 4 && familyN > categoryN;
  const broaderResidual = familyIsBroader ? familyResidual : globalResidual;
  const source: PeerSource = categoryN >= 5 ? 'category' : familyIsBroader ? 'family' : 'global';
  const pull = categoryPull(categoryN);
  const blended = categoryN === 0 ? broaderResidual : pull * categoryResidual + (1 - pull) * broaderResidual;
  const band = source === 'category' ? categoryBand : source === 'family' ? familyBand : [];
  const peerN = source === 'category' ? categoryN : source === 'family' ? familyN : globalN;
  return {
    source,
    peerN,
    family,
    categoryN,
    familyN,
    pull,
    categoryResidual: categoryN === 0 ? 1 : categoryResidual,
    broaderResidual,
    blended,
    premium: clamp(blended, PREMIUM_MIN, PREMIUM_MAX),
    band,
  };
}

interface ChainObs {
  residual: number;
  weight: number;
  slug: string;
}

/** Weighted median. Ties break on the protocol slug so the result does not depend on input order. */
function weightedMedian(obs: ChainObs[]): number {
  const sorted = [...obs].sort((a, b) => a.residual - b.residual || byCodeUnit(a.slug, b.slug));
  const total = sorted.reduce((sum, o) => sum + o.weight, 0);
  let acc = 0;
  for (const o of sorted) {
    acc += o.weight;
    if (acc >= total / 2) return o.residual;
  }
  return sorted[sorted.length - 1]!.residual;
}

function shrunkChainFactor(support: number, residual: number): number {
  if (!(support > 0)) return 1;
  let shrink = support / (support + CHAIN_SHRINK_K);
  if (support < CHAIN_THIN) {
    const t = support / CHAIN_THIN;
    shrink *= t * t;
  }
  return clamp(1 + shrink * (residual - 1), CHAIN_MIN, CHAIN_MAX);
}

interface ChainBuilt {
  byName: Map<string, ChainEvidence>;
  table: ChainEvidence[];
}

function buildChainTable(comps: SnapshotProtocol[], curve: Curve): ChainBuilt {
  const grouped = new Map<string, ChainObs[]>();
  for (const p of comps) {
    const unique = [...new Set(p.chains)].sort(byCodeUnit);
    if (unique.length === 0) continue;
    const residual = clamp((p.mcap_usd! / p.tvl_usd) / curve.at(p.tvl_usd), RESIDUAL_MIN, RESIDUAL_MAX);
    const weight = 1 / unique.length;
    for (const chain of unique) {
      const list = grouped.get(chain);
      const obs = { residual, weight, slug: p.slug };
      if (list) list.push(obs);
      else grouped.set(chain, [obs]);
    }
  }
  const byName = new Map<string, ChainEvidence>();
  for (const [chain, obs] of grouped) {
    const support = obs.reduce((sum, o) => sum + o.weight, 0);
    const residual = weightedMedian(obs);
    const factor = shrunkChainFactor(support, residual);
    byName.set(chain, {
      chain,
      support: r6(support),
      peers: obs.length,
      residual: r6(residual),
      factor: r6(factor),
    });
  }
  const table = [...byName.values()].sort((a, b) => b.support - a.support || byCodeUnit(a.chain, b.chain));
  return { byName, table };
}

/** Geometric mean of the protocol's own chains. Missing chains contribute 1. */
function chainFactorFor(chains: string[], byName: Map<string, ChainEvidence>): { factor: number; evidence: ChainEvidence[] } {
  const unique = [...new Set(chains)].sort(byCodeUnit);
  const evidence = unique.map((chain) => byName.get(chain) ?? { chain, support: 0, peers: 0, residual: 1, factor: 1 });
  if (evidence.length === 0) return { factor: 1, evidence };
  const meanLog = evidence.reduce((sum, e) => sum + Math.log(e.factor), 0) / evidence.length;
  return { factor: r6(Math.exp(meanLog)), evidence };
}

function fmtUsd(n: number): string {
  const sign = n < 0 ? '-' : '';
  const body = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}$${body}`;
}

function fmtPct(n: number): string {
  const r = Math.round(n * 10) / 10;
  const sign = r > 0 ? '+' : '';
  return `${sign}${r.toFixed(1)}%`;
}

function fx(n: number): string {
  const t = Math.round(n * 1e4) / 1e4;
  return `${t.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}x`;
}

function dollars(n: number): string {
  return `$${Math.round(n)}`;
}

function money(n: number): string {
  if (n >= 100) return `$${Math.round(n)}`;
  if (n >= 1) {
    const t = Math.round(n * 100) / 100;
    const s = t.toFixed(2);
    return `$${s.endsWith('.00') ? String(Math.round(t)) : s.replace(/0$/, '')}`;
  }
  return `$${Math.max(0.01, Math.round(n * 100) / 100).toFixed(2)}`;
}

type ChangeBand = 'shock-up' | 'shock-down' | 'surge' | 'up' | 'flat' | 'down' | 'sharp-down' | 'unknown';
type AgeBand = 'unknown' | 'new' | 'young' | 'seasoned' | 'veteran';
type TvlBand = 'mega' | 'large' | 'mid' | 'modest' | 'small';
type Tier = 'high' | 'medium' | 'low';

interface ChainPick {
  name: string;
  gas: number;
  onCard: boolean;
}

interface FarmProfile {
  name: string;
  category: string | null;
  farm: ChainPick;
  second: ChainPick | null;
  sameWallet: boolean;
  capital: number;
  pull: number;
  hold: number;
  weeks: number;
  tvl: number;
  tvlBand: TvlBand;
  change: number | null;
  changeBand: ChangeBand;
  age: number | null;
  ageBand: AgeBand;
  tier: Tier;
  confidence: number;
  wallet: string;
  asOf: string;
  chainCount: number;
}

function pickChain(chains: string[]): { name: string; gas: number; onCard: boolean } {
  if (chains.length === 0) return { name: 'the chain the app names', gas: 1, onCard: false };
  const priced: { name: string; gas: number; onCard: boolean }[] = [];
  for (const name of chains) {
    const gas = GAS_USD[name];
    if (gas !== undefined) priced.push({ name, gas, onCard: true });
  }
  priced.sort((a, b) => a.gas - b.gas || byCodeUnit(a.name, b.name));
  if (priced.length > 0) return priced[0]!;
  const names = [...chains].sort(byCodeUnit);
  return { name: names[0]!, gas: 1, onCard: false };
}

function walletFor(chain: string): string {
  if (chain === 'Solana' || chain === 'Eclipse' || chain === 'Fogo') return 'a fresh Solana wallet, because an EVM address will not work';
  if (chain === 'Tron') return 'a fresh Tron wallet';
  if (chain === 'TON') return 'a fresh TON wallet';
  if (chain === 'Aptos') return 'a fresh Aptos wallet';
  if (chain === 'Sui') return 'a fresh Sui wallet';
  if (chain === 'Near') return 'a fresh NEAR wallet';
  if (chain === 'Cardano') return 'a fresh Cardano wallet';
  if (chain === 'Starknet') return 'a fresh Starknet wallet';
  if (chain === 'Bitcoin' || chain === 'Bitcoincash' || chain === 'Litecoin' || chain === 'Doge') return 'a fresh Bitcoin-style wallet';
  if (COSMOS_WALLET.has(chain)) return `a fresh Cosmos-family wallet for ${chain}`;
  return 'a fresh EVM address, which also works on other EVM chains';
}

function pickSecond(chains: string[], farm: string): ChainPick | null {
  const rest = chains.filter((name) => name !== farm);
  if (rest.length === 0) return null;
  const priced: ChainPick[] = [];
  for (const name of rest) {
    const gas = GAS_USD[name];
    if (gas !== undefined) priced.push({ name, gas, onCard: true });
  }
  priced.sort((a, b) => a.gas - b.gas || byCodeUnit(a.name, b.name));
  if (priced.length > 0) return priced[0]!;
  const names = [...rest].sort(byCodeUnit);
  return { name: names[0]!, gas: 1, onCard: false };
}

function tvlBandOf(tvl: number): TvlBand {
  if (tvl >= 1_000_000_000) return 'mega';
  if (tvl >= 250_000_000) return 'large';
  if (tvl >= 50_000_000) return 'mid';
  if (tvl >= 10_000_000) return 'modest';
  return 'small';
}

function changeBandOf(change: number | null): ChangeBand {
  if (change === null || !Number.isFinite(change)) return 'unknown';
  if (change > 250) return 'shock-up';
  if (change < -80) return 'shock-down';
  if (change >= 60) return 'surge';
  if (change >= 15) return 'up';
  if (change > -8) return 'flat';
  if (change >= -30) return 'down';
  return 'sharp-down';
}

function ageBandOf(age: number | null): AgeBand {
  if (age === null) return 'unknown';
  if (age < 90) return 'new';
  if (age < 365) return 'young';
  if (age < 1095) return 'seasoned';
  return 'veteran';
}

export function tierOf(confidence: number): Tier {
  if (confidence >= 70) return 'high';
  if (confidence >= 48) return 'medium';
  return 'low';
}

function capitalFor(band: TvlBand, tier: Tier, changeBand: ChangeBand, gas: number): number {
  const base = { mega: 200, large: 150, mid: 100, modest: 60, small: 40 }[band];
  let cap = tier === 'low' ? Math.round(base * 0.45) : tier === 'medium' ? Math.round(base * 0.75) : base;
  if (gas >= 5) cap = Math.max(cap, tier === 'low' ? 40 : 80);
  if (changeBand === 'shock-up' || changeBand === 'shock-down' || changeBand === 'sharp-down') cap = Math.min(cap, 40);
  return Math.max(20, Math.round(cap / 10) * 10);
}

function holdFor(ageBand: AgeBand, changeBand: ChangeBand, tier: Tier): number {
  if (changeBand === 'shock-up' || changeBand === 'shock-down') return 14;
  if (changeBand === 'sharp-down') return tier === 'low' ? 14 : 21;
  if (ageBand === 'new') return 42;
  if (changeBand === 'surge' || changeBand === 'up') return tier === 'high' ? 28 : 21;
  if (tier === 'low') return 21;
  if (ageBand === 'veteran') return 35;
  return 28;
}

function pullFor(capital: number, changeBand: ChangeBand): number {
  const rate = changeBand === 'surge' ? 0.08 : changeBand === 'down' || changeBand === 'sharp-down' ? 0.2 : 0.12;
  return Math.max(10, Math.round((capital * rate) / 10) * 10);
}

interface Bit {
  text: string;
  cost: string;
  time: string;
}

function step(bit: Bit): string {
  return `${bit.text} Cost: ${bit.cost}. Time: ${bit.time}.`.replace(/\s+/g, ' ').trim();
}

function actionLine(p: FarmProfile): string {
  const cap = dollars(p.capital);
  const chain = p.farm.name;
  const name = p.name;
  switch (p.category) {
    case 'Lending':
      return `Supply ${cap} of USDC to the money market ${name} lists on ${chain}, and leave the collateral toggle off. Do not borrow in this step.`;
    case 'Uncollateralized Lending':
      return `Lend ${cap} of USDC into ${name}'s unsecured pool on ${chain} only if displayed utilization is under 90 percent. Do not post collateral that pool does not take.`;
    case 'CDP':
      return `Deposit ${cap} of USDC as collateral in ${name} on ${chain} and mint nothing yet. Mint later only if a liquidation ratio is on the screen.`;
    case 'CDP Manager':
      return `Open one vault through ${name} on ${chain} with ${cap} of USDC and stop on the confirmation screen. Do not let the manager pick a vault you did not read.`;
    case 'Collateral Management':
      return `Post ${cap} of USDC to the collateral account ${name} names on ${chain} and take no loan against it today.`;
    case 'Collateral Markets':
      return `Bid ${cap} of USDC into one collateral listing on ${name} (${chain}). Do not cross a second listing.`;
    case 'Risk Curators':
      return `Deposit ${cap} of USDC into the largest stable vault ${name} lists on ${chain}. Read that vault's market list before you confirm, and stop if you cannot name the markets.`;
    case 'Onchain Capital Allocator':
      return `Allocate ${cap} of USDC into ${name}'s stable sleeve on ${chain}. If the only sleeve holds a volatile asset, skip the deposit.`;
    case 'RWA':
      return `On ${name} (${chain}), finish the eligibility check before any transfer. If it wants a KYC pass you cannot complete, stop with nothing sent. If it is permissionless, buy ${cap} of the product with USDC.`;
    case 'Dexs':
      return `Add ${cap} of liquidity on ${name} (${chain}) in a stable pair if one exists, in the deepest pool. If every pool is volatile, add half that size instead.`;
    case 'Derivatives':
      return `Deposit ${cap} of USDC as margin on ${name} (${chain}) and do not open a position in this step. Idle margin is the footprint.`;
    case 'Options':
      return `Buy one defined-risk option on ${name} (${chain}) with about a fifth of ${cap}, and leave the rest as unused margin. Do not sell an option.`;
    case 'Interest Rate Derivatives':
      return `Enter the rate ${name} shows as its primary side on ${chain}, for ${cap}, and do not stack a second tenor.`;
    case 'Options Vault':
      return `Deposit ${cap} into a covered vault on ${name} (${chain}) only if the option it sells is fully collateralized. Skip a naked vault.`;
    case 'Prediction Market':
      return `Deposit ${cap} of USDC as trading balance on ${name} (${chain}) and leave it unfilled until you have chosen one market.`;
    case 'NFT Marketplace':
      return `Place one bid of about ${cap} on ${name} (${chain}), on a collection the app already shows as liquid. Cancel it yourself if it does not fill this week.`;
    case 'OTC Marketplace':
      return `Post one quote of ${cap} on ${name} (${chain}) in a stable pair. Do not leave a quote larger than that working overnight.`;
    case 'Launchpad':
      return `On ${name} (${chain}), commit at most ${cap} if a sale is open. If no sale is open, register or stake in the contract the app names, and stop there.`;
    case 'Basis Trading':
      return `Deposit ${cap} of USDC into the basis or funding vault ${name} marks as its stable strategy on ${chain}. Do not open a directional leg.`;
    case 'Yield':
      return `Deposit ${cap} of USDC into the highest-TVL USDC vault on ${name} (${chain}) whose lock is shorter than the ${p.hold}-day hold.`;
    case 'Yield Aggregator':
      return `Deposit ${cap} of USDC into the ${name} vault on ${chain} that routes to the most TVL, and reject a route you cannot expand on the screen.`;
    case 'Farm':
      return `Stake ${cap} of USDC in the stable farm ${name} marks as primary on ${chain}. Skip a farm that pays only a token you would have to sell.`;
    case 'Leveraged Farming':
      return `Open ${name} on ${chain} at 1.2x or less with ${cap} of USDC. If the app's minimum leverage is above 1.5x, skip it.`;
    case 'Liquidity Manager':
      return `Hand ${cap} of USDC to ${name}'s stable range on ${chain}. Do not set a range yourself unless the app forces one.`;
    case 'Indexes':
      return `Mint ${cap} of the index ${name} offers on ${chain}, using USDC. Write down the weights on the screen before you confirm.`;
    case 'Staking Pool':
      return `Stake ${cap} of the asset ${name} accepts on ${chain} and keep the receipt in the same wallet. If it wants a liquid-staking receipt you do not hold, stop.`;
    case 'Restaking':
      return `Restake on ${name} (${chain}) only a receipt you already hold, capped near ${cap}. Do not buy a receipt in order to restake it.`;
    case 'Anchor BTC':
      return `Use ${name} on ${chain} only with BTC you already hold, capped near ${cap}. Do not buy BTC to create the position.`;
    case 'Decentralized BTC':
      return `Lock or wrap on ${name} (${chain}) only BTC you already hold, capped near ${cap}. If you hold none, skip the row.`;
    case 'CeDeFi':
      return `Keep ${cap} of USDC on the on-chain leg of ${name} (${chain}). If the app asks you to move funds to a centralized account, stop.`;
    case 'Payments':
      return `Fund ${name} on ${chain} with ${cap} of USDC. If it is a channel-style app, open one channel. Do not pay a third party.`;
    case 'Crypto Card Issuer':
      return `Fund the on-chain card balance of ${name} on ${chain} with ${cap} of USDC. Do not turn on off-chain spending during the hold.`;
    case 'Chain':
      return `Move ${cap} of USDC onto ${name} through the ramp the app itself links. If it links none, buy only the gas the next transfer needs.`;
    case 'Stablecoin Wrapper':
      return `Wrap ${cap} of the underlying stable ${name} names on ${chain}, and hold the wrapped asset in the same wallet.`;
    case 'Dual-Token Stablecoin':
      return `Mint the stable side of ${name} on ${chain} with ${cap} of USDC. Do not buy the volatile twin.`;
    case 'Cross Chain Bridge':
      return `Bridge ${cap} of USDC through ${name}'s own route on ${chain} and wait for the destination credit before any other action.`;
    case 'Governance Incentives':
      return `Lock or stake ${cap} in the live incentives contract ${name} shows on ${chain}. If the only lock is longer than 60 days, use the unlocked pool or skip.`;
    case 'Insurance':
      return `Buy the smallest cover ${name} sells on ${chain}, paid in USDC, for about the ${p.hold}-day hold. Skip it if the quoted premium is over a tenth of ${cap}.`;
    case 'Privacy':
      return `Deposit ${cap} of USDC into ${name} on ${chain}. If it has a shielded pool, shield this deposit. If it does not, use the ordinary pool.`;
    default:
      return `Deposit ${cap} of USDC into the primary pool ${name} shows on ${chain}. If there is no USDC market, use the deepest stable market and stop.`;
  }
}

function hazardLine(category: string | null): string {
  switch (category) {
    case 'Lending':
      return 'If you later borrow, repay before the health factor falls under 1.5. A liquidation erases the probe.';
    case 'Uncollateralized Lending':
      return 'An unsecured pool can socialize a default. If the loss-sharing waterfall is one you do not accept, exit before it can trigger.';
    case 'CDP':
      return 'If you mint later, repay when the ratio moves inside 1.5 times the liquidation ratio.';
    case 'CDP Manager':
      return 'A manager that rebalances without a fresh confirmation is outside this probe. Turn that off or leave.';
    case 'Collateral Management':
      return 'Do not let the collateral be rehypothecated into a venue that was not named on the deposit screen.';
    case 'Collateral Markets':
      return 'A resting bid can be filled against you. Leave no bid you cannot afford to have hit.';
    case 'Risk Curators':
      return 'Curator allocations change without a vote. If the vault market list changes during the hold, exit.';
    case 'Onchain Capital Allocator':
      return 'An allocator can rotate into a venue you did not underwrite. If the sleeve changes, exit.';
    case 'RWA':
      return 'A permissioned product can freeze a wallet. Use a wallet that holds nothing else.';
    case 'Dexs':
      return 'Divergence on a volatile pool can exceed the probe. If you found no stable pair, exit at the first check when the position is down more than 5 percent.';
    case 'Derivatives':
      return 'Do not leave a position open overnight. A trade is not the footprint. Idle margin is.';
    case 'Options':
      return 'One defined-risk option is the cap. Do not roll it, and do not sell a naked option.';
    case 'Interest Rate Derivatives':
      return 'If a margin call would take more than the probe, the position is over the cap. Close it.';
    case 'Options Vault':
      return 'A vault that sells options can be assigned. If assignment would call more than the probe, exit.';
    case 'Prediction Market':
      return 'One market is the cap. Do not average down, and do not open a second market with the unused balance.';
    case 'NFT Marketplace':
      return 'An unfilled bid is still an offer. Cancel it before the day ends if it has not filled.';
    case 'OTC Marketplace':
      return 'Cancel the quote before the day ends if it has not filled. Do not refresh it larger.';
    case 'Launchpad':
      return 'Do not add a second wallet to a sale. One commitment is the whole farm.';
    case 'Basis Trading':
      return 'If the book adds a directional leg, it is no longer the trade you opened. Close it.';
    case 'Yield':
      return 'A lock you cannot exit before the hold ends is not a probe. Skip that vault.';
    case 'Yield Aggregator':
      return 'If the aggregator adds a strategy you cannot name, withdraw.';
    case 'Farm':
      return 'Emission tokens are not part of the probe. Do not buy them and do not compound them into a larger position.';
    case 'Leveraged Farming':
      return 'If leverage drifts above 1.5x, delever before the next check. A liquidation is not an acceptable cost.';
    case 'Liquidity Manager':
      return 'If the manager moves the range into a volatile pair, withdraw.';
    case 'Indexes':
      return 'If the weights move by more than ten points from what you wrote down, redeem.';
    case 'Staking Pool':
      return 'The staked asset can move in price. A liquid receipt is not a reason to add.';
    case 'Restaking':
      return 'Restaking adds slashing on top of the receipt. Do not restake a second receipt.';
    case 'Anchor BTC':
      return 'Losing the bitcoin is not an acceptable cost. The exit has to be one you have already tested with this small amount.';
    case 'Decentralized BTC':
      return 'A wrap you cannot redeem for the bitcoin you put in is not a position. Test a tiny redeem first.';
    case 'CeDeFi':
      return 'Any screen that asks for a centralized deposit, a seed phrase, or a support transfer is out of scope. Stop.';
    case 'Payments':
      return 'Do not send the balance to a person. Transfers to yourself are the footprint, and then it sits.';
    case 'Crypto Card Issuer':
      return 'Do not spend the balance off-chain. An off-chain swipe is not a farm action and it is hard to reverse.';
    case 'Chain':
      return 'A chain with no token on record is not a promise of a gas-token airdrop. Keep every transfer inside wallets you control.';
    case 'Stablecoin Wrapper':
      return 'If the wrapped asset trades more than 1 percent off the stable you put in, unwrap.';
    case 'Dual-Token Stablecoin':
      return 'Do not buy the volatile twin because the stable side looks quiet. The twin is not the probe.';
    case 'Cross Chain Bridge':
      return 'Do not send a second bridge transfer until the first credit is final. Two in-flight transfers are how a bridge position gets stuck.';
    case 'Governance Incentives':
      return 'A lock longer than the hold traps the probe. Use the unlocked side or do not enter.';
    case 'Insurance':
      return 'Cover that excludes the failure you care about is not a position. If the exclusion list is the whole risk, do not pay the premium.';
    case 'Privacy':
      return 'Do not shield more than the probe, and do not use a mixer the app did not itself present.';
    default:
      return 'If the app asks you to send funds to a person, a custodian you do not recognize, or a site that offers to claim for you, stop.';
  }
}

function tvlClause(p: FarmProfile): string {
  const book = fmtUsd(p.tvl);
  switch (p.tvlBand) {
    case 'mega':
      return `TVL is ${book}, a billion-dollar book. The probe is a footprint you can exit in one transaction, not a share of that book.`;
    case 'large':
      return `TVL is ${book}. The book can absorb the probe. Do not size up just because the pool looks deep.`;
    case 'mid':
      return `TVL is ${book}, a mid-size book. The probe should clear without moving the market you use.`;
    case 'modest':
      return `TVL is ${book}. A larger add would be a visible share of a modest pool, so the probe is the cap.`;
    case 'small':
      return `TVL is ${book}, near the bottom of this board. Skip the market if it shows less than the probe on your side.`;
  }
}

function changePrimaryClause(p: FarmProfile): string {
  if (p.change === null) return 'With no 7-day print, pick the deepest stable market and do not switch markets later in the hold.';
  const pct = fmtPct(p.change);
  switch (p.changeBand) {
    case 'shock-up':
      return `Ignore the ${pct} week when you pick the market. Use the deepest book, not the vault that just printed the inflow.`;
    case 'shock-down':
      return `The ${pct} week can be a broken print or a run. Use the deepest market still open, and stop if withdrawals are paused.`;
    case 'surge':
      return `The week is ${pct}, a fast rise. Prefer the market with the most TVL, not the one that grew the fastest.`;
    case 'up':
      return `The week is ${pct}, a rise. That rise does not earn a larger deposit than the probe.`;
    case 'flat':
      return `The week is ${pct}, flat. Nothing in that print says to change the size after you confirm.`;
    case 'down':
      return `The week is ${pct}, down. If the market you wanted is the one that fell, use the next deepest stable market.`;
    case 'sharp-down':
      return `The week is ${pct}, a sharp drop. Use a stable market only, and cancel if the deposit does not show within an hour.`;
    default:
      return 'With no 7-day print, pick the deepest stable market and do not switch markets later in the hold.';
  }
}

function changeFundClause(p: FarmProfile): string {
  if (p.change === null) return 'No 7-day change is on the record, so this funding is the whole probe and you do not scale it from a chart.';
  const pct = fmtPct(p.change);
  switch (p.changeBand) {
    case 'shock-up':
      return `The 7-day change is ${pct}, a shock rise above +250 percent. Fund the shock size, and do not add.`;
    case 'shock-down':
      return `The 7-day change is ${pct}, a shock drop past -80 percent. Fund the shock size, and do not average down.`;
    case 'surge':
      return `The 7-day change is ${pct}, a fast rise. Fund the band, but any later add-on is a small slice, not a double.`;
    case 'up':
      return `The 7-day change is ${pct}, a rise. Fund the probe and do not chase it higher during the hold.`;
    case 'flat':
      return `The 7-day change is ${pct}, a flat week. Fund the probe and leave that size alone.`;
    case 'down':
      return `The 7-day change is ${pct}, a down week. Fund the probe and do not add if the next week is red too.`;
    case 'sharp-down':
      return `The 7-day change is ${pct}, a sharp drop. Fund the reduced size and do not average down.`;
    default:
      return 'No 7-day change is on the record, so this funding is the whole probe and you do not scale it from a chart.';
  }
}

function changeRisk(p: FarmProfile): string {
  const cap = dollars(p.capital);
  if (p.change === null) return 'There is no 7-day change to judge a drawdown against. Any loss over 5 percent of the probe is the exit.';
  const pct = fmtPct(p.change);
  switch (p.changeBand) {
    case 'shock-up':
      return `The ${pct} inflow can reverse inside a week. A 10 percent drawdown on the probe ends the farm the same day.`;
    case 'shock-down':
      return `The ${pct} drop is already a shock. Another down week ends the farm. Do not average down.`;
    case 'surge':
      return `Chasing a ${pct} week is how a probe becomes a loss. The cap stays ${cap} even if the points rate looks higher.`;
    case 'up':
      return `A ${pct} rise is not yield you have earned. If the position is down 8 percent at a check, exit.`;
    case 'flat':
      return `The week was ${pct} and flat. A later week worse than -15 percent ends the hold early.`;
    case 'down':
      return `The week was already ${pct}. One more down week of 10 percent or worse ends the farm.`;
    case 'sharp-down':
      return `The week was ${pct}. This is a probe of a falling book. Exit at the first check if withdrawals slow.`;
    default:
      return 'There is no 7-day change to judge a drawdown against. Any loss over 5 percent of the probe is the exit.';
  }
}

function ageSentence(p: FarmProfile): string {
  if (p.age === null) return 'No listing date is on the record, so age is not a reason to stay or to size up.';
  if (p.ageBand === 'new') return `Listed ${p.age} days ago. A new listing can change its markets during the hold, which is why the halfway check is on the plan.`;
  if (p.ageBand === 'young') return `Listed ${p.age} days ago. That is long enough to have a market and short enough that the app can still change under you.`;
  if (p.ageBand === 'seasoned') return `Listed ${p.age} days, about ${(p.age / 365).toFixed(1)} years, with no token on the record. Longevity is the base case, not a countdown.`;
  return `Listed ${p.age} days, over three years, and still no token on the record. Do not raise the probe because the listing is old.`;
}

function fundBit(p: FarmProfile): Bit {
  const cap = dollars(p.capital);
  const gas4 = money(p.farm.gas * 4);
  const where = p.farm.onCard
    ? `${p.farm.name}, the cheapest chain on the desk gas card at about ${money(p.farm.gas)} a transaction`
    : `${p.farm.name}, which is not on the desk gas card, so gas is budgeted at $1.00 a transaction`;
  const book = p.chainCount === 1 ? `The only chain on the record is ${where}.` : `${p.chainCount} chains are on the record. Farm on ${where}.`;
  let sizing: string;
  if (p.tier === 'high') sizing = `Confidence is high at ${p.confidence}/100, so the probe is the full band for this TVL, ${cap} of USDC, and the cadence is weekly.`;
  else if (p.tier === 'medium') sizing = `Confidence is medium at ${p.confidence}/100, so the probe is ${cap} of USDC, about three quarters of the band, reviewed every ten days rather than as a standing weekly job.`;
  else sizing = `Confidence is low at ${p.confidence}/100, so the probe is ${cap} of USDC, under half the band. One review, then an exit. Do not build a weekly routine.`;
  const text = `Open ${p.wallet}. ${book} ${sizing} ${changeFundClause(p)} Leave ${gas4} for about four transactions. The snapshot date is ${p.asOf}.`;
  return { text, cost: `${cap} of USDC plus ${gas4} of gas`, time: '15 minutes' };
}

function primaryBit(p: FarmProfile): Bit {
  const text = `${actionLine(p)} ${tvlClause(p)} ${changePrimaryClause(p)}`;
  return { text, cost: `${dollars(p.capital)} stays in the position, plus about ${money(p.farm.gas)} of gas`, time: '20 minutes' };
}

function secondBit(p: FarmProfile): Bit {
  const pull = dollars(p.pull);
  if (p.second === null) {
    const text = `${p.name} lists only ${p.farm.name}, so there is no second chain on its record to use. The second action stays on ${p.farm.name}: withdraw ${pull} and deposit it again in the same market.`;
    return { text, cost: `about ${money(p.farm.gas * 2)} of gas; ${pull} returns`, time: '10 minutes' };
  }
  const shocked = p.changeBand === 'shock-up' || p.changeBand === 'shock-down' || p.changeBand === 'sharp-down';
  if (shocked) {
    const pct = p.change === null ? 'unreported' : fmtPct(p.change);
    const text = `${p.second.name} is the second chain on ${p.name}'s own list. Do not fund ${p.second.name} while the 7-day change is ${pct}. Keep the only footprint on ${p.farm.name} until a later week is inside a normal band.`;
    return { text, cost: `nothing on ${p.second.name} today`, time: '5 minutes to note the chain and skip it' };
  }
  const walletNote = p.sameWallet
    ? `The wallet from the first step also signs on ${p.second.name}.`
    : `Open ${walletFor(p.second.name)} for this step. The first wallet does not sign on ${p.second.name}.`;
  const text = `Leave a second footprint on ${p.second.name}, which ${p.name} actually lists. Move ${pull} of USDC there and repeat a smaller version of the same action. ${walletNote} Gas on ${p.second.name} is about ${money(p.second.gas)} a transaction.`;
  return { text, cost: `about ${money(p.second.gas)} of gas, and ${pull} you can bring back`, time: '15 minutes' };
}

function riskBit(p: FarmProfile): Bit {
  const tier = p.tier === 'low'
    ? 'Low confidence means this probe is the most you send, even if the app shows a points boost.'
    : p.tier === 'medium'
      ? 'Medium confidence means you do not raise the probe when you review it.'
      : 'High confidence still does not mean you add past the probe.';
  const text = `${hazardLine(p.category)} ${changeRisk(p)} ${ageSentence(p)} ${tier}`;
  return { text, cost: 'nothing if you keep the cap', time: '10 minutes to check' };
}

function cadenceBit(p: FarmProfile): Bit {
  const pct = p.change === null ? 'unreported' : fmtPct(p.change);
  if (p.tier === 'low' || p.changeBand === 'sharp-down' || p.changeBand === 'shock-up' || p.changeBand === 'shock-down') {
    const day = Math.max(7, Math.round(p.hold / 2));
    const text = `One review on day ${day}, counting from ${p.asOf}, then the exit. The snapshot week was ${pct}. Move nothing unless withdrawals are paused, in which case you start the exit that day. A ${p.tier} confidence book does not get a weekly routine.`;
    return { text, cost: `about ${money(p.farm.gas)} of gas if you have to move`, time: '10 minutes, once' };
  }
  if (p.tier === 'medium' || p.changeBand === 'down' || p.changeBand === 'unknown') {
    const late = Math.max(10, p.hold - 7);
    const text = `Check ${p.name} twice during the ${p.hold}-day hold, on day 10 and on day ${late}, counting from ${p.asOf}. Each check moves about a tenth of the probe, or is a zero claim if there is nothing to claim. The snapshot week was ${pct}. If the live week is another 15 points worse, stop early.`;
    return { text, cost: `about ${money(p.farm.gas * 2)} of gas across the two checks`, time: '10 minutes, twice' };
  }
  const text = `Once a week for ${p.weeks} weeks, do one small action on the same ${p.name} position: move about a tenth of the probe in and back, or a zero claim if there is nothing to claim. The snapshot week was ${pct}. The weekly touch keeps the address active. It is not a reason to raise the ${dollars(p.capital)} cap. The last review is day ${p.hold} from ${p.asOf}.`;
  return { text, cost: `about ${money(p.farm.gas)} of gas a week, ${money(p.farm.gas * p.weeks)} over the hold`, time: '10 minutes a week' };
}

function logBit(p: FarmProfile): Bit {
  const text = `Write the wallet, the ${p.name} position, every transaction hash and the dates in a farm log. If ${p.name} publishes its own points page, open only that page. Do not pay anyone to register a wallet or to claim.`;
  return { text, cost: 'nothing', time: '10 minutes' };
}

function exitBit(p: FarmProfile): Bit {
  let when: string;
  if (p.changeBand === 'shock-up' || p.changeBand === 'shock-down') when = `Exit on day ${p.hold}. A shock week does not get an extension.`;
  else if (p.ageBand === 'new') when = `Exit on day ${p.hold}. A listing only ${p.age} days old does not get a longer hold.`;
  else if (p.ageBand === 'veteran') when = `Exit on day ${p.hold}. ${p.age} days on the record with no token is not a reason to stay longer.`;
  else if (p.age === null) when = `Exit on day ${p.hold}. There is no listing date, so the hold stays the default.`;
  else when = `Exit on day ${p.hold}, counting from ${p.asOf}. The listing is ${p.age} days old.`;
  const text = `${when} Withdraw the full ${p.name} balance to the same wallet and then to your treasury wallet. If the app imposes a withdrawal delay, start that many days earlier. Keep the farm log.`;
  return { text, cost: `about ${money(p.farm.gas)} of gas, or two transactions if there is a delay`, time: '15 minutes, plus any delay the app states' };
}

function halfwayBit(p: FarmProfile): Bit {
  const mid = Math.max(7, Math.round(p.hold / 2));
  const text = `${p.name} was listed ${p.age} days ago, which is under 90. On day ${mid}, re-open the app and confirm the market you used still exists. If it does not, exit that day instead of waiting for day ${p.hold}.`;
  return { text, cost: 'nothing if the market is still there', time: '10 minutes at the halfway point' };
}

function sizeBit(p: FarmProfile): Bit {
  if (p.tvlBand === 'mega') {
    const text = `${fmtUsd(p.tvl)} of TVL makes ${p.name} one of the large books. ${dollars(p.capital)} is the cap because a footprint has to leave in a single transaction. Do not scale the probe toward the implied value.`;
    return { text, cost: 'no extra capital', time: '5 minutes to write the cap into the farm log' };
  }
  const text = `${fmtUsd(p.tvl)} of TVL puts ${p.name} near the bottom of the board. If the market shows less on your side than ${dollars(p.capital)}, cut the probe in half or skip the row.`;
  return { text, cost: 'no extra capital', time: '5 minutes' };
}

/** Order, count, and which steps exist follow the protocol's own week, age, confidence, and TVL. */
function compose(p: FarmProfile): Bit[] {
  const fund = fundBit(p);
  const act = primaryBit(p);
  const second = secondBit(p);
  const risk = riskBit(p);
  const cadence = cadenceBit(p);
  const log = logBit(p);
  const exit = exitBit(p);
  const size = p.tvlBand === 'mega' || p.tvlBand === 'small' ? sizeBit(p) : null;
  if (p.changeBand === 'shock-up' || p.changeBand === 'shock-down') return [risk, fund, act, second, exit];
  if (p.changeBand === 'sharp-down') return [risk, fund, act, second, cadence, exit];
  if (p.tier === 'low') return [fund, risk, act, second, exit];
  if (p.ageBand === 'new') return [fund, act, second, halfwayBit(p), risk, exit];
  if (p.changeBand === 'unknown') return [fund, risk, act, second, exit];
  if (p.changeBand === 'down') return [fund, risk, act, cadence, second, exit];
  if (p.ageBand === 'veteran' && p.changeBand === 'flat') return [fund, act, second, cadence, risk, exit];
  if (p.changeBand === 'surge' || (p.changeBand === 'up' && p.tier === 'high')) {
    const steps = [fund, act, second, cadence, log, risk, exit];
    if (size) steps.splice(1, 0, size);
    return steps;
  }
  const steps = [fund, act, second, cadence, risk, log, exit];
  if (size && p.tier === 'high') steps.splice(3, 0, size);
  return steps;
}

export interface FarmPlan {
  steps: string[];
  chain: string;
  secondChain: string | null;
  capital: number;
  hold: number;
  gas: number;
}

export function farmPlan(p: SnapshotProtocol, age: number | null, confidence: number, asOf: string): FarmPlan {
  const farm = pickChain(p.chains);
  const second = pickSecond(p.chains, farm.name);
  const changeBand = changeBandOf(p.change_7d);
  const ageBand = ageBandOf(age);
  const tvlBand = tvlBandOf(p.tvl_usd);
  const tier = tierOf(confidence);
  const capital = capitalFor(tvlBand, tier, changeBand, farm.gas);
  const hold = holdFor(ageBand, changeBand, tier);
  const profile: FarmProfile = {
    name: p.name,
    category: p.category,
    farm,
    second,
    sameWallet: second === null || walletFor(farm.name) === walletFor(second.name),
    capital,
    pull: pullFor(capital, changeBand),
    hold,
    weeks: Math.ceil(hold / 7),
    tvl: p.tvl_usd,
    tvlBand,
    change: p.change_7d,
    changeBand,
    age,
    ageBand,
    tier,
    confidence,
    wallet: walletFor(farm.name),
    asOf,
    chainCount: p.chains.length,
  };
  const steps = compose(profile).map(step);
  if (steps.length < 3 || steps.length > 12) throw new Error(`fallow: ${p.slug} has ${steps.length} farm steps`);
  for (let i = 0; i < steps.length; i++) {
    const n = steps[i]!.trim().length;
    if (n < 20 || n > 600) throw new Error(`fallow: ${p.slug} farm step ${i + 1} is ${n} characters: ${steps[i]!.slice(0, 160)}`);
  }
  return { steps, chain: farm.name, secondChain: second === null ? null : second.name, capital, hold, gas: r6(farm.gas) };
}

export function farmSteps(p: SnapshotProtocol, age: number | null, confidence: number, asOf: string): string[] {
  return farmPlan(p, age, confidence, asOf).steps;
}


function peerSignal(blend: PeerBlend): { points: number; note: string } {
  const nCat = blend.categoryN;
  const noun = nCat === 1 ? 'peer' : 'peers';
  if (blend.source === 'category') {
    return { points: blend.peerN >= 8 ? 34 : 26, note: `${blend.peerN} category peers carry the premium` };
  }
  if (blend.source === 'family') {
    return { points: nCat <= 1 ? 10 : 16, note: `${nCat} priced ${noun} in the category; ${blend.peerN} ${blend.family} family peers set the premium` };
  }
  const thin = nCat === 0 ? 'no priced peer in the category or a broader family' : `${nCat} category ${noun} and a thin family`;
  return { points: 6, note: `${thin}; the size curve stands alone` };
}

function dispersionPoints(raw: number[]): { points: number; note: string } {
  if (raw.length < 4) return { points: 6, note: 'too few peers to judge dispersion' };
  const s = [...raw].sort((a, b) => a - b);
  const med = median(raw);
  const span = quantile(s, 0.75) - quantile(s, 0.25);
  const cv = med === 0 ? 9 : span / Math.abs(med);
  if (cv < 0.6) return { points: 16, note: 'tight peer band' };
  if (cv < 1.2) return { points: 11, note: 'usable peer band' };
  return { points: 6, note: 'wide peer band' };
}

function dispersionSignal(source: PeerSource, raw: number[]): { points: number; note: string } {
  if (source === 'global') return { points: 4, note: 'no peer band; the size curve stands alone' };
  return dispersionPoints(raw);
}

function chainSignal(evidence: ChainEvidence[]): { points: number; note: string } {
  if (evidence.length === 0) return { points: 0, note: 'no chain on the record' };
  const best = evidence.reduce((m, e) => Math.max(m, e.support), 0);
  const shown = (Math.round(best * 10) / 10).toFixed(1);
  if (best >= 8) return { points: 8, note: `best chain support ${shown} priced-peer weight` };
  if (best >= 3) return { points: 6, note: `best chain support ${shown} priced-peer weight` };
  if (best >= 1) return { points: 4, note: `thin chain support ${shown}` };
  return { points: 2, note: 'chain support under 1; the factor stays near 1' };
}

function signalsFor(blend: PeerBlend, age: number | null, change: number | null, evidence: ChainEvidence[]): Signal[] {
  const peers = peerSignal(blend);
  const disp = dispersionSignal(blend.source, blend.band);
  const season = age === null ? { points: 3, note: 'listing date missing' } : age < 30 ? { points: 5, note: `${age} days listed` } : age < 180 ? { points: 8, note: `${age} days listed` } : { points: 12, note: `${age} days listed` };
  const trend = change === null ? { points: 2, note: '7-day change missing' } : { points: 8, note: '7-day change reported' };
  const shock = change === null ? { points: 4, note: 'no week to judge' } : change > 250 || change < -80 ? { points: 0, note: '7-day change is a shock' } : Math.abs(change) > 40 ? { points: 4, note: '7-day change is large' } : { points: 8, note: '7-day change is inside a normal band' };
  const chains = chainSignal(evidence);
  return [
    { label: 'Peers', points: peers.points, note: peers.note },
    { label: 'Dispersion', points: disp.points, note: disp.note },
    { label: 'Seasoning', points: season.points, note: season.note },
    { label: 'Trend', points: trend.points, note: trend.note },
    { label: 'Week', points: shock.points, note: shock.note },
    { label: 'Chains', points: chains.points, note: chains.note },
  ];
}

function labelOf(confidence: number): 'high' | 'medium' | 'low' {
  if (confidence >= 70) return 'high';
  if (confidence >= 48) return 'medium';
  return 'low';
}

function bookOf(slug: string, tvl: number, watch: Set<string>, floor: number): Book {
  if (watch.has(slug)) return 'watchlist';
  if (tvl >= floor) return 'above-floor';
  return 'below-floor';
}

function pullLabel(pull: number): string {
  return (Math.round(pull * 1000) / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function peerSentence(category: string, blend: PeerBlend, premium: number): string {
  const pull = pullLabel(blend.pull);
  if (blend.source === 'category') {
    return `${category} has ${blend.categoryN} priced peers (median residual ${fx(blend.categoryResidual)}). Pull ${pull} on that residual, with the rest on the ${blend.family} family residual ${fx(blend.broaderResidual)}, gives premium ${fx(premium)}. Peer source: category, ${blend.peerN} peers.`;
  }
  if (blend.source === 'family') {
    const noun = blend.categoryN === 1 ? 'priced peer' : 'priced peers';
    return `${category} has ${blend.categoryN} ${noun}, too few to set a premium. The ${blend.family} family has ${blend.familyN} priced peers (residual ${fx(blend.broaderResidual)}). Category pull is ${pull}, so premium ${fx(premium)} follows the family, not that thin category print. Peer source: family, ${blend.peerN} peers.`;
  }
  const noun = blend.categoryN === 1 ? 'priced peer' : 'priced peers';
  return `${category} has ${blend.categoryN} ${noun} and the family is not a broader set. Premium ${fx(premium)} stays on the global size curve. Peer source: global, ${blend.peerN} peers.`;
}

function chainSentence(factor: number, evidence: ChainEvidence[]): string {
  if (evidence.length === 0) return `Chain factor ${fx(factor)} because no chain is on the record.`;
  const ranked = [...evidence].sort((a, b) => Math.abs(Math.log(b.factor)) - Math.abs(Math.log(a.factor)) || byCodeUnit(a.chain, b.chain));
  const shown = ranked.slice(0, 4);
  const bits = shown.map((e) => `${e.chain} ${fx(e.factor)} (support ${e.support.toFixed(1)} from ${e.peers} priced peers, residual ${fx(e.residual)})`);
  const more = evidence.length > shown.length ? ` ${evidence.length - shown.length} other chains sit in the same geometric mean.` : '';
  return `Chain factor ${fx(factor)} is the geometric mean of this protocol's chains. Each chain counts equally, because the snapshot has no per-chain TVL. ${bits.join('; ')}.${more}`;
}

function rationaleOf(p: SnapshotProtocol, fitPeers: number, parts: Parts, blend: PeerBlend, age: number | null, trendMedian: number | null, trendScope: 'category' | 'snapshot' | 'none', evidence: ChainEvidence[], implied: number, confidence: number, label: string, book: Book): string {
  const cat = p.category ?? 'Uncategorized';
  const ageBit = age === null ? `Listing date unreported, so seasoning is ${fx(parts.seasoning)}.` : `Seasoning ${fx(parts.seasoning)} for ${age} days listed.`;
  let trendBit: string;
  if (p.change_7d === null) trendBit = `The 7-day TVL change is unreported, so momentum is ${fx(parts.momentum)}.`;
  else if (trendScope === 'none' || trendMedian === null) trendBit = `Momentum ${fx(parts.momentum)} on a 7-day TVL change of ${fmtPct(p.change_7d)}.`;
  else {
    const scope = trendScope === 'snapshot' ? 'snapshot median' : 'category median';
    trendBit = `Momentum ${fx(parts.momentum)} on a 7-day TVL change of ${fmtPct(p.change_7d)} versus a ${scope} of ${fmtPct(trendMedian)}.`;
  }
  const bookBit = book === 'watchlist' ? 'On the watchlist.' : book === 'above-floor' ? 'Above the floor, not on the watchlist.' : 'Below the floor: an early row.';
  return [
    `${p.name} records no token.`,
    `The size curve is ${fx(parts.size_multiple)} at ${fmtUsd(p.tvl_usd)} of TVL, from a Theil-Sen fit on ${fitPeers} listed peers (CEX left out; multiples kept between 0.02x and 25x).`,
    peerSentence(cat, blend, parts.category_premium),
    ageBit,
    trendBit,
    chainSentence(parts.chain, evidence),
    `Implied value ${fmtUsd(implied)}. Confidence ${confidence}/100, ${label}.`,
    bookBit,
  ].join(' ');
}

interface Scored extends Omit<BoardRow, 'rank'> {}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): { rows: BoardRow[]; fit: Fit; chain_factors: ChainEvidence[]; comps: CompRow[] } {
  const listed = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const cexExcluded = listed.filter((p) => p.category === 'CEX');
  const nonCex = listed.filter((p) => p.category !== 'CEX');
  const comps = nonCex.filter((p) => {
    const r = p.mcap_usd! / p.tvl_usd;
    return Number.isFinite(r) && r >= MULTIPLE_LOW && r <= MULTIPLE_HIGH;
  });
  const curve = fitCurve(comps);
  const globalChanges = snapshot.protocols.map((p) => p.change_7d).filter((n): n is number => n !== null && Number.isFinite(n));
  const snapshotMedian = globalChanges.length > 0 ? median(globalChanges) : null;

  const byCategory = new Map<string, SnapshotProtocol[]>();
  for (const p of comps) {
    const key = p.category ?? '';
    const list = byCategory.get(key);
    if (list) list.push(p);
    else byCategory.set(key, [p]);
  }
  const changeByCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.change_7d === null || !Number.isFinite(p.change_7d)) continue;
    const key = p.category ?? '';
    const list = changeByCategory.get(key);
    if (list) list.push(p.change_7d);
    else changeByCategory.set(key, [p.change_7d]);
  }

  const byFamily = new Map<string, SnapshotProtocol[]>();
  for (const p of comps) {
    const key = familyOf(p.category);
    const list = byFamily.get(key);
    if (list) list.push(p);
    else byFamily.set(key, [p]);
  }
  const residualOf = (p: SnapshotProtocol): number => (p.mcap_usd! / p.tvl_usd) / curve.at(p.tvl_usd);
  const globalRaw = comps.map(residualOf);
  const globalResidual = median(globalRaw.map((r) => clamp(r, RESIDUAL_MIN, RESIDUAL_MAX)));
  const { byName: chainByName, table: chainFactors } = buildChainTable(comps, curve);
  const blendByCategory = new Map<string, PeerBlend>();
  const blendFor = (category: string | null): PeerBlend => {
    const key = category ?? '';
    const hit = blendByCategory.get(key);
    if (hit) return hit;
    const family = familyOf(category);
    const catPeers = byCategory.get(key) ?? [];
    const famPeers = byFamily.get(family) ?? [];
    const catRaw = catPeers.map(residualOf);
    const famRaw = famPeers.map(residualOf);
    const blend = peerBlend(
      family,
      catPeers.length,
      catRaw.length > 0 ? median(catRaw.map((r) => clamp(r, RESIDUAL_MIN, RESIDUAL_MAX))) : 1,
      catRaw,
      famPeers.length,
      famRaw.length > 0 ? median(famRaw.map((r) => clamp(r, RESIDUAL_MIN, RESIDUAL_MAX))) : globalResidual,
      famRaw,
      comps.length,
      globalResidual,
    );
    blendByCategory.set(key, blend);
    return blend;
  };

  const watch = new Set(snapshot.watchlist);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen: SnapshotProtocol[] = [];
  const seen = new Set<string>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p === undefined || seen.has(slug)) continue;
    chosen.push(p);
    seen.add(slug);
  }
  const early = snapshot.protocols.filter((p) => !seen.has(p.slug) && isPreToken(p) && passesStructure(p));
  early.sort((a, b) => byCodeUnit(a.slug, b.slug));
  for (const p of early) chosen.push(p);

  const scored: Scored[] = chosen.map((p) => {
    const blend = blendFor(p.category);
    const age = ageDays(snapshot.as_of, p.listed_at);
    const catChanges = changeByCategory.get(p.category ?? '') ?? [];
    let trendMedian: number | null;
    let trendScope: 'category' | 'snapshot' | 'none';
    if (catChanges.length >= 3) {
      trendMedian = median(catChanges);
      trendScope = 'category';
    } else if (snapshotMedian !== null) {
      trendMedian = snapshotMedian;
      trendScope = 'snapshot';
    } else {
      trendMedian = null;
      trendScope = 'none';
    }
    const { factor: chainFactor, evidence } = chainFactorFor(p.chains, chainByName);
    const parts: Parts = {
      size_multiple: r6(clamp(curve.at(p.tvl_usd), SIZE_MIN, SIZE_MAX)),
      category_premium: r6(blend.premium),
      seasoning: r6(seasoningOf(age)),
      momentum: r6(momentumOf(p.change_7d, trendMedian)),
      chain: chainFactor,
    };
    const implied = impliedFromParts(p.tvl_usd, parts);
    const signals = signalsFor(blend, age, p.change_7d, evidence);
    let confidence = signals.reduce((sum, s) => sum + s.points, 0);
    if (blend.categoryN <= 1) confidence = Math.min(confidence, 58);
    else if (blend.categoryN === 2) confidence = Math.min(confidence, 66);
    confidence = clamp(confidence, 0, 100);
    const label = labelOf(confidence);
    const book = bookOf(p.slug, p.tvl_usd, watch, snapshot.floor_usd);
    const plan = farmPlan(p, age, confidence, snapshot.as_of);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      chain_count: p.chains.length,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: age,
      book,
      implied_value_usd: implied,
      confidence,
      confidence_label: label,
      category_quality: r6(blend.pull),
      parts,
      peer_source: blend.source,
      peer_n: blend.peerN,
      peer_family: blend.family,
      category_peer_n: blend.categoryN,
      family_peer_n: blend.familyN,
      category_pull: r6(blend.pull),
      category_residual: r6(blend.categoryResidual),
      broader_residual: r6(blend.broaderResidual),
      peer_residual: r6(blend.blended),
      trend_median: trendMedian === null ? null : r6(trendMedian),
      trend_scope: trendScope,
      chain_evidence: evidence,
      farm_chain: plan.chain,
      farm_second_chain: plan.secondChain,
      farm_capital_usd: plan.capital,
      farm_hold_days: plan.hold,
      farm_gas_usd: plan.gas,
      rationale: rationaleOf(p, comps.length, parts, blend, age, trendMedian, trendScope, evidence, implied, confidence, label, book),
      signals,
      farm_steps: plan.steps,
    };
  });

  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.confidence - a.confidence || b.tvl_usd - a.tvl_usd || byCodeUnit(a.slug, b.slug));
  const rows = scored.map((row, i) => ({ rank: i + 1, ...row }));
  const compRows: CompRow[] = comps.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd!,
    multiple: r6(p.mcap_usd! / p.tvl_usd),
    change_7d: p.change_7d,
    chain_count: p.chains.length,
  }));
  compRows.sort((a, b) => b.mcap_usd - a.mcap_usd || byCodeUnit(a.slug, b.slug));
  const fit: Fit = {
    peers: comps.length,
    slope: curve.slope,
    intercept: curve.intercept,
    cex_excluded: cexExcluded.length,
    ratio_dropped: nonCex.length - comps.length,
    listed_with_mcap: listed.length,
    multiple_low: MULTIPLE_LOW,
    multiple_high: MULTIPLE_HIGH,
    global_median_multiple: r6(median(comps.map((p) => p.mcap_usd! / p.tvl_usd))),
  };
  auditBoard(rows);
  return { rows, fit, chain_factors: chainFactors, comps: compRows };
}

/** The board, the comp set, and the counts the page header needs. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { rows, fit, chain_factors, comps } = buildBoard(snapshot);
  const preToken = snapshot.protocols.filter(isPreToken);
  const listedWithMcap = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0).length;
  const counts: Counts = {
    protocols: snapshot.protocols.length,
    watchlist: snapshot.watchlist.length,
    board: rows.length,
    above_floor: rows.filter((r) => r.book === 'above-floor').length,
    below_floor: rows.filter((r) => r.book === 'below-floor').length,
    pre_token: preToken.length,
    structured_out: 0,
    listed_with_mcap: listedWithMcap,
    comps: comps.length,
    token_unpriced: snapshot.protocols.length - preToken.length - listedWithMcap,
    high_confidence: rows.filter((r) => r.confidence_label === 'high').length,
  };
  const onBoard = new Set(rows.map((r) => r.slug));
  counts.structured_out = preToken.filter((p) => !onBoard.has(p.slug)).length;
  const radar: RadarData = {
    model_version: MODEL_VERSION,
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    counts,
    fit,
    chain_factors,
    rows,
    comps,
  };
  return { board: rows, radar };
}

function stepSkeleton(steps: string[], row: { name: string; category: string | null; chains: string[] }): string {
  let s = steps.join('\n');
  const literals = [row.name, row.category ?? '', ...row.chains].filter((t) => t.length >= 2);
  literals.sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  for (const lit of literals) {
    const esc = lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(`(?<![A-Za-z0-9])${esc}(?![A-Za-z0-9])`, 'g'), '~');
  }
  s = s.replace(/\$\d[\d,]*(?:\.\d+)?/g, '~');
  s = s.replace(/\d+(?:\.\d+)?/g, '~');
  s = s.replace(/~(?:[\s,.-]*~)+/g, '~');
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Fails the build when a farm step is outside the gate's 20–600 characters, or when two
 * protocols from different categories share a step skeleton (names, chain names, and
 * numbers stripped). Also fails when a category of at most one priced peer outranks a
 * well-covered category only because of that thin residual.
 */
export function auditBoard(rows: BoardRow[]): void {
  const bySkeleton = new Map<string, BoardRow>();
  for (const row of rows) {
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) throw new Error(`fallow: ${row.slug} has ${row.farm_steps.length} farm steps`);
    for (let i = 0; i < row.farm_steps.length; i++) {
      const n = row.farm_steps[i]!.trim().length;
      if (n < 20 || n > 600) throw new Error(`fallow: ${row.slug} farm step ${i + 1} is ${n} characters`);
    }
    const skeleton = stepSkeleton(row.farm_steps, row);
    const prev = bySkeleton.get(skeleton);
    if (prev && prev.category !== row.category) {
      throw new Error(`fallow: farm skeleton collision between ${prev.slug} (${prev.category ?? 'none'}) and ${row.slug} (${row.category ?? 'none'})`);
    }
    if (!prev) bySkeleton.set(skeleton, row);
  }
  const covered = rows.filter((r) => r.peer_source === 'category' && r.category_peer_n >= 5);
  for (const thin of rows) {
    if (thin.category_peer_n > 1) continue;
    const altParts: Parts = { ...thin.parts, category_premium: r6(clamp(thin.broader_residual, PREMIUM_MIN, PREMIUM_MAX)) };
    const alt = impliedFromParts(thin.tvl_usd, altParts);
    for (const good of covered) {
      if (thin.implied_value_usd > good.implied_value_usd && alt <= good.implied_value_usd) {
        throw new Error(`fallow: ${thin.slug} outranks ${good.slug} only through a category of ${thin.category_peer_n} priced peer${thin.category_peer_n === 1 ? '' : 's'}`);
      }
    }
  }
}

/** A compact data.js: the dashboard's whole dataset as one script. No fetch. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar).replace(/</g, '\\u003c')};\n`;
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
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not in the snapshot`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const ordered = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i]!.implied_value_usd > ordered[i - 1]!.implied_value_usd) return `rank ${ordered[i]!.rank} outranks rank ${ordered[i - 1]!.rank} on implied value`;
  }
  if (ordered.length >= 2 && ordered[0]!.implied_value_usd === ordered[ordered.length - 1]!.implied_value_usd) {
    return `all ${ordered.length} rows share the same implied value`;
  }
  for (const r of ordered) {
    if (r.name.trim() === '') return `${r.slug} has an empty name`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (r.rationale.trim().length < 20) return `${r.slug} has no rationale`;
  }
  return null;
}
