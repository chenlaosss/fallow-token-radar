// Fallow's valuation model. One sealed snapshot in, one ranked board out.
//
// The board is only protocols that record no token (no market cap, no CoinGecko id, no symbol).
// Listed protocols — those with a market cap — are the comparable set. They price the curve and
// never take a rank. A protocol name is never an input.
//
//   size       = exp(intercept + slope * ln(TVL))
//                Theil-Sen fit of ln(mcap/TVL) on ln(TVL), CEX excluded,
//                multiples outside 0.02x..25x dropped, then clamped to 0.025x..2x
//   premium    = clamp(1 + (median clamped peer residual - 1) * min(n, 8) / 8, 0.55, 2.2)
//                residual = peer multiple / size(peer TVL), each residual clamped to 0.4..2.5
//                n = 0 leaves the premium at 1x
//   seasoning  = 0.92 when listed_at is missing, else 0.88 + 0.14 * min(age_days, 1460) / 1460
//   momentum   = 0.97 when the 7-day change is missing
//                0.92 when the change is above +250% or below -80% (a one-week shock)
//                otherwise clamp(0.82, 1.24, abs * relative)
//                abs = 1 + 0.35 * clamp(change, -40, 60) / 100
//                relative = 1 + 0.20 * clamp(change - categoryMedian, -25, 35) / 100
//                category median needs 3 prints; otherwise the snapshot median is used
//   chain      = shrunk residual of the chain-count bucket (1, 2, 3-5, 6+) after the size curve
//                shrink is 0.15 at 12+ comps, 0.08 at 8-11, and 0 below that; result clamped to 0.94..1.06
//   implied    = max(1, round(TVL * size * premium * seasoning * momentum * chain))
//
// Category quality is min(n, 8) / 8, the weight on the peer residual. Confidence is a separate
// 0-100 score from peer count, residual dispersion, listing age, whether the week is reported,
// whether that week is a shock, and chain count.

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
  category_quality: number;
  parts: Parts;
  peer_n: number;
  peer_residual: number;
  trend_median: number | null;
  trend_scope: 'category' | 'snapshot' | 'none';
  chain_bucket: string;
  farm_chain: string;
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

/** Chain-count bucket after the size curve. */
export interface ChainBucket {
  bucket: string;
  n: number;
  residual: number;
  factor: number;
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
  chain_buckets: ChainBucket[];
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
export const MODEL_VERSION = 'fallow-1';

const DAY_MS = 86_400_000;
const MULTIPLE_LOW = 0.02;
const MULTIPLE_HIGH = 25;
const SIZE_MIN = 0.025;
const SIZE_MAX = 2;
const RESIDUAL_MIN = 0.4;
const RESIDUAL_MAX = 2.5;
const PREMIUM_MIN = 0.55;
const PREMIUM_MAX = 2.2;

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

function bucketOf(chainCount: number): string {
  if (chainCount <= 1) return '1';
  if (chainCount === 2) return '2';
  if (chainCount <= 5) return '3-5';
  return '6+';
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

function kindOf(category: string | null): string {
  switch (category) {
    case 'Lending':
    case 'Uncollateralized Lending':
      return 'lend';
    case 'CDP':
    case 'CDP Manager':
    case 'Collateral Management':
    case 'Collateral Markets':
      return 'cdp';
    case 'Dexs':
      return 'dex';
    case 'Derivatives':
    case 'Options':
    case 'Interest Rate Derivatives':
    case 'Options Vault':
      return 'perp';
    case 'Prediction Market':
      return 'predict';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
    case 'Liquidity Manager':
      return 'yield';
    case 'Basis Trading':
      return 'basis';
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return 'curate';
    case 'RWA':
      return 'rwa';
    case 'Staking Pool':
    case 'Restaking':
      return 'stake';
    case 'Insurance':
      return 'insure';
    case 'Payments':
    case 'Crypto Card Issuer':
      return 'pay';
    case 'Chain':
      return 'chain';
    case 'Governance Incentives':
      return 'gov';
    case 'Stablecoin Wrapper':
    case 'Dual-Token Stablecoin':
      return 'stable';
    case 'Cross Chain Bridge':
    case 'Bridge':
    case 'Canonical Bridge':
      return 'bridge';
    case 'Anchor BTC':
    case 'Decentralized BTC':
    case 'Restaked BTC':
      return 'btc';
    case 'CeDeFi':
      return 'cedefi';
    case 'OTC Marketplace':
      return 'otc';
    case 'NFT Marketplace':
      return 'nft';
    case 'Launchpad':
      return 'launch';
    case 'Indexes':
      return 'index';
    case 'Privacy':
      return 'privacy';
    default:
      return 'default';
  }
}

interface FarmCtx {
  name: string;
  chain: string;
  gas: number;
  onCard: boolean;
  capital: number;
  hold: number;
  weeks: number;
  tvl: number;
  change: number | null;
  chainCount: number;
  wallet: string;
  asOf: string;
  ethOnRecord: boolean;
  kind: string;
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

function capitalFor(tvl: number, confidence: number, change: number | null, gas: number): number {
  let base = tvl >= 1_000_000_000 ? 200 : tvl >= 250_000_000 ? 150 : tvl >= 50_000_000 ? 100 : tvl >= 10_000_000 ? 60 : 40;
  if (confidence < 50) base = Math.round(base * 0.6);
  else if (confidence < 70) base = Math.round(base * 0.8);
  if (gas >= 5) base = Math.max(base, 80);
  if (change !== null && (change > 250 || change < -80)) base = Math.min(base, 50);
  return Math.max(20, Math.round(base / 10) * 10);
}

function holdFor(age: number | null, change: number | null): number {
  if (change !== null && (change > 250 || change < -80)) return 14;
  if (age !== null && age < 120) return 42;
  if (change !== null && change >= 12) return 21;
  return 28;
}

function trendSentence(change: number | null, tvl: number): string {
  const book = fmtUsd(tvl);
  if (change === null) return `The record shows ${book} of TVL and no 7-day change, so do not add past the probe.`;
  const pct = fmtPct(change);
  if (change > 15) return `The record shows ${book} of TVL and a 7-day change of ${pct}. TVL is rising; still do not add past the probe during the hold.`;
  if (change < -10) return `The record shows ${book} of TVL and a 7-day change of ${pct}. TVL is falling, so do not add past the probe.`;
  return `The record shows ${book} of TVL and a 7-day change of ${pct}. Keep the probe at the funded size.`;
}

interface Bit {
  text: string;
  cost: string;
  time: string;
}

function step(bit: Bit): string {
  return `${bit.text} Cost: ${bit.cost}. Time: ${bit.time}.`.replace(/\s+/g, ' ').trim();
}

function primaryBit(c: FarmCtx): Bit {
  const cap = dollars(c.capital);
  const gas = money(c.gas);
  const where = `${c.name} on ${c.chain}`;
  let text: string;
  switch (c.kind) {
    case 'curate':
      text = `Deposit ${cap} of USDC into the largest stablecoin vault ${where} lists. If several vaults are shown, pick the highest-TVL one denominated in USDC or another stable, not a volatile asset.`;
      break;
    case 'lend':
      text = `Supply ${cap} of USDC to ${where}. Use the USDC market if it is listed; otherwise use the deepest stable market. Leave the collateral toggle off unless you take the borrow in the next step.`;
      break;
    case 'cdp':
      text = `Deposit ${cap} of USDC as collateral on ${where}, or the volatile asset only if you already hold it. Mint nothing until the next step, and only if the app shows a liquidation ratio.`;
      break;
    case 'dex':
      text = `Add ${cap} of liquidity on ${where} in a stable pair if one exists (USDC and another stable), in the deepest pool. If every pool is volatile, add half that size.`;
      break;
    case 'perp':
      text = `Deposit ${cap} of USDC as margin on ${where}. Do not open a position in this step; the margin has to sit there before the hedge.`;
      break;
    case 'predict':
      text = `Deposit ${cap} of USDC as trading balance on ${where}. Leave it unfilled until you pick one market in the next step.`;
      break;
    case 'yield':
      text = `Deposit ${cap} of USDC into the highest-TVL USDC vault on ${where}. Skip any vault whose lock is longer than the ${c.hold}-day hold.`;
      break;
    case 'basis':
      text = `Deposit ${cap} of USDC into the basis or funding vault ${c.name} marks as its primary stable strategy on ${c.chain}. Do not open a directional leg.`;
      break;
    case 'rwa':
      text = `On ${where}, finish the eligibility check before sending funds. If it requires a KYC pass you cannot complete, stop with nothing deposited. If it is permissionless, buy ${cap} of the RWA product with USDC.`;
      break;
    case 'stake':
      text = `Stake ${cap} of the asset ${c.name} accepts on ${c.chain} and keep the receipt in the same wallet. If the app wants a liquid-staking receipt you do not hold, stop.`;
      break;
    case 'insure':
      text = `Buy the smallest cover ${c.name} sells on ${c.chain}, paid in USDC, for about the ${c.hold}-day hold. Skip the purchase if the quoted premium is over ${dollars(Math.max(8, Math.round(c.capital * 0.1)))}.`;
      break;
    case 'pay':
      text = `Fund ${where} with ${cap} of USDC. If it is a Lightning-style payment app, open one channel or deposit to its balance; if it is a card, fund the on-chain balance only.`;
      break;
    case 'chain':
      text = `Move ${cap} of USDC onto ${c.name} through the on-ramp the app itself links. If there is no on-ramp, buy only the gas the next transfer needs and do not hunt a third-party bridge.`;
      break;
    case 'gov':
      text = `Stake or lock ${cap} in the live incentives contract ${where} shows. If the only lock is longer than 60 days, use the unlocked pool or skip.`;
      break;
    case 'stable':
      text = `Wrap ${cap} of the underlying stable ${c.name} names, on ${c.chain}, and hold the wrapped asset in the same wallet.`;
      break;
    case 'bridge':
      text = `Bridge ${cap} of USDC through ${c.name} to ${c.chain} and wait for the destination credit before doing anything else. Use only the app's own route.`;
      break;
    case 'btc':
      text = `Use ${c.name} on ${c.chain} only with BTC you already hold, capped at about ${cap} of value. Do not buy BTC just to farm. If you hold none, skip the position.`;
      break;
    case 'cedefi':
      text = `Keep the position on the on-chain leg of ${where}. Deposit ${cap} of USDC there. If the app asks you to move funds to a centralized account, stop.`;
      break;
    case 'otc':
      text = `Place one quote or one trade of ${cap} on ${where}, in a stable pair if one is listed. Do not leave an open quote larger than that.`;
      break;
    case 'nft':
      text = `Place one bid or one listing of about ${cap} on ${where}, on a collection the app already shows as liquid. Cancel it yourself if it does not fill the same week.`;
      break;
    case 'launch':
      text = `On ${where}, commit at most ${cap} if a sale is open. If no sale is open, the action is a registration or a staking deposit of ${cap} in the contract the app names, and nothing more.`;
      break;
    case 'index':
      text = `Mint ${cap} of the index ${c.name} offers on ${c.chain}, using USDC. Note the token weights the app shows before you confirm.`;
      break;
    case 'privacy':
      text = `Deposit ${cap} of USDC into ${where}. If the app has a shielded pool, shield this deposit; if it does not, use the ordinary pool.`;
      break;
    default:
      text = `Deposit ${cap} of USDC into the primary pool or vault ${where} shows. If there is no USDC market, use the deepest stable market it lists.`;
  }
  return { text, cost: `${cap} stays in the position, plus about ${gas} of gas`, time: '20 minutes' };
}

function secondBit(c: FarmCtx): Bit {
  const gas = money(c.gas);
  const extra = dollars(Math.max(10, Math.round((c.capital * 0.15) / 10) * 10));
  const pull = dollars(Math.max(10, Math.round((c.capital * 0.1) / 10) * 10));
  if (c.gas >= 5) {
    const text = `Gas on ${c.chain} is about ${gas} a transaction, so do not add a second move on ${c.name}. The first action is the whole footprint; the weekly touch below is the only repeat.`;
    return { text, cost: `no second transaction, so no extra gas today`, time: '5 minutes to decide to skip it' };
  }
  let text: string;
  let cost: string;
  switch (c.kind) {
    case 'lend':
      text = `Borrow 20% of the supplied value in a stablecoin on ${c.name} and stop if the health factor would fall under 2.0. Leave the borrow open so the address shows both a supply and a borrow.`;
      cost = `interest on the borrowed stable for the hold, plus about ${gas} of gas`;
      break;
    case 'cdp':
      text = `Mint about 25% of the collateral value in the stable ${c.name} issues, and only if the resulting ratio is at least twice the liquidation ratio. If the app shows no ratio, mint nothing.`;
      cost = `stability fees on the minted amount for the hold, plus about ${gas} of gas`;
      break;
    case 'dex':
      text = `Swap about ${pull} through the same pool on ${c.name}, then leave the liquidity in place. The address should show both a liquidity add and a swap.`;
      cost = `the swap fee on ${pull}, plus about ${gas} of gas`;
      break;
    case 'perp':
      text = `Open one hedge of about $20 notional on ${c.name} with a stop, then close it before the week ends. Do not leave a directional position overnight.`;
      cost = `trading fees near 0.1% of $20 notional, plus about ${gas} of gas; the hedge can lose a few dollars`;
      break;
    case 'predict':
      text = `Buy about ${pull} of one outcome on a liquid ${c.name} market priced under 65%, and leave the rest of the balance unused. One market only.`;
      cost = `${pull} is at risk until the market resolves or you sell, plus about ${gas} of gas`;
      break;
    case 'stake':
      text = `If ${c.name} allows an instant exit, unstake ${pull} and stake it again so the receipt moves. If the exit is delayed, leave the full stake and do not start a second queue.`;
      cost = `about ${gas} of gas if you round-trip ${pull}; nothing extra if you leave it`;
      break;
    case 'insure':
      text = `Read the cover terms on ${c.name} and write down the expiry and the exclusion list. Do not buy a second policy.`;
      cost = `nothing further if the premium was acceptable`;
      break;
    case 'pay':
      text = `Send two payments of $5 from ${c.name} to an address you control, then leave the rest of the balance in place.`;
      cost = `routing or transfer fees, which should be under $1, plus about ${gas} of gas`;
      break;
    case 'chain':
      text = `Send one transfer of ${pull} on ${c.name} to a second address you control, then send it back. That is the footprint on a chain that has no token of its own on record.`;
      cost = `about ${money(c.gas * 2)} of gas for the two transfers`;
      break;
    case 'gov':
      text = `If ${c.name} has a live vote, cast it with this wallet. If it does not, add ${pull} to the same contract and withdraw it, so the address has two actions.`;
      cost = `about ${gas} of gas; a vote should not move funds`;
      break;
    case 'stable':
      text = `Unwrap ${pull} of the wrapped asset on ${c.name} in the same week, so the address has both a wrap and an unwrap.`;
      cost = `${pull} returns to the underlying stable, plus about ${gas} of gas`;
      break;
    case 'bridge':
      text = `Bridge ${pull} back through ${c.name} the same week, after the first credit arrives. Do not start a second route.`;
      cost = `the bridge fee on ${pull}, plus about ${gas} of gas on the return leg`;
      break;
    case 'btc':
      text = `Move ${pull} of the position out of ${c.name} and back only if the exit is instant. If it is not, leave the BTC where it is.`;
      cost = `about ${gas} of gas if you move it; nothing if you leave it`;
      break;
    case 'rwa':
      text = `If the ${c.name} position is transferable, send ${pull} to a second address you control and back. If it is not transferable, the eligibility check plus the purchase is the footprint.`;
      cost = `about ${gas} of gas if a transfer is possible; nothing if it is not`;
      break;
    case 'cedefi':
      text = `Withdraw ${pull} from the on-chain leg of ${c.name} and deposit it again. Do not withdraw to the centralized account.`;
      cost = `${pull} comes back, plus about ${money(c.gas * 2)} of gas`;
      break;
    case 'otc':
      text = `Cancel any unfilled ${c.name} quote before the day ends, or fill only the ${pull} you already sized. Do not refresh the quote at a larger size.`;
      cost = `about ${gas} of gas to cancel; a fill uses the quote you already posted`;
      break;
    case 'nft':
      text = `Cancel the ${c.name} bid or listing if it has not filled. Do not raise it.`;
      cost = `about ${gas} of gas to cancel`;
      break;
    case 'launch':
      text = `If you committed to a ${c.name} sale, leave that commitment and do not add a second wallet. If you only registered, that registration is the second record.`;
      cost = `no further capital`;
      break;
    case 'index':
      text = `Redeem ${pull} of the ${c.name} index the same week so the address has both a mint and a redeem.`;
      cost = `${pull} returns to USDC, plus about ${gas} of gas`;
      break;
    case 'privacy':
      text = `If ${c.name} has a shielded pool, make one shielded transfer of ${pull} and one unshielded transfer of ${pull}. If it does not, one ordinary transfer of ${pull} is enough.`;
      cost = `about ${money(c.gas * 2)} of gas`;
      break;
    default:
      text = `Deposit another ${extra} into ${c.name} and withdraw ${pull} the same week, so the address has both a deposit and a withdrawal.`;
      cost = `about ${money(c.gas * 2)} of gas; ${pull} returns`;
  }
  return { text, cost, time: '10 minutes' };
}

function riskBit(c: FarmCtx): Bit {
  let specific: string;
  switch (c.kind) {
    case 'lend':
      specific = 'If the health factor on this borrow falls under 1.5, repay before doing anything else. A liquidation would erase the probe.';
      break;
    case 'cdp':
      specific = 'If the collateral ratio moves inside 1.5 times the liquidation ratio, repay the minted stable before the weekly touch.';
      break;
    case 'dex':
      specific = 'On a volatile pool, divergence loss can exceed a farm. If you could not find a stable pair, treat the position as speculative and exit at the first weekly check if it is down more than 5%.';
      break;
    case 'perp':
      specific = 'A stop that does not fill is still an open position. If the hedge is open at the end of the day, close it at the market.';
      break;
    case 'predict':
      specific = 'One market is the cap. Do not average down, and do not add a second market with the unused balance.';
      break;
    case 'curate':
      specific = `Read the vault market list on ${c.name} before any second deposit. If you cannot name the markets it allocates to, stop after the first deposit. Curator allocations change without a vote.`;
      break;
    case 'rwa':
      specific = 'A permissioned product can freeze a wallet. Do not send more than the probe, and do not use a wallet that holds anything else.';
      break;
    case 'stake':
      specific = 'The staked asset can move in price. The probe is the cap; do not add because the receipt is liquid.';
      break;
    case 'insure':
      specific = 'Cover that excludes the failure you care about is not a position. If the exclusion list is the whole risk, do not pay the premium.';
      break;
    case 'bridge':
      specific = 'Do not bridge again until the first credit is final. A second in-flight transfer is how bridge farms get stuck.';
      break;
    case 'btc':
      specific = 'This category is a bitcoin product. Losing the BTC is not an acceptable farm cost, so the exit has to be one you have already tested with the small amount.';
      break;
    case 'cedefi':
      specific = 'Any screen that asks for a centralized deposit, a seed phrase, or a "support" transfer is out of scope. Stop.';
      break;
    case 'chain':
      specific = 'A chain with no token on record is not a promise of a gas-token airdrop. Keep the transfer inside wallets you control.';
      break;
    default:
      specific = `If ${c.name} asks you to send funds to a person, a custodian you do not recognize, or a site that offers to claim for you, stop.`;
  }
  const shock = c.change !== null && (c.change > 250 || c.change < -80) ? ' The 7-day move is a shock, so this is a short probe and not a size-up.' : '';
  return { text: `${specific} ${trendSentence(c.change, c.tvl)}${shock}`, cost: 'nothing if you keep the limit', time: '10 minutes to check' };
}

/** Seven steps: fund, act, second footprint, limit, weekly cadence, log, exit. */
export function farmSteps(p: SnapshotProtocol, age: number | null, confidence: number, asOf: string): string[] {
  const picked = pickChain(p.chains);
  const capital = capitalFor(p.tvl_usd, confidence, p.change_7d, picked.gas);
  const hold = holdFor(age, p.change_7d);
  const weeks = Math.ceil(hold / 7);
  const ctx: FarmCtx = {
    name: p.name,
    chain: picked.name,
    gas: picked.gas,
    onCard: picked.onCard,
    capital,
    hold,
    weeks,
    tvl: p.tvl_usd,
    change: p.change_7d,
    chainCount: p.chains.length,
    wallet: walletFor(picked.name),
    asOf,
    ethOnRecord: p.chains.includes('Ethereum') && picked.name !== 'Ethereum',
    kind: kindOf(p.category),
  };
  const chainWord = ctx.chainCount === 1 ? 'chain is' : 'chains are';
  const gasClause = ctx.onCard
    ? `the cheapest chain on the desk gas card at about ${money(ctx.gas)} a transaction`
    : `not on the desk gas card, so gas is budgeted at $1.00 a transaction`;
  const ethClause = ctx.ethOnRecord ? ' Ethereum is also on the record at about $14 a transaction, which is why it is not the farm chain.' : '';
  const fund: Bit = {
    text: `Open ${ctx.wallet}. ${ctx.chainCount} ${chainWord} on the record; farm on ${ctx.chain}, ${gasClause}.${ethClause} Fund ${dollars(capital)} of USDC and leave ${money(ctx.gas * 4)} for about four transactions. The snapshot date is ${asOf}.`,
    cost: `${dollars(capital)} of USDC plus ${money(ctx.gas * 4)} of gas`,
    time: '15 minutes',
  };
  const weekly: Bit = {
    text: `Once a week for ${weeks} weeks, do one small action on the same ${p.name} position: move about 10% of the probe in and back, or a zero claim if the app has nothing to claim. Review on day ${hold}, counting from ${asOf}.`,
    cost: `about ${money(ctx.gas)} of gas a week, ${money(ctx.gas * weeks)} over the hold, on top of the probe that stays in`,
    time: '10 minutes a week',
  };
  const log: Bit = {
    text: `Write the wallet, the ${p.name} position, every transaction hash and the dates in a farm log. If ${p.name} publishes its own points or rewards page, open only that page. Do not pay anyone to register a wallet or to claim.`,
    cost: 'nothing',
    time: '10 minutes',
  };
  const exit: Bit = {
    text: `On day ${hold}, withdraw the full ${p.name} balance to the same wallet and then to your treasury wallet. If the app imposes a withdrawal delay, start the exit that many days earlier. Keep the farm log.`,
    cost: `about ${money(ctx.gas)} of gas, or two transactions if there is a delay`,
    time: '15 minutes, plus any delay the app states',
  };
  const steps = [fund, primaryBit(ctx), secondBit(ctx), riskBit(ctx), weekly, log, exit].map(step);
  for (const s of steps) {
    if (s.length < 20 || s.length > 600) throw new Error(`${p.slug} farm step is ${s.length} characters: ${s.slice(0, 140)}`);
  }
  return steps;
}

function peerPoints(n: number): { points: number; note: string } {
  if (n <= 0) return { points: 6, note: 'no priced peer in the category' };
  if (n === 1) return { points: 14, note: '1 priced peer, heavily shrunk' };
  if (n === 2) return { points: 20, note: '2 priced peers' };
  if (n === 3) return { points: 24, note: '3 priced peers' };
  if (n < 8) return { points: 32, note: `${n} priced peers` };
  return { points: 40, note: `${n} priced peers, full weight` };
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

function signalsFor(n: number, rawResiduals: number[], age: number | null, change: number | null, chainCount: number): Signal[] {
  const peers = peerPoints(n);
  const disp = dispersionPoints(rawResiduals);
  const season = age === null ? { points: 3, note: 'listing date missing' } : age < 30 ? { points: 5, note: `${age} days listed` } : age < 180 ? { points: 8, note: `${age} days listed` } : { points: 12, note: `${age} days listed` };
  const trend = change === null ? { points: 2, note: '7-day change missing' } : { points: 8, note: '7-day change reported' };
  const shock = change === null ? { points: 4, note: 'no week to judge' } : change > 250 || change < -80 ? { points: 0, note: '7-day change is a shock' } : Math.abs(change) > 40 ? { points: 4, note: '7-day change is large' } : { points: 8, note: '7-day change is inside a normal band' };
  const chains = chainCount <= 0 ? { points: 0, note: 'no chain on the record' } : chainCount === 1 ? { points: 4, note: '1 chain' } : chainCount <= 5 ? { points: 6, note: `${chainCount} chains` } : { points: 8, note: `${chainCount} chains` };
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

function rationaleOf(p: SnapshotProtocol, fitPeers: number, parts: Parts, peerN: number, residual: number, quality: number, age: number | null, trendMedian: number | null, trendScope: 'category' | 'snapshot' | 'none', bucket: string, implied: number, confidence: number, label: string, book: Book): string {
  const cat = p.category ?? 'Uncategorized';
  const peerBit = peerN === 0
    ? `${cat} has no priced peer, so the premium stays 1x and the size curve stands alone.`
    : `${cat} has ${peerN} priced peer${peerN === 1 ? '' : 's'} (median residual ${fx(residual)}). Category quality ${peerN >= 8 ? '8/8' : `${peerN}/8`} puts weight ${fx(quality).replace(/x$/, '')} on that residual and yields a premium of ${fx(parts.category_premium)}.`;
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
    peerBit,
    ageBit,
    trendBit,
    `Chain factor ${fx(parts.chain)} for the ${bucket} chain-count bucket (${p.chains.length} on the record).`,
    `Implied value ${fmtUsd(implied)}. Confidence ${confidence}/100, ${label}.`,
    bookBit,
  ].join(' ');
}

interface Scored extends Omit<BoardRow, 'rank'> {}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): { rows: BoardRow[]; fit: Fit; chain_buckets: ChainBucket[]; comps: CompRow[] } {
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

  const bucketOrder = ['1', '2', '3-5', '6+'];
  const bucketResiduals = new Map<string, number[]>(bucketOrder.map((b) => [b, []]));
  for (const p of comps) {
    bucketResiduals.get(bucketOf(p.chains.length))!.push((p.mcap_usd! / p.tvl_usd) / curve.at(p.tvl_usd));
  }
  const chainTable = new Map<string, number>();
  const chainBuckets: ChainBucket[] = bucketOrder.map((bucket) => {
    const residuals = bucketResiduals.get(bucket)!;
    const n = residuals.length;
    const residual = n > 0 ? median(residuals) : 1;
    const shrink = n >= 12 ? 0.15 : n >= 8 ? 0.08 : 0;
    const factor = r6(shrink === 0 ? 1 : clamp(1 + shrink * (residual - 1), 0.94, 1.06));
    chainTable.set(bucket, factor);
    return { bucket, n, residual: n > 0 ? r6(residual) : 1, factor };
  });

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
    const key = p.category ?? '';
    const peers = byCategory.get(key) ?? [];
    const rawResiduals = peers.map((peer) => (peer.mcap_usd! / peer.tvl_usd) / curve.at(peer.tvl_usd));
    const clamped = rawResiduals.map((r) => clamp(r, RESIDUAL_MIN, RESIDUAL_MAX));
    const peerN = peers.length;
    const residual = peerN > 0 ? median(clamped) : 1;
    const quality = peerN === 0 ? 0 : Math.min(peerN, 8) / 8;
    const premium = peerN === 0 ? 1 : clamp(1 + (residual - 1) * quality, PREMIUM_MIN, PREMIUM_MAX);
    const age = ageDays(snapshot.as_of, p.listed_at);
    const catChanges = changeByCategory.get(key) ?? [];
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
    const bucket = bucketOf(p.chains.length);
    const parts: Parts = {
      size_multiple: r6(clamp(curve.at(p.tvl_usd), SIZE_MIN, SIZE_MAX)),
      category_premium: r6(premium),
      seasoning: r6(seasoningOf(age)),
      momentum: r6(momentumOf(p.change_7d, trendMedian)),
      chain: chainTable.get(bucket) ?? 1,
    };
    const implied = impliedFromParts(p.tvl_usd, parts);
    const signals = signalsFor(peerN, rawResiduals, age, p.change_7d, p.chains.length);
    const confidence = clamp(signals.reduce((sum, s) => sum + s.points, 0), 0, 100);
    const label = labelOf(confidence);
    const book = bookOf(p.slug, p.tvl_usd, watch, snapshot.floor_usd);
    const picked = pickChain(p.chains);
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
      category_quality: r6(quality),
      parts,
      peer_n: peerN,
      peer_residual: r6(residual),
      trend_median: trendMedian === null ? null : r6(trendMedian),
      trend_scope: trendScope,
      chain_bucket: bucket,
      farm_chain: picked.name,
      farm_capital_usd: capitalFor(p.tvl_usd, confidence, p.change_7d, picked.gas),
      farm_hold_days: holdFor(age, p.change_7d),
      farm_gas_usd: r6(picked.gas),
      rationale: rationaleOf(p, comps.length, parts, peerN, residual, quality, age, trendMedian, trendScope, bucket, implied, confidence, label, book),
      signals,
      farm_steps: farmSteps(p, age, confidence, snapshot.as_of),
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
  return { rows, fit, chain_buckets: chainBuckets, comps: compRows };
}

/** The board, the comp set, and the counts the page header needs. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { rows, fit, chain_buckets, comps } = buildBoard(snapshot);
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
    chain_buckets,
    rows,
    comps,
  };
  return { board: rows, radar };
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
