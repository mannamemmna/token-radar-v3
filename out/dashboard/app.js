// Token Launch Radar: reads window.RADAR (written by main.ts as data.js) and renders the board,
// the filter bar, the detail drawer and the method panel. No network, no framework, no fetch.
'use strict';

(function () {
  const DATA = window.RADAR;
  const rows = DATA.rows || [];
  const peers = DATA.peers || [];
  const medians = DATA.medians || { global: 0, global_samples: 0, categories: [] };

  const $ = (id) => document.getElementById(id);
  const state = { q: '', cat: '', chain: '', sort: 'value', minTvl: 0, wonly: false, sel: null };
  let view = rows.slice();

  // ---------- formatting ----------
  const nf = new Intl.NumberFormat('en-US');
  function money(n) {
    if (!isFinite(n)) return '—';
    if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }
  function mult(n) {
    if (!isFinite(n)) return '—';
    return (n >= 10 ? n.toFixed(1) : n.toFixed(2)) + '×';
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function ivRatio(row) {
    return row.tvl_usd > 0 ? row.implied_value_usd / row.tvl_usd : 0;
  }

  // ---------- header ----------
  $('asof').textContent = DATA.as_of;
  $('source').textContent = String(DATA.source || '').replace(/\s+/g, ' ');
  $('s-proto').textContent = nf.format(DATA.protocol_count);
  const watched = rows.filter((r) => r.watchlist).length;
  $('s-watch').textContent = watched + ' / ' + DATA.watchlist_size;
  $('s-rows').textContent = nf.format(DATA.board_size);
  $('s-total').textContent = money(DATA.total_value_usd);
  $('wcount').textContent = String(watched);

  $('formula').innerHTML =
    'Model: implied value <span class="hl">=</span> TVL <span class="hl">×</span> the peer median mcap/TVL of its category ' +
    '(<b>' + mult(medians.global) + '</b> global fallback over ' + medians.global_samples + ' tokenized protocols) ' +
    '<span class="hl">×</span> chains <span class="hl">×</span> 7d trend <span class="hl">×</span> age &nbsp;·&nbsp; ' +
    '<b>' + nf.format(DATA.board_size) + '</b> rows: ' + nf.format(watched) + ' on the watchlist + ' +
    nf.format(DATA.early_size) + ' early ones below the floor';

  // ---------- filter options ----------
  const catCount = new Map();
  const chainCount = new Map();
  for (const r of rows) {
    catCount.set(r.category, (catCount.get(r.category) || 0) + 1);
    for (const c of r.chains || []) chainCount.set(c, (chainCount.get(c) || 0) + 1);
  }
  const catOrder = [...catCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [name, n] of catOrder) {
    const o = document.createElement('option');
    o.value = name;
    o.textContent = name + ' (' + n + ')';
    $('cat').appendChild(o);
  }
  const chainOrder = [...chainCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [name, n] of chainOrder) {
    if (n < 2) continue;
    const o = document.createElement('option');
    o.value = name;
    o.textContent = name + ' (' + n + ')';
    $('chain').appendChild(o);
  }

  // ---------- filter + sort ----------
  const COMPARE = {
    value: (a, b) => b.implied_value_usd - a.implied_value_usd || a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd || a.rank - b.rank,
    change: (a, b) => (b.change_7d === null ? -Infinity : b.change_7d) - (a.change_7d === null ? -Infinity : a.change_7d) || a.rank - b.rank,
    multiple: (a, b) => ivRatio(b) - ivRatio(a) || a.rank - b.rank,
  };

  function apply() {
    const q = state.q.trim().toLowerCase();
    const min = state.minTvl * 1e6;
    view = rows.filter((r) => {
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.wonly && !r.watchlist) return false;
      if (r.tvl_usd < min) return false;
      if (q) {
        const hay = (r.name + ' ' + r.slug + ' ' + r.category + ' ' + (r.chains || []).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    view.sort(COMPARE[state.sort] || COMPARE.value);
    if (state.sel && !view.some((r) => r.slug === state.sel)) state.sel = null;
    render();
  }

  // ---------- table ----------
  function chainPills(chains) {
    const list = chains || [];
    const shown = list.slice(0, 3).map((c) => '<span class="chain">' + esc(c) + '</span>');
    if (list.length > 3) shown.push('<span class="chain more">+' + (list.length - 3) + '</span>');
    return shown.join('');
  }

  function render() {
    $('count').innerHTML = 'Showing <b>' + nf.format(view.length) + '</b> of ' + nf.format(rows.length) + ' rows';
    $('empty').hidden = view.length > 0;
    const html = view.map((r) => {
      const chg = r.change_7d === null ? '<span class="na">—</span>'
        : '<span class="' + (r.change_7d >= 0 ? 'up' : 'down') + '">' + pct(r.change_7d) + '</span>';
      return '<tr data-slug="' + esc(r.slug) + '"' + (state.sel === r.slug ? ' class="sel"' : '') + '>' +
        '<td class="num rank' + (r.rank <= 3 ? ' top' : '') + '">' + r.rank + '</td>' +
        '<td><div class="name">' + esc(r.name) + '<span class="slug">' + esc(r.slug) + '</span></div>' +
        '<div class="subline">' + esc(r.farm_steps[0] || '') + '</div></td>' +
        '<td class="cat">' + esc(r.category) + '</td>' +
        '<td><div class="chains">' + chainPills(r.chains) + '</div></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num val">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num mult">' + mult(ivRatio(r)) + '</td>' +
        '<td class="num">' + chg + '</td>' +
        '</tr>';
    }).join('');
    $('rows').innerHTML = html;
  }

  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (tr) open(tr.getAttribute('data-slug'));
  });

  // ---------- drawer ----------
  function peerTable(row) {
    const same = peers
      .filter((p) => p.category === row.category)
      .sort((a, b) => b.tvl_usd - a.tvl_usd)
      .slice(0, 5);
    const note = row.multiple_scope === 'category'
      ? '<p class="dmeta">This category has ' + row.peer_samples + ' tokenized protocols, so its own median sets the multiple.</p>'
      : '<p class="dmeta">This category has too few tokenized protocols for its own median, so the global median over ' +
        row.peer_samples + ' tokenized protocols sets the multiple.</p>';
    if (same.length === 0) {
      return note + '<p class="dmeta">No tokenized protocol in this category to compare against.</p>';
    }
    const body = same.map((p) =>
      '<tr><td>' + esc(p.name) + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td>' +
      '<td class="num">' + money(p.mcap_usd) + '</td>' +
      '<td class="num">' + mult(p.multiple) + '</td></tr>').join('');
    return note + '<table class="peers"><thead><tr><th>Tokenized peer</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap / TVL</th></tr></thead><tbody>' +
      body + '</tbody></table>';
  }

  function open(slug) {
    const r = rows.find((x) => x.slug === slug);
    if (!r) return;
    state.sel = slug;
    for (const tr of $('rows').querySelectorAll('tr.sel')) tr.classList.remove('sel');
    const tr = $('rows').querySelector('tr[data-slug="' + slug.replace(/"/g, '\\"') + '"]');
    if (tr) tr.classList.add('sel');

    const ageText = r.age_days === null ? 'age not recorded' : nf.format(r.age_days) + ' days tracking, no token';
    $('detail').innerHTML =
      '<div class="dhead"><h2>' + esc(r.name) + '</h2>' +
      '<div class="dmeta">' + esc(r.category) + ' · ' + (r.chains || []).length + ' chain' + ((r.chains || []).length === 1 ? '' : 's') +
      ' · ' + esc(r.slug) + (r.watchlist ? ' · <span class="pill">watchlist</span>' : '') + '</div></div>' +
      '<div class="big">' + money(r.implied_value_usd) + '</div>' +
      '<div class="bigcap">implied value — what a token would be worth if this record stayed as it is — rank ' + r.rank + ' of ' + rows.length + '</div>' +
      '<div class="kv">' +
      '<div><span class="k">TVL</span><b>' + money(r.tvl_usd) + '</b></div>' +
      '<div><span class="k">peer multiple</span><b class="mult">' + mult(r.multiple) + '</b></div>' +
      '<div><span class="k">7d change</span><b class="' + (r.change_7d === null ? 'na' : r.change_7d >= 0 ? 'up' : 'down') + '">' + pct(r.change_7d) + '</b></div>' +
      '<div><span class="k">IV / TVL</span><b>' + mult(ivRatio(r)) + '</b></div>' +
      '</div>' +
      '<div class="dmeta" style="margin-top:10px">' + esc(ageText) + (r.listed_at ? ' · listed ' + esc(r.listed_at) : '') + '</div>' +
      '<h3>The arithmetic</h3>' +
      '<div class="math">' +
      'base <b>' + money(r.base_usd) + '</b> <span class="op">=</span> TVL ' + money(r.tvl_usd) + ' <span class="op">×</span> ' + mult(r.multiple) + ' ' +
      (r.multiple_scope === 'category'
        ? esc(r.category) + ' median over ' + r.peer_samples + ' tokenized peers'
        : 'global median over ' + r.peer_samples + ' tokenized protocols') + '<br>' +
      money(r.base_usd) + ' <span class="op">×</span> chains <b>' + r.factors.chains.toFixed(2) + '</b>' +
      ' <span class="op">×</span> trend <b>' + r.factors.trend.toFixed(3) + '</b>' +
      ' <span class="op">×</span> age <b>' + r.factors.age.toFixed(2) + '</b>' +
      ' <span class="op">=</span> <span class="res">' + money(r.implied_value_usd) + '</span>' +
      '</div>' +
      '<h3>Peers that already trade</h3>' + peerTable(r) +
      '<h3>The farm plan</h3><ol class="plan">' +
      r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
      '<p class="risk">A token may never be issued. The multiple is this entry\'s claim, taken from the category\'s own market caps, not make.fun\'s forecast.</p>';
    $('drawer').hidden = false;
  }

  function close() {
    $('drawer').hidden = true;
    state.sel = null;
    for (const tr of $('rows').querySelectorAll('tr.sel')) tr.classList.remove('sel');
  }

  $('close').addEventListener('click', close);
  $('drawer').addEventListener('click', (e) => {
    if (e.target === $('drawer')) close();
  });

  // ---------- controls ----------
  $('q').addEventListener('input', (e) => { state.q = e.target.value; apply(); });
  $('cat').addEventListener('change', (e) => { state.cat = e.target.value; apply(); });
  $('chain').addEventListener('change', (e) => { state.chain = e.target.value; apply(); });
  $('sort').addEventListener('change', (e) => { state.sort = e.target.value; apply(); });
  $('mintvl').addEventListener('input', (e) => {
    state.minTvl = Number(e.target.value);
    $('minlabel').textContent = state.minTvl === 0 ? 'any' : money(state.minTvl * 1e6);
    apply();
  });
  $('wonly').addEventListener('change', (e) => { state.wonly = e.target.checked; apply(); });

  document.addEventListener('keydown', (e) => {
    const inField = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (e.key === 'Escape') { close(); if (inField) document.activeElement.blur(); return; }
    if (e.key === '/' && !inField) { e.preventDefault(); $('q').focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (view.length === 0) return;
      e.preventDefault();
      const at = state.sel ? view.findIndex((r) => r.slug === state.sel) : -1;
      const next = e.key === 'ArrowDown' ? Math.min(view.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1);
      const row = view[next];
      if (row) {
        open(row.slug);
        const tr = $('rows').querySelector('tr.sel');
        if (tr) tr.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    if (e.key === 'Enter' && !inField && view.length > 0) {
      open(state.sel || view[0].slug);
    }
  });

  // ---------- method panel ----------
  $('m-global-n').textContent = nf.format(medians.global_samples);
  $('m-min').textContent = medians.min_samples;
  $('m-watch').textContent = nf.format(watched);
  $('m-rows').textContent = nf.format(rows.length);
  $('m-left').textContent = nf.format(DATA.left_off);
  $('m-source').textContent = String(DATA.source || '');
  const medBody = medians.categories.map((c) =>
    '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.samples + '</td><td class="num">' + mult(c.median) + '</td></tr>').join('') +
    '<tr><td>All tokenized (fallback)</td><td class="num">' + medians.global_samples + '</td><td class="num">' + mult(medians.global) + '</td></tr>';
  $('medians').querySelector('tbody').innerHTML = medBody;

  // ---------- sticky offsets ----------
  // The bar and the table head are sticky under the header, so their offsets are the heights the
  // header and the bar actually take: a wrapped bar on a narrow window must not hide the first rows.
  function stickyOffsets() {
    const root = document.documentElement;
    root.style.setProperty('--hdr', document.querySelector('.top').offsetHeight + 'px');
    root.style.setProperty('--bar', document.querySelector('.bar').offsetHeight + 'px');
  }
  stickyOffsets();
  window.addEventListener('resize', stickyOffsets);

  apply();
})();
