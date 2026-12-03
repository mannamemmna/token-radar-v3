// The radar model: what a protocol with no token would be worth if its record stayed as it is.
//
// One rule scores every protocol and nothing here knows a name. A row is the protocol's TVL times the
// median market-cap-to-TVL multiple its category trades at, moved by three factors a reader can check
// (chains, seven-day TVL trend, age with no token). The watchlist is the floor of the board, never the
// whole of it: the early rows are the pre-token protocols below the floor with the most modelled value.
//
//   multiple = median(mcap_usd / tvl_usd) over the category's tokenized protocols (>= 5 of them),
//              else the median over every tokenized protocol in the snapshot
//   base     = tvl_usd * multiple
//   implied  = base * chains * trend * age, clamped to 0 < value <= 1e14 whole dollars

const DAY_MS = 86_400_000;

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

/** The entry's model, printed in the Method panel so a reader can redo any row by hand. */
export const MODEL_VERSION = 'radar-3';
export const MAX_IMPLIED_USD = 100_000_000_000_000; // the gate's ceiling: 1e14 whole dollars
export const MIN_CATEGORY_SAMPLES = 5; // a category median needs five tokenized protocols
export const EARLY_ROWS = 160; // pre-token protocols below the watchlist, ranked by modelled value
export const RATIO_FLOOR = 0.01; // a peer multiple under 1% is a data artefact, not a comparable
export const RATIO_CAP = 50; // nor is one over 50x
export const FALLBACK_RATIO = 0.2; // used only when the snapshot holds no tokenized protocol

/** Why the snapshot cannot be scored. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** A number, or the fallback: JSON can carry null, "-", NaN and strings in a numeric field. */
function finite(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value.trim());
    if (value.trim() !== '' && Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

/** A number, or null when the snapshot records nothing there. "-" and "" are missing, not zero. */
function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text === '' || text === '-' || text === 'null') return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** A text field, or null: DefiLlama writes "-" for an id it does not hold. */
function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text === '' || text === '-' ? null : text;
}

export function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/** Whole days between the snapshot's day and the day DefiLlama began tracking the protocol. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const listed = Date.parse(`${listedAt.slice(0, 10)}T00:00:00Z`);
  const now = Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(listed) || !Number.isFinite(now)) return null;
  const days = Math.round((now - listed) / DAY_MS);
  return days < 0 ? 0 : days;
}

/** A protocol records no token when the snapshot carries no market cap, no gecko id and no symbol. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The categories the house treats as a product of a token that already trades. */
export const PRODUCT_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;

/**
 * Whether a protocol that records no token is still a wrapped, staked or bridged product of one that
 * trades, or an exchange's own book: the house's watchlist rule, applied here to the whole snapshot so
 * the early rows are new protocols rather than WBTC and exchange bridges wearing a blank token field.
 */
export function isProductOfLiveToken(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD.test(p.name) || VERSION_MARKER.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

/** Whether the radar may rank a protocol: no token recorded, and not a product of one that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && !isProductOfLiveToken(p);
}

/** 1 chain: unchanged; 2-3: a small reach premium; 4 or more: a distribution premium. */
export function chainFactor(chains: number): number {
  if (chains >= 4) return 1.1;
  if (chains >= 2) return 1.05;
  return 1.0;
}

/** The trend factor's two knobs: a +-15% band and 0.6 damping, so one week of deposits cannot carry a row. */
export const TREND_BAND_PCT = 15;
export const TREND_DAMPING = 0.6;

/** Seven-day TVL growth, damped and capped at +-TREND_BAND_PCT: the recent trend, not a forecast. */
export function trendFactor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  const band = clamp(change7d, -TREND_BAND_PCT, TREND_BAND_PCT);
  return Math.round((1 + (band / 100) * TREND_DAMPING) * 1000) / 1000;
}

/** Young protocols are still in an airdrop window; very old ones have had many chances already. */
export function ageFactor(age: number | null): number {
  if (age === null) return 1.0;
  if (age < 180) return 1.1;
  if (age > 1500) return 0.95;
  return 1.0;
}

export interface PeerMedians {
  global: number;
  globalSamples: number;
  byCategory: Map<string, { median: number; samples: number }>;
  ratioOf: Map<string, number>;
}

/** The middle value of a list of numbers, averaging the two middles of an even list. */
export function median(values: number[]): number {
  if (values.length === 0) return FALLBACK_RATIO;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Market cap over TVL for every protocol whose token trades, and the medians those give. */
export function peerMedians(protocols: SnapshotProtocol[]): PeerMedians {
  const ratioOf = new Map<string, number>();
  const buckets = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    const mcap = p.mcap_usd;
    const tvl = p.tvl_usd;
    if (mcap === null || tvl === null || mcap <= 0 || tvl <= 0) continue;
    const ratio = clamp(mcap / tvl, RATIO_FLOOR, RATIO_CAP);
    ratioOf.set(p.slug, ratio);
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, [ratio]);
    else bucket.push(ratio);
  }
  const global = all.length > 0 ? median(all) : FALLBACK_RATIO;
  const byCategory = new Map<string, { median: number; samples: number }>();
  for (const [name, values] of buckets) {
    if (values.length < MIN_CATEGORY_SAMPLES) continue;
    byCategory.set(name, { median: median(values), samples: values.length });
  }
  return { global, globalSamples: all.length, byCategory, ratioOf };
}

export interface Scored {
  protocol: SnapshotProtocol;
  category: string;
  multiple: number;
  multipleSource: string;
  peerScope: 'category' | 'global';
  peerSamples: number;
  base_usd: number;
  factors: { chains: number; trend: number; age: number };
  age_days: number | null;
  implied_value_usd: number;
}

/** TVL x the category's median multiple, times the three factors, clamped and rounded. */
export function scoreProtocol(p: SnapshotProtocol, asOf: string, peers: PeerMedians): Scored {
  const category = p.category ?? 'Uncategorised';
  const peer = peers.byCategory.get(category);
  const multiple = peer === undefined ? peers.global : peer.median;
  const multipleSource = peer === undefined
    ? `global median over ${peers.globalSamples} tokenized protocols`
    : `${category} median over ${peer.samples} tokenized protocols`;
  const age = ageDays(asOf, p.listed_at);
  const factors = {
    chains: chainFactor(p.chains.length),
    trend: trendFactor(p.change_7d),
    age: ageFactor(age),
  };
  const base = Math.round(Math.max(0, p.tvl_usd) * multiple);
  const raw = base * factors.chains * factors.trend * factors.age;
  const implied = Math.round(clamp(raw, 1, MAX_IMPLIED_USD));
  return {
    protocol: p,
    category,
    multiple,
    multipleSource,
    peerScope: peer === undefined ? 'global' : 'category',
    peerSamples: peer === undefined ? peers.globalSamples : peer.samples,
    base_usd: base,
    factors,
    age_days: age,
    implied_value_usd: implied,
  };
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  multiple: number;
  multiple_scope: 'category' | 'global';
  peer_samples: number;
  base_usd: number;
  factors: { chains: number; trend: number; age: number };
  watchlist: boolean;
  listed_at: string | null;
  rationale: string;
}

/** The dashboard's row: the board's numbers plus the factor arithmetic and the peer multiple. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  implied_value_usd: number;
  multiple: number;
  multiple_scope: 'category' | 'global';
  peer_samples: number;
  base_usd: number;
  factors: { chains: number; trend: number; age: number };
  watchlist: boolean;
  listed_at: string | null;
  age_days: number | null;
  farm_steps: string[];
}

/** A protocol whose token trades: the peer table's evidence that the multiple is the market's. */
export interface PeerRow {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  protocol_count: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  left_off: number;
  total_value_usd: number;
  medians: {
    global: number;
    global_samples: number;
    min_samples: number;
    categories: { category: string; median: number; samples: number }[];
  };
  rows: RadarRow[];
  peers: PeerRow[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = peerMedians(snapshot.protocols);
  const watch = new Set(snapshot.watchlist.filter((slug) => snapshot.protocols.some((p) => p.slug === slug)));

  // The watchlist is the floor: every slug it names is scored, whatever its record now says.
  const chosen = new Map<string, Scored>();
  for (const p of snapshot.protocols) {
    if (!watch.has(p.slug)) continue;
    chosen.set(p.slug, scoreProtocol(p, snapshot.as_of, peers));
  }
  // The early radar: protocols that record no token and are not a product of one that trades, best
  // modelled value first. The watchlist is the floor; these rows are the ones it does not name.
  const early = snapshot.protocols
    .filter((p) => !watch.has(p.slug) && isRankable(p))
    .map((p) => scoreProtocol(p, snapshot.as_of, peers))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.protocol.tvl_usd - a.protocol.tvl_usd
      || a.protocol.slug.localeCompare(b.protocol.slug))
    .slice(0, EARLY_ROWS);
  for (const s of early) chosen.set(s.protocol.slug, s);

  const ordered = [...chosen.values()].sort(
    (a, b) => b.implied_value_usd - a.implied_value_usd || b.protocol.tvl_usd - a.protocol.tvl_usd
      || a.protocol.slug.localeCompare(b.protocol.slug),
  );

  const board: BoardRow[] = ordered.map((s, index) => ({
    slug: s.protocol.slug,
    name: s.protocol.name,
    rank: index + 1,
    implied_value_usd: s.implied_value_usd,
    farm_steps: farmSteps(s, index + 1, watch.has(s.protocol.slug)),
    category: s.category,
    chains: s.protocol.chains,
    tvl_usd: s.protocol.tvl_usd,
    change_7d: s.protocol.change_7d,
    multiple: round(s.multiple, 4),
    multiple_scope: s.peerScope,
    peer_samples: s.peerSamples,
    base_usd: s.base_usd,
    factors: s.factors,
    watchlist: watch.has(s.protocol.slug),
    listed_at: s.protocol.listed_at,
    rationale: rationaleFor(s, watch.has(s.protocol.slug)),
  }));

  const peerRows: PeerRow[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Uncategorised',
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      multiple: round(clamp((p.mcap_usd as number) / p.tvl_usd, RATIO_FLOOR, RATIO_CAP), 4),
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd);

  const categories = [...peers.byCategory.entries()]
    .map(([category, v]) => ({ category, median: round(v.median, 4), samples: v.samples }))
    .sort((a, b) => b.samples - a.samples || a.category.localeCompare(b.category));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    protocol_count: snapshot.protocols.length,
    watchlist_size: watch.size,
    board_size: board.length,
    early_size: board.filter((row) => !row.watchlist).length,
    left_off: snapshot.protocols.filter((p) => recordsNoToken(p) && !isRankable(p)).length,
    total_value_usd: board.reduce((sum, row) => sum + row.implied_value_usd, 0),
    medians: {
      global: round(peers.global, 4),
      global_samples: peers.globalSamples,
      min_samples: MIN_CATEGORY_SAMPLES,
      categories,
    },
    rows: board.map((row) => ({
      rank: row.rank,
      slug: row.slug,
      name: row.name,
      category: row.category,
      chains: row.chains,
      tvl_usd: row.tvl_usd,
      change_7d: row.change_7d,
      implied_value_usd: row.implied_value_usd,
      multiple: row.multiple,
      multiple_scope: row.multiple_scope,
      peer_samples: row.peer_samples,
      base_usd: row.base_usd,
      factors: row.factors,
      watchlist: row.watchlist,
      listed_at: row.listed_at,
      age_days: ageDays(snapshot.as_of, row.listed_at),
      farm_steps: row.farm_steps,
    })),
    peers: peerRows,
  };
  return { board, radar };
}

function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

/** One sentence a reader can check against the row: the figures, the multiple, the value. */
function rationaleFor(s: Scored, onWatchlist: boolean): string {
  const p = s.protocol;
  const chainWord = p.chains.length === 1 ? 'one chain' : `${p.chains.length} chains`;
  const trend = p.change_7d === null
    ? 'no seven-day figure reported'
    : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% over seven days`;
  const tail = onWatchlist ? ' It is on the house watchlist.' : '';
  return `${p.name} runs ${money(p.tvl_usd)} of TVL on ${chainWord} with no token recorded and ${trend}; ` +
    `at the ${s.multipleSource} of ${s.multiple.toFixed(2)}x that is ${money(s.implied_value_usd)}.${tail}`;
}

function money(value: number): string {
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${Math.round(value / 1e6)}M`;
  if (value >= 1e3) return `$${Math.round(value / 1e3)}K`;
  return `$${Math.round(value)}`;
}

/**
 * The playbook a category rewards: where the capital goes, what loop it runs, what pays points.
 * Keys are matched as substrings in insertion order, so the specific ones come first and the two
 * broad keys ('stable', 'chain') are last: 'Liquid Staking' must reach liquid staking, not staking.
 */
const BOOK: Record<string, { venue: string; loop: string; points: string }> = {
  'lending': {
    venue: 'the market with the deepest stable supply',
    loop: 'supply a stable, borrow 50-60% of it against the position, and redeposit the loan so the supplied balance carries the plan',
    points: 'the borrow-side points, which lending programs usually weight above supply',
  },
  'cdp': {
    venue: 'the vault that mints the protocol\'s stable against collateral',
    loop: 'open a vault at no more than half the allowed loan-to-value and mint the stable, rather than selling collateral to buy it',
    points: 'the debt-side points, which CDP programs pay per stable-day outstanding',
  },
  'collateral': {
    venue: 'the market that accepts the collateral you already hold',
    loop: 'deposit collateral, borrow the protocol stable against it, and keep the health factor above 2 the whole time',
    points: 'the borrower allowance, which collateral markets size by debt held',
  },
  'dex': {
    venue: 'the pool with the deepest liquidity and the fee tier that still pays',
    loop: 'hold a two-sided range near the current price rather than a full-range position, and rebalance it once a week',
    points: 'trading and LP points, plus any volume campaign the app runs',
  },
  'yield aggregator': {
    venue: 'the vault with the highest reported yield and a live share price',
    loop: 'deposit and let the vault compound, checking its share price against the reported APY every week',
    points: 'deposit points, which yield programs pay per dollar-day held',
  },
  'yield': {
    venue: 'the vault with the highest reported yield and a live share price',
    loop: 'deposit and let the vault compound, checking its share price against the reported APY every week',
    points: 'deposit points, which yield programs pay per dollar-day held',
  },
  'liquid staking': {
    venue: 'the liquid token with the deepest secondary market',
    loop: 'mint the liquid token, then lend it on a money market for a second yield instead of leaving it idle',
    points: 'staking points, which the issuer accrues per block and prices by tokens held',
  },
  'restaking': {
    venue: 'the restaking operator with the deepest set of actives',
    loop: 'deposit the liquid token as restaked collateral and keep one operator only, so a slashing event cannot reach the whole ticket',
    points: 'restaking points, which are paid per block per token and are usually the largest single line',
  },
  'staking': {
    venue: 'the staking pool with the lowest fee and the deepest withdrawal queue',
    loop: 'stake the chain\'s asset and keep the receipt token, checking the queue length before you need the money back',
    points: 'staking points, paid per block to the pool and passed through to holders',
  },
  'rwa': {
    venue: 'the issuance that accepts the smallest ticket and reports an NAV',
    loop: 'take the smallest qualifying ticket, hold it through a full distribution cycle, and record the NAV date each period',
    points: 'the issuer allowance, which RWA programs size by holding period rather than volume',
  },
  'bridge': {
    venue: 'the route with the most weekly volume',
    loop: 'move a stable across and back once a week, keeping the far side in a lending market between crossings',
    points: 'bridge points, which are counted per crossing and per dollar moved',
  },
  'basis': {
    venue: 'the funding-rate venue with the deepest perpetual market',
    loop: 'hold spot against a short perpetual one funding cycle at a time, and roll it only while funding stays positive',
    points: 'volume points, which basis programs pay on notional rather than on profit',
  },
  'curator': {
    venue: 'the curator\'s largest vault, the one whose allocation you can read on chain',
    loop: 'deposit into that vault and check the allocation list each week against the risk the curator publishes',
    points: 'curator points, which are paid per dollar-day in the vault and scaled by how long the deposit stays',
  },
  'allocator': {
    venue: 'the allocator\'s largest vault, the one whose allocation you can read on chain',
    loop: 'deposit into that vault and check the allocation list each week against the risk the allocator publishes',
    points: 'allocator points, which are paid per dollar-day in the vault and scaled by how long the deposit stays',
  },
  'derivative': {
    venue: 'the perpetual market with the deepest book for the asset you can hedge',
    loop: 'deposit margin and hold one small hedge against spot, so the position survives a 20% move without a liquidation',
    points: 'volume points, which derivative venues pay on notional traded',
  },
  'perpetual': {
    venue: 'the perpetual market with the deepest book for the asset you can hedge',
    loop: 'deposit margin and hold one small hedge against spot, so the position survives a 20% move without a liquidation',
    points: 'volume points, which derivative venues pay on notional traded',
  },
  'prediction': {
    venue: 'the market with the most open interest and a resolvable source',
    loop: 'fund the account and hold one position per market rather than trading in and out, so the resolution is what pays',
    points: 'volume and liquidity points, which prediction markets usually pay on both sides',
  },
  'liquidity manager': {
    venue: 'the managed position with the tightest reported range',
    loop: 'deposit into the managed range and let the manager rebalance, checking the reported in-range time each week',
    points: 'deposit points, paid on the position value the manager reports',
  },
  'farm': {
    venue: 'the farm with the deepest emissions and a live harvest',
    loop: 'deposit the pair, harvest weekly into the same pool only while the emission rate covers the impermanent loss',
    points: 'farm points, which are paid per dollar-day staked',
  },
  'stable': {
    venue: 'the mint that accepts your collateral and reports a live peg',
    loop: 'mint the stable against collateral and hold it, rather than selling it, so the debt keeps earning points',
    points: 'the mint allowance, which stablecoin programs size by debt outstanding',
  },
  'anchor btc': {
    venue: 'the BTC wrapper with an audited custody path and a live redemption queue',
    loop: 'mint the wrapped BTC, then supply it to a lending market so the ticket earns while the redemption queue clears',
    points: 'the BTC points the issuer pays per satoshi held',
  },
  'decentralized btc': {
    venue: 'the BTC wrapper with an audited custody path and a live redemption queue',
    loop: 'mint the wrapped BTC, then supply it to a lending market so the ticket earns while the redemption queue clears',
    points: 'the BTC points the issuer pays per satoshi held',
  },
  'cedefi': {
    venue: 'the regulated venue that publishes a proof of reserves',
    loop: 'park a stable there for the yield and keep the withdrawal address on file, accepting the custody risk for the points',
    points: 'the venue allowance, which is tied to the account rather than to an on-chain position',
  },
  'chain': {
    venue: 'the canonical bridge and the native DEX the chain funds',
    loop: 'bridge a stable in, then keep it in the chain\'s largest lending market so the position is counted on that chain alone',
    points: 'the chain\'s own activity points, which usually pay on bridged value and weekly transactions',
  },
  'cex': {
    venue: 'the exchange market that accepts the jurisdiction you can document',
    loop: 'park a stable in the exchange account and keep the withdrawal address on file for a fast exit',
    points: 'the exchange allowance, which is tied to the account, not to the protocol',
  },
};

/** The first playbook whose key appears in the category, or the generic deposit loop. */
function playbook(category: string): { venue: string; loop: string; points: string } {
  const key = category.toLowerCase();
  for (const name of Object.keys(BOOK)) {
    if (key.includes(name)) return BOOK[name]!;
  }
  return {
    venue: 'the app\'s own deposit contract',
    loop: 'deposit the smallest ticket the app accepts, claim the reward it accrues, and compound it once a month',
    points: 'whatever the app calls its activity score',
  };
}

/**
 * A protocol's farm plan: seven steps built from its own record (category, chains, TVL, trend, age),
 * never from a hand-written list, so no two protocols carry the same plan.
 */
export function farmSteps(s: Scored, rank: number, onWatchlist: boolean): string[] {
  const p = s.protocol;
  const book = playbook(s.category);
  const primary = p.chains[0] ?? 'its main chain';
  const secondary = p.chains[1];
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDays(s.age_days);
  const hours = p.tvl_usd >= 1e9 ? 3 : p.tvl_usd >= 1e8 ? 2 : 1;
  const weekly = p.change_7d === null
    ? 'TVL is not reported for the last seven days, so log the figure yourself each Friday'
    : `TVL moved ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% in the last seven days, from ${money(p.tvl_usd)}`;
  const steps = [
    `Budget about $${capital.toLocaleString('en-US')} of stables on ${primary}: enough to register in a points snapshot, small enough that a failed launch costs a week, not a year.`,
    `Put that capital into ${book.venue} on ${primary} and ${book.loop}.`,
    p.chains.length > 1
      ? `Keep at most a third of the budget on ${secondary} too: ${p.chains.length} chains are live, and points are usually counted per chain, so no single deployment covers them all.`
      : `${p.name} records a single chain, so keep the whole plan on ${primary} and bid nothing on a bridge out for a better rate; the points are counted where the TVL is.`,
    `Claim and record ${book.points} every week, with a screenshot of the balance and its date: airdrop snapshots are taken on an unannounced day, so the record is the only proof you have.`,
    `Track one number a week: ${weekly}. Leave the plan if TVL halves inside a month, because a protocol losing half its deposits is not one a launch would reward.`,
    `Time and cost: about ${hours} hour${hours === 1 ? '' : 's'} a week for ${hold} days, with gas on ${primary} as the running cost, so batch the weekly loop into one transaction wherever the app allows it.`,
    `Exit rule: unwind when ${p.name} records a token, when TVL falls below ${money(Math.max(1, p.tvl_usd * 0.6))}, or on day ${hold}, whichever comes first, and never leave capital in a farm you cannot withdraw in a day.`,
  ];
  if (rank <= 20 && onWatchlist) {
    steps.push(
      `Rank ${rank} puts ${p.name} near the top of this board: fund it first only if the ${s.category.toLowerCase()} book above is already paid for, and otherwise take the smallest ticket the app accepts until the next snapshot.`,
    );
  }
  return steps.map(stepText);
}

/** One step, whitespace collapsed, inside the gate's 20..600 characters. */
function stepText(step: string): string {
  const text = step.replace(/\s+/g, ' ').trim();
  return text.length > 600 ? `${text.slice(0, 597)}...` : text;
}

/** How much to put in: scaled by TVL, never more than a retail ticket. */
function capitalFor(tvl: number): number {
  if (tvl >= 5e9) return 25_000;
  if (tvl >= 1e9) return 10_000;
  if (tvl >= 2e8) return 5_000;
  if (tvl >= 5e7) return 2_500;
  return 1_000;
}

/** How long to keep it there: a young protocol is far from a snapshot, an old one close to abandonment. */
function holdDays(age: number | null): number {
  if (age === null) return 90;
  if (age < 180) return 120;
  if (age < 540) return 90;
  if (age < 1500) return 60;
  return 45;
}

/** Why a board the model wrote would be refused by the gate, or null when it is fine. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `only ${board.length} rows written: the gate takes at least 100`;
  if (board.length > 4000) return `${board.length} rows written: the gate takes at most 4,000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (const row of board) {
    if (!known.has(row.slug)) return `${row.slug} is not a protocol the snapshot lists`;
    if (seen.has(row.slug)) return `${row.slug} appears twice on the board`;
    seen.add(row.slug);
    if (!Number.isInteger(row.rank) || row.rank < 1) return `${row.slug} carries rank ${row.rank}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `${row.slug} carries implied value ${row.implied_value_usd}`;
    }
    if (row.implied_value_usd > MAX_IMPLIED_USD) return `${row.slug} is past the gate's value ceiling`;
    if (row.implied_value_usd > previous) return `${row.slug} rises above the row before it`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `${row.slug} carries ${row.farm_steps.length} farm steps`;
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        return `${row.slug} has a farm step of ${trimmed.length} characters`;
      }
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `the watchlist's ${slug} is missing from the board`;
  }
  return null;
}

/** The page's data as one script it loads with no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** The snapshot out of a file's text, coerced and refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const doc = raw as Record<string, unknown>;
  const asOf = typeof doc.as_of === 'string' ? doc.as_of.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new SnapshotError('snapshot.json has no as_of day');
  const source = typeof doc.source === 'string' ? doc.source : 'DefiLlama /protocols';
  const floor = finite(doc.floor_usd, 50_000_000);
  if (!Array.isArray(doc.protocols)) throw new SnapshotError('snapshot.json has no protocols array');

  const protocols: SnapshotProtocol[] = [];
  for (const item of doc.protocols) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const p = item as Record<string, unknown>;
    const slug = textOrNull(p.slug);
    const name = textOrNull(p.name);
    if (slug === null || name === null) continue;
    const chains = (Array.isArray(p.chains) ? p.chains : [])
      .map((c) => (typeof c === 'string' ? c.trim() : ''))
      .filter((c) => c.length > 0);
    const listed = textOrNull(p.listed_at);
    protocols.push({
      slug: slug.toLowerCase(),
      name,
      category: textOrNull(p.category),
      chains,
      tvl_usd: Math.max(0, Math.round(finite(p.tvl_usd, 0))),
      change_7d: numberOrNull(p.change_7d),
      mcap_usd: numberOrNull(p.mcap_usd),
      listed_at: listed === null ? null : listed.slice(0, 10),
      gecko_id: textOrNull(p.gecko_id),
      symbol: textOrNull(p.symbol),
    });
  }
  if (protocols.length === 0) throw new SnapshotError('snapshot.json lists no protocol');

  const known = new Set(protocols.map((p) => p.slug));
  const watchlist: string[] = [];
  for (const slug of Array.isArray(doc.watchlist) ? doc.watchlist : []) {
    if (typeof slug !== 'string') continue;
    const key = slug.trim().toLowerCase();
    if (key !== '' && known.has(key) && !watchlist.includes(key)) watchlist.push(key);
  }
  return { as_of: asOf, source, floor_usd: floor, protocols, watchlist };
}
