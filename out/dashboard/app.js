// Token Launch Radar — the page's whole behaviour.
//
// The page reads window.RADAR (data.js written beside dashboard/ by main.ts) and renders: a sticky board
// of 200 pre-token protocols ranked by modelled implied value, a filter bar, a keyboard-driven table, a
// detail drawer with the factor arithmetic, the peer table and the farm plan, and a Method dialog with
// the medians actually used. It fetches nothing: every byte it shows is already in data.js.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) {
    document.getElementById('tally').textContent = 'data.js did not load: run main.ts to write it.';
    return;
  }

  var TVL_STEPS = [0, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9, 2.5e9];
  var NOTE = 'A token may never be issued. The multiple is this entry\u2019s claim, not make.fun\u2019s; nothing here is a prediction, and nothing here is advice.';

  var state = { q: '', cat: 'all', chain: 'all', sort: 'value', minTvl: 0, wlOnly: false, sel: null };
  var view = [];

  // ---------- formatting ----------

  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '\u2014';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + trim(n / 1e12, 2) + 'T';
    if (a >= 1e9) return '$' + trim(n / 1e9, 2) + 'B';
    if (a >= 1e6) return '$' + trim(n / 1e6, 1) + 'M';
    if (a >= 1e3) return '$' + trim(n / 1e3, 0) + 'K';
    return '$' + Math.round(n);
  }

  function trim(n, places) {
    var s = n.toFixed(places);
    return places > 0 ? s.replace(/\.?0+$/, '') : s;
  }

  function mult(n) {
    if (!isFinite(n) || n <= 0) return '\u2014';
    return trim(n, n >= 10 ? 1 : 2) + '\u00d7';
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '\u2014';
    return (n > 0 ? '+' : '') + trim(n, 1) + '%';
  }

  function ageOf(listedAt) {
    if (!listedAt) return null;
    var a = Date.parse(D.as_of + 'T00:00:00Z');
    var b = Date.parse(listedAt + 'T00:00:00Z');
    if (!isFinite(a) || !isFinite(b)) return null;
    return Math.max(0, Math.floor((a - b) / 86400000));
  }

  function ageText(listedAt) {
    var d = ageOf(listedAt);
    if (d === null) return 'unlisted';
    if (d >= 730) return trim(d / 365, 1) + ' years';
    if (d >= 365) return '1 year+';
    return d + ' days';
  }

  // ---------- small DOM helpers ----------

  function h(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function add(parent, child) {
    if (child) parent.appendChild(child);
    return child;
  }

  // ---------- header ----------

  document.getElementById('asOf').textContent = 'Snapshot ' + D.as_of;
  document.getElementById('src').textContent = D.source.replace(/\s+/g, ' ').replace(/, fetched .*/, '');
  document.getElementById('statProtocols').textContent = String(D.protocols);
  document.getElementById('statWatch').textContent = D.watchlist_size + '/' + D.watchlist_size;
  document.getElementById('statRows').textContent = String(D.board_size);
  document.getElementById('statTotal').textContent = usd(D.total_implied_usd);

  // ---------- filters ----------

  var q = document.getElementById('q');
  var cat = document.getElementById('cat');
  var chain = document.getElementById('chain');
  var sort = document.getElementById('sort');
  var minTvl = document.getElementById('minTvl');
  var minTvlOut = document.getElementById('minTvlOut');
  var onlyWl = document.getElementById('onlyWl');
  var wlCount = document.getElementById('wlCount');
  var tally = document.getElementById('tally');
  var tbody = document.getElementById('rows');

  var wlTotal = D.rows.filter(function (r) { return r.watchlist; }).length;
  wlCount.textContent = String(wlTotal);

  fillSelect(cat, 'All categories', unique(D.rows.map(function (r) { return r.category || 'Uncategorised'; })));
  fillSelect(chain, 'Every chain', unique([].concat.apply([], D.rows.map(function (r) { return r.chains || []; }))));

  function unique(list) {
    var seen = {};
    return list.filter(function (v) {
      if (!v || seen[v]) return false;
      seen[v] = 1;
      return true;
    }).sort(function (a, b) { return a < b ? -1 : 1; });
  }

  function fillSelect(select, allLabel, values) {
    var all = h('option', null, allLabel);
    all.value = 'all';
    select.appendChild(all);
    values.forEach(function (v) {
      var o = h('option', null, v);
      o.value = v;
      select.appendChild(o);
    });
  }

  q.addEventListener('input', function () { state.q = q.value; draw(); });
  cat.addEventListener('change', function () { state.cat = cat.value; draw(); });
  chain.addEventListener('change', function () { state.chain = chain.value; draw(); });
  sort.addEventListener('change', function () { state.sort = sort.value; draw(); });
  minTvl.addEventListener('input', function () {
    state.minTvl = TVL_STEPS[Number(minTvl.value)] || 0;
    minTvlOut.textContent = state.minTvl === 0 ? '$0' : usd(state.minTvl);
    draw();
  });
  onlyWl.addEventListener('change', function () { state.wlOnly = onlyWl.checked; draw(); });

  // ---------- filtering and sorting ----------

  function visible() {
    var needle = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.wlOnly && !r.watchlist) return false;
      if (state.cat !== 'all' && (r.category || 'Uncategorised') !== state.cat) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (!needle) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase().indexOf(needle) >= 0;
    });
  }

  function sortValue(r) {
    if (state.sort === 'tvl') return r.tvl_usd;
    if (state.sort === 'change') return r.change_7d === null ? -999 : r.change_7d;
    if (state.sort === 'multiple') return r.multiple;
    return r.implied_value_usd;
  }

  function ordered(list) {
    return list.slice().sort(function (a, b) {
      var d = sortValue(b) - sortValue(a);
      return d !== 0 ? d : a.rank - b.rank;
    });
  }

  var SORT_LABEL = { value: 'implied value', tvl: 'TVL', change: 'seven-day change', multiple: 'IV / TVL multiple' };

  // ---------- the board ----------

  function draw() {
    var list = ordered(visible());
    view = list;
    tbody.textContent = '';
    var frag = document.createDocumentFragment();
    list.forEach(function (r, i) {
      frag.appendChild(rowNode(r, i === 0 && !state.sel));
    });
    tbody.appendChild(frag);
    document.getElementById('empty').hidden = list.length > 0;

    var extra = state.wlOnly ? ' \u00b7 watchlist only' : '';
    tally.textContent = '';
    add(tally, h('b', null, list.length + ' of ' + D.board_size));
    tally.appendChild(document.createTextNode(
      ' protocols shown' + extra + ' \u00b7 sorted by ' + SORT_LABEL[state.sort] + ' \u00b7 ' +
      D.watchlist_size + ' watchlist slugs covered \u00b7 ' + D.protocols + ' protocols scanned'
    ));
    if (state.sel) markSelected();
  }

  function rowNode(r, isFirst) {
    var tr = h('tr');
    tr.dataset.slug = r.slug;
    tr.tabIndex = 0;
    if (state.sel === r.slug) tr.className = 'sel';

    add(tr, h('td', 'r', r.rank));

    var nameCell = h('td');
    var proto = add(nameCell, h('div', 'proto'));
    add(proto, h('span', 'nm', r.name));
    if (r.watchlist) add(proto, h('span', 'tag wl', 'watchlist'));
    add(nameCell, h('div', 'subline', r.farm_steps[0] || ''));
    add(tr, nameCell);

    var catCell = h('td');
    add(catCell, h('span', 'cat', r.category || 'Uncategorised'));
    add(tr, catCell);

    var chainCell = h('td');
    var pills = add(chainCell, h('div', 'pills'));
    var chains = r.chains || [];
    chains.slice(0, 3).forEach(function (c) { add(pills, h('span', 'pill', c)); });
    if (chains.length > 3) add(pills, h('span', 'pill more', '+' + (chains.length - 3)));
    add(tr, chainCell);

    add(tr, h('td', 'n', usd(r.tvl_usd)));
    add(tr, h('td', 'n v', usd(r.implied_value_usd)));
    add(tr, h('td', 'n mult', mult(r.multiple)));
    var chg = h('td', 'n ' + (r.change_7d === null ? 'flat' : r.change_7d >= 0 ? 'up' : 'down'), pct(r.change_7d));
    add(tr, chg);

    tr.addEventListener('click', function () { open(r.slug); });
    return tr;
  }

  function markSelected() {
    [].forEach.call(tbody.children, function (tr) {
      tr.className = tr.dataset.slug === state.sel ? 'sel' : '';
    });
  }

  // ---------- detail drawer ----------

  var drawer = document.getElementById('drawer');
  var scrim = document.getElementById('scrim');

  function close() {
    drawer.hidden = true;
    scrim.hidden = true;
    drawer.textContent = '';
    state.sel = null;
    markSelected();
    if (tbody.firstChild) tbody.firstChild.focus();
  }

  function open(slug) {
    var r = D.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.sel = slug;
    markSelected();
    drawer.textContent = '';
    drawer.hidden = false;
    scrim.hidden = false;

    var head = add(drawer, h('div', 'eyebrow'));
    add(head, h('span', null, 'Rank ' + r.rank + ' of ' + D.board_size + (r.watchlist ? ' \u00b7 on the watchlist' : ' \u00b7 radar pick')));
    var x = h('button', 'close', '\u00d7');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', close);
    add(head, x);

    add(drawer, h('h2', null, r.name));
    add(drawer, h('p', 'meta',
      (r.category || 'Uncategorised') + ' \u00b7 ' + ((r.chains || []).join(', ') || 'chain unnamed') + ' \u00b7 listed ' + ageText(r.listed_at)));

    var hero = add(drawer, h('div', 'hero'));
    var left = add(hero, h('div'));
    add(left, h('div', 'lbl', 'Implied launch value'));
    add(left, h('div', 'big', usd(r.implied_value_usd)));
    var right = add(hero, h('div', 'vs'));
    add(right, h('b', null, mult(r.multiple)));
    right.appendChild(document.createTextNode('on TVL'));

    var grid = add(drawer, h('div', 'dgrid'));
    var colA = add(grid, h('div', 'dcol'));
    var colB = add(grid, h('div', 'dcol'));

    var median = medianFor(r.category);
    var kv = add(colA, h('dl', 'kv'));
    kvRow(kv, 'TVL today', usd(r.tvl_usd));
    kvRow(kv, 'Category median', mult(median.ratio) + (median.source === 'category' ? '' : ' (global)'));
    kvRow(kv, 'Seven-day change', pct(r.change_7d));
    kvRow(kv, 'Age with no token', ageText(r.listed_at));

    add(colA, h('h3', null, 'How the number is made'));
    var calc = add(colA, h('div', 'calc'));
    var ratioLabel = median.source === 'category'
      ? ' (' + (r.category || 'Uncategorised') + ' median)'
      : ' (global median: too few ' + (r.category || 'uncategorised') + ' peers)';
    calcLine(calc, [
      ['text', usd(r.tvl_usd) + ' TVL '],
      ['op', '\u00d7 '],
      ['fac', trim(r.tvl_usd > 0 ? r.base_usd / r.tvl_usd : 0, 2)],
      ['op', ratioLabel + ' = ' + usd(r.base_usd) + ' base'],
    ]);
    calcLine(calc, [
      ['op', '\u00d7 '], ['fac', trim(r.factors.chains, 2)], ['op', ' chains (1.00 / 1.05 / 1.10)'],
    ]);
    calcLine(calc, [
      ['op', '\u00d7 '], ['fac', trim(r.factors.trend, 3)], ['op', ' trend (1 + clamp(7d, -15, +15) / 100 \u00d7 0.6)'],
    ]);
    calcLine(calc, [
      ['op', '\u00d7 '], ['fac', trim(r.factors.age, 2)], ['op', ' age (under 180d 1.10, over 1500d 0.95) '],
      ['op', '= '], ['fac', usd(r.implied_value_usd)],
    ]);
    add(colA, h('p', 'meta', r.rationale));

    add(colA, h('h3', null, 'Tokenized peers in ' + (r.category || 'this category')));
    var peers = (D.peer_rows[r.category || 'Uncategorised'] || []);
    if (peers.length === 0) {
      add(colA, h('p', 'meta', 'Too few tokenized peers to price this category; the global median is used instead.'));
    } else {
      var table = add(colA, h('table', 'peers'));
      var hr = add(add(table, h('thead')), h('tr'));
      ['Protocol', 'Market cap', 'TVL', 'MC / TVL'].forEach(function (label, i) {
        add(hr, h('th', i === 0 ? null : 'n', label));
      });
      var body = add(table, h('tbody'));
      peers.forEach(function (p) {
        var tr = add(body, h('tr'));
        add(tr, h('td', null, p.name));
        add(tr, h('td', 'n', usd(p.mcap_usd)));
        add(tr, h('td', 'n', usd(p.tvl_usd)));
        add(tr, h('td', 'n m', mult(p.multiple)));
      });
    }

    add(colB, h('h3', null, 'Farm plan \u00b7 ' + r.farm_steps.length + ' steps'));
    var ol = add(colB, h('ol', 'plan'));
    r.farm_steps.forEach(function (step) { add(ol, h('li', null, step)); });

    add(colB, h('p', 'risk', NOTE));
  }

  function kvRow(dl, label, value) {
    var wrap = add(dl, h('div'));
    add(wrap, h('dt', null, label));
    add(wrap, h('dd', null, value));
  }

  function calcLine(parent, parts) {
    var line = add(parent, h('div'));
    parts.forEach(function (p) { add(line, h('span', p[0] === 'op' ? 'op' : p[0] === 'fac' ? 'fac' : null, p[1])); });
    return line;
  }

  function medianFor(category) {
    var hit = (D.peers.categories || []).filter(function (c) { return c.category === category; })[0];
    if (hit) return { ratio: hit.median, source: 'category' };
    return { ratio: D.peers.global_median, source: 'global' };
  }

  scrim.addEventListener('click', close);

  // ---------- keyboard ----------

  function move(delta) {
    if (view.length === 0) return;
    var at = -1;
    for (var i = 0; i < view.length; i++) if (view[i].slug === state.sel) at = i;
    var next = at < 0 ? (delta > 0 ? 0 : view.length - 1) : Math.min(view.length - 1, Math.max(0, at + delta));
    state.sel = view[next].slug;
    markSelected();
    var tr = tbody.querySelector('tr[data-slug="' + state.sel + '"]');
    if (tr) {
      tr.focus();
      tr.scrollIntoView({ block: 'nearest' });
    }
  }

  document.addEventListener('keydown', function (e) {
    var tag = (e.target.tagName || '').toLowerCase();
    var typing = tag === 'input' || tag === 'select' || tag === 'textarea';
    if (e.key === '/') {
      if (!typing) {
        e.preventDefault();
        q.focus();
        q.select();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (!drawer.hidden) close();
      else if (typing) e.target.blur();
      return;
    }
    if (typing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter' && state.sel && drawer.hidden) open(state.sel);
  });

  // ---------- method ----------

  var dialog = document.getElementById('method');
  document.getElementById('methodBtn').addEventListener('click', function () {
    buildMethod();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  });
  document.getElementById('methodClose').addEventListener('click', function () { dialog.close(); });

  function para(text) { return h('p', null, text); }

  function buildMethod() {
    var body = document.getElementById('methodBody');
    if (body.dataset.built) return;
    body.dataset.built = '1';

    add(body, para('Peer multiples. Every protocol whose DefiLlama record carries both a market cap and a TVL sets one ratio, market cap \u00f7 TVL. The board takes the median ratio of each category with at least 5 such protocols, and the median over all ' + D.peers.samples + ' of them as the fallback. A protocol records no token when its record carries no market cap, no CoinGecko id and no symbol; only those are ranked.'));

    var table = add(body, h('table', 'medians'));
    var hr = add(add(table, h('thead')), h('tr'));
    ['Ratio used', 'Tokenized samples', 'Median MC / TVL'].forEach(function (label, i) {
      add(hr, h('th', i === 0 ? null : 'n', label));
    });
    var tb = add(table, h('tbody'));
    var globalRow = add(tb, h('tr', 'gl'));
    add(globalRow, h('td', null, 'All tokenized protocols (fallback)'));
    add(globalRow, h('td', 'n', String(D.peers.samples)));
    add(globalRow, h('td', 'n', mult(D.peers.global_median)));
    (D.peers.categories || []).forEach(function (c) {
      var tr = add(tb, h('tr'));
      add(tr, h('td', null, c.category));
      add(tr, h('td', 'n', String(c.samples)));
      add(tr, h('td', 'n', mult(c.median)));
    });

    add(body, para('The value. base = TVL \u00d7 the category median (or the global median). Three factors move it, each in 0.85\u20131.20: chains, 1.00 for one chain, 1.05 for two or three, 1.10 for four or more; trend, 1 + clamp(change_7d, -15, +15) / 100 \u00d7 0.6, neutral when the change is unreported; and age since DefiLlama began tracking the protocol, 1.10 under 180 days, 0.95 over 1500, neutral otherwise. implied = base \u00d7 chains \u00d7 trend \u00d7 age, clamped above zero and below $100T, rounded to whole dollars. Every row shows that arithmetic in its detail view.'));

    add(body, para('The roster. All ' + D.watchlist_size + ' watchlist slugs are rows, because the watchlist is the floor. The other ' + (D.board_size - wlTotal) + ' rows are the pre-token protocols outside the watchlist with the highest modelled value, capped at 160, after the same exclusions the watchlist rule applies: bridges, exchanges, liquid staking and restaking receipts, and names that are a wrapped or staked product are never ranked as a launch. The board holds ' + D.board_size + ' rows over ' + D.protocols + ' protocols scanned.'));

    add(body, para('The snapshot. ' + D.source + '. Fetched once by the house, sealed, and read byte for byte by this entry and by the grader: ' + D.protocols + ' protocols at or above $5M of TVL, the watchlist floor at ' + usd(D.floor_usd) + '. No figure on the board comes from anywhere else, and nothing is hardcoded per protocol.'));

    add(body, para('The caveat. Implied value is this entry\u2019s own claim, computed from today\u2019s peer multiples; it is not a forecast, and a token may never be issued. A farm plan names what to do, what it costs and how long it takes, and how to exit \u2014 it is research, not advice.'));
  }

  // ---------- first paint ----------

  draw();
})();
