// Fallow reads window.RADAR, written beside this page by main.ts. No network.
//
// Implied value for a protocol that records no token, the same product main.ts stores:
//   size curve: exp(intercept + slope * ln(TVL)), a Theil-Sen fit of ln(mcap/TVL) on ln(TVL)
//     from listed peers, CEX left out, multiples outside 0.02x..25x dropped
//   category premium: category residual blended into the family residual, or into the global
//     size curve when the family is not a broader set. One priced peer has pull 0.
//   seasoning: from days since listed_at (0.92 when the date is missing)
//   momentum: from the 7-day TVL change versus the category median; a shock week is damped
//   chain: geometric mean of per-chain factors. Each chain's factor is its priced-peer
//     residual, a multi-chain peer weighted 1/n, shrunk by support and clamped to 0.68..1.42
// Names are not inputs. Protocols whose token already trades are the comp set, not rows.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var root = document.getElementById('app');
  if (!DATA || !root) {
    if (root) root.textContent = 'Fallow has no data.js beside this page.';
    return;
  }

  var state = { q: '', category: 'all', chain: 'all', band: 'all', book: 'all', tab: 'board', p: null, sort: 'rank', dir: 1 };
  var nodes = {};

  function impliedFromParts(row) {
    var x = row.tvl_usd;
    x *= row.parts.size_multiple;
    x *= row.parts.category_premium;
    x *= row.parts.seasoning;
    x *= row.parts.momentum;
    x *= row.parts.chain;
    var v = Math.round(x);
    return v < 1 ? 1 : v;
  }

  var mismatches = DATA.rows.filter(function (row) { return impliedFromParts(row) !== row.implied_value_usd; });

  function money(n) {
    var sign = n < 0 ? '-' : '';
    var v = Math.abs(Math.round(n));
    return sign + '$' + String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function compact(n) {
    var sign = n < 0 ? '-' : '';
    var v = Math.abs(n);
    if (v >= 1e9) return sign + '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return sign + '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return sign + '$' + Math.round(v / 1e3) + 'K';
    return money(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var r = Math.round(n * 10) / 10;
    return (r > 0 ? '+' : '') + r.toFixed(1) + '%';
  }
  function fx(n) {
    var t = Math.round(n * 10000) / 10000;
    return t.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') + 'x';
  }
  function ageText(days) {
    if (days === null || days === undefined) return 'unlisted';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }
  function bandOf(tvl) {
    if (tvl < 10e6) return '5-10';
    if (tvl < 50e6) return '10-50';
    if (tvl < 250e6) return '50-250';
    if (tvl < 1e9) return '250-1000';
    return '1000+';
  }
  function bookLabel(book) {
    if (book === 'watchlist') return 'Watchlist';
    if (book === 'above-floor') return 'Above floor';
    return 'Below floor';
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.indexOf('on') === 0 && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, String(v));
      });
    }
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    return node;
  }
  function add(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { add(node, c); }); return; }
    if (typeof child === 'string') node.appendChild(document.createTextNode(child));
    else node.appendChild(child);
  }

  function readHash() {
    var q = new URLSearchParams((location.hash || '').replace(/^#/, ''));
    state.q = q.get('q') || '';
    state.category = q.get('category') || 'all';
    state.chain = q.get('chain') || 'all';
    state.band = q.get('band') || 'all';
    state.book = q.get('book') || 'all';
    state.tab = q.get('tab') === 'comps' ? 'comps' : 'board';
    state.p = q.get('p') || null;
    state.sort = q.get('sort') || 'rank';
    state.dir = q.get('dir') === '-1' ? -1 : 1;
  }
  function writeHash() {
    var q = new URLSearchParams();
    if (state.q) q.set('q', state.q);
    if (state.category !== 'all') q.set('category', state.category);
    if (state.chain !== 'all') q.set('chain', state.chain);
    if (state.band !== 'all') q.set('band', state.band);
    if (state.book !== 'all') q.set('book', state.book);
    if (state.tab === 'comps') q.set('tab', 'comps');
    if (state.p) q.set('p', state.p);
    if (state.sort !== 'rank') q.set('sort', state.sort);
    if (state.dir !== 1) q.set('dir', String(state.dir));
    var next = q.toString();
    if (next) history.replaceState(null, '', '#' + next);
    else history.replaceState(null, '', location.pathname + location.search);
  }

  function filtersActive() {
    return state.q || state.category !== 'all' || state.chain !== 'all' || state.band !== 'all' || state.book !== 'all';
  }
  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (state.band !== 'all' && bandOf(r.tvl_usd) !== state.band) return false;
      if (state.book !== 'all' && r.book !== state.book) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', r.chains.join(' '), r.rationale, r.farm_steps.join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }
  function sorted(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'category') { av = (a.category || '').toLowerCase(); bv = (b.category || '').toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -1e18 : a.change_7d; bv = b.change_7d === null ? -1e18 : b.change_7d; }
      else if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else if (key === 'confidence') { av = a.confidence; bv = b.confidence; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function openRow(slug) {
    state.p = slug;
    state.tab = 'board';
    writeHash();
    paint();
  }
  function setTab(tab) {
    state.tab = tab;
    if (tab === 'comps') state.p = null;
    writeHash();
    paint();
  }

  function splitStep(s) {
    var i = s.lastIndexOf(' Cost: ');
    var j = s.lastIndexOf(' Time: ');
    if (i < 0 || j < i) return { text: s, cost: '', time: '' };
    return {
      text: s.slice(0, i),
      cost: s.slice(i + 7, j).replace(/\.\s*$/, ''),
      time: s.slice(j + 7).replace(/\.\s*$/, '')
    };
  }

  function optionList(select, values, allLabel) {
    select.appendChild(el('option', { value: 'all', text: allLabel }));
    values.forEach(function (v) { select.appendChild(el('option', { value: v, text: v })); });
  }

  function buildChrome() {
    var categories = [];
    var chains = [];
    DATA.rows.forEach(function (r) {
      if (r.category && categories.indexOf(r.category) === -1) categories.push(r.category);
      r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
    });
    categories.sort();
    chains.sort();
    var fit = DATA.fit;
    var c = DATA.counts;

    var search = el('input', { type: 'search', id: 'q', placeholder: 'Name, chain, or farm step', 'aria-label': 'Search the book' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); paint(); });
    var cat = el('select', { id: 'category', 'aria-label': 'Category' });
    optionList(cat, categories, 'All categories');
    cat.addEventListener('change', function () { state.category = cat.value; writeHash(); paint(); });
    var chain = el('select', { id: 'chain', 'aria-label': 'Chain' });
    optionList(chain, chains, 'All chains');
    chain.addEventListener('change', function () { state.chain = chain.value; writeHash(); paint(); });
    var band = el('select', { id: 'band', 'aria-label': 'TVL band' });
    [['all', 'All TVL'], ['5-10', '$5–10M'], ['10-50', '$10–50M'], ['50-250', '$50–250M'], ['250-1000', '$250M–$1B'], ['1000+', '$1B+']].forEach(function (pair) {
      band.appendChild(el('option', { value: pair[0], text: pair[1] }));
    });
    band.addEventListener('change', function () { state.band = band.value; writeHash(); paint(); });
    var book = el('select', { id: 'book', 'aria-label': 'Book' });
    [['all', 'All books'], ['watchlist', 'Watchlist'], ['above-floor', 'Above floor, off list'], ['below-floor', 'Below floor']].forEach(function (pair) {
      book.appendChild(el('option', { value: pair[0], text: pair[1] }));
    });
    book.addEventListener('change', function () { state.book = book.value; writeHash(); paint(); });

    nodes.q = search;
    nodes.cat = cat;
    nodes.chain = chain;
    nodes.band = band;
    nodes.book = book;
    nodes.count = el('span', { class: 'count' });
    nodes.check = el('span', { class: mismatches.length ? 'check bad' : 'check', text: mismatches.length ? mismatches.length + ' rows disagree with the page formula' : DATA.rows.length + '/' + DATA.rows.length + ' rows match the page formula' });

    var boardTab = el('button', { type: 'button', text: 'Unissued board' });
    var compTab = el('button', { type: 'button', text: 'Listed comps (' + c.comps + ')' });
    boardTab.addEventListener('click', function () { setTab('board'); });
    compTab.addEventListener('click', function () { setTab('comps'); });
    nodes.boardTab = boardTab;
    nodes.compTab = compTab;

    root.appendChild(el('div', { class: 'wrap' },
      el('header', { class: 'top' },
        el('div', { class: 'brand' }, el('span', { class: 'mark', 'aria-hidden': 'true' }), el('div', null, el('b', { text: 'FALLOW' }), el('span', { text: 'Unissued book' }))),
        el('div', { class: 'meta' }, el('span', { text: 'Snapshot ' + DATA.as_of }), el('span', { text: DATA.model_version }), el('span', { text: 'Floor ' + compact(DATA.floor_usd) }))
      ),
      el('section', { class: 'lede' },
        el('div', null,
          el('h1', { text: 'What a token would be worth, from peers that already trade.' }),
          el('p', { text: 'Protocols that still record no token, ranked by an implied value built from this snapshot. It is this desk’s claim, not a market price, and it does not say a token will be issued. ' + c.token_unpriced + ' names record a ticker or CoinGecko id and no market cap; they are in neither set. ' + c.structured_out + ' pre-token names are bridges, staking wrappers, versioned pools, or exchange products and stay off the board.' }),
          el('p', { class: 'formula', text: 'Implied value = TVL × size curve × category premium × seasoning × momentum × chain factor.' }),
          el('p', { class: 'fitline', text: 'Fit on ' + fit.peers + ' listed peers (slope ' + fit.slope.toFixed(3) + ' on log TVL). ' + fit.cex_excluded + ' CEX rows left out, ' + fit.ratio_dropped + ' multiples outside 0.02x–25x dropped. A thin category uses its family, and one priced peer has pull 0, so it cannot set the premium. The chain factor is the geometric mean of per-chain residuals, shrunk by priced-peer support. Median multiple in the fit: ' + fx(fit.global_median_multiple) + '.' }),
          nodes.check
        ),
        el('div', { class: 'stats' },
          stat('Watchlist covered', c.watchlist + ' / ' + c.watchlist),
          stat('Rows ranked', String(c.board)),
          stat('Above floor, off list', String(c.above_floor)),
          stat('Below the floor', String(c.below_floor)),
          stat('Comps in the fit', String(c.comps)),
          stat('High confidence', String(c.high_confidence))
        )
      ),
      el('div', { class: 'tabs' }, boardTab, compTab),
      el('div', { class: 'filters' },
        el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
        el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), cat),
        el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chain),
        el('div', { class: 'field' }, el('label', { for: 'band', text: 'TVL band' }), band),
        el('div', { class: 'field' }, el('label', { for: 'book', text: 'Book' }), book),
        nodes.count
      ),
      el('div', { id: 'results' })
    ));
  }

  function stat(label, value) {
    return el('div', { class: 'stat' }, el('span', { text: label }), el('b', { text: value }));
  }

  function sync() {
    var mode = state.p ? 'detail' : state.tab;
    document.body.setAttribute('data-mode', mode);
    nodes.boardTab.setAttribute('aria-pressed', !state.p && state.tab === 'board' ? 'true' : 'false');
    nodes.compTab.setAttribute('aria-pressed', state.tab === 'comps' && !state.p ? 'true' : 'false');
    if (document.activeElement !== nodes.q) nodes.q.value = state.q;
    nodes.cat.value = state.category;
    nodes.chain.value = state.chain;
    nodes.band.value = state.band;
    nodes.book.value = state.book;
    [nodes.cat, nodes.chain, nodes.band, nodes.book].forEach(function (sel) {
      sel.setAttribute('data-all', sel.value === 'all' ? '1' : '0');
    });
  }

  function sortTh(key, label, numeric) {
    return el('th', { class: numeric ? 'num' : '', scope: 'col' },
      el('button', {
        type: 'button',
        text: label,
        'data-active': state.sort === key ? '1' : '0',
        onclick: function () {
          if (state.sort === key) state.dir = -state.dir;
          else { state.sort = key; state.dir = key === 'name' || key === 'category' ? 1 : -1; if (key === 'rank') state.dir = 1; }
          writeHash();
          paint();
        }
      })
    );
  }

  function renderBoard(host, list) {
    var banner = null;
    if (filtersActive()) {
      var bits = [];
      if (state.q) bits.push('“' + state.q.trim() + '”');
      if (state.category !== 'all') bits.push(state.category);
      if (state.chain !== 'all') bits.push(state.chain);
      if (state.band !== 'all') bits.push('TVL ' + state.band);
      if (state.book !== 'all') bits.push(bookLabel(state.book));
      banner = el('div', { class: 'banner', text: 'Filtered: ' + bits.join(' · ') + ' · ' + list.length + ' of ' + DATA.rows.length });
    }
    nodes.count.textContent = list.length + ' of ' + DATA.rows.length + ' shown';
    var body = el('tbody');
    list.forEach(function (r) {
      var changeClass = r.change_7d === null ? 'muted' : r.change_7d < 0 ? 'neg' : 'pos';
      body.appendChild(el('tr', { onclick: function () { openRow(r.slug); } },
        el('td', { class: 'rank', text: String(r.rank) }),
        el('td', null,
          el('button', { type: 'button', class: 'name', text: r.name, onclick: function (e) { e.stopPropagation(); openRow(r.slug); } }),
          el('div', { class: 'sub' },
            el('span', { class: 'badge ' + (r.book === 'watchlist' ? 'watch' : r.book === 'above-floor' ? 'above' : ''), text: bookLabel(r.book) }),
            el('span', { text: (r.peer_source || 'global') + ' · ' + r.peer_n + ' peers · ' + r.chain_count + ' chains · ' + (r.farm_chain || '') })
          )
        ),
        el('td', { text: r.category || '—' }),
        el('td', { class: 'num', text: compact(r.tvl_usd) }),
        el('td', { class: 'num ' + changeClass, text: pct(r.change_7d) }),
        el('td', { class: 'num', text: compact(r.implied_value_usd) }),
        el('td', { class: 'num conf' },
          el('b', { text: r.confidence + ' ' + r.confidence_label }),
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('span', { style: 'width:' + r.confidence + '%' }))
        ),
        el('td', null, el('ol', { class: 'steps' }, r.farm_steps.slice(0, 3).map(function (s, i) {
          return el('li', { text: (i + 1) + '. ' + splitStep(s).text });
        })))
      ));
    });
    host.appendChild(el('div', null,
      banner,
      list.length === 0 ? el('div', { class: 'empty', text: 'No protocol matches these filters.' }) : el('div', { class: 'panel table-wrap' },
        el('table', { class: 'book' },
          el('thead', null, el('tr', null,
            sortTh('rank', 'Rank', false),
            sortTh('name', 'Protocol', false),
            sortTh('category', 'Category', false),
            sortTh('tvl', 'TVL', true),
            sortTh('growth', '7d', true),
            sortTh('implied', 'Implied', true),
            sortTh('confidence', 'Confidence', true),
            el('th', { text: 'Farm plan' })
          )),
          body
        )
      )
    ));
  }

  function renderDetail(host, row) {
    nodes.count.textContent = 'Dossier';
    var got = impliedFromParts(row);
    var ok = got === row.implied_value_usd;
    host.appendChild(el('div', { class: 'dossier' },
      el('section', { class: 'card' },
        el('button', { type: 'button', class: 'back', text: 'Back to the board', onclick: function () { state.p = null; writeHash(); paint(); } }),
        el('p', { class: 'kicker', text: 'Rank ' + row.rank + ' · ' + bookLabel(row.book) + ' · ' + (row.category || 'No category') }),
        el('h2', { text: row.name }),
        el('p', { class: 'value', text: money(row.implied_value_usd) }),
        el('p', { class: 'sub', text: 'TVL ' + money(row.tvl_usd) + ' · 7d ' + pct(row.change_7d) + ' · listed ' + ageText(row.age_days) + ' · ' + row.chain_count + ' chains · farm on ' + row.farm_chain + (row.farm_second_chain ? ' · second footprint on ' + row.farm_second_chain : ' · no second chain') }),
        el('div', { class: 'factors' },
          factor(fx(row.parts.size_multiple), 'Size curve'),
          factor(fx(row.parts.category_premium), 'Category premium'),
          factor(fx(row.parts.seasoning), 'Seasoning'),
          factor(fx(row.parts.momentum), 'Momentum'),
          factor(fx(row.parts.chain), 'Chain factor')
        ),
        el('p', { class: 'evline', text: peerLine(row) }),
        chainList(row),
        el('p', { class: 'rationale', text: row.rationale }),
        el('div', { class: 'signals' }, row.signals.map(function (s) {
          return el('span', null, el('b', { text: s.label + ' ' + s.points }), ' ' + s.note);
        })),
        el('p', { class: ok ? 'pagecheck' : 'pagecheck bad', text: ok ? 'Page check: the five factors multiply back to ' + money(got) + '.' : 'Page check failed: factors give ' + money(got) + '.' })
      ),
      el('section', { class: 'card' },
        el('div', { class: 'farm-head' },
          el('h3', { text: 'Farm plan' }),
          el('span', { text: row.farm_capital_usd + ' USDC · ' + row.farm_hold_days + ' days · gas ~$' + row.farm_gas_usd })
        ),
        row.farm_steps.map(function (s, i) {
          var bit = splitStep(s);
          return el('div', { class: 'farm-step' },
            el('div', { class: 'n', text: String(i + 1).padStart(2, '0') }),
            el('div', null, el('p', { text: bit.text }), el('div', { class: 'costline', text: 'Cost: ' + bit.cost + ' · Time: ' + bit.time }))
          );
        }),
        el('p', { class: 'note', text: 'Gas figures are desk estimates baked into this build. The snapshot has no fee feed. A probe is a footprint, not a share of the implied book.' })
      )
    ));
  }

  function factor(value, label) {
    return el('div', { class: 'factor' }, el('b', { text: value }), el('span', { text: label }));
  }

  function peerLine(row) {
    var src = row.peer_source || 'global';
    var where = src === 'family' ? 'the ' + row.peer_family + ' family' : src === 'category' ? (row.category || 'the category') : 'the global size curve';
    return 'Peer source: ' + src + ', ' + row.peer_n + ' peers used from ' + where + '. The category itself has ' + row.category_peer_n + ' priced peer' + (row.category_peer_n === 1 ? '' : 's') + ', pull ' + row.category_pull + ' on that residual.';
  }

  function chainList(row) {
    var ev = row.chain_evidence || [];
    if (!ev.length) return el('p', { class: 'evline', text: 'No chain evidence. The chain factor stays 1x.' });
    return el('ul', { class: 'chain-ev' }, ev.map(function (e) {
      return el('li', { text: e.chain + ' · factor ' + fx(e.factor) + ' · support ' + e.support.toFixed(1) + ' from ' + e.peers + ' peers · residual ' + fx(e.residual) });
    }));
  }

  function renderComps(host) {
    var rows = DATA.comps.filter(function (r) {
      return state.category === 'all' || r.category === state.category;
    });
    nodes.count.textContent = rows.length + ' comps';
    var body = el('tbody');
    rows.forEach(function (r) {
      body.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name', text: r.name }), el('div', { class: 'sub', text: r.slug })),
        el('td', { text: r.category || '—' }),
        el('td', { class: 'num', text: compact(r.tvl_usd) }),
        el('td', { class: 'num', text: compact(r.mcap_usd) }),
        el('td', { class: 'num', text: fx(r.multiple) }),
        el('td', { class: 'num ' + (r.change_7d === null ? 'muted' : r.change_7d < 0 ? 'neg' : 'pos'), text: pct(r.change_7d) }),
        el('td', { class: 'num', text: String(r.chain_count) })
      ));
    });
    host.appendChild(el('div', { class: 'panel' },
      el('p', { class: 'comps-note', text: 'These tokens already trade. They price the size curve and the category residuals. They are not farm targets and they are not ranked on the unissued board.' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'comps' },
        el('thead', null, el('tr', null,
          el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { class: 'num', text: 'TVL' }),
          el('th', { class: 'num', text: 'Market cap' }), el('th', { class: 'num', text: 'Mcap/TVL' }),
          el('th', { class: 'num', text: '7d' }), el('th', { class: 'num', text: 'Chains' })
        )),
        body
      ))
    ));
  }

  function paint() {
    sync();
    var host = document.getElementById('results');
    host.replaceChildren();
    if (state.p) {
      var row = null;
      for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === state.p) row = DATA.rows[i];
      if (!row) {
        host.appendChild(el('div', { class: 'empty', text: 'No row for ' + state.p + '.' }));
        return;
      }
      renderDetail(host, row);
      return;
    }
    if (state.tab === 'comps') { renderComps(host); return; }
    renderBoard(host, sorted(filtered()));
  }

  readHash();
  buildChrome();
  paint();
  window.addEventListener('hashchange', function () { readHash(); paint(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.p) { state.p = null; writeHash(); paint(); }
  });
})();
