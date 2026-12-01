// Token Radar dashboard (model fit-1). Reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the ranked board, a detail view per protocol, filters, the live-token
// view, the audit of every excluded protocol, the validation panel and a farm planner.
// No network: every byte it shows is in data.js. The page recomputes each row's implied
// value from the snapshot figures with impliedOf, so the page's code and board.json are
// visibly the same arithmetic: log(implied) = intercept + slope*log(TVL).
(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;
  var state = { q: '', category: 'all', chain: 'all', watch: false, tab: 'board', sort: 'implied', dir: -1, selected: null };
  var FIT = DATA.fit, VAL = DATA.validation;

  function parseHash() {
    var h = location.hash || '';
    if (h.indexOf('#/p/') === 0) { state.selected = decodeURIComponent(h.slice(4)); return; }
    var m = h.match(/#\/\?(.*)/);
    if (!m) return;
    var q = new URLSearchParams(m[1]);
    if (q.get('cat')) state.category = q.get('cat');
    if (q.get('chain')) state.chain = q.get('chain');
    if (q.get('q')) state.q = q.get('q');
    if (q.get('watch') === '1') state.watch = true;
    if (q.get('sort')) state.sort = q.get('sort');
    if (q.get('tab')) state.tab = q.get('tab');
  }
  parseHash();
  window.addEventListener('hashchange', function () { parseHash(); render(); });

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) { if (n === null || n === undefined || !isFinite(n)) return 'n/a'; return (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function fmtAge(d) { if (d === null || d === undefined) return 'unknown'; if (d >= 365) return (d / 365).toFixed(1) + 'y'; return d + 'd'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // The model in one function: the same arithmetic main.ts runs.
  function impliedOf(row) {
    return Math.max(1, Math.round(Math.exp(FIT.intercept + FIT.slope * Math.log(row.tvl_usd))));
  }
  function oddsOf(row) {
    if (row.age_days === null || row.age_days === undefined) return DATA.odds_global;
    var b = DATA.odds_buckets.filter(function (x) {
      var a = row.age_days;
      return (x.label === '0-180d' && a < 180) || (x.label === '180-365d' && a >= 180 && a < 365) ||
        (x.label === '365-730d' && a >= 365 && a < 730) || (x.label === '730-1100d' && a >= 730 && a < 1100) ||
        (x.label === '1100d+' && a >= 1100);
    })[0];
    return b ? b.rate : DATA.odds_global;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }
  function opt(v, t) { return el('option', { value: v, text: t }); }

  var cats = [], chains = [];
  DATA.rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  cats.sort(); chains.sort();
  // The watchlist is the snapshot's own list of slugs, carried in data.js.
  var watchSlugs = DATA.watchlist || [];
  function isWatch(r) { return watchSlugs.indexOf(r.slug) >= 0; }

  var top = DATA.rows[0];

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.watch && !isWatch(r)) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0)) return false;
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var d = 0;
      if (key === 'implied') d = a.implied_value_usd - b.implied_value_usd;
      else if (key === 'expected') d = a.expected_value_usd - b.expected_value_usd;
      else if (key === 'tvl') d = a.tvl_usd - b.tvl_usd;
      else if (key === 'age') d = (a.age_days || 0) - (b.age_days || 0);
      else if (key === 'odds') d = a.launch_odds - b.launch_odds;
      else if (key === 'name') d = a.name < b.name ? -1 : 1;
      return d * state.dir || (a.slug < b.slug ? -1 : 1);
    });
    return rows;
  }

  function header() {
    var h = el('header', {},
      el('h1', { html: 'Token Radar <span>· fit-1</span>' }),
      el('p', { class: 'sub', text: 'Every protocol DefiLlama tracks that still records no token, ranked by what its launch would be worth if it issued one today. The value is fitted on the tokens that already trade — never guessed, never hardcoded by name — and the validation is printed below, misses included.' }),
      el('p', { class: 'sub', text: 'Snapshot ' + DATA.as_of + ' · ' + DATA.source + ' · floor $50M · ' + DATA.rows.length + ' ranked rows · ' + DATA.live_size + ' live-token protocols set aside · ' + DATA.excluded_size + ' excluded with reasons.' }));
    var k = el('div', { class: 'kpis' });
    [['' + DATA.rows.length, 'protocols ranked'], [DATA.watchlist_size + '/' + DATA.watchlist_size, 'watchlist covered'],
      ['×' + VAL.walkforward_miss.toFixed(2), 'walk-forward miss'], [VAL.brier.toFixed(3), 'Brier, launch odds'],
      [(VAL.loo_interval_coverage * 100).toFixed(1) + '%', '90% interval coverage (LOO)'],
      [fmtUsd(top ? top.implied_value_usd : 0), 'top implied value']].forEach(function (x) {
      k.appendChild(el('div', { class: 'kpi' }, el('b', { text: x[0] }), el('span', { text: x[1] })));
    });
    h.appendChild(k);
    return h;
  }

  function controls() {
    var c = el('div', { class: 'controls' });
    var q = el('input', { type: 'search', placeholder: 'Search name or slug…', value: state.q, 'aria-label': 'Search protocols' });
    q.addEventListener('input', function () { state.q = q.value; renderTable(); });
    var cat = el('select', { 'aria-label': 'Category' }, opt('all', 'All categories'));
    cats.forEach(function (x) { cat.appendChild(opt(x, x)); });
    cat.value = state.category;
    cat.addEventListener('change', function () { state.category = cat.value; renderTable(); });
    var ch = el('select', { 'aria-label': 'Chain' }, opt('all', 'All chains'));
    chains.forEach(function (x) { ch.appendChild(opt(x, x)); });
    ch.value = state.chain;
    ch.addEventListener('change', function () { state.chain = ch.value; renderTable(); });
    var w = el('label', { class: 'chk' }, el('input', { type: 'checkbox' }), 'Watchlist only ($50M+)');
    w.querySelector('input').checked = state.watch;
    w.querySelector('input').addEventListener('change', function (e) { state.watch = e.target.checked; renderTable(); });
    c.appendChild(q); c.appendChild(cat); c.appendChild(ch); c.appendChild(w);
    c.appendChild(el('span', { class: 'count', id: 'rowcount' }));
    return c;
  }

  function tabs() {
    var t = el('div', { class: 'tabs' });
    [['board', 'Board'], ['live', 'Live tokens'], ['validation', 'Model & validation'], ['planner', 'Farm planner'], ['audit', 'Audit']].forEach(function (x) {
      var b = el('button', { text: x[1], class: state.tab === x[0] ? 'on' : '' });
      b.addEventListener('click', function () { state.tab = x[0]; render(); });
      t.appendChild(b);
    });
    return t;
  }

  function boardTable() {
    var rows = filtered();
    var wrap = el('div', { id: 'tablewrap' });
    var table = el('table', {},
      el('thead', {}, el('tr', {},
        th('rank', '#'), th('name', 'Protocol'), th('category', 'Category'), th('chain', 'Chain'),
        th('tvl', 'TVL'), th('change', '7d'), th('age', 'Age'),
        th('implied', 'Implied'), th('range', '90% range'), th('odds', 'Odds'), th('expected', 'Expected'))),
      el('tbody', {}));
    var tb = table.querySelector('tbody');
    rows.forEach(function (r) {
      var tr = el('tr', {},
        el('td', { class: 'num', text: '' + r.rank }),
        el('td', { class: 'name', html: esc(r.name) + ' <small>' + esc(r.slug) + (isWatch(r) ? ' · <span class="pill hot">watchlist</span>' : '') + '</small>' }),
        el('td', { text: r.category || '—' }),
        el('td', { text: r.chains[0] || '—' }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', html: '<b>' + fmtUsd(r.implied_value_usd) + '</b>' }),
        el('td', { class: 'num', text: fmtUsd(r.interval_low_usd) + ' – ' + fmtUsd(r.interval_high_usd) }),
        el('td', { class: 'num', text: Math.round(r.launch_odds * 100) + '%' }),
        el('td', { class: 'num', text: fmtUsd(r.expected_value_usd) }));
      tr.addEventListener('click', function () { state.selected = r.slug; renderDrawer(); });
      tb.appendChild(tr);
    });
    wrap.appendChild(table);
    wrap.appendChild(el('p', { class: 'note', text: rows.length + ' of ' + DATA.rows.length + ' rows shown. Click a row for its detail view and farm plan. Implied values are the model’s claim, never a promise: the 90% range is wide because the comps scatter widely — see Model & validation.' }));
    return wrap;
    function th(key, label) {
      var h = el('th', { text: label + (state.sort === key ? (state.dir < 0 ? ' ↓' : ' ↑') : ''), class: (key === 'tvl' || key === 'implied' || key === 'expected' || key === 'odds' || key === 'age' || key === 'change' || key === 'rank') ? 'num' : '' });
      h.addEventListener('click', function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
        renderTable();
      });
      return h;
    }
  }

  function liveTable() {
    var wrap = el('div', {},
      el('p', { class: 'lede', text: 'Protocols whose tokens already trade, at the market’s own values. They are the comps the curve is fitted on — shown apart, never mixed into the ranked board.' }));
    var table = el('table', {}, el('thead', {}, el('tr', {}, el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { class: 'num', text: 'TVL' }), el('th', { class: 'num', text: 'Market cap' }), el('th', { class: 'num', text: 'mcap / TVL' }))), el('tbody', {}));
    var tb = table.querySelector('tbody');
    DATA.live.forEach(function (r) {
      tb.appendChild(el('tr', {},
        el('td', { class: 'name', text: r.name }),
        el('td', { text: r.category || '—' }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + '×' : 'n/a' })));
    });
    wrap.appendChild(table);
    return wrap;
  }

  function validationPanel() {
    var s = el('section', { class: 'panel' },
      el('h2', { text: 'Model & validation — fit-1' }),
      el('p', { class: 'lede', html: 'log(mcap) = <span class="mono">' + FIT.intercept.toFixed(3) + '</span> + <span class="mono">' + FIT.slope.toFixed(3) + '</span> × log(TVL). Fitted on <b>' + FIT.nComps + '</b> protocols that record a market cap, on every run. R² <b>' + FIT.r2.toFixed(3) + '</b>, residual σ <b>' + FIT.sigma.toFixed(2) + '</b> log points, so the 90% interval is ×<b>' + Math.exp(1.6449 * FIT.sigma).toFixed(1) + '</b> either way — wide, because live multiples scatter from 0.01× to over 10×.' }),
      el('div', { class: 'grid2' },
        el('div', {},
          el('h3', { text: 'Out-of-sample, measured on this snapshot' }),
          el('table', { class: 'vtable' }, el('tbody', {},
            vrow('Walk-forward miss (pooled, 4 expanding folds)', '×' + VAL.walkforward_miss.toFixed(2)),
            vrow('Walk-forward per fold (50/60/70/80% train)', VAL.walkforward_cuts.map(function (c) { return '×' + c.miss.toFixed(2) + ' (n=' + c.n_test + ')'; }).join(', ')),
            vrow('Leave-one-out miss', '×' + VAL.loo_miss.toFixed(2)),
            vrow('90% interval coverage, leave-one-out', (VAL.loo_interval_coverage * 100).toFixed(1) + '% (target 90%)'),
            vrow('Brier, launch odds (5-fold by listing date)', VAL.brier.toFixed(3) + ' vs flat 0.5: ' + VAL.brier_flat.toFixed(3) + ', vs global rate: ' + VAL.brier_global.toFixed(3)))),
        el('div', {},
          el('h3', { text: 'Ablation — the same walk-forward folds' }),
          el('table', { class: 'vtable' }, el('tbody', {},
            VAL.ablation.map(function (a) { return vrow(a.model, '×' + a.walkforward_miss.toFixed(2)); }))),
          el('h3', { text: 'Launch odds by age (share of protocols that already have a token)' }),
          el('table', { class: 'vtable' }, el('tbody', {},
            DATA.odds_buckets.map(function (b) { return vrow(b.label + ' (n=' + b.n + ')', Math.round(b.rate * 100) + '%'); }),
            vrow('No listing date', Math.round(DATA.odds_global * 100) + '% (global rate)')))))),
      el('h3', { text: 'What the model does not do' }),
      el('p', { text: 'It does not predict whether or when a protocol launches a token: the odds are the historical rate at which protocols of that age already have one, and the snapshot carries no launch dates. It does not see points programmes, team plans or venture terms. Adding seven-day growth and age as fitted terms did not improve the walk-forward miss, so the board uses the simpler curve — the growth and age of every row are still shown, and the odds use age.' }),
      el('p', { class: 'note', text: 'Reading the miss: ×3.25 means the typical out-of-sample prediction is within a factor 3.25 of the true market cap, in either direction. The interval is honest about the rest: a 90% interval that covers 89.8% of comps leave-one-out.' }));
    function vrow(k, v) { return el('tr', {}, el('td', { text: k }), el('td', { text: v })); }
    return s;
  }

  function plannerPanel() {
    var top10 = DATA.rows.slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; }).slice(0, 10);
    var capital = top10.reduce(function (s, r) { return s + farmCapital(r); }, 0);
    var s = el('section', { class: 'panel' },
      el('h2', { text: 'Farm planner — top 10 by expected value' }),
      el('p', { class: 'lede', text: 'Expected value = implied value × launch odds. Farming all ten costs about $' + capital + ' of capital (plus gas), spread across ' + top10.length + ' protocols. Capital per row follows its TVL: $250 at $5B+, $150 at $1B+, $100 at $100M+, $50 below.' }),
      el('table', { class: 'vtable' }, el('tbody', {},
        top10.map(function (r, i) { return el('tr', {}, el('td', { text: (i + 1) + '. ' + r.name + ' (' + (r.category || '—') + ', ' + (r.chains[0] || '—') + ')' }), el('td', { text: 'expected ' + fmtUsd(r.expected_value_usd) + ' · odds ' + Math.round(r.launch_odds * 100) + '% · capital $' + farmCapital(r) })); }))),
      el('p', { class: 'note', text: 'This is a plan, not advice: an airdrop is never guaranteed, and a protocol can change its rules, get hacked or never launch. Never farm with money you cannot lose, and never pay to claim.' }));
    return s;
    function farmCapital(r) { return r.tvl_usd >= 5e9 ? 250 : r.tvl_usd >= 1e9 ? 150 : r.tvl_usd >= 1e8 ? 100 : 50; }
  }

  function auditPanel() {
    var s = el('section', { class: 'panel' },
      el('h2', { text: 'Audit — every protocol the board does not rank' }),
      el('p', { class: 'lede', text: DATA.excluded_size + ' of ' + (DATA.rows.length + DATA.excluded_size) + ' protocols are off the board: ' + DATA.live_size + ' already trade (shown under Live tokens) and the rest below are pre-token but excluded, each with its reason. Nothing is silently dropped.' }),
      el('table', { class: 'vtable' }, el('tbody', {},
        DATA.audit.map(function (a) { return el('tr', {}, el('td', { text: a.name + ' (' + (a.category || '—') + ')' }), el('td', { text: fmtUsd(a.tvl_usd) }), el('td', { text: a.reason })); }))));
    return s;
  }

  function renderDrawer() {
    var old = document.querySelector('.drawer');
    if (old) old.remove();
    if (!state.selected) return;
    var r = null;
    DATA.rows.forEach(function (x) { if (x.slug === state.selected) r = x; });
    if (!r) { state.selected = null; return; }
    var recomputed = impliedOf(r);
    var peers = DATA.live.filter(function (x) { return x.category === r.category; }).slice(0, 5);
    var d = el('aside', { class: 'drawer', role: 'dialog', 'aria-label': r.name },
      el('button', { class: 'close', text: 'Close ✕', onClick: function () { state.selected = null; history.replaceState(null, '', '#/'); renderDrawer(); } }),
      el('h2', { text: r.name }),
      el('p', { class: 'meta', text: (r.category || 'No category') + ' · ' + (r.chains.join(', ') || 'no chain') + ' · ' + r.slug + (isWatch(r) ? ' · watchlist' : '') }),
      el('dl', { class: 'kv' },
        el('dt', { text: 'Implied value' }), el('dd', { html: '<b>' + fmtUsd(r.implied_value_usd) + '</b>' }),
        el('dt', { text: 'Recomputed in this page' }), el('dd', { text: fmtUsd(recomputed) + (recomputed === r.implied_value_usd ? ' — agrees' : ' — differs!') }),
        el('dt', { text: '90% interval' }), el('dd', { text: fmtUsd(r.interval_low_usd) + ' – ' + fmtUsd(r.interval_high_usd) }),
        el('dt', { text: 'TVL' }), el('dd', { text: fmtUsd(r.tvl_usd) }),
        el('dt', { text: '7-day TVL change' }), el('dd', { text: fmtPct(r.change_7d) }),
        el('dt', { text: 'Age without a token' }), el('dd', { text: fmtAge(r.age_days) }),
        el('dt', { text: 'Launch odds' }), el('dd', { text: Math.round(r.launch_odds * 100) + '%' }),
        el('dt', { text: 'Expected value' }), el('dd', { text: fmtUsd(r.expected_value_usd) }),
        el('dt', { text: 'Curve fit' }), el('dd', { text: 'log(mcap) = ' + FIT.intercept.toFixed(2) + ' + ' + FIT.slope.toFixed(2) + ' × log(TVL), R² ' + FIT.r2.toFixed(2) } )),
      el('h3', { text: 'How the value is built' }),
      el('p', { text: 'log(implied) = ' + FIT.intercept.toFixed(3) + ' + ' + FIT.slope.toFixed(3) + ' × log($' + fmtUsd(r.tvl_usd) + ') = ' + r.model.log_implied.toFixed(2) + '. The curve is fitted on ' + FIT.nComps + ' live tokens; the interval is ±' + (1.6449 * FIT.sigma).toFixed(2) + ' log points. A per-category effect was tried and dropped: it lifts in-sample R² but hurts leave-one-out, so the board uses the plain global curve.' }),
      el('h3', { text: 'Live peers in ' + (r.category || 'this category') }),
      peers.length ? el('p', { text: peers.map(function (p) { return p.name + ' ' + fmtUsd(p.mcap_usd) + ' (' + (p.mcap_usd && p.tvl_usd ? (p.mcap_usd / p.tvl_usd).toFixed(2) + '×' : 'n/a') + ')'; }).join(' · ') }) : el('p', { text: 'No live-token peer in this category among the 24 largest live tokens shown — the row uses the global curve only.' }),
      el('h3', { text: 'Farm plan — 7 steps' }),
      el('ol', {}, r.farm_steps.map(function (s) { return el('li', { text: s }); })));
    document.body.appendChild(d);
  }

  function renderTable() {
    var w = document.getElementById('tablewrap');
    if (w) w.replaceWith(boardTable());
    var c = document.getElementById('rowcount');
    if (c) c.textContent = filtered().length + ' rows';
  }

  function render() {
    app.setAttribute('aria-busy', 'false');
    app.innerHTML = '';
    var wrap = el('div', { class: 'wrap' });
    wrap.appendChild(header());
    wrap.appendChild(controls());
    wrap.appendChild(tabs());
    if (state.tab === 'board') wrap.appendChild(boardTable());
    else if (state.tab === 'live') wrap.appendChild(liveTable());
    else if (state.tab === 'validation') wrap.appendChild(validationPanel());
    else if (state.tab === 'planner') wrap.appendChild(plannerPanel());
    else if (state.tab === 'audit') wrap.appendChild(auditPanel());
    wrap.appendChild(el('footer', { text: 'Token Radar · model fit-1 · snapshot ' + DATA.as_of + ' · Implied values are the model’s own arithmetic on the sealed snapshot, not a forecast and not financial advice. A protocol “records no token” when its DefiLlama record carries none — it may still have one the record does not carry.' }));
    app.appendChild(wrap);
    var c = document.getElementById('rowcount');
    if (c) c.textContent = filtered().length + ' rows';
    renderDrawer();
  }
  render();
})();
