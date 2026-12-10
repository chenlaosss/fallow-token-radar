// Fallow prices protocols that record no token from the listed peers in the same snapshot.
//
// Size curve: Theil-Sen fit of ln(market cap / TVL) on ln(TVL) over protocols that already
// have a market cap. A pre-token name takes its base multiple off that line at its own TVL.
//
// Peer premium: median log residual of the category, shrunk toward the family of related
// categories and then the global pool. Weight is n / (n + prior). A category with one priced
// peer keeps only a small capped pull, so that lone residual cannot crown rank 1.
//
// Chain factor: each chain's residual is the weighted median of size-curve residuals of listed
// peers deployed on it. A multi-chain peer contributes 1/n of its weight to each chain. The
// effect is shrunk by support, clamped well past ±6%, and combined as a geometric mean of the
// protocol's own chains.
//
// Seasoning (listing age), seven-day momentum, and a 0-100 confidence score then scale the
// dollar value. Farm plans are built from the protocol's own chains, 7-day change, TVL band,
// age, and confidence tier. A self-check refuses a cross-category skeleton collision.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const MODEL_VERSION = 'fallow-1';

/** Category weight is n / (n + CAT_PRIOR). One peer is 1/13 of the blend before the cap. */
const CAT_PRIOR = 12;
/** Family weight is n / (n + FAM_PRIOR), then mixed into the category anchor. */
const FAM_PRIOR = 10;
/** At least this many priced peers before the row's source is the category itself. */
const CAT_SOURCE_MIN = 6;
/** At least this many priced peers before a thin category falls back to the family. */
const FAMILY_SOURCE_MIN = 6;
/** Chain shrink is support / (support + CHAIN_PRIOR). */
const CHAIN_PRIOR = 10;
/** Below this fractional support, shrink a second time so a thin chain stays near 1. */
const CHAIN_THIN = 2;
/** Log clamp on a chain effect. exp(±0.70) is about 0.50× to 2.01×, far wider than ±6%. */
const CHAIN_LOG_CLAMP = 0.7;
/** Log clamp on the blended peer premium, about 0.35× to 2.86×. */
const PREMIUM_LOG_CLAMP = 1.05;

const EXCLUDED_CATEGORY = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const DAY_MS = 86_400_000;

/** Related categories share one peer pool when a single category is thin. */
const FAMILY_OF: Record<string, string> = {
  Dexs: 'trading',
  Derivatives: 'trading',
  Options: 'trading',
  'Prediction Market': 'trading',
  'NFT Marketplace': 'trading',
  Launchpad: 'trading',
  'OTC Marketplace': 'trading',
  'Interest Rate Derivatives': 'trading',
  Synthetics: 'trading',
  Lending: 'credit',
  CDP: 'credit',
  'CDP Manager': 'credit',
  'Uncollateralized Lending': 'credit',
  'Collateral Markets': 'credit',
  'Collateral Management': 'credit',
  Yield: 'yield',
  'Yield Aggregator': 'yield',
  Farm: 'yield',
  'Leveraged Farming': 'yield',
  Restaking: 'yield',
  'Staking Pool': 'yield',
  'Basis Trading': 'yield',
  'Risk Curators': 'allocation',
  'Onchain Capital Allocator': 'allocation',
  'Liquidity Manager': 'allocation',
  Indexes: 'allocation',
  RWA: 'rwa',
  Bridge: 'bridge',
  'Canonical Bridge': 'bridge',
  'Cross Chain Bridge': 'bridge',
  'Anchor BTC': 'btc',
  'Decentralized BTC': 'btc',
  'Restaked BTC': 'btc',
  'Stablecoin Issuer': 'stables',
  'Algo-Stables': 'stables',
  'Dual-Token Stablecoin': 'stables',
  'Stablecoin Wrapper': 'stables',
  'Reserve Currency': 'stables',
  Chain: 'chain',
  Privacy: 'privacy',
  'Governance Incentives': 'governance',
  'Token Locker': 'locker',
  Insurance: 'cover',
  'Options Vault': 'cover',
  Payments: 'payments',
  'Crypto Card Issuer': 'payments',
  CeDeFi: 'services',
  DOR: 'services',
  'Decentralized AI': 'services',
  'AI Agents': 'services',
};

const L2 = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Polygon', 'Scroll', 'Linea', 'Blast', 'Mantle', 'Mode',
  'Sonic', 'Ink', 'Unichain', 'World Chain', 'Soneium', 'Taiko', 'Manta', 'zkSync Era',
  'Fraxtal', 'Lisk', 'Abstract', 'Swellchain', 'Bob', 'BOB', 'Cronos', 'Celo', 'opBNB',
]);
const CHEAP = new Set(['Solana', 'Sui', 'Aptos', 'Near', 'TON', 'Tron', 'Sei', 'Sui']);

export interface ChainEvidence {
  chain: string;
  factor: number;
  support: number;
}

export interface ConfidenceParts {
  peers: number;
  dispersion: number;
  age: number;
  trend: number;
  chains: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  tvl_band: string;
  token_status: 'pre-token';
  implied_value_usd: number;
  base_multiple: number;
  peer_source: 'category' | 'family' | 'global';
  peer_count: number;
  peer_premium: number;
  peer_family: string;
  peer_category_count: number;
  peer_family_count: number;
  category_weight: number;
  chain_factor: number;
  chain_evidence: ChainEvidence[];
  seasoning: number;
  momentum: number;
  confidence: number;
  confidence_parts: ConfidenceParts;
  rationale: string;
  farm_steps: string[];
}

export interface CurveStats {
  n: number;
  slope: number;
  intercept: number;
}

export interface ChainTableRow {
  chain: string;
  support: number;
  factor: number;
  median: number;
}

export interface RadarAudit {
  chain_factor_min: number;
  chain_factor_max: number;
  rank1_slug: string;
  rank1_category: string | null;
  rank1_category_priced_peers: number;
  lone_peer_crowns_rank1: boolean;
  farm_skeletons: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  curve: CurveStats;
  chains: ChainTableRow[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  priced_comps: number;
  audit: RadarAudit;
  rows: BoardRow[];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function cmpText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Odd length: the middle. Even length: the mean of the two middles. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  const w = pos - lo;
  return sorted[lo]! * (1 - w) + sorted[hi]! * w;
}

function iqr(values: number[]): number {
  if (values.length < 3) return 1.8;
  const sorted = values.slice().sort((a, b) => a - b);
  return quantile(sorted, 0.75) - quantile(sorted, 0.25);
}

function familyOf(category: string | null): string {
  if (category === null) return 'unassigned';
  return FAMILY_OF[category] ?? `other:${category}`;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Pre-token, and not a wrapped, staked, bridged, versioned, or exchange product. */
function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORY.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  return true;
}

function fmtInt(n: number): string {
  const sign = n < 0 ? '-' : '';
  const digits = Math.abs(Math.round(n)).toString();
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fmtUsd(n: number): string {
  const sign = n < 0 ? '-' : '';
  const v = Math.abs(n);
  if (v >= 1e9) return `${sign}$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${sign}$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${sign}$${(v / 1e3).toFixed(1)}K`;
  return `${sign}$${Math.round(v)}`;
}

function fmtPct(n: number): string {
  const r = Math.round(n * 10) / 10;
  const body = Object.is(r, -0) ? '0.0' : r.toFixed(1);
  return `${r > 0 ? '+' : ''}${body}%`;
}

function fmtTicket(n: number): string {
  return `$${fmtInt(n)}`;
}

export function tvlBand(tvl: number): string {
  if (tvl >= 1_000_000_000) return 'heavy';
  if (tvl >= 250_000_000) return 'book';
  if (tvl >= 50_000_000) return 'floor';
  if (tvl >= 15_000_000) return 'building';
  return 'early';
}

function seasoningOf(age: number | null): number {
  if (age === null) return 0.94;
  const years = age / 365.25;
  const proven = 1 - Math.exp(-years / 1.15);
  const stale = 1 - Math.exp(-Math.max(0, years - 2) / 2.5);
  return round4(clamp(0.84 + 0.24 * proven - 0.1 * stale, 0.8, 1.12));
}

function momentumOf(change: number | null): number {
  if (change === null) return 1;
  const c = clamp(change, -45, 90);
  return round4(1 + (c / 100) * 0.32);
}

interface FitPoint {
  protocol: SnapshotProtocol;
  x: number;
  y: number;
  residual: number;
}

function fitCurve(protocols: SnapshotProtocol[]): { curve: CurveStats; points: FitPoint[] } {
  const points: { protocol: SnapshotProtocol; x: number; y: number }[] = [];
  for (const protocol of protocols) {
    if (protocol.mcap_usd === null || protocol.mcap_usd <= 0 || protocol.tvl_usd <= 0) continue;
    points.push({
      protocol,
      x: Math.log(protocol.tvl_usd),
      y: Math.log(protocol.mcap_usd / protocol.tvl_usd),
    });
  }
  points.sort((a, b) => cmpText(a.protocol.slug, b.protocol.slug));
  if (points.length < 8) throw new Error('Fallow needs at least 8 listed protocols to fit the size curve');
  const slopes: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[j]!.x - points[i]!.x;
      if (dx === 0) continue;
      const slope = (points[j]!.y - points[i]!.y) / dx;
      if (Number.isFinite(slope)) slopes.push(slope);
    }
  }
  if (slopes.length === 0) throw new Error('Fallow could not fit a Theil-Sen slope');
  const slope = median(slopes);
  const intercept = median(points.map((p) => p.y - slope * p.x));
  const fitted: FitPoint[] = points.map((p) => ({
    protocol: p.protocol,
    x: p.x,
    y: p.y,
    residual: p.y - (intercept + slope * p.x),
  }));
  return {
    curve: { n: points.length, slope: round6(slope), intercept: round6(intercept) },
    points: fitted,
  };
}

interface Pool {
  count: number;
  median: number;
  spread: number;
  residuals: number[];
}

function poolOf(residuals: number[]): Pool {
  return {
    count: residuals.length,
    median: residuals.length ? median(residuals) : 0,
    spread: iqr(residuals),
    residuals,
  };
}

interface Pools {
  global: Pool;
  byCategory: Map<string, Pool>;
  byFamily: Map<string, Pool>;
}

function buildPools(points: FitPoint[]): Pools {
  const byCategory = new Map<string, number[]>();
  const byFamily = new Map<string, number[]>();
  const global: number[] = [];
  for (const point of points) {
    const category = point.protocol.category ?? '(none)';
    const family = familyOf(point.protocol.category);
    global.push(point.residual);
    const cat = byCategory.get(category);
    if (cat) cat.push(point.residual);
    else byCategory.set(category, [point.residual]);
    const fam = byFamily.get(family);
    if (fam) fam.push(point.residual);
    else byFamily.set(family, [point.residual]);
  }
  const catPools = new Map<string, Pool>();
  for (const [key, values] of byCategory) catPools.set(key, poolOf(values));
  const famPools = new Map<string, Pool>();
  for (const [key, values] of byFamily) famPools.set(key, poolOf(values));
  return { global: poolOf(global), byCategory: catPools, byFamily: famPools };
}

interface ChainStat {
  chain: string;
  support: number;
  median: number;
  factor: number;
}

function weightedMedian(items: { v: number; w: number; tie: string }[]): number {
  const sorted = items.slice().sort((a, b) => a.v - b.v || cmpText(a.tie, b.tie));
  const total = sorted.reduce((sum, item) => sum + item.w, 0);
  if (total <= 0) return 0;
  let acc = 0;
  const half = total / 2;
  for (const item of sorted) {
    acc += item.w;
    if (acc >= half) return item.v;
  }
  return sorted[sorted.length - 1]!.v;
}

function buildChains(points: FitPoint[]): Map<string, ChainStat> {
  const buckets = new Map<string, { v: number; w: number; tie: string }[]>();
  for (const point of points) {
    const chains = point.protocol.chains;
    if (chains.length === 0) continue;
    const weight = 1 / chains.length;
    for (const chain of chains) {
      const list = buckets.get(chain);
      const item = { v: point.residual, w: weight, tie: point.protocol.slug };
      if (list) list.push(item);
      else buckets.set(chain, [item]);
    }
  }
  const table = new Map<string, ChainStat>();
  const names = [...buckets.keys()].sort(cmpText);
  for (const chain of names) {
    const items = buckets.get(chain)!;
    const support = items.reduce((sum, item) => sum + item.w, 0);
    const med = weightedMedian(items);
    let shrink = support / (support + CHAIN_PRIOR);
    if (support < CHAIN_THIN) shrink *= support / CHAIN_THIN;
    const logEffect = clamp(shrink * med, -CHAIN_LOG_CLAMP, CHAIN_LOG_CLAMP);
    table.set(chain, {
      chain,
      support: round4(support),
      median: round4(med),
      factor: round4(Math.exp(logEffect)),
    });
  }
  return table;
}

interface Premium {
  source: 'category' | 'family' | 'global';
  count: number;
  premium: number;
  family: string;
  categoryCount: number;
  familyCount: number;
  categoryWeight: number;
  logFull: number;
  logWithoutCategory: number;
  spread: number;
  closePeers: number;
}

function premiumFor(category: string | null, pools: Pools): Premium {
  const catKey = category ?? '(none)';
  const family = familyOf(category);
  const cat = pools.byCategory.get(catKey) ?? poolOf([]);
  const fam = pools.byFamily.get(family) ?? poolOf([]);
  const glob = pools.global;
  const nC = cat.count;
  const nF = fam.count;
  const anchor = nF > nC
    ? (nF / (nF + FAM_PRIOR)) * fam.median + (1 - nF / (nF + FAM_PRIOR)) * glob.median
    : glob.median;
  const wC = nC === 0 ? 0 : nC / (nC + CAT_PRIOR);
  let pull = nC === 0 ? 0 : wC * (cat.median - anchor);
  const pullCap = nC <= 1 ? 0.08 : nC === 2 ? 0.16 : nC < CAT_SOURCE_MIN ? 0.28 : PREMIUM_LOG_CLAMP;
  pull = clamp(pull, -pullCap, pullCap);
  const logFull = clamp(anchor + pull, -PREMIUM_LOG_CLAMP, PREMIUM_LOG_CLAMP);
  const logWithoutCategory = clamp(anchor, -PREMIUM_LOG_CLAMP, PREMIUM_LOG_CLAMP);
  let source: Premium['source'];
  let count: number;
  let spread: number;
  let closePeers: number;
  if (nC >= CAT_SOURCE_MIN) {
    source = 'category';
    count = nC;
    spread = cat.spread;
    closePeers = nC;
  } else if (nF >= FAMILY_SOURCE_MIN && nF > nC) {
    source = 'family';
    count = nF;
    spread = fam.spread;
    closePeers = nF;
  } else {
    source = 'global';
    count = glob.count;
    spread = glob.spread;
    closePeers = Math.min(nC, 3);
  }
  return {
    source,
    count,
    premium: round4(Math.exp(logFull)),
    family,
    categoryCount: nC,
    familyCount: nF,
    categoryWeight: round4(wC),
    logFull,
    logWithoutCategory,
    spread,
    closePeers,
  };
}

function chainFor(chains: string[], table: Map<string, ChainStat>): { factor: number; evidence: ChainEvidence[] } {
  if (chains.length === 0) return { factor: 1, evidence: [] };
  const evidence: ChainEvidence[] = chains.map((chain) => {
    const stat = table.get(chain);
    if (!stat) return { chain, factor: 1, support: 0 };
    return { chain, factor: stat.factor, support: stat.support };
  });
  const meanLog = evidence.reduce((sum, item) => sum + Math.log(item.factor), 0) / evidence.length;
  return { factor: round4(Math.exp(meanLog)), evidence };
}

function confidenceOf(closePeers: number, spread: number, age: number | null, change: number | null, chainCount: number): { score: number; parts: ConfidenceParts } {
  const peers = Math.round(100 * (1 - Math.exp(-closePeers / 7)));
  const dispersion = closePeers < 3 ? 22 : Math.round(100 * clamp(1 - spread / 1.8, 0, 1));
  let ageScore = 28;
  if (age !== null) {
    if (age < 45) ageScore = 40;
    else if (age < 180) ageScore = 58;
    else if (age < 400) ageScore = 74;
    else if (age < 1200) ageScore = 90;
    else ageScore = 78;
  }
  let trend = 88;
  if (change === null) trend = 18;
  else if (Math.abs(change) >= 60) trend = 28;
  else if (Math.abs(change) >= 30) trend = 52;
  else if (Math.abs(change) >= 15) trend = 72;
  let chains = 15;
  if (chainCount === 1) chains = 48;
  else if (chainCount === 2) chains = 72;
  else if (chainCount >= 3 && chainCount <= 5) chains = 90;
  else if (chainCount > 5) chains = 76;
  const parts = { peers, dispersion, age: ageScore, trend, chains };
  const score = Math.round((30 * peers + 25 * dispersion + 15 * ageScore + 15 * trend + 15 * chains) / 100);
  return { score: clamp(score, 0, 100), parts };
}

function tierOf(score: number): 'high' | 'firm' | 'cautious' | 'thin' {
  if (score >= 72) return 'high';
  if (score >= 55) return 'firm';
  if (score >= 38) return 'cautious';
  return 'thin';
}

function ticketFor(tvl: number, score: number): number {
  const band = tvlBand(tvl);
  const base = band === 'heavy' ? 800 : band === 'book' ? 400 : band === 'floor' ? 200 : band === 'building' ? 100 : 40;
  const scale = score >= 72 ? 1 : score >= 55 ? 0.7 : score >= 38 ? 0.45 : 0.25;
  return Math.max(25, Math.round((base * scale) / 5) * 5);
}

function holdFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 120) return 75;
  if (age < 500) return 50;
  if (age < 1100) return 60;
  return 35;
}

interface Gas {
  cost: string;
  phrase: string;
}

function gasFor(chain: string): Gas {
  if (chain === 'Ethereum') return { cost: '$8 to $14', phrase: 'mainnet gas' };
  if (chain === 'Bitcoin') return { cost: '$2 to $6', phrase: 'a bitcoin fee' };
  if (L2.has(chain)) return { cost: '$0.50 to $2', phrase: 'rollup gas' };
  if (CHEAP.has(chain)) return { cost: 'under $0.25', phrase: 'a cheap signature fee' };
  return { cost: '$1 to $4', phrase: 'the ordinary fee on this network' };
}

type MomentumBucket = 'missing' | 'surge' | 'rise' | 'flat' | 'fade' | 'drop';

function momentumBucket(change: number | null): MomentumBucket {
  if (change === null) return 'missing';
  if (change >= 25) return 'surge';
  if (change >= 5) return 'rise';
  if (change > -5) return 'flat';
  if (change >= -20) return 'fade';
  return 'drop';
}

function ageBand(age: number | null): string {
  if (age === null) return 'undated';
  if (age < 120) return 'sprout';
  if (age < 500) return 'season';
  if (age < 1100) return 'stand';
  return 'old';
}

function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

type StepKey = 'capital' | 'action' | 'momentum' | 'footprint' | 'season' | 'review';

const STEP_ORDERS: StepKey[][] = [
  ['capital', 'action', 'momentum', 'footprint', 'season', 'review'],
  ['capital', 'action', 'footprint', 'momentum', 'season', 'review'],
  ['capital', 'momentum', 'action', 'footprint', 'season', 'review'],
  ['action', 'capital', 'momentum', 'footprint', 'review', 'season'],
  ['capital', 'action', 'footprint', 'season', 'momentum', 'review'],
  ['action', 'capital', 'footprint', 'momentum', 'season', 'review'],
  ['capital', 'action', 'season', 'momentum', 'footprint', 'review'],
  ['action', 'capital', 'momentum', 'season', 'footprint', 'review'],
];

/** Distinct grammatical frames. The noun of the category is not what makes them differ. */
const ACTION_FRAME: Record<string, (name: string, chain: string) => string> = {
  'Risk Curators': (name, chain) =>
    `Deposit the ticket into the flagship vault ${name} runs on ${chain}, and leave its other vaults untouched until the first review.`,
  'Onchain Capital Allocator': (name, chain) =>
    `Subscribe the ticket to the vault ${name} currently has open on ${chain}, and accept the lock the app states if it states one.`,
  Lending: (name, chain) =>
    `Supply the ticket to ${name} on ${chain}, borrow a third of it back against that deposit, and leave both legs open.`,
  CDP: (name, chain) =>
    `Post collateral ${name} accepts on ${chain}, draw debt under the ceiling it publishes, and keep the health ratio above its own minimum.`,
  'CDP Manager': (name, chain) =>
    `Route the ticket through ${name} on ${chain} so one transaction opens the vault, sets the stop, and turns compounding on.`,
  Yield: (name, chain) =>
    `Place the ticket in the live yield market ${name} offers on ${chain}, and do not harvest until the scheduled review.`,
  'Yield Aggregator': (name, chain) =>
    `Hand the ticket to the vault ${name} rotates on ${chain}, and do not claim between reviews.`,
  Farm: (name, chain) =>
    `Stake the ticket in the active farm ${name} lists on ${chain}, and stay in that same farm for the whole hold.`,
  'Leveraged Farming': (name, chain) =>
    `Open one loop on ${name} at the lowest leverage it offers on ${chain}, and do not raise leverage afterward.`,
  Dexs: (name, chain) =>
    `Add the ticket as both sides of the deepest pool ${name} has on ${chain}, and keep that liquidity where the pool already trades.`,
  Derivatives: (name, chain) =>
    `Post the ticket as margin on ${name} on ${chain}, and open one hedge small enough that liquidation is not the point.`,
  'Basis Trading': (name, chain) =>
    `On ${name}, buy the spot leg on ${chain} and short the matching perp in equal size, so the ticket earns the basis rather than a direction.`,
  'Prediction Market': (name, chain) =>
    `Split the ticket across one market that already trades on ${name} (${chain}), and hold the shares through the review date.`,
  RWA: (name, chain) =>
    `Subscribe the ticket to the asset ${name} already issues on ${chain}, and hold the receipt past the next reporting date.`,
  Chain: (name, chain) =>
    `Delegate the ticket through the staking flow ${name} itself runs on ${chain}, and keep the validator it defaults to.`,
  'Staking Pool': (name, chain) =>
    `Delegate the ticket to the validator set ${name} is using on ${chain}, and do not redelegate during the hold.`,
  Restaking: (name, chain) =>
    `Restake the ticket with an operator ${name} already lists on ${chain}, and keep the receipt in the funding wallet.`,
  'Liquidity Manager': (name, chain) =>
    `Give the ticket to the live strategy ${name} runs on ${chain}, and do not withdraw between its rebalances.`,
  'Anchor BTC': (name, chain) =>
    `Deposit bitcoin that ${name} already accepts, hold the receipt on ${chain}, and do not sell the receipt.`,
  'Decentralized BTC': (name, chain) =>
    `Mint the bitcoin receipt ${name} issues, using the ticket, and hold that receipt on ${chain}.`,
  CeDeFi: (name, chain) =>
    `Finish the verification ${name} asks for, then move the ticket in through its deposit flow on ${chain} so the balance counts.`,
  'Dual-Token Stablecoin': (name, chain) =>
    `Mint the stable side of ${name} with the ticket on ${chain}, and hold both that stable and any second receipt the mint returns.`,
  'Stablecoin Wrapper': (name, chain) =>
    `Wrap the ticket into the receipt stable ${name} issues on ${chain}, and hold the wrapped balance rather than the asset you wrapped.`,
  'Uncollateralized Lending': (name, chain) =>
    `Lend the ticket into ${name} on ${chain} only up to the pool's own cap, and do not borrow against it.`,
  'Interest Rate Derivatives': (name, chain) =>
    `Enter one rates contract on ${name}, sized to the ticket, on ${chain}, and carry it to the review rather than necessarily to expiry.`,
  'Cross Chain Bridge': (name, chain) =>
    `Send the ticket across one route ${name} already publishes, starting on ${chain}, and use the arrived funds inside its own app.`,
  'OTC Marketplace': (name, chain) =>
    `Lift one live offer on ${name} with the ticket and settle that fill on ${chain} in the same wallet.`,
  Insurance: (name, chain) =>
    `Buy cover from ${name} sized to the ticket, on ${chain}, for the hold window, and file the policy identifier in the farm log.`,
  Payments: (name, chain) =>
    `Send one payment of part of the ticket through ${name} on ${chain}, then leave the remainder as a standing balance.`,
  'Governance Incentives': (name, chain) =>
    `Lock the ticket in the incentive module ${name} runs on ${chain}, and cast one vote if a proposal is open.`,
  'Crypto Card Issuer': (name, chain) =>
    `Fund the card ${name} issues with the ticket on ${chain}, and make one ordinary purchase so the account shows activity.`,
  Indexes: (name, chain) =>
    `Buy the index ${name} offers on ${chain} with the ticket, and do not rebalance it by hand.`,
  'Collateral Markets': (name, chain) =>
    `Pledge the ticket as collateral in ${name} on ${chain}, and leave that delegation standing for the whole hold.`,
};

function capitalStep(name: string, chain: string, ticket: number, score: number, band: string, gas: Gas): string {
  const tier = tierOf(score);
  const money = fmtTicket(ticket);
  const open = tier === 'high'
    ? `Confidence in ${name} is high, so fund the full ticket of ${money} on ${chain} from a wallet that holds nothing else.`
    : tier === 'firm'
      ? `Confidence in ${name} is firm rather than full, so fund a working ticket of ${money} on ${chain}, short of a full book for this size.`
      : tier === 'cautious'
        ? `Confidence in ${name} is only moderate, so open with ${money} on ${chain} and leave the rest unallocated.`
        : `Confidence in ${name} is thin, so limit the opener to a probe of ${money} on ${chain} and do not pre-commit more.`;
  const depth = band === 'heavy'
    ? `TVL is in the heavy band, deep enough that this ticket does not move the pool.`
    : band === 'book'
      ? `TVL is in the book band, so the ticket sits inside ordinary daily flow.`
      : band === 'floor'
        ? `TVL is in the floor band, around the watchlist line, so size like an early farmer rather than a whale.`
        : band === 'building'
          ? `TVL is still in the building band, so the ticket is capped to keep slippage small.`
          : `TVL is in the early band, so the ticket stays small because the pool itself is small.`;
  return `${open} ${depth} Cost: ${money} of capital plus ${gas.cost} of ${gas.phrase}. Time: 15 minutes to fund the wallet and send the first transaction.`;
}

function actionStep(p: SnapshotProtocol, ticket: number, chain: string, gas: Gas): string {
  const frame = p.category === null ? null : ACTION_FRAME[p.category];
  if (!frame) {
    throw new Error(`FALLOW FARM CHECK: no action frame for category ${p.category ?? '(none)'} (${p.slug})`);
  }
  const body = frame(p.name, chain);
  return `${body} Cost: no capital beyond the ${fmtTicket(ticket)} ticket, plus ${gas.cost} of ${gas.phrase} to open. Time: 10 to 20 minutes at the keyboard.`;
}

function momentumStep(p: SnapshotProtocol, chain: string, gas: Gas): string {
  const change = p.change_7d;
  const bucket = momentumBucket(change);
  const name = p.name;
  if (bucket === 'missing') {
    return `${name} has no seven-day TVL print, so do not add after the open and do not invent a trend. Keep the ticket flat until a print appears. Cost: no extra capital. Time: one 5-minute check each week.`;
  }
  const pct = fmtPct(change!);
  if (bucket === 'surge') {
    return `${name} is up ${pct} over seven days, a hard jump. Split the ticket, fund the first half on ${chain} now, and add the rest only if the next weekly print is still positive. Cost: half now and half later, plus ${gas.cost} of ${gas.phrase} on the second add. Time: 10 minutes now and 10 minutes next week.`;
  }
  if (bucket === 'rise') {
    return `${name} is up ${pct} over seven days, a modest climb. Fund the position on ${chain} now and keep the same size on the weekly top-up. Cost: the ticket now, and ${gas.cost} of ${gas.phrase} if you top up. Time: 10 minutes to open, then 10 minutes a week.`;
  }
  if (bucket === 'flat') {
    return `${name} moved ${pct} over seven days, too little to chase. Fund ${chain} once and do not resize off a flat tape. Cost: the ticket and ${gas.cost} of ${gas.phrase}, with nothing more planned. Time: 10 minutes once.`;
  }
  if (bucket === 'fade') {
    return `${name} is down ${pct} over seven days. Fund the ticket once on ${chain}, then add nothing for fourteen days. Cost: the ticket now and ${gas.cost} of ${gas.phrase}, with no second fill planned. Time: 10 minutes now, then a 10-minute look on day 14.`;
  }
  return `${name} is down ${pct} over seven days, a sharp drop. Treat the ticket as a probe on ${chain} and do not add until a later week turns positive. Cost: the probe and ${gas.cost} of ${gas.phrase}. Time: 10 minutes to open, then a full week of waiting.`;
}

function footprintStep(p: SnapshotProtocol, ticket: number, score: number): string {
  const chain = p.chains[0] ?? 'the listed network';
  const second = p.chains.length >= 2 ? p.chains[1]! : null;
  const tier = tierOf(score);
  const portion = tier === 'high' ? 'half the ticket' : tier === 'firm' ? 'a third of the ticket' : tier === 'cautious' ? 'a fifth of the ticket' : 'only a token slice of the ticket';
  const frac = tier === 'high' ? 0.5 : tier === 'firm' ? 1 / 3 : tier === 'cautious' ? 0.2 : 0.1;
  const slice = Math.max(10, Math.round((ticket * frac) / 5) * 5);
  const money = fmtTicket(slice);
  if (second !== null) {
    const gas = gasFor(second);
    const when = tier === 'high' || tier === 'firm' ? 'the following day' : 'within three days, and not before the first side has settled';
    return `Once ${chain} is funded, put ${portion} (${money}) onto ${second}, the next network ${p.name} itself lists, so the farm is not one wallet on one network. Cost: ${money} more capital and ${gas.cost} of ${gas.phrase}. Time: 20 minutes on ${when}.`;
  }
  const gas = gasFor(chain);
  const cadence = tier === 'thin' || tier === 'cautious'
    ? `wait three days before funding the second wallet`
    : `fund the second wallet the next day`;
  return `${p.name} lists only ${chain}, so do not invent a second network. ${cadence[0]!.toUpperCase()}${cadence.slice(1)}, and put ${portion} (${money}) in it so two records can tell the wallets apart. Cost: ${money} and ${gas.cost} of ${gas.phrase}. Time: 15 minutes, separate from the first fill.`;
}

function seasonStep(p: SnapshotProtocol, age: number | null): string {
  const hold = holdFor(age);
  const name = p.name;
  if (age === null) {
    return `${name} has no listing date, so start the clock on the day you fund it and keep the position at least ${hold} days before you judge it. Cost: the ticket stays in the position. Time: ${hold} days.`;
  }
  if (age < 120) {
    return `${name} was listed ${fmtInt(age)} days ago and the record is still young, so stretch the hold to ${hold} days and expect the reward rule to move. Cost: the ticket stays in. Time: ${hold} days.`;
  }
  if (age < 500) {
    return `${name} has been listed ${fmtInt(age)} days, long enough to trust the tape, so hold ${hold} days and let the position land in more than one snapshot. Cost: the ticket stays in. Time: ${hold} days.`;
  }
  if (age < 1100) {
    return `${name} has been listed ${fmtInt(age)} days and the record is established, so keep it ${hold} days straight and do not reset the clock by exiting fully. Cost: the ticket stays in. Time: ${hold} days.`;
  }
  return `${name} has been listed ${fmtInt(age)} days and still records no token, so run a shorter ${hold}-day carry and decide again at the end instead of assuming a launch week. Cost: the ticket stays in. Time: ${hold} days.`;
}

function reviewStep(p: SnapshotProtocol, chain: string, gas: Gas, score: number): string {
  const tier = tierOf(score);
  const name = p.name;
  if (tier === 'high') {
    return `Review ${name} once a month on ${chain}. Read only the rewards page the protocol publishes, and resize only if that page changes the rule. Cost: nothing to read, and never a fee paid to a claim site. Time: 10 minutes a month.`;
  }
  if (tier === 'firm') {
    return `Review ${name} every two weeks. Top up on ${chain} only when the seven-day print is still non-negative. Cost: ${gas.cost} of ${gas.phrase} if you top up, otherwise nothing. Time: 10 minutes each review.`;
  }
  if (tier === 'cautious') {
    return `Review ${name} every week. Exit on ${chain} if the seven-day print goes sharply negative, and do not average down. Cost: ${gas.cost} of ${gas.phrase} to exit, or nothing if you hold. Time: 10 minutes a week.`;
  }
  return `Look at ${name} again in seven days and leave anything beyond this probe unfunded until confidence is less thin. Cost: nothing while you wait. Time: 10 minutes on day 7.`;
}

function shockStep(p: SnapshotProtocol, bucket: MomentumBucket): string {
  if (bucket === 'surge') {
    return `The weekly jump on ${p.name} is large enough to treat as a shock, so do not resize again until a second print confirms it. Cost: no extra capital and no fee while you wait. Time: seven days, then a 5-minute check.`;
  }
  if (bucket === 'drop') {
    return `The weekly drop on ${p.name} is a shock, so freeze adds and use the next print to decide whether the probe stays. Cost: no extra capital while the freeze lasts. Time: seven days, then 5 minutes.`;
  }
  return `A missing print on ${p.name} is its own shock: do not fill the gap from memory of an older week. Cost: nothing. Time: 5 minutes to note the gap in the farm log.`;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[a-z0-9]/i.test(ch);
}

function stripPhrase(input: string, phrase: string): string {
  if (phrase.length < 2) return input;
  const lower = input.toLowerCase();
  const needle = phrase.toLowerCase();
  let out = '';
  let i = 0;
  while (i < input.length) {
    const at = lower.indexOf(needle, i);
    if (at < 0) {
      out += input.slice(i);
      break;
    }
    const beforeOk = !isWordChar(lower[at - 1]);
    const afterOk = !isWordChar(lower[at + needle.length]);
    if (beforeOk && afterOk) {
      out += input.slice(i, at) + '~';
      i = at + needle.length;
    } else {
      out += input.slice(i, at + 1);
      i = at + 1;
    }
  }
  return out;
}

/** Skeleton: names, chains, the category, and numbers removed, so only sentence shape remains. */
export function stepSkeleton(step: string, protocol: SnapshotProtocol): string {
  let text = step.toLowerCase();
  const phrases = [protocol.name, protocol.slug, protocol.category ?? '', ...protocol.chains]
    .filter((phrase) => phrase.length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const phrase of phrases) text = stripPhrase(text, phrase);
  text = text.replace(/[$+-]?\d[\d,]*(?:\.\d+)?%?/g, '#');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

function planSkeleton(steps: string[], protocol: SnapshotProtocol): string {
  return steps.map((step) => stepSkeleton(step, protocol)).join(' || ');
}

function buildFarmSteps(p: SnapshotProtocol, age: number | null, score: number): string[] {
  const chain = p.chains[0] ?? 'the listed network';
  const gas = gasFor(chain);
  const band = tvlBand(p.tvl_usd);
  const ticket = ticketFor(p.tvl_usd, score);
  const bucket = momentumBucket(p.change_7d);
  const steps: Record<StepKey | 'shock', string> = {
    capital: capitalStep(p.name, chain, ticket, score, band, gas),
    action: actionStep(p, ticket, chain, gas),
    momentum: momentumStep(p, chain, gas),
    footprint: footprintStep(p, ticket, score),
    season: seasonStep(p, age),
    review: reviewStep(p, chain, gas, score),
    shock: shockStep(p, bucket),
  };
  const orderKey = [
    p.category ?? '(none)',
    band,
    bucket,
    tierOf(score),
    ageBand(age),
    p.chains.length >= 2 ? 'multi' : 'single',
  ].join('|');
  const order = STEP_ORDERS[hashText(orderKey) % STEP_ORDERS.length]!;
  const keys: string[] = order.slice();
  if (bucket === 'surge' || bucket === 'drop' || bucket === 'missing') {
    const at = keys.indexOf('momentum');
    keys.splice(at + 1, 0, 'shock');
  }
  return keys.map((key) => steps[key as StepKey | 'shock']);
}

function assertFarmPlans(rows: BoardRow[]): number {
  const seen = new Map<string, BoardRow>();
  const frames = new Map<string, string>();
  for (const row of rows) {
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      throw new Error(`FALLOW FARM CHECK: ${row.slug} has ${row.farm_steps.length} steps`);
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        throw new Error(`FALLOW FARM CHECK: ${row.slug} step length ${trimmed.length}: ${trimmed.slice(0, 180)}`);
      }
      if (trimmed !== step) throw new Error(`FALLOW FARM CHECK: ${row.slug} step is not trimmed`);
    }
    const protocol: SnapshotProtocol = {
      slug: row.slug,
      name: row.name,
      category: row.category,
      chains: row.chains,
      tvl_usd: row.tvl_usd,
      change_7d: row.change_7d,
      mcap_usd: null,
      listed_at: row.listed_at,
      gecko_id: null,
      symbol: null,
    };
    const skeleton = planSkeleton(row.farm_steps, protocol);
    const prior = seen.get(skeleton);
    if (prior && prior.category !== row.category) {
      throw new Error(
        `FALLOW FARM CHECK: identical step skeleton for ${prior.slug} [${prior.category}] and ${row.slug} [${row.category}]\n${skeleton.slice(0, 500)}`,
      );
    }
    if (!prior) seen.set(skeleton, row);
    const frame = row.category === null ? '' : (ACTION_FRAME[row.category]?.(row.name, row.chains[0] ?? 'chain') ?? '');
    const frameKey = stepSkeleton(frame, protocol);
    const frameOwner = frames.get(frameKey);
    if (frameOwner && frameOwner !== row.category) {
      throw new Error(`FALLOW FARM CHECK: action frame collision ${frameOwner} vs ${row.category}`);
    }
    if (!frameOwner && row.category) frames.set(frameKey, row.category);
  }
  return seen.size;
}

function rationaleOf(row: Omit<BoardRow, 'rationale' | 'farm_steps' | 'rank'>): string {
  const shown = row.chain_evidence.slice(0, 3).map((item) => {
    const thin = item.support < CHAIN_THIN ? ', thin' : '';
    return `${item.chain} ${item.factor.toFixed(2)}× (support ${item.support.toFixed(1)}${thin})`;
  });
  const extra = row.chain_evidence.length > 3 ? `, plus ${row.chain_evidence.length - 3} more` : '';
  const chainText = shown.length > 0 ? shown.join('; ') + extra : 'no chain on the record, factor 1.00×';
  const source = row.peer_source === 'category'
    ? `the ${row.category} category (${row.peer_count} priced peers, category weight ${row.category_weight.toFixed(2)})`
    : row.peer_source === 'family'
      ? `the ${row.peer_family} family (${row.peer_count} priced peers) because ${row.category} has only ${row.peer_category_count} priced peer${row.peer_category_count === 1 ? '' : 's'}`
      : `the global listed pool (${row.peer_count} peers) because ${row.category} and its ${row.peer_family} family are thin`;
  const age = row.age_days === null ? 'no listing date' : `${fmtInt(row.age_days)} days listed`;
  const move = row.change_7d === null ? 'no seven-day print' : `seven-day TVL ${fmtPct(row.change_7d)}`;
  return `${row.name} records no token. The size curve gives a ${row.base_multiple.toFixed(3)}× multiple at ${fmtUsd(row.tvl_usd)} of TVL. Peer premium ${row.peer_premium.toFixed(2)}× comes from ${source}. Chain factor ${row.chain_factor.toFixed(2)}× is the geometric mean of ${chainText}. Seasoning ${row.seasoning.toFixed(2)}× at ${age}, and ${move} sets momentum ${row.momentum.toFixed(2)}×. Confidence ${row.confidence} of 100.`;
}

interface Scored {
  protocol: SnapshotProtocol;
  age: number | null;
  watchlist: boolean;
  implied: number;
  impliedCF: number;
  premium: Premium;
  chainFactor: number;
  chainEvidence: ChainEvidence[];
  baseMultiple: number;
  seasoning: number;
  momentum: number;
  confidence: number;
  parts: ConfidenceParts;
}

function scoreProtocol(
  protocol: SnapshotProtocol,
  asOf: string,
  curve: CurveStats,
  pools: Pools,
  chains: Map<string, ChainStat>,
  watchlist: Set<string>,
): Scored {
  const age = ageDays(asOf, protocol.listed_at);
  const premium = premiumFor(protocol.category, pools);
  const chain = chainFor(protocol.chains, chains);
  const baseMultiple = round6(Math.exp(curve.intercept + curve.slope * Math.log(protocol.tvl_usd)));
  const seasoning = seasoningOf(age);
  const momentum = momentumOf(protocol.change_7d);
  const impliedOf = (mult: number): number =>
    Math.max(1, Math.round(protocol.tvl_usd * baseMultiple * mult * chain.factor * seasoning * momentum));
  const confidence = confidenceOf(premium.closePeers, premium.spread, age, protocol.change_7d, protocol.chains.length);
  return {
    protocol,
    age,
    watchlist: watchlist.has(protocol.slug),
    implied: impliedOf(premium.premium),
    impliedCF: impliedOf(round4(Math.exp(premium.logWithoutCategory))),
    premium,
    chainFactor: chain.factor,
    chainEvidence: chain.evidence,
    baseMultiple,
    seasoning,
    momentum,
    confidence: confidence.score,
    parts: confidence.parts,
  };
}

function toRow(scored: Scored, rank: number): BoardRow {
  const p = scored.protocol;
  const draft = {
    rank,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains.slice(),
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: scored.age,
    watchlist: scored.watchlist,
    tvl_band: tvlBand(p.tvl_usd),
    token_status: 'pre-token' as const,
    implied_value_usd: scored.implied,
    base_multiple: scored.baseMultiple,
    peer_source: scored.premium.source,
    peer_count: scored.premium.count,
    peer_premium: scored.premium.premium,
    peer_family: scored.premium.family,
    peer_category_count: scored.premium.categoryCount,
    peer_family_count: scored.premium.familyCount,
    category_weight: scored.premium.categoryWeight,
    chain_factor: scored.chainFactor,
    chain_evidence: scored.chainEvidence,
    seasoning: scored.seasoning,
    momentum: scored.momentum,
    confidence: scored.confidence,
    confidence_parts: scored.parts,
  };
  const rationale = rationaleOf(draft);
  const farm_steps = buildFarmSteps(p, scored.age, scored.confidence);
  return { ...draft, rationale, farm_steps };
}

function assertLonePeerDoesNotCrown(scored: Scored[]): void {
  const ranked = scored.slice().sort((a, b) => b.implied - a.implied || cmpText(a.protocol.slug, b.protocol.slug));
  const top = ranked[0];
  if (!top || top.premium.categoryCount !== 1) return;
  const valueOf = (row: Scored): number =>
    row.protocol.category === top.protocol.category ? row.impliedCF : row.implied;
  let best = top;
  let bestValue = valueOf(top);
  for (const row of ranked) {
    const value = valueOf(row);
    if (value > bestValue || (value === bestValue && cmpText(row.protocol.slug, best.protocol.slug) < 0)) {
      best = row;
      bestValue = value;
    }
  }
  if (best.protocol.slug !== top.protocol.slug) {
    throw new Error(
      `FALLOW PEER CHECK: ${top.protocol.slug} (${top.protocol.category}) is rank 1 on a single priced peer. Without that residual the lead moves to ${best.protocol.slug} (${bestValue} vs ${valueOf(top)}).`,
    );
  }
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { curve, points } = fitCurve(snapshot.protocols);
  // Recompute residuals from the rounded curve so the published slope is the one the multiples use.
  for (const point of points) {
    point.residual = point.y - (curve.intercept + curve.slope * point.x);
  }
  const pools = buildPools(points);
  const chainTable = buildChains(points);
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  const bySlug = new Map(snapshot.protocols.map((protocol) => [protocol.slug, protocol]));
  for (const slug of snapshot.watchlist) {
    const protocol = bySlug.get(slug);
    if (protocol) chosen.set(slug, protocol);
  }
  for (const protocol of snapshot.protocols) {
    if (!chosen.has(protocol.slug) && isLaunchCandidate(protocol)) chosen.set(protocol.slug, protocol);
  }
  const scored = [...chosen.values()].map((protocol) => scoreProtocol(protocol, snapshot.as_of, curve, pools, chainTable, watch));
  assertLonePeerDoesNotCrown(scored);
  scored.sort((a, b) => b.implied - a.implied || cmpText(a.protocol.slug, b.protocol.slug));
  const board = scored.map((row, index) => toRow(row, index + 1));
  const skeletons = assertFarmPlans(board);
  const factors = board.map((row) => row.chain_factor);
  const top = board[0]!;
  const audit: RadarAudit = {
    chain_factor_min: round4(Math.min(...factors)),
    chain_factor_max: round4(Math.max(...factors)),
    rank1_slug: top.slug,
    rank1_category: top.category,
    rank1_category_priced_peers: top.peer_category_count,
    lone_peer_crowns_rank1: false,
    farm_skeletons: skeletons,
  };
  const chains: ChainTableRow[] = [...chainTable.values()]
    .filter((row) => row.support >= 1)
    .sort((a, b) => b.support - a.support || cmpText(a.chain, b.chain))
    .map((row) => ({ chain: row.chain, support: row.support, factor: row.factor, median: row.median }));
  const early = board.filter((row) => !row.watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    curve,
    chains,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: points.length,
    priced_comps: points.length,
    audit,
    rows: board,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const record = raw as Record<string, unknown>;
  if (typeof record.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof record.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof record.floor_usd !== 'number' || !Number.isSafeInteger(record.floor_usd) || record.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(record.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(record.watchlist) || record.watchlist.some((slug) => typeof slug !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = record.protocols.map((value, index) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new SnapshotError(`protocol ${index} is not an object`);
    const protocol = value as Record<string, unknown>;
    if (typeof protocol.slug !== 'string' || typeof protocol.name !== 'string' || typeof protocol.tvl_usd !== 'number' || !Number.isFinite(protocol.tvl_usd)) {
      throw new SnapshotError(`protocol ${index} lacks a slug, a name, or a TVL`);
    }
    return {
      slug: protocol.slug,
      name: protocol.name,
      category: typeof protocol.category === 'string' ? protocol.category : null,
      chains: Array.isArray(protocol.chains) ? protocol.chains.filter((chain): chain is string => typeof chain === 'string') : [],
      tvl_usd: protocol.tvl_usd,
      change_7d: typeof protocol.change_7d === 'number' && Number.isFinite(protocol.change_7d) ? protocol.change_7d : null,
      mcap_usd: typeof protocol.mcap_usd === 'number' && Number.isFinite(protocol.mcap_usd) ? protocol.mcap_usd : null,
      listed_at: typeof protocol.listed_at === 'string' ? protocol.listed_at : null,
      gecko_id: typeof protocol.gecko_id === 'string' ? protocol.gecko_id : null,
      symbol: typeof protocol.symbol === 'string' ? protocol.symbol : null,
    };
  });
  return {
    as_of: record.as_of,
    source: record.source,
    floor_usd: record.floor_usd,
    protocols,
    watchlist: record.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows`;
  const slugs = new Set(board.map((row) => row.slug));
  const known = new Set(snapshot.protocols.map((protocol) => protocol.slug));
  const missing = snapshot.watchlist.filter((slug) => !slugs.has(slug));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((row) => row.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is missing or duplicated`;
  for (const row of board) {
    if (!known.has(row.slug)) return `${row.slug} is not in the snapshot`;
    if (typeof row.name !== 'string' || row.name.length === 0) return `${row.slug} has no name`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 100_000_000_000_000) {
      return `${row.slug} has implied value ${row.implied_value_usd}`;
    }
  }
  const ordered = board.slice().sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i]!.implied_value_usd > ordered[i - 1]!.implied_value_usd) return `rank ${i + 1} outranks rank ${i} on implied value`;
  }
  if (ordered.length >= 2 && ordered[0]!.implied_value_usd === ordered[ordered.length - 1]!.implied_value_usd) {
    return `all ${ordered.length} rows share one implied value`;
  }
  for (const row of ordered) {
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) return `${row.slug} has a farm step of ${trimmed.length} characters`;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
