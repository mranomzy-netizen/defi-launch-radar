// Token Radar dashboard: reads window.RADAR, renders ranked board with detail drawer,
// model sandbox, multi-column sort, search, filter, pin/compare, CSV export, keyboard nav.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;

  var app = document.getElementById('board');
  var state = {
    q: '',
    category: 'all',
    tab: 'pre-token',
    sort: 'implied',
    dir: -1,
    selected: null,
    pinned: new Set(),
    compare: new Set(),
    filterPill: 'all',
    model: { ...DATA.model }
  };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtDays(days) {
    if (days === null || days === undefined) return 'n/a';
    return days + 'd';
  }

  function impliedRange(row, model) {
    var base = model.base_multiple || 0.25;
    var low = impliedOf(row, { ...model, base_multiple: 0.15 });
    var high = impliedOf(row, { ...model, base_multiple: 0.35 });
    return { low: low, high: high };
  }

  function netFarmYield(row) {
    if (!row.tvl_usd || row.tvl_usd <= 0) return null;
    return ((row.implied_value_usd - row.tvl_usd) / row.tvl_usd) * 100;
  }

  function fmtPctSigned(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growthMult * maturity));
  }

  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return 'Provide $' + capital + ' of liquidity to ' + name + '\'s main pool on ' + chain + ' and keep the position open.';
    if (c.includes('bridge')) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.includes('staking') || c.includes('restak')) return 'Stake $' + capital + ' of the chain\'s staking asset through ' + name + ' and keep the receipt.';
    if (c.includes('perpetual') || c.includes('derivative')) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.includes('prediction')) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.includes('curator') || c.includes('allocator')) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.includes('stable')) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.includes('rwa')) return 'Mint $' + capital + ' of the protocol\'s yield asset on ' + chain + ' and hold it.';
    if (c.includes('insurance')) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + ' Hold the position and check the protocol\'s own page.';
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Before you withdraw, open the protocol\'s own points or rewards page and claim only from the link it publishes.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) state.sort = params.get('sort');
    if (params.get('dir')) state.dir = parseInt(params.get('dir'), 10);
    if (params.get('filter')) state.filterPill = params.get('filter');
    if (params.get('pinned')) state.pinned = new Set(params.get('pinned').split(',').filter(Boolean));
    if (params.get('compare')) state.compare = new Set(params.get('compare').split(',').filter(Boolean));
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    if (state.dir !== -1) params.set('dir', String(state.dir));
    if (state.filterPill !== 'all') params.set('filter', state.filterPill);
    if (state.selected) params.set('p', state.selected);
    if (state.pinned.size) params.set('pinned', Array.from(state.pinned).join(','));
    if (state.compare.size) params.set('compare', Array.from(state.compare).join(','));
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    var list = state.tab === 'pre-token' ? DATA.rows : DATA.live.map(function (r) {
      return { ...r, rank: 'live', age_days: null, implied_value_usd: r.mcap_usd, growth_multiplier: null, maturity_multiplier: null };
    });
    var watchlistSet = new Set(DATA.watchlist_slugs || []);
    return list.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.filterPill === 'watchlist' && !watchlistSet.has(r.slug)) return false;
      if (state.filterPill === 'high-growth' && (r.change_7d === null || r.change_7d <= 20)) return false;
      if (state.filterPill === 'top-implied' && r.implied_value_usd <= 5e7) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'header' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'header-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { class: 'radar-pulse', 'aria-hidden': 'true', html: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><circle cx="9" cy="9" r="7" stroke="currentColor" stroke-width="1.5" opacity="0.3"/><circle cx="9" cy="9" r="3" stroke="currentColor" stroke-width="2" stroke-dasharray="18.85" stroke-dashoffset="0"><animate attributeName="stroke-dashoffset" from="0" to="18.85" dur="2s" repeatCount="indefinite"/></circle></svg>' }),
        el('span', { class: 'badge accent', text: DATA.model_version + ' model' }),
        el('span', { class: 'badge', text: DATA.watchlist_size + ' watchlist' }),
        el('span', { class: 'badge', text: DATA.board_size + ' ranked' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor. Implied value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { class: 'label', text: 'Watchlist covered' }), el('span', { class: 'value', text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { class: 'label', text: 'Pre-token rows scored' }), el('span', { class: 'value', text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { class: 'label', text: 'Early rows below floor' }), el('span', { class: 'value', text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { class: 'label', text: 'Live-token protocols' }), el('span', { class: 'value', text: String(DATA.live_size) }))
      )
    );
  }

  function snapshotStrip() {
    var total = DATA.total_protocols || (DATA.rows.length + DATA.live.length + (DATA.excluded?.length || 0));
    var floorM = Math.round((DATA.floor_usd || 0) / 1e6);
    var preToken = DATA.rows.length;
    var early = DATA.early_size || 0;
    var liveSetAside = DATA.live_size || DATA.live.length;
    var ranked = DATA.board_size || DATA.rows.length;
    return el('section', { class: 'snapshot-strip' },
      el('div', { class: 'strip-grid' },
        el('div', { class: 'strip-item' }, el('span', { class: 'strip-label', text: 'Snapshot' }), el('span', { class: 'strip-value', text: DATA.as_of })),
        el('div', { class: 'strip-item' }, el('span', { class: 'strip-label', text: 'Protocols' }), el('span', { class: 'strip-value', text: total })),
        el('div', { class: 'strip-item' }, el('span', { class: 'strip-label', text: 'Watchlist' }), el('span', { class: 'strip-value', text: DATA.watchlist_size + ' (floor $' + floorM + 'M)' })),
        el('div', { class: 'strip-item' }, el('span', { class: 'strip-label', text: 'Pre-token scored' }), el('span', { class: 'strip-value', text: preToken })),
        el('div', { class: 'strip-item' }, el('span', { class: 'strip-label', text: 'Early below floor' }), el('span', { class: 'strip-value', text: early })),
        el('div', { class: 'strip-item' }, el('span', { class: 'strip-label', text: 'Live set aside' }), el('span', { class: 'strip-value', text: liveSetAside })),
        el('div', { class: 'strip-item' }, el('span', { class: 'strip-label', text: 'Rows ranked' }), el('span', { class: 'strip-value', text: ranked }))
      )
    );
  }

  function sidebar() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category, chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });

    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; writeHash(); render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; writeHash(); render(); } });

    var pinnedCount = state.pinned.size;
    var compareCount = state.compare.size;

    return el('aside', { class: 'sidebar', id: 'sidebar' },
      el('div', { class: 'sidebar-section' },
        el('h3', { class: 'sidebar-title', text: 'Search & Filter' }),
        el('div', { class: 'field search-field' }, el('label', { for: 'q', text: 'Search' }), search),
        el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
        el('div', { class: 'field' }, el('span', { class: 'sidebar-title', text: 'Token Status' }), el('div', { class: 'tabs' }, pre, live))
      ),
      el('div', { class: 'sidebar-section' },
        el('h3', { class: 'sidebar-title', text: 'Model Sandbox' }),
        el('p', { class: 'sidebar-title', style: 'font-size:11px; font-weight:400; color:var(--muted);', text: 'Adjust constants; board re-ranks live.' }),
        sliderRow('base_multiple', 'Base multiple', state.model.base_multiple, 0.05, 1.0, 0.01, function (v) { state.model.base_multiple = v; writeHash(); render(); }),
        sliderRow('growth_weight', 'Growth weight', state.model.growth_weight, 0, 2, 0.05, function (v) { state.model.growth_weight = v; writeHash(); render(); }),
        sliderRow('growth_floor', 'Growth floor %', state.model.growth_floor, -100, 0, 5, function (v) { state.model.growth_floor = v; writeHash(); render(); }),
        sliderRow('growth_cap', 'Growth cap %', state.model.growth_cap, 50, 300, 5, function (v) { state.model.growth_cap = v; writeHash(); render(); }),
        sliderRow('maturity_floor', 'Maturity floor', state.model.maturity_floor, 0, 1, 0.05, function (v) { state.model.maturity_floor = v; writeHash(); render(); }),
        sliderRow('maturity_range', 'Maturity range', state.model.maturity_range, 0, 1, 0.05, function (v) { state.model.maturity_range = v; writeHash(); render(); }),
        sliderRow('maturity_days', 'Maturity days', state.model.maturity_days, 365, 3650, 30, function (v) { state.model.maturity_days = v; writeHash(); render(); }),
        sliderRow('unknown_age_days', 'Unknown age days', state.model.unknown_age_days, 30, 1095, 30, function (v) { state.model.unknown_age_days = v; writeHash(); render(); }),
        el('div', { class: 'actions' },
          el('button', { class: 'btn primary', type: 'button', text: 'Reset to defaults', onclick: function () { state.model = { ...DATA.model }; writeHash(); render(); } })
        )
      ),
      el('div', { class: 'sidebar-section' },
        el('h3', { class: 'sidebar-title', text: 'Stats' }),
        el('div', { class: 'stats-row' },
          el('div', { class: 'stat' }, el('div', { class: 'stat-label', text: 'Pinned' }), el('div', { class: 'stat-value', text: String(pinnedCount) })),
          el('div', { class: 'stat' }, el('div', { class: 'stat-label', text: 'Compare' }), el('div', { class: 'stat-value', text: String(compareCount) }))
        ),
        el('div', { class: 'actions' },
          el('button', { class: 'btn', type: 'button', text: 'Export CSV', onclick: exportCSV }),
          el('button', { class: 'btn ghost', type: 'button', text: 'Clear pins', onclick: function () { state.pinned.clear(); writeHash(); render(); } }),
          el('button', { class: 'btn ghost', type: 'button', text: 'Clear compare', onclick: function () { state.compare.clear(); writeHash(); render(); } })
        )
      )
    );
  }

  function sliderRow(id, label, value, min, max, step, onChange) {
    return el('div', { class: 'slider-row' },
      el('label', { class: 'slider-label', for: id, text: label }),
      el('input', { type: 'range', id: id, min: String(min), max: String(max), step: String(step), value: String(value), oninput: function (e) { onChange(parseFloat(e.target.value)); updateSliderDisplay(id, e.target.value); } }),
      el('span', { class: 'slider-value', id: id + '-val', text: String(value) })
    );
  }
  function updateSliderDisplay(id, value) {
    var el = document.getElementById(id + '-val');
    if (el) el.textContent = value;
  }

  function sortHeader(key, label) {
    var isActive = state.sort === key;
    return el('th', { scope: 'col', 'aria-sort': isActive ? (state.dir < 0 ? 'descending' : 'ascending') : 'none' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } writeHash(); render(); } },
        label,
        isActive ? el('span', { class: 'sort-indicator', 'aria-hidden': 'true', html: ' ▼' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'btn primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; writeHash(); render(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var watchlistSet = new Set(DATA.watchlist_slugs || []);
    var highGrowth = list.filter(function (r) { return r.change_7d !== null && r.change_7d > 20; }).length;
    var topImplied = list.filter(function (r) { return r.implied_value_usd > 5e7; }).length;
    var filterPills = el('div', { class: 'filter-pills' },
      el('button', { type: 'button', class: 'pill' + (state.filterPill === 'all' ? ' active' : ''), text: 'All Pre-Token (' + list.length + ')', onclick: function () { state.filterPill = 'all'; writeHash(); render(); } }),
      el('button', { type: 'button', class: 'pill' + (state.filterPill === 'watchlist' ? ' active' : ''), text: 'Watchlist (' + DATA.watchlist_size + ')', onclick: function () { state.filterPill = 'watchlist'; writeHash(); render(); } }),
      el('button', { type: 'button', class: 'pill' + (state.filterPill === 'high-growth' ? ' active' : ''), text: 'High Growth >20% (' + highGrowth + ')', onclick: function () { state.filterPill = 'high-growth'; writeHash(); render(); } }),
      el('button', { type: 'button', class: 'pill' + (state.filterPill === 'top-implied' ? ' active' : ''), text: 'Top Implied >$50M (' + topImplied + ')', onclick: function () { state.filterPill = 'top-implied'; writeHash(); render(); } })
    );
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var isPinned = state.pinned.has(r.slug);
      var isCompared = state.compare.has(r.slug);
      var isSelected = state.selected === r.slug;
      var rowClass = (isPinned ? 'pinned ' : '') + (isCompared ? 'compared ' : '') + (isSelected ? 'selected' : '');
      var range = impliedRange(r, state.model);
      var yieldPct = netFarmYield(r);
      var tr = el('tr', {
        'data-slug': r.slug,
        class: rowClass,
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } },
        oncontextmenu: function (e) { e.preventDefault(); togglePin(r.slug); }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('strong', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: fmtUsd(range.low) + ' – ' + fmtUsd(range.high) }),
        el('td', { class: 'num ' + (yieldPct !== null && yieldPct >= 0 ? 'pos' : yieldPct !== null ? 'neg' : ''), text: yieldPct !== null ? fmtPctSigned(yieldPct) : 'n/a' }),
        el('td', null,
          el('span', { class: 'status', text: 'no token' }),
          isPinned ? el('span', { class: 'pin-indicator', text: 'Pinned (Right-click to unpin)' }) : null,
          isCompared ? el('span', { class: 'compare-indicator', text: 'Comparing (Shift-click to remove)' }) : null
        )
      );
      tbody.appendChild(tr);
    });
    var panel = el('div', { class: 'panel' },
      snapshotStrip(),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Click for detail, right-click to pin, Shift-click to compare.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', '#'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d %'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied Value'),
            sortHeader('range', 'Implied Range (0.15–0.35 base)'),
            sortHeader('yield', 'Net Farm Yield'),
            el('th', { scope: 'col', text: 'Status' })
          )),
          tbody
        )
      )
    );
    panel.insertBefore(filterPills, panel.firstChild);
    return panel;
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg';
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('strong', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d %' }), el('th', { scope: 'col', text: 'Market Cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = state.model;
    return el('section', { class: 'panel model-sandbox' },
      el('h2', { text: 'How implied value is computed (live model)' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased. Adjust sliders to re-rank.' }),
      el('div', { class: 'model-formula', html:
        'implied = round( tvl_usd x <span class="var">' + m.base_multiple + '</span> <span class="op">x</span> (1 + clamp(change_7d, <span class="var">' + m.growth_floor + '</span>, <span class="var">' + m.growth_cap + '</span>) / 100 x <span class="var">' + m.growth_weight + '</span>) <span class="op">x</span> (<span class="var">' + m.maturity_floor + '</span> + min(age_days, <span class="var">' + m.maturity_days + '</span>) / <span class="var">' + m.maturity_days + '</span> x <span class="var">' + m.maturity_range + '</span>) )'
      }),
      el('p', { class: 'sub', text: 'TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. The early radar is every pre-token protocol below the watchlist floor, by TVL, and the live-token protocols are set aside with their market caps shown.' })
    );
  }

  var detail = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  detail.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    detail.textContent = '';
    var steps = farmSteps(row);
    var recomputed = impliedOf(row, state.model);
    detail.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close-btn', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { detail.close(); } })
    ));
    var range = impliedRange(row, state.model);
    var yieldPct = netFarmYield(row);
    detail.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value breakdown' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Implied value (board)' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'Implied value (sandbox)' }), el('b', { class: 'num', text: fmtUsd(recomputed) })),
        el('div', null, el('span', { text: 'Implied range (0.15–0.35 base)' }), el('b', { class: 'num', text: fmtUsd(range.low) + ' – ' + fmtUsd(range.high) })),
        el('div', null, el('span', { text: 'Net farm yield' }), el('b', { class: 'num ' + (yieldPct !== null && yieldPct >= 0 ? 'pos' : yieldPct !== null ? 'neg' : ''), text: yieldPct !== null ? fmtPctSigned(yieldPct) : 'n/a' }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', matching the board.' : ', differing from the board (sandbox changed).') + ' This is an estimate, not a price.' })
    ));
    detail.appendChild(el('section', { class: 'detail-section' },
      el('div', { class: 'detail-section-head' },
        el('h3', { text: 'Farm plan (6 steps)' }),
        el('button', { class: 'btn ghost', type: 'button', text: 'Copy Farm Plan', onclick: function () { copyFarmPlan(steps); } })
      ),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof detail.showModal === 'function') {
      if (!detail.open) detail.showModal();
    } else {
      detail.setAttribute('open', '');
    }
  }

  function togglePin(slug) {
    if (state.pinned.has(slug)) state.pinned.delete(slug);
    else state.pinned.add(slug);
    writeHash();
    render();
    showToast(state.pinned.has(slug) ? 'Pinned ' + slug : 'Unpinned ' + slug);
  }
  function toggleCompare(slug) {
    if (state.compare.has(slug)) state.compare.delete(slug);
    else state.compare.add(slug);
    writeHash();
    render();
    showToast(state.compare.has(slug) ? 'Added ' + slug + ' to compare' : 'Removed ' + slug + ' from compare');
  }

  function copyFarmPlan(steps) {
    var text = steps.map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n');
    navigator.clipboard.writeText(text).then(function () {
      showToast('Farm plan copied!');
    }, function () {
      showToast('Copy failed');
    });
  }

  function exportCSV() {
    var list = sortedRows(rows());
    var headers = ['Rank', 'Name', 'Slug', 'Category', 'Chains', 'TVL', '7d %', 'Age', 'Implied Value', 'Pinned', 'Compared'];
    var lines = [headers.join(',')];
    list.forEach(function (r) {
      var pinned = state.pinned.has(r.slug) ? 'Yes' : 'No';
      var compared = state.compare.has(r.slug) ? 'Yes' : 'No';
      lines.push([r.rank, '"' + r.name.replace(/"/g, '""') + '"', r.slug, r.category || '', '"' + (r.chains || []).join(';') + '"', r.tvl_usd, r.change_7d !== null ? r.change_7d.toFixed(2) : '', r.age_days !== null ? r.age_days : '', r.implied_value_usd, pinned, compared].join(','));
    });
    var csv = lines.join('\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'token-radar-' + DATA.as_of + '.csv';
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV exported: ' + list.length + ' rows');
  }

  var toastEl = null;
  function showToast(msg) {
    if (!toastEl) {
      toastEl = el('div', { class: 'toast' });
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(function () { toastEl.classList.remove('show'); }, 2500);
  }

  function render() {
    app.textContent = '';
    var mainEl = el('div', { class: 'app' });
    mainEl.appendChild(header());
    mainEl.appendChild(el('div', { class: 'main' },
      sidebar(),
      el('div', { class: 'content' },
        lede(),
        snapshotStrip(),
        el('div', { class: 'controls' },
          el('div', { class: 'field search-field' }, el('label', { for: 'q2', text: 'Search' }), el('input', { type: 'search', id: 'q2', placeholder: 'Search name, category, chain', value: state.q, 'aria-label': 'Search the board', oninput: function (e) { state.q = e.target.value; writeHash(); render(); } })),
          el('div', { class: 'field' }, el('label', { for: 'category2', text: 'Category' }), el('select', { id: 'category2', 'aria-label': 'Filter by category', value: state.category, onchange: function (e) { state.category = e.target.value; writeHash(); render(); } }, el('option', { value: 'all', text: 'All categories' }), Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort().map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); }))),
          el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' },
            el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; writeHash(); render(); } }),
            el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; writeHash(); render(); } })
          )),
          el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
        ),
        state.tab === 'pre-token' ? boardTable() : liveTable(),
        state.tab === 'pre-token' ? modelPanel() : null
      )
    ));
    app.appendChild(mainEl);
    if (!detail.isConnected) app.appendChild(detail);
    app.setAttribute('aria-busy', 'false');
    if (state.selected) openDetail(state.selected);
  }

  function handleKeydown(e) {
    if (e.key === 'Escape') {
      if (detail.open) { detail.close(); return; }
      var sidebar = document.getElementById('sidebar');
      if (sidebar && sidebar.hasAttribute('open')) { sidebar.removeAttribute('open'); return; }
    }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    var list = sortedRows(rows());
    if (list.length === 0) return;
    var idx = state.selected ? list.findIndex(function (r) { return r.slug === state.selected; }) : -1;
    if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      var next = list[Math.min(idx + 1, list.length - 1)];
      if (next) openDetail(next.slug);
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      var prev = list[Math.max(idx - 1, 0)];
      if (prev) openDetail(prev.slug);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (idx >= 0) openDetail(list[idx].slug);
    } else if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      if (idx >= 0) togglePin(list[idx].slug);
    } else if (e.key === 'c' || e.key === 'C') {
      e.preventDefault();
      if (idx >= 0) toggleCompare(list[idx].slug);
    } else if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      var sidebar = document.getElementById('sidebar');
      if (sidebar) sidebar.toggleAttribute('open');
    }
  }

  readHash();
  render();
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('hashchange', function () { readHash(); render(); });
})();