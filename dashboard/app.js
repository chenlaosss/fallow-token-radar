// Fallow's board. Every figure comes from window.RADAR, written by main.ts beside this page.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('app');
  var state = { q: '', category: 'all', chain: 'all', band: 'all', sort: 'implied', dir: 'desc', selected: null };

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        if (key === 'class') node.className = attrs[key];
        else if (key === 'text') node.textContent = attrs[key];
        else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), attrs[key]);
        else if (attrs[key] !== null && attrs[key] !== undefined) node.setAttribute(key, attrs[key]);
      });
    }
    for (var i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }
  function append(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) child.forEach(function (c) { append(node, c); });
    else if (typeof child === 'string' || typeof child === 'number') node.appendChild(document.createTextNode(String(child)));
    else node.appendChild(child);
  }
  function money(n) {
    var v = Math.abs(n);
    var sign = n < 0 ? '-' : '';
    if (v >= 1e9) return sign + '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return sign + '$' + (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return sign + '$' + (v / 1e3).toFixed(1) + 'K';
    return sign + '$' + Math.round(v);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var r = Math.round(n * 10) / 10;
    return (r > 0 ? '+' : '') + r.toFixed(1) + '%';
  }
  function ageText(days) {
    if (days === null || days === undefined) return 'undated';
    if (days >= 365) return (days / 365).toFixed(1) + ' years';
    return days + ' days';
  }
  function bandLabel(band) {
    if (band === 'heavy') return 'Heavy · $1B+';
    if (band === 'book') return 'Book · $250M–$1B';
    if (band === 'floor') return 'Floor · $50–250M';
    if (band === 'building') return 'Building · $15–50M';
    return 'Early · under $15M';
  }

  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    state.q = params.get('q') || '';
    state.category = params.get('category') || 'all';
    state.chain = params.get('chain') || 'all';
    state.band = params.get('band') || 'all';
    state.selected = params.get('p') || null;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.band !== 'all') params.set('band', state.band);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    var url = next ? '#' + next : window.location.pathname + window.location.search;
    if ((next ? '#' + next : '') !== window.location.hash) window.history.replaceState(null, '', url);
  }

  function unique(list) {
    var seen = {};
    var out = [];
    list.forEach(function (item) {
      if (!item || seen[item]) return;
      seen[item] = true;
      out.push(item);
    });
    out.sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    return out;
  }
  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (row) {
      if (state.category !== 'all' && row.category !== state.category) return false;
      if (state.chain !== 'all' && row.chains.indexOf(state.chain) < 0) return false;
      if (state.band !== 'all' && row.tvl_band !== state.band) return false;
      if (!q) return true;
      var hay = [row.name, row.slug, row.category, row.chains.join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    var key = state.sort;
    var dir = state.dir === 'asc' ? 1 : -1;
    return list.slice().sort(function (a, b) {
      var av;
      var bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'change') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'chain') { av = a.chain_factor; bv = b.chain_factor; }
      else if (key === 'conf') { av = a.confidence; bv = b.confidence; }
      else if (key === 'rank') { av = a.rank; bv = b.rank; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }
  function findSlug(slug) {
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i];
    return null;
  }

  function field(label, control) {
    return el('label', { class: 'field' }, label, control);
  }
  function options(select, values, current, allLabel) {
    var first = el('option', { value: 'all', text: allLabel });
    if (current === 'all') first.setAttribute('selected', 'selected');
    select.appendChild(first);
    values.forEach(function (value) {
      var opt = el('option', { value: value, text: value });
      if (value === current) opt.setAttribute('selected', 'selected');
      select.appendChild(opt);
    });
  }

  function renderBoard() {
    var rows = sorted(filtered());
    var categories = unique(DATA.rows.map(function (row) { return row.category; }));
    var chains = unique([].concat.apply([], DATA.rows.map(function (row) { return row.chains; })));
    var search = el('input', { type: 'search', value: state.q, placeholder: 'Name, slug, chain', 'aria-label': 'Search protocols' });
    var category = el('select', { 'aria-label': 'Category' });
    var chain = el('select', { 'aria-label': 'Chain' });
    var band = el('select', { 'aria-label': 'TVL band' });
    options(category, categories, state.category, 'All categories');
    options(chain, chains, state.chain, 'All chains');
    [['all', 'All TVL bands'], ['heavy', 'Heavy · $1B+'], ['book', 'Book · $250M–$1B'], ['floor', 'Floor · $50–250M'], ['building', 'Building · $15–50M'], ['early', 'Early · under $15M']].forEach(function (pair) {
      var opt = el('option', { value: pair[0], text: pair[1] });
      if (pair[0] === state.band) opt.setAttribute('selected', 'selected');
      band.appendChild(opt);
    });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); paint(); });
    category.addEventListener('change', function () { state.category = category.value; writeHash(); paint(); });
    chain.addEventListener('change', function () { state.chain = chain.value; writeHash(); paint(); });
    band.addEventListener('change', function () { state.band = band.value; writeHash(); paint(); });

    function sortHeader(key, label) {
      var pressed = state.sort === key;
      var button = el('button', {
        type: 'button',
        text: label,
        'aria-sort': pressed ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none',
        onclick: function () {
          if (state.sort === key) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
          else { state.sort = key; state.dir = key === 'name' || key === 'rank' ? 'asc' : 'desc'; }
          paint();
        }
      });
      return el('th', null, button);
    }

    var body = el('tbody');
    rows.forEach(function (row) {
      var changeClass = row.change_7d === null ? '' : row.change_7d >= 0 ? 'up' : 'down';
      var tr = el('tr', {
        tabindex: '0',
        onclick: function () { openRow(row.slug); },
        onkeydown: function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openRow(row.slug); } }
      },
        el('td', { class: 'num', text: String(row.rank) }),
        el('td', null, el('span', { class: 'name', text: row.name }), row.watchlist ? el('span', { class: 'wl', text: 'WL' }) : null, el('span', { class: 'sub', text: row.chains.slice(0, 3).join(' · ') + (row.chains.length > 3 ? ' +' + (row.chains.length - 3) : '') })),
        el('td', { text: row.category || '—' }),
        el('td', { class: 'num', text: money(row.tvl_usd) }),
        el('td', { class: 'num ' + changeClass, text: pct(row.change_7d) }),
        el('td', { class: 'num', text: row.chain_factor.toFixed(2) + '×' }),
        el('td', { class: 'num implied', text: money(row.implied_value_usd) }),
        el('td', { class: 'num', text: String(row.confidence) }),
        el('td', null, el('span', { class: 'chip ' + row.peer_source, text: row.peer_source + ' · ' + row.peer_count }))
      );
      body.appendChild(tr);
    });

    app.appendChild(el('div', { class: 'filters' },
      field('Search', search),
      field('Category', category),
      field('Chain', chain),
      field('TVL band', band),
      el('button', { class: 'ghost', type: 'button', text: 'Clear', onclick: function () {
        state.q = ''; state.category = 'all'; state.chain = 'all'; state.band = 'all'; writeHash(); paint();
      } }),
      el('p', { class: 'count', text: rows.length + ' of ' + DATA.rows.length + ' ranked' })
    ));
    if (rows.length === 0) {
      app.appendChild(el('div', { class: 'panel empty', text: 'No protocol matches these filters.' }));
      return;
    }
    app.appendChild(el('div', { class: 'panel' }, el('table', null,
      el('thead', null, el('tr', null,
        sortHeader('rank', 'Rank'),
        sortHeader('name', 'Protocol'),
        el('th', { text: 'Category' }),
        sortHeader('tvl', 'TVL'),
        sortHeader('change', '7d'),
        sortHeader('chain', 'Chain'),
        sortHeader('implied', 'Implied'),
        sortHeader('conf', 'Conf'),
        el('th', { text: 'Peers' })
      )),
      body
    )));
  }

  function factor(label, value) {
    return el('div', { class: 'factor' }, el('span', { text: label }), el('b', { text: value }));
  }
  function bar(label, weight, score) {
    return el('div', { class: 'bar-row' },
      el('span', { text: label + ' · ' + weight }),
      el('div', { class: 'track' }, el('i', { style: 'width:' + score + '%' })),
      el('span', { class: 'num', text: String(score) })
    );
  }
  function renderDetail(row) {
    var parts = row.confidence_parts;
    var peerLine = row.peer_source === 'category'
      ? row.category + ' has ' + row.peer_count + ' priced peers, so the premium stays in the category (weight ' + row.category_weight.toFixed(2) + ' on that residual, the rest shrunk to ' + row.peer_family + ').'
      : row.peer_source === 'family'
        ? row.category + ' has only ' + row.peer_category_count + ' priced peer' + (row.peer_category_count === 1 ? '' : 's') + ', so the premium uses the ' + row.peer_family + ' family (' + row.peer_count + ' peers). The lone category residual is weight ' + row.category_weight.toFixed(2) + ' and capped.'
        : row.category + ' and the ' + row.peer_family + ' family are thin (' + row.peer_category_count + ' and ' + row.peer_family_count + ' priced peers), so the premium uses the global pool of ' + row.peer_count + '.';
    app.appendChild(el('div', { class: 'back' }, el('button', {
      class: 'link', type: 'button', text: 'Back to the board',
      onclick: function () { state.selected = null; writeHash(); paint(); }
    })));
    app.appendChild(el('div', { class: 'detail' },
      el('section', { class: 'panel card' },
        el('p', { class: 'eyebrow', text: 'Records no token · rank ' + row.rank }),
        el('h2', { text: row.name }),
        el('p', { class: 'meta', text: (row.category || 'No category') + ' · ' + bandLabel(row.tvl_band) + ' · ' + ageText(row.age_days) + (row.watchlist ? ' · on the watchlist' : ' · outside the watchlist') }),
        el('p', { class: 'implied-xl' }, el('span', { text: 'Implied value' }), money(row.implied_value_usd)),
        el('p', { class: 'rationale', text: row.rationale }),
        el('div', { class: 'factors' },
          factor('Base multiple', row.base_multiple.toFixed(3) + '×'),
          factor('Peer premium', row.peer_premium.toFixed(2) + '×'),
          factor('Chain factor', row.chain_factor.toFixed(2) + '×'),
          factor('Seasoning', row.seasoning.toFixed(2) + '×'),
          factor('Momentum', row.momentum.toFixed(2) + '×'),
          factor('Confidence', String(row.confidence))
        ),
        el('div', { class: 'block' },
          el('h3', { text: 'Peer source · ' + row.peer_source }),
          el('p', { text: peerLine })
        ),
        el('div', { class: 'block' },
          el('h3', { text: 'Chain factor evidence' }),
          el('div', { class: 'chains' }, row.chain_evidence.map(function (item) {
            var thin = item.support < 2 ? ' · thin' : '';
            return el('span', { class: 'chip', text: item.chain + ' ' + item.factor.toFixed(2) + '× · support ' + item.support.toFixed(1) + thin });
          }))
        ),
        el('div', { class: 'block' },
          el('h3', { text: 'Confidence breakdown' }),
          el('div', { class: 'conf-grid' },
            bar('Peers', '30%', parts.peers),
            bar('Spread', '25%', parts.dispersion),
            bar('Age', '15%', parts.age),
            bar('Trend', '15%', parts.trend),
            bar('Chains', '15%', parts.chains)
          )
        )
      ),
      el('section', { class: 'panel card' },
        el('h3', { text: 'Farm plan' }),
        el('p', { class: 'meta', text: 'Sized from this protocol’s confidence, TVL band, listing age, seven-day change, and the chains it actually lists.' }),
        el('ol', { class: 'plan' }, row.farm_steps.map(function (step) { return el('li', { text: step }); }))
      )
    ));
  }

  function openRow(slug) {
    state.selected = slug;
    writeHash();
    paint();
    window.scrollTo(0, 0);
  }
  function paint() {
    var active = document.activeElement;
    var label = active && active.getAttribute ? active.getAttribute('aria-label') : '';
    var caret = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    app.textContent = '';
    var row = state.selected ? findSlug(state.selected) : null;
    if (state.selected && !row) state.selected = null;
    if (row) renderDetail(row);
    else renderBoard();
    if (label) {
      var next = app.querySelector('[aria-label="' + label.replace(/"/g, '') + '"]');
      if (next) {
        next.focus();
        if (caret !== null && next.setSelectionRange) next.setSelectionRange(caret, caret);
      }
    }
  }
  function boot() {
    if (!DATA || !DATA.rows) {
      app.appendChild(el('div', { class: 'panel empty', text: 'Fallow has no board yet. Run main.ts so it can write data.js beside this page.' }));
      return;
    }
    var slope = DATA.curve && typeof DATA.curve.slope === 'number' ? DATA.curve.slope.toFixed(3) : '—';
    var asof = document.getElementById('asof');
    asof.textContent = 'As of ' + DATA.as_of + ' · ' + DATA.board_size + ' ranked · ' + DATA.watchlist_size + ' on the watchlist · ' + DATA.priced_comps + ' listed comps · slope ' + slope;
    readHash();
    paint();
  }
  boot();
})();
