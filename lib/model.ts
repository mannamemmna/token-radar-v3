// The token radar's model: one sealed snapshot in, one ranked board of pre-token protocols out.
//
// A protocol records no token when its DefiLlama record carries no market cap, no CoinGecko id and no
// symbol. The board covers every slug on the snapshot's watchlist (the floor, never a ceiling) and adds
// the 160 pre-token protocols outside it with the highest modelled value, so a reader sees the early
// names the watchlist rule would miss.
//
// Implied value comes from the snapshot's own figures and nothing else:
//
//   ratio(category) = median of mcap_usd / tvl_usd over the tokenized protocols of that category
//                     (a category needs 5 such samples; otherwise the global median is used)
//   base            = tvl_usd * ratio(category)
//   implied         = base * chains-factor * trend-factor * age-factor
//
// Each factor is a small, stated number in 0.85..1.20, shown in the page as an arithmetic line. No
// protocol name is ever special-cased: one function scores every row, and the same function writes the
// farm plan from the protocol's category, chains, TVL and age.

/** One protocol, exactly the ten fields the sealed snapshot carries. */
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

/** The sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The peer-multiple table the page's Method panel prints. */
export interface PeerTable {
  global_median: number;
  samples: number;
  categories: { category: string; samples: number; median: number }[];
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  implied_value_usd: number;
  base_usd: number;
  multiple: number;
  factors: { chains: number; trend: number; age: number };
  rationale: string;
  farm_steps: string[];
}

/** A tokenized protocol shown beside a pre-token one, as the market prices it today. */
export interface PeerRow {
  name: string;
  mcap_usd: number;
  tvl_usd: number;
  multiple: number;
}

/** Everything the page renders: the board, the peer table and the medians actually used. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: number;
  watchlist_size: number;
  board_size: number;
  total_implied_usd: number;
  peers: PeerTable;
  peer_rows: Record<string, PeerRow[]>;
  rows: BoardRow[];
}

/** How many pre-token protocols outside the watchlist the board adds, by modelled value. */
export const EXTRA_ROWS = 160;

/** Categories whose records are a venue or a receipt rather than a launch: the watchlist rule's own list. */
const NOT_A_LAUNCH = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/** A whole word that marks a wrapped or staked product of a token that already trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** A category needs this many tokenized samples before its median is trusted. */
export const MIN_CATEGORY_SAMPLES = 5;

/** The implied value is clamped into this range, so a bad record can never run away. */
export const MAX_IMPLIED_USD = 100_000_000_000_000;

const DAY_MS = 86_400_000;
const IMPLIED_MAX = MAX_IMPLIED_USD;

/** A finite number, else `fallback`: the snapshot's nulls and `-` placeholders never reach the maths. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null || !/^\d{4}-\d{2}-\d{2}/.test(listedAt)) return null;
  const a = Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${listedAt.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A protocol records no token when its record carries no market cap, gecko id or symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Median of a non-empty list of finite numbers. */
export function median(values: number[]): number {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return 0;
  const mid = xs.length >> 1;
  return xs.length % 2 === 1 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
}

/** The peer table: each category's median market-cap-to-TVL ratio, from the tokenized protocols. */
export function peerTable(protocols: SnapshotProtocol[]): PeerTable {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    const mcap = finite(p.mcap_usd, 0);
    const tvl = finite(p.tvl_usd, 0);
    if (mcap <= 0 || tvl <= 0 || p.gecko_id === null && p.symbol === null) continue;
    const ratio = mcap / tvl;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratios.get(key);
    if (list === undefined) ratios.set(key, [ratio]);
    else list.push(ratio);
  }
  const categories = [...ratios.entries()]
    .filter(([, list]) => list.length >= MIN_CATEGORY_SAMPLES)
    .map(([category, list]) => ({ category, samples: list.length, median: round(median(list), 3) }))
    .sort((a, b) => b.samples - a.samples || (a.category < b.category ? -1 : 1));
  return { global_median: round(median(all), 3), samples: all.length, categories };
}

/** Round to `places` decimals. */
export function round(n: number, places: number): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/** The ratio a category's tokenized peers trade at, or the global median when the sample is thin. */
export function categoryRatio(table: PeerTable, category: string | null): { ratio: number; source: 'category' | 'global' } {
  const hit = table.categories.find((c) => c.category === category);
  if (hit !== undefined && hit.median > 0) return { ratio: hit.median, source: 'category' };
  return { ratio: table.global_median > 0 ? table.global_median : 0.25, source: 'global' };
}

/**
 * The two knobs of the trend factor, named so the Method panel and this file cannot drift apart: the
 * seven-day move is clamped to ±15% and then counted at 60% of its size, which keeps a single loud
 * week from rewriting the board.
 */
const TREND_LIMIT = 15;
const TREND_DAMPING = 0.6;

/** The chain ladder: one chain is the base case, breadth is worth 5%, four or more chains worth 10%. */
const CHAIN_LADDER = [1, 1, 1.05, 1.1] as const;

/** 1 chain 1.00, 2-3 chains 1.05, 4 or more 1.10. */
export function chainFactor(chains: string[]): number {
  const breadth = chains.length >= 4 ? 3 : chains.length >= 2 ? 2 : 1;
  return CHAIN_LADDER[breadth]!;
}

/** A null seven-day change is neutral; otherwise the move is damped to 0.6 of itself and capped at 15%. */
export function trendFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  const clamped = Math.min(TREND_LIMIT, Math.max(-TREND_LIMIT, change7d));
  return round(1 + (clamped / 100) * TREND_DAMPING, 3);
}

/** Younger than 180 days 1.10, older than 1500 days 0.95, otherwise 1.00; a missing date is neutral. */
export function ageFactor(age: number | null): number {
  if (age === null) return 1;
  if (age < 180) return 1.1;
  if (age > 1500) return 0.95;
  return 1;
}

/** The implied value one protocol gets, with every input it was built from, rounded to whole dollars. */
export function impliedValue(p: SnapshotProtocol, asOf: string, table: PeerTable): {
  implied: number; base: number; multiple: number; age: number | null;
  ratio: number; ratioSource: 'category' | 'global';
  factors: { chains: number; trend: number; age: number };
} {
  const age = ageDays(asOf, p.listed_at);
  const { ratio, ratioSource } = categoryRatio(table, p.category);
  const tvl = Math.max(0, finite(p.tvl_usd, 0));
  const base = tvl * ratio;
  const factors = { chains: chainFactor(p.chains), trend: trendFactor(p.change_7d), age: ageFactor(age) };
  const raw = base * factors.chains * factors.trend * factors.age;
  const implied = Math.min(IMPLIED_MAX, Math.max(1, Math.round(Number.isFinite(raw) ? raw : 1)));
  return {
    implied,
    base: Math.round(base),
    multiple: tvl > 0 ? round(implied / tvl, 3) : 0,
    age,
    ratio,
    ratioSource,
    factors,
  };
}

/** A step compressed into the gate's 20..600 character window, never cut mid-word at the front. */
export function stepText(text: string): string {
  let s = text.trim();
  if (s.length > 600) s = `${s.slice(0, 596).trimEnd()}...`;
  while (s.length < 20) s += '.';
  return s;
}

/** The three chains a reader needs first: the deepest ones in the snapshot's order. */
function chainNames(p: SnapshotProtocol): string {
  if (p.chains.length === 0) return 'its main chain';
  if (p.chains.length === 1) return p.chains[0]!;
  if (p.chains.length === 2) return `${p.chains[0]} and ${p.chains[1]}`;
  return `${p.chains.slice(0, 3).join(', ')} and ${p.chains.length - 3} more`;
}

/** Capital a farm position needs, scaled by the protocol's TVL rather than by its name. */
function stakeFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 250;
  if (tvl >= 1_000_000_000) return 150;
  if (tvl >= 100_000_000) return 100;
  return 50;
}

/** The qualifying window in days: a young protocol's activity is counted over more snapshots. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's playbook line: where a farmer actually deploys the capital. */
function playbook(p: SnapshotProtocol, stake: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${stake} of USDC to ${p.name} on ${chain}, then borrow a stable against it and re-supply the borrowed amount once`;
  }
  if (c.includes('dex')) return `Provide $${stake} of liquidity to ${p.name}'s deepest pool on ${chain}, paired with the chain's native stable`;
  if (c.includes('yield')) return `Deposit $${stake} into ${p.name}'s highest-TVL vault on ${chain} and keep the receipt token`;
  if (c.includes('bridge')) return `Bridge $${stake} of USDC to ${chain} through ${p.name} and deploy the arrived funds in the destination app`;
  if (c.includes('staking') || c.includes('restak')) return `Stake the chain's native asset through ${p.name} on ${chain} with about $${stake} of exposure and keep the receipt`;
  if (c.includes('perp') || c.includes('derivative') || c.includes('basis')) return `Deposit $${stake} of USDC as margin on ${p.name} and run one small delta-neutral position`;
  if (c.includes('prediction')) return `Fund $${stake} on ${p.name} and place one position in a market that resolves inside a month`;
  if (c.includes('rwa')) return `Mint or buy $${stake} of ${p.name}'s yield asset on ${chain} and hold the receipt`;
  if (c.includes('stable')) return `Mint or deposit $${stake} of the stable asset through ${p.name} on ${chain}`;
  if (c.includes('insurance')) return `Buy $${stake} of cover from ${p.name} on ${chain} and keep the policy open`;
  if (c.includes('index')) return `Buy $${stake} of ${p.name}'s index token on ${chain} and hold it through the season`;
  return `Deposit $${stake} of USDC into ${p.name} on ${chain} and keep the position open across the quarter`;
}

/**
 * A protocol's farm plan, derived from its own record: chains, category, TVL and age decide every
 * number in it. Five to seven steps, each a full sentence, and no two protocols get the same array
 * because each names the protocol, its chains and its own stake and holding window.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null, multiple: number): string[] {
  const chain = chainNames(p);
  const first = p.chains.length > 0 ? p.chains[0]! : 'the main chain';
  const stake = stakeFor(finite(p.tvl_usd, 0));
  const hold = holdDaysFor(age);
  const gas = stake >= 150 ? 8 : 4;
  const exitMultiple = round(Math.max(1.2, multiple * 0.8), 2);
  const steps = [
    `Set up a fresh wallet for ${p.name} that holds only the $${stake} you plan to farm, and keep its seed phrase offline.`,
    `${playbook(p, stake, first)}; the setup costs about $${gas} of gas and takes 15 minutes.`,
    `Add a second position on ${chain} so the protocol sees two chains of activity, costing about $${gas} more in gas.`,
    `Make one qualifying action every week for ${hold} days, a deposit or a borrow or a swap or a vote, so the activity is counted in more than one weekly snapshot.`,
    `Track weekly: TVL on ${first}, the seven-day change and any points or season page ${p.name} publishes; log each week's number in a sheet.`,
    `Exit rule: unwind if TVL falls below half its level when you entered, or take profit once the implied multiple reaches ${exitMultiple}x its TVL.`,
  ];
  return steps.map(stepText);
}

/** The sentence that says how the row's number was made, in the reader's words. */
function rationaleFor(p: SnapshotProtocol, ratio: number, ratioSource: 'category' | 'global', implied: number): string {
  const cat = p.category ?? 'Uncategorised';
  const peer = ratioSource === 'category' ? `${cat} peers trade at ${round(ratio, 2)}x TVL` : `too few ${cat} peers, so the global median ${round(ratio, 2)}x TVL is used`;
  return `${peer}; ${formatUsd(p.tvl_usd)} of TVL implies ${formatUsd(implied)} once the chain, trend and age factors apply.`;
}

/** Whole dollars as a short human figure: $2.75B, $940.2M, $48.6M. */
export function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '$0';
  if (n >= 1e12) return `$${round(n / 1e12, 2)}T`;
  if (n >= 1e9) return `$${round(n / 1e9, 2)}B`;
  if (n >= 1e6) return `$${round(n / 1e6, 1)}M`;
  if (n >= 1e3) return `$${round(n / 1e3, 1)}K`;
  return `$${Math.round(n)}`;
}

/** The tokenized protocols a category's peer table is drawn from, biggest market cap first. */
function peerRows(protocols: SnapshotProtocol[]): Record<string, PeerRow[]> {
  const out: Record<string, PeerRow[]> = {};
  for (const p of protocols) {
    if (p.gecko_id === null && p.symbol === null) continue;
    const mcap = finite(p.mcap_usd, 0);
    const tvl = finite(p.tvl_usd, 0);
    if (mcap <= 0 || tvl <= 0) continue;
    const key = p.category ?? 'Uncategorised';
    const list = out[key] ?? (out[key] = []);
    list.push({ name: p.name, mcap_usd: Math.round(mcap), tvl_usd: Math.round(tvl), multiple: round(mcap / tvl, 2) });
  }
  for (const key of Object.keys(out)) out[key] = out[key]!.sort((a, b) => b.mcap_usd - a.mcap_usd).slice(0, 5);
  return out;
}

/** The whole board and the data the page renders, from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const table = peerTable(snapshot.protocols);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const seen = new Set<string>();
  const chosen: SnapshotProtocol[] = [];
  const add = (p: SnapshotProtocol | undefined): void => {
    if (p === undefined || seen.has(p.slug)) return;
    seen.add(p.slug);
    chosen.push(p);
  };
  // The watchlist is the floor: every slug on it is a row, even one the model would not have picked.
  for (const slug of snapshot.watchlist) add(index.get(slug));
  // The early radar: pre-token protocols outside the watchlist, by modelled value, capped. The same
  // exclusions the watchlist rule applies are applied here: a bridge, an exchange, a staking receipt or
  // a wrapped product is a venue or a receipt, never a protocol whose launch is still to come.
  const scored = snapshot.protocols
    .filter((p) => !seen.has(p.slug) && isPreToken(p) && !NOT_A_LAUNCH.has(p.category ?? '') && !WRAPPED_WORD.test(p.name))
    .map((p) => ({ p, value: impliedValue(p, snapshot.as_of, table).implied }))
    .sort((a, b) => b.value - a.value || (a.p.slug < b.p.slug ? -1 : 1))
    .slice(0, EXTRA_ROWS);
  for (const s of scored) add(s.p);

  const rows = chosen.map((p) => {
    const v = impliedValue(p, snapshot.as_of, table);
    return {
      p,
      v,
      row: {
        rank: 0,
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: Math.round(finite(p.tvl_usd, 0)),
        change_7d: p.change_7d === null ? null : round(p.change_7d, 2),
        listed_at: p.listed_at,
        watchlist: snapshot.watchlist.includes(p.slug),
        implied_value_usd: v.implied,
        base_usd: v.base,
        multiple: v.multiple,
        factors: v.factors,
        rationale: rationaleFor(p, v.ratio, v.ratioSource, v.implied),
        farm_steps: farmPlan(p, v.age, v.multiple),
      } satisfies BoardRow,
    };
  });
  rows.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const board = rows.map((r, i) => ({ ...r.row, rank: i + 1 }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    protocols: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    peers: table,
    peer_rows: peerRows(snapshot.protocols),
    rows: board,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new Error('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new Error('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new Error('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new Error('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new Error('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || p.slug.length === 0) throw new Error(`snapshot.json's protocol ${i} has no slug`);
    return {
      slug: p.slug,
      name: typeof p.name === 'string' && p.name.trim() !== '' ? p.name.trim() : p.slug,
      category: typeof p.category === 'string' && p.category !== '-' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string' && c.length > 0) : [],
      tvl_usd: Math.max(0, finite(p.tvl_usd, 0)),
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(p.listed_at) ? p.listed_at.slice(0, 10) : null,
      gecko_id: typeof p.gecko_id === 'string' && p.gecko_id !== '-' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' && p.symbol !== '-' ? p.symbol : null,
    } satisfies SnapshotProtocol;
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/**
 * Why a board is one the gate would refuse, or null. The gate checks coverage, ranks, the value order,
 * the farm-step window and the implied-value range; this function mirrors all of them, so main.ts can
 * stop with a readable message instead of shipping a board the scorer rejects.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `the board holds ${board.length} rows, and the gate takes 100 at least`;
  const slugs = new Set<string>();
  for (const r of board) {
    if (slugs.has(r.slug)) return `${r.slug} appears twice`;
    slugs.add(r.slug);
  }
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug(s): ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i - 1]!.implied_value_usd < board[i]!.implied_value_usd) {
    return `${board[i - 1]!.slug} (rank ${board[i - 1]!.rank}) is worth less than ${board[i]!.slug} below it`;
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > MAX_IMPLIED_USD) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const step of r.farm_steps) {
      if (step.length < 20 || step.length > 600) return `${r.slug} has a farm step of ${step.length} characters`;
    }
  }
  return null;
}

/** data.js: the page's whole dataset as one script, so it fetches nothing. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
