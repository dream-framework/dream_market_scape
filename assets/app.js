const BUNDLE_URL = 'data/derived/signal_cycle_bundle.json';
const POLL_MS = 10 * 60 * 1000;
let bundle = null;
let chart = null;
let activeTab = 'coupling';
let chartMaximized = false;
let lastStamp = '';
let betaPlay = { assumedBeta: 0.35, floorPenalty: 0.20 };

const $ = id => document.getElementById(id);
const num = v => Number.isFinite(Number(v)) ? Number(v) : null;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtNum = (v, d=2) => num(v) == null ? '—' : Number(v).toFixed(d);
const fmtPct = (v, d=2) => num(v) == null ? '—' : `${(Number(v)*100).toFixed(d)}%`;
const fmtSignedPct = (v, d=2) => num(v) == null ? '—' : `${Number(v) >= 0 ? '+' : ''}${(Number(v)*100).toFixed(d)}%`;
const fmtMetricPct = (v, d=2) => {
  const x = num(v);
  if (x == null) return '—';
  if (Math.abs(x) > 10) return 'outlier';
  return `${(x*100).toFixed(d)}%`;
};
const fmtHours = v => {
  const h = num(v);
  if (h == null) return '—';
  if (h >= 48) return `${(h/24).toFixed(1)}d`;
  if (h < 1) return `${(h*60).toFixed(0)}m`;
  return `${h.toFixed(h < 10 ? 1 : 0)}h`;
};
function clsDelta(v) { const x = num(v); return x == null ? '' : x > 0 ? 'good' : x < 0 ? 'bad' : ''; }
function clip(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function betaFloorShare(row) { return num(row.topic_beta_floor_share ?? row.beta_floor_share) ?? 0; }
function betaBasePressure(row) { return num(row.retained_pressure_score) ?? 0; }
function betaAdjustmentFactor(row) {
  const floor = betaFloorShare(row);
  const assumed = num(betaPlay.assumedBeta) ?? 0.35;
  const penalty = num(betaPlay.floorPenalty) ?? 0.20;
  const legacy = num((bundle?.summary || {}).legacy_beta_floor_watch ?? (bundle?.summary || {}).beta_floor_watch) ?? 0.35;
  const floorExcess = clip((floor - 0.75) / 0.25, 0, 1);
  const uncertaintyPenalty = 1 - penalty * floorExcess;
  let betaTilt = 1;
  if (assumed < legacy) betaTilt += (legacy - assumed) * floor * 1.15;
  if (assumed > legacy) betaTilt -= (assumed - legacy) * floor * 0.65;
  return clip(betaTilt * uncertaintyPenalty, 0.25, 1.75);
}
function betaAdjustedPressure(row) { return betaBasePressure(row) * betaAdjustmentFactor(row); }
function betaAdjustedCouplingScore(row) {
  const basePressure = betaBasePressure(row);
  const baseScore = num(row.coupling_score) ?? 0;
  if (!basePressure) return baseScore;
  return baseScore * (betaAdjustedPressure(row) / basePressure);
}
function adjustedCouplingRows() {
  return (bundle?.coupling_rows || []).map(r => ({...r, beta_adjusted_pressure: betaAdjustedPressure(r), beta_adjusted_coupling_score: betaAdjustedCouplingScore(r)}));
}
function pill(text, cls='ok') { return `<span class="pill ${cls}">${esc(text)}</span>`; }
function sourceLabel(v) { return v === 'live_scorecard' ? 'live prior scorecard' : v === 'backtest_model_comparison' ? 'backtest fallback' : 'none'; }
function horizonSort(rows){ return [...(rows||[])].sort((a,b)=>{ const ha=String(a.horizon||'').replace('h',''); const hb=String(b.horizon||'').replace('h',''); return (Number(ha)||999)-(Number(hb)||999); }); }

async function loadBundle(manual=false) {
  try {
    const res = await fetch(`${BUNDLE_URL}?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json || !json.generated_at) throw new Error('bundle missing generated_at');
    if (json.generated_at !== lastStamp || manual) {
      bundle = json;
      lastStamp = json.generated_at;
      render();
    }
    $('pollState').textContent = manual ? 'refreshed' : '10m';
  } catch (err) {
    $('notice').innerHTML = `No generated bundle loaded. Run the GitHub Action. Error: <code>${esc(err.message)}</code>`;
    $('pollState').textContent = 'waiting';
    if (!bundle) renderEmpty();
  }
}

function renderEmpty() {
  $('generatedAt').textContent = 'waiting';
  $('kpis').innerHTML = ['Cycle rows','Score rows','Backtest rows','Live rows','β audit','Coupling'].map(k => `<div class="kpi"><span>${k}</span><b>0</b><small>waiting for generated bundle</small></div>`).join('');
  $('signalRead').innerHTML = '<div class="empty">No generated artifacts loaded. This app never shows dummy signals.</div>';
  $('topicTable').innerHTML = '<div class="empty">No cycle JSON parsed.</div>';
  $('horizonTable').innerHTML = '<div class="empty">No scored market artifacts parsed.</div>';
  $('backtestTable').innerHTML = '<div class="empty">No model comparison parsed.</div>';
  $('couplingTable').innerHTML = '<div class="empty">No coupling rows emitted.</div>';
  $('liveTable').innerHTML = '<div class="empty">No live prediction state loaded.</div>';
  $('sourceHealth').innerHTML = '<div class="empty">Source health will appear after the workflow runs.</div>';
  if ($('pnlAuditTable')) $('pnlAuditTable').innerHTML = '<div class="empty">No matured PnL audit loaded.</div>';
  if ($('betaAdjustedTable')) $('betaAdjustedTable').innerHTML = '<div class="empty">No β-adjusted coupling rows.</div>';
  if ($('betaPlayRead')) $('betaPlayRead').innerHTML = 'No bundle loaded yet.';
  renderChart();
}

function render() {
  if (!bundle) return renderEmpty();
  const s = bundle.summary || {};
  $('generatedAt').textContent = bundle.generated_at || '—';
  $('mode').textContent = sourceLabel(s.score_source);
  $('notice').innerHTML = `${esc(bundle.source_policy || 'Strict source mode')}`;
  $('horizonSource').textContent = sourceLabel(s.score_source);
  const rawScoreRows = (bundle.source_health || []).find(r => r.kind === 'prediction_scorecard')?.raw_rows;
  $('kpis').innerHTML = `
    <div class="kpi"><span>Cycle rows</span><b>${s.cycle_rows ?? 0}</b><small>${s.topics ?? 0} normalized topics</small></div>
    <div class="kpi"><span>Score aggregates</span><b>${s.score_rows ?? 0}</b><small>${rawScoreRows ? `${rawScoreRows} raw scored rows` : sourceLabel(s.score_source)}</small></div>
    <div class="kpi"><span>Backtest rows</span><b>${s.backtest_rows ?? 0}</b><small>${s.backtest_horizons ?? 0} horizons</small></div>
    <div class="kpi"><span>Live state rows</span><b>${s.live_prediction_rows ?? 0}</b><small>searchable, display-only</small></div>
    <div class="kpi"><span>β audit</span><b>${fmtNum(s.beta_mode,2)}</b><small>${fmtPct(s.legacy_beta_floor_share ?? s.beta_floor_share,1)} at legacy floor ${fmtNum(s.legacy_beta_floor_watch ?? s.beta_floor_watch,2)}</small></div>
    <div class="kpi"><span>Coupling rows</span><b>${s.coupling_rows ?? 0}</b><small>${s.candidate_coupling_rows ?? 0} confirmed candidates · ${s.pnl_audit_rows ?? 0} PnL audits</small></div>`;
  renderRead(); renderBetaPlay(); renderTopics(); renderHorizons(); renderBacktest(); renderPnlAudit(); renderCoupling(); renderBetaAdjusted(); renderLive(); renderHealth(); renderChart();
}

function renderRead() {
  const s = bundle.summary || {};
  const horizons = bundle.market_horizons || [];
  const coupling = bundle.coupling_rows || [];
  const candidates = coupling.filter(r => r.status === 'candidate coupling');
  const mixed = coupling.filter(r => r.status === 'mixed coupling');
  const best = candidates[0] || mixed[0] || coupling[0];
  const h1 = horizons.find(h => h.horizon === 'h1');
  const primary = horizons.filter(h => h.horizon !== 'h1');
  const betaWarn = Number(s.beta_floor_share) >= .75;
  const dustWarn = Number(s.dust_nonzero_share) < .25;
  const rawScoreRows = (bundle.source_health || []).find(r => r.kind === 'prediction_scorecard')?.raw_rows;
  let html = '';
  html += `<div class="read-card"><b>Plain-English verdict</b><span><strong>${esc(s.verdict || 'No verdict emitted')}</strong>. This is an academic coupling surface. It asks whether a retained public-information cycle appears before or alongside a matured market-score horizon. It does not convert live prediction rows into performance, and it does not emit trade instructions.</span></div>`;
  html += `<div class="read-card"><b>Source status</b><span>${s.cycle_rows || 0} historical cycle rows and ${rawScoreRows || 0} raw scored market rows are loaded. The large market scorecard is compressed into ${s.score_rows || 0} model/horizon aggregates; a small aggregate count is expected because it usually means baseline_h1, s2_h1, baseline_h5, and s2_h5.</span></div>`;
  html += `<div class="read-card"><b>How to read the graph</b><span>Each tab answers one bounded question: cycle pressure, horizon lift, β audit, backtest, or coupling. Use <strong>Max graph</strong> when axis labels or long topic names need room; press Esc or Collapse graph to return.</span></div>`;
  if (h1) html += `<div class="read-card"><b>h1 is a dust diagnostic</b><span>h1 is shown to prove what not to trust. Current h1: Δ hit ${fmtSignedPct(h1.delta_hit)} · Δ PnL ${fmtSignedPct(h1.delta_pnl)} · rows ${h1.realized_rows ?? '—'}. It never drives advanced signals.</span></div>`;
  if (primary.length) {
    const bestH = [...primary].sort((a,b)=>((b.delta_pnl ?? -9)+(b.delta_hit ?? -9))-((a.delta_pnl ?? -9)+(a.delta_hit ?? -9)))[0];
    const liftIsMixed = Number(bestH.delta_hit) > 0 && Number(bestH.delta_pnl) <= 0;
    html += `<div class="read-card"><b>Primary horizon read</b><span>Best non-h1 loaded horizon is <strong>${esc(bestH.horizon)}</strong>: Δ hit ${fmtSignedPct(bestH.delta_hit)} · Δ PnL ${fmtSignedPct(bestH.delta_pnl)} · rows ${bestH.realized_rows ?? '—'}. ${liftIsMixed ? 'Hit rate improves but PnL does not, so the app keeps the coupling as mixed.' : 'A confirmed signal needs both hit and PnL to improve.'}</span></div>`;
  } else {
    html += `<div class="read-card"><b>Primary horizon read</b><span>No non-h1 scored market horizon is available yet. Coupling cannot be confirmed without matured h5/h10/h20 rows.</span></div>`;
  }
  if (best) html += `<div class="read-card"><b>Top coupling row</b><span>${esc(best.topic)} / ${esc(best.horizon)} · <strong>${esc(best.status)}</strong> · pressure ${fmtNum(best.retained_pressure_score,1)} · β ${fmtNum(best.topic_beta_mode,2)} · dust ${fmtNum(best.topic_dust_median,3)}. This ranks research alignment, not a trade instruction.</span></div>`;
  const pnlRows = bundle.pnl_audit || [];
  const bestPnl = pnlRows.find(r => r.horizon !== 'h1') || pnlRows[0];
  if (bestPnl) html += `<div class="read-card"><b>Postfactum PnL audit</b><span>The app checks matured predictions after the fact with a paper-PnL proxy. For ${esc(bestPnl.horizon)}: Δ hit ${fmtSignedPct(bestPnl.delta_hit)} · Δ PnL ${fmtSignedPct(bestPnl.delta_pnl)} · Δ cumulative proxy ${fmtSignedPct(bestPnl.delta_cumulative_pnl)}. This is still not executable portfolio PnL because it excludes slippage, spread, borrow, and sizing.</span></div>`;
  html += `<div class="read-card"><b>β playground</b><span>Use the sliders to ask: if the true news-cycle shape were lower or higher than the published floor, how would topic pressure and coupling rankings move? This is a client-side what-if weighting, not a refit and not proof of exact β.</span></div>`;
  html += `<div class="read-card"><b>Table guidance</b><span>Large tables are lazy-rendered. Search scans all loaded rows, not only the visible page, so ticker lookup is no longer limited to the first alphabetic page.</span></div>`;
  html += `<div class="read-card"><b>Beta audit</b><span class="${betaWarn ? 'warn':'good'}">${betaWarn ? `β is still legacy-floor locked at ${fmtNum(s.legacy_beta_floor_watch ?? s.beta_floor_watch,2)}. That means the retained-cycle signal can be used as a clock, but exact β is not trustworthy until the upstream cycle app refits with the expanded lower grid starting at ${fmtNum(s.expanded_beta_min,2)}.` : 'β is not dominated by the watched legacy floor.'}</span><span class="mini-line">This combined app reads published cycle artifacts; the included upstream patch is what lets future cycle artifacts test β below 0.35.</span></div>`;
  html += `<div class="read-card"><b>Dust audit</b><span class="${dustWarn ? 'warn':'good'}">${dustWarn ? 'Many parsed dust values are zero/missing. Treat dust-specific conclusions cautiously.' : 'Dust values are present enough to interpret topic pressure.'}</span></div>`;
  $('signalRead').innerHTML = html || '<div class="empty">No reads available.</div>';
}

const gridState = {};
const gridCache = {};
const gridDefaults = { pageSize: 25, pageSizes: [20,25,50,100,250] };

function table(headers, rows) {
  if (!rows.length) return '<div class="empty">No rows.</div>';
  return `<table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function stripHtml(v) {
  const div = document.createElement('div');
  div.innerHTML = String(v ?? '');
  return div.textContent || div.innerText || '';
}
function gridText(row, col) {
  if (col.searchText) return String(col.searchText(row) ?? '').toLowerCase();
  if (col.value) return String(col.value(row) ?? '').toLowerCase();
  return stripHtml(col.render(row)).toLowerCase();
}
function gridSortValue(row, col) {
  if (col.sortValue) return col.sortValue(row);
  if (col.value) return col.value(row);
  return stripHtml(col.render(row));
}
function ensureGridState(gridId, opts={}) {
  if (!gridState[gridId]) gridState[gridId] = { search:'', page:1, pageSize: opts.pageSize || gridDefaults.pageSize, sortKey: opts.defaultSort || '', sortDir: opts.defaultDir || 'asc' };
  return gridState[gridId];
}
function renderDataGrid(containerId, gridId, rows, columns, opts={}) {
  gridCache[gridId] = { containerId, rows: rows || [], columns, opts };
  renderDataGridCached(gridId);
}
function renderDataGridCached(gridId) {
  const cached = gridCache[gridId];
  if (!cached) return;
  const { containerId, rows, columns, opts } = cached;
  const st = ensureGridState(gridId, opts);
  const pageSizes = opts.pageSizes || gridDefaults.pageSizes;
  const q = String(st.search || '').trim().toLowerCase();
  let filtered = q ? rows.filter(row => columns.some(col => gridText(row, col).includes(q))) : [...rows];
  if (st.sortKey) {
    const col = columns.find(c => c.key === st.sortKey);
    if (col) {
      filtered.sort((a,b) => {
        let va = gridSortValue(a, col), vb = gridSortValue(b, col);
        const na = Number(va), nb = Number(vb);
        if (Number.isFinite(na) && Number.isFinite(nb)) return st.sortDir === 'asc' ? na - nb : nb - na;
        va = String(va ?? '').toLowerCase(); vb = String(vb ?? '').toLowerCase();
        return st.sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
      });
    }
  }
  const total = filtered.length;
  const pageSize = Number(st.pageSize) || 25;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  st.page = Math.min(Math.max(1, Number(st.page)||1), pages);
  const start = (st.page - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);
  const showingStart = total ? start + 1 : 0;
  const showingEnd = Math.min(start + pageSize, total);
  const note = opts.note ? `<div class="grid-note">${opts.note}</div>` : '';
  const tableHtml = pageRows.length ? `<table><thead><tr>${columns.map(c=>`<th class="${c.cls || ''}" onclick="gridSort('${gridId}','${c.key}')">${esc(c.label)}${st.sortKey===c.key ? (st.sortDir==='asc'?' ▲':' ▼') : ''}</th>`).join('')}</tr></thead><tbody>${pageRows.map(row=>`<tr>${columns.map(c=>`<td class="${c.cls || ''}">${c.render(row)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<div class="empty">No matching rows.</div>';
  $(containerId).innerHTML = `
    <div class="data-grid">
      ${note}
      <div class="grid-tools">
        <input class="grid-search" type="search" placeholder="Search loaded rows..." value="${esc(st.search)}" oninput="gridSearch('${gridId}', this.value)" />
        <select class="grid-size" onchange="gridPageSize('${gridId}', this.value)">${pageSizes.map(sz=>`<option value="${sz}" ${Number(st.pageSize)===sz?'selected':''}>${sz}/page</option>`).join('')}</select>
        <span class="grid-count">showing ${showingStart}-${showingEnd} of ${total} filtered · ${rows.length} loaded</span>
      </div>
      <div class="grid-table">${tableHtml}</div>
      <div class="grid-pager">
        <button onclick="gridPage('${gridId}', 1)" ${st.page<=1?'disabled':''}>first</button>
        <button onclick="gridPage('${gridId}', ${st.page-1})" ${st.page<=1?'disabled':''}>prev</button>
        <span>page ${st.page} / ${pages}</span>
        <button onclick="gridPage('${gridId}', ${st.page+1})" ${st.page>=pages?'disabled':''}>next</button>
        <button onclick="gridPage('${gridId}', ${pages})" ${st.page>=pages?'disabled':''}>last</button>
      </div>
    </div>`;
}
function gridSearch(gridId, value) { const st = ensureGridState(gridId); st.search = value; st.page = 1; renderDataGridCached(gridId); }
function gridPageSize(gridId, value) { const st = ensureGridState(gridId); st.pageSize = Number(value) || 25; st.page = 1; renderDataGridCached(gridId); }
function gridPage(gridId, page) { const st = ensureGridState(gridId); st.page = Number(page) || 1; renderDataGridCached(gridId); }
function gridSort(gridId, key) { const st = ensureGridState(gridId); if (st.sortKey === key) st.sortDir = st.sortDir === 'asc' ? 'desc' : 'asc'; else { st.sortKey = key; st.sortDir = 'asc'; } st.page = 1; renderDataGridCached(gridId); }
window.gridSearch = gridSearch; window.gridPageSize = gridPageSize; window.gridPage = gridPage; window.gridSort = gridSort;


function renderBetaPlay() {
  const read = $('betaPlayRead');
  if (!read) return;
  const rows = bundle?.topic_summaries || [];
  const legacy = num((bundle?.summary || {}).legacy_beta_floor_watch ?? (bundle?.summary || {}).beta_floor_watch) ?? 0.35;
  const floorShare = num((bundle?.summary || {}).legacy_beta_floor_share ?? (bundle?.summary || {}).beta_floor_share);
  const strongest = rows.length ? [...rows].sort((a,b)=>betaAdjustedPressure(b)-betaAdjustedPressure(a))[0] : null;
  const betaEl = $('betaAssumedValue'); if (betaEl) betaEl.textContent = fmtNum(betaPlay.assumedBeta,2);
  const penEl = $('betaPenaltyValue'); if (penEl) penEl.textContent = fmtPct(betaPlay.floorPenalty,0);
  const direction = betaPlay.assumedBeta < legacy ? 'lower than the published floor; slow-tail topics get a cautious what-if lift' : betaPlay.assumedBeta > legacy ? 'higher than the published floor; floor-locked topics are discounted' : 'equal to the published floor; only uncertainty penalty applies';
  read.innerHTML = `<strong>Assumed β ${fmtNum(betaPlay.assumedBeta,2)}</strong> is ${direction}. Published floor share is ${fmtPct(floorShare,1)}. ${strongest ? `Top β-adjusted clock: <strong>${esc(strongest.topic)}</strong> at ${fmtNum(betaAdjustedPressure(strongest),1)} adjusted pressure.` : 'No topic rows loaded.'}`;
}

function renderPnlAudit() {
  const data = bundle.pnl_audit || [];
  renderDataGrid('pnlAuditTable', 'pnlAuditGrid', data, [
    {key:'horizon', label:'h', render:r=>esc(r.horizon), value:r=>r.horizon},
    {key:'realized_rows', label:'rows', cls:'num', render:r=>r.realized_rows ?? '—', value:r=>r.realized_rows},
    {key:'delta_hit', label:'Δ hit', cls:'num', render:r=>`<span class="${clsDelta(r.delta_hit)}">${fmtSignedPct(r.delta_hit)}</span>`, value:r=>r.delta_hit},
    {key:'delta_pnl', label:'Δ PnL', cls:'num', render:r=>`<span class="${clsDelta(r.delta_pnl)}">${fmtSignedPct(r.delta_pnl)}</span>`, value:r=>r.delta_pnl},
    {key:'baseline_avg_win', label:'base avg win', cls:'num', render:r=>fmtPct(r.baseline_avg_win), value:r=>r.baseline_avg_win},
    {key:'s2_avg_win', label:'s2 avg win', cls:'num', render:r=>fmtPct(r.s2_avg_win), value:r=>r.s2_avg_win},
    {key:'baseline_avg_loss', label:'base avg loss', cls:'num', render:r=>fmtPct(r.baseline_avg_loss), value:r=>r.baseline_avg_loss},
    {key:'s2_avg_loss', label:'s2 avg loss', cls:'num', render:r=>fmtPct(r.s2_avg_loss), value:r=>r.s2_avg_loss},
    {key:'baseline_win_loss_ratio', label:'base W/L', cls:'num', render:r=>fmtNum(r.baseline_win_loss_ratio,2), value:r=>r.baseline_win_loss_ratio},
    {key:'s2_win_loss_ratio', label:'s2 W/L', cls:'num', render:r=>fmtNum(r.s2_win_loss_ratio,2), value:r=>r.s2_win_loss_ratio},
    {key:'delta_cumulative_pnl', label:'Δ cum proxy', cls:'num', render:r=>`<span class="${clsDelta(r.delta_cumulative_pnl)}">${fmtSignedPct(r.delta_cumulative_pnl)}</span>`, value:r=>r.delta_cumulative_pnl},
    {key:'verdict', label:'verdict', render:r=>pill(r.verdict || '—', /positive/.test(r.verdict||'') ? 'ok' : /without/.test(r.verdict||'') ? 'warn' : 'bad'), value:r=>r.verdict},
  ], { pageSize: 25, note: 'Postfactum paper-PnL proxy from matured predictions. It checks payoff symmetry after the prediction horizon closes; it is not a real portfolio simulation.' });
}

function renderBetaAdjusted() {
  const data = adjustedCouplingRows().filter(r => r.status !== 'dust diagnostic').sort((a,b)=>(b.beta_adjusted_coupling_score??-999)-(a.beta_adjusted_coupling_score??-999));
  renderDataGrid('betaAdjustedTable', 'betaAdjustedGrid', data, [
    {key:'topic', label:'topic', render:r=>esc(r.topic), value:r=>r.topic},
    {key:'horizon', label:'h', render:r=>esc(r.horizon), value:r=>r.horizon},
    {key:'retained_pressure_score', label:'published pressure', cls:'num', render:r=>fmtNum(r.retained_pressure_score,1), value:r=>r.retained_pressure_score},
    {key:'beta_adjusted_pressure', label:'β-adjusted pressure', cls:'num', render:r=>fmtNum(r.beta_adjusted_pressure,1), value:r=>r.beta_adjusted_pressure},
    {key:'topic_beta_floor_share', label:'β floor', cls:'num', render:r=>fmtPct(r.topic_beta_floor_share,0), value:r=>r.topic_beta_floor_share},
    {key:'delta_hit', label:'Δ hit', cls:'num', render:r=>`<span class="${clsDelta(r.delta_hit)}">${fmtSignedPct(r.delta_hit)}</span>`, value:r=>r.delta_hit},
    {key:'delta_pnl', label:'Δ PnL', cls:'num', render:r=>`<span class="${clsDelta(r.delta_pnl)}">${fmtSignedPct(r.delta_pnl)}</span>`, value:r=>r.delta_pnl},
    {key:'beta_adjusted_coupling_score', label:'β-adjusted score', cls:'num', render:r=>fmtNum(r.beta_adjusted_coupling_score,2), value:r=>r.beta_adjusted_coupling_score},
    {key:'status', label:'status', render:r=>pill(r.status || '—', r.status === 'candidate coupling' ? 'ok' : r.status === 'mixed coupling' ? 'warn' : 'bad'), value:r=>r.status},
  ], { pageSize: 25, defaultSort:'beta_adjusted_coupling_score', defaultDir:'desc', note: 'What-if ranking. Sliders only reweight published rows in the browser; they do not refit the upstream cycle model.' });
}

function renderTopics() {
  const data = bundle.topic_summaries || [];
  renderDataGrid('topicTable', 'topicsGrid', data, [
    {key:'topic', label:'topic', render:r=>esc(r.topic), value:r=>r.topic},
    {key:'cycle_rows', label:'rows', cls:'num', render:r=>r.cycle_rows ?? '—', value:r=>r.cycle_rows},
    {key:'retained_pressure_score', label:'pressure', cls:'num', render:r=>fmtNum(r.retained_pressure_score,1), value:r=>r.retained_pressure_score},
    {key:'lambda_median_hours', label:'λq', cls:'num', render:r=>fmtHours(r.lambda_median_hours), value:r=>r.lambda_median_hours},
    {key:'beta_mode', label:'β mode', cls:'num', render:r=>fmtNum(r.beta_mode,2), value:r=>r.beta_mode},
    {key:'beta_floor_share', label:'β floor', cls:'num', render:r=>fmtPct(r.beta_floor_share,0), value:r=>r.beta_floor_share},
    {key:'dust_median', label:'dust', cls:'num', render:r=>fmtNum(r.dust_median,3), value:r=>r.dust_median},
    {key:'dust_audit', label:'dust audit', render:r=>pill(r.dust_audit || '—', r.dust_audit === 'ok' ? 'ok' : 'warn'), value:r=>r.dust_audit},
    {key:'delta_aic_median', label:'ΔAIC', cls:'num', render:r=>fmtNum(r.delta_aic_median,2), value:r=>r.delta_aic_median},
    {key:'beta_verdict', label:'β audit', render:r=>pill(r.beta_verdict || '—', r.beta_verdict === 'floor-locked' ? 'warn' : 'ok'), value:r=>r.beta_verdict},
  ], { pageSize: 25, note: 'Cycle summaries are loaded from historical cycle JSON, normalized by topic. Search/filter does not change calculations.' });
}

function horizonRows(rows) {
  return rows.map(r => `<tr>
    <td>${esc(r.horizon)}</td><td>${esc(r.score_source || '')}</td><td>${esc(r.best_model || '—')}</td><td class="num">${r.realized_rows ?? '—'}</td>
    <td class="num">${fmtPct(r.baseline_hit)}</td><td class="num">${fmtPct(r.s2_hit)}</td><td class="num ${clsDelta(r.delta_hit)}">${fmtSignedPct(r.delta_hit)}</td>
    <td class="num">${fmtPct(r.baseline_pnl)}</td><td class="num">${fmtPct(r.s2_pnl)}</td><td class="num ${clsDelta(r.delta_pnl)}">${fmtSignedPct(r.delta_pnl)}</td>
    <td class="num">${fmtMetricPct(r.best_mae)}</td>
  </tr>`);
}
function renderHorizons() {
  const rows = bundle.market_horizons || [];
  const fallback = (!rows.length && (bundle.backtest_horizons || []).length) ? bundle.backtest_horizons : [];
  const data = rows.length ? rows : fallback;
  const note = rows.length
    ? 'Live prior scorecard aggregates only. h1 is displayed as a dust diagnostic; non-h1 rows drive research coupling.'
    : fallback.length
      ? 'No live scored horizon artifact recognized. Showing real backtest/model-comparison rows only.'
      : 'No scored horizon rows recognized. Source Health will show whether files loaded but schema was not recognized.';
  renderDataGrid('horizonTable', 'horizonGrid', data, [
    {key:'horizon', label:'h', render:r=>esc(r.horizon), value:r=>r.horizon},
    {key:'score_source', label:'source', render:r=>esc(r.score_source || ''), value:r=>r.score_source},
    {key:'best_model', label:'best', render:r=>esc(r.best_model || '—'), value:r=>r.best_model},
    {key:'realized_rows', label:'rows', cls:'num', render:r=>r.realized_rows ?? '—', value:r=>r.realized_rows},
    {key:'baseline_hit', label:'base hit', cls:'num', render:r=>fmtPct(r.baseline_hit), value:r=>r.baseline_hit},
    {key:'s2_hit', label:'s2 hit', cls:'num', render:r=>fmtPct(r.s2_hit), value:r=>r.s2_hit},
    {key:'delta_hit', label:'Δ hit', cls:'num', render:r=>`<span class="${clsDelta(r.delta_hit)}">${fmtSignedPct(r.delta_hit)}</span>`, value:r=>r.delta_hit},
    {key:'baseline_pnl', label:'base PnL', cls:'num', render:r=>fmtPct(r.baseline_pnl), value:r=>r.baseline_pnl},
    {key:'s2_pnl', label:'s2 PnL', cls:'num', render:r=>fmtPct(r.s2_pnl), value:r=>r.s2_pnl},
    {key:'delta_pnl', label:'Δ PnL', cls:'num', render:r=>`<span class="${clsDelta(r.delta_pnl)}">${fmtSignedPct(r.delta_pnl)}</span>`, value:r=>r.delta_pnl},
    {key:'best_mae', label:'MAE', cls:'num', render:r=>fmtMetricPct(r.best_mae), value:r=>r.best_mae},
  ], { pageSize: 25, note });
}
function renderBacktest() {
  const data = bundle.backtest_horizons || [];
  renderDataGrid('backtestTable', 'backtestGrid', data, [
    {key:'horizon', label:'h', render:r=>esc(r.horizon), value:r=>r.horizon},
    {key:'score_source', label:'source', render:r=>esc(r.score_source || ''), value:r=>r.score_source},
    {key:'best_model', label:'best', render:r=>esc(r.best_model || '—'), value:r=>r.best_model},
    {key:'realized_rows', label:'rows', cls:'num', render:r=>r.realized_rows ?? '—', value:r=>r.realized_rows},
    {key:'baseline_hit', label:'base hit', cls:'num', render:r=>fmtPct(r.baseline_hit), value:r=>r.baseline_hit},
    {key:'s2_hit', label:'s2 hit', cls:'num', render:r=>fmtPct(r.s2_hit), value:r=>r.s2_hit},
    {key:'delta_hit', label:'Δ hit', cls:'num', render:r=>`<span class="${clsDelta(r.delta_hit)}">${fmtSignedPct(r.delta_hit)}</span>`, value:r=>r.delta_hit},
    {key:'baseline_pnl', label:'base PnL', cls:'num', render:r=>fmtPct(r.baseline_pnl), value:r=>r.baseline_pnl},
    {key:'s2_pnl', label:'s2 PnL', cls:'num', render:r=>fmtPct(r.s2_pnl), value:r=>r.s2_pnl},
    {key:'delta_pnl', label:'Δ PnL', cls:'num', render:r=>`<span class="${clsDelta(r.delta_pnl)}">${fmtSignedPct(r.delta_pnl)}</span>`, value:r=>r.delta_pnl},
    {key:'best_mae', label:'MAE', cls:'num', render:r=>fmtMetricPct(r.best_mae), value:r=>r.best_mae},
  ], { pageSize: 25, note: 'Backtest reference is shown only when model_comparison.json yields recognized aggregate rows.' });
}

function renderCoupling() {
  const data = bundle.coupling_rows || [];
  renderDataGrid('couplingTable', 'couplingGrid', data, [
    {key:'topic', label:'topic', render:r=>esc(r.topic), value:r=>r.topic},
    {key:'horizon', label:'h', render:r=>esc(r.horizon), value:r=>r.horizon},
    {key:'retained_pressure_score', label:'pressure', cls:'num', render:r=>fmtNum(r.retained_pressure_score,1), value:r=>r.retained_pressure_score},
    {key:'topic_lambda_hours', label:'λq', cls:'num', render:r=>fmtHours(r.topic_lambda_hours), value:r=>r.topic_lambda_hours},
    {key:'topic_beta_mode', label:'β', cls:'num', render:r=>fmtNum(r.topic_beta_mode,2), value:r=>r.topic_beta_mode},
    {key:'topic_beta_floor_share', label:'β floor', cls:'num', render:r=>fmtPct(r.topic_beta_floor_share,0), value:r=>r.topic_beta_floor_share},
    {key:'topic_dust_median', label:'dust', cls:'num', render:r=>fmtNum(r.topic_dust_median,3), value:r=>r.topic_dust_median},
    {key:'topic_dust_audit', label:'dust audit', render:r=>pill(r.topic_dust_audit || '—', r.topic_dust_audit === 'ok' ? 'ok' : 'warn'), value:r=>r.topic_dust_audit},
    {key:'topic_delta_aic_median', label:'ΔAIC', cls:'num', render:r=>fmtNum(r.topic_delta_aic_median,2), value:r=>r.topic_delta_aic_median},
    {key:'delta_hit', label:'Δ hit', cls:'num', render:r=>`<span class="${clsDelta(r.delta_hit)}">${fmtSignedPct(r.delta_hit)}</span>`, value:r=>r.delta_hit},
    {key:'delta_pnl', label:'Δ PnL', cls:'num', render:r=>`<span class="${clsDelta(r.delta_pnl)}">${fmtSignedPct(r.delta_pnl)}</span>`, value:r=>r.delta_pnl},
    {key:'coupling_score', label:'score', cls:'num', render:r=>`<span class="${clsDelta(r.coupling_score)}">${fmtNum(r.coupling_score,2)}</span>`, value:r=>r.coupling_score},
    {key:'status', label:'status', render:r=>pill(r.status, r.status === 'candidate coupling' ? 'ok' : r.status === 'mixed coupling' ? 'warn' : r.status === 'dust diagnostic' ? 'warn' : 'bad'), value:r=>r.status},
  ], { pageSize: 25, defaultSort:'coupling_score', defaultDir:'desc', note: 'Coupling rows are topic × scored horizon. They are research reads only unless both hit and PnL gates confirm lift.' });
}

function renderLive() {
  const data = bundle.live_predictions || [];
  renderDataGrid('liveTable', 'liveGrid', data, [
    {key:'ticker', label:'ticker', render:r=>`<strong>${esc(r.ticker)}</strong>`, value:r=>r.ticker},
    {key:'horizon', label:'h', render:r=>esc(r.horizon), value:r=>r.horizon},
    {key:'prediction', label:'signal', render:r=>esc(r.prediction), value:r=>r.prediction},
    {key:'expected_return', label:'pred ret', cls:'num', render:r=>`<span class="${clsDelta(r.expected_return)}">${fmtSignedPct(r.expected_return)}</span>`, value:r=>r.expected_return},
    {key:'probability', label:'confidence', cls:'num', render:r=>fmtPct(r.probability,1), value:r=>r.probability},
    {key:'asof_date', label:'asof', render:r=>esc(r.asof_date || ''), value:r=>r.asof_date},
    {key:'asof_close', label:'close', cls:'num', render:r=>fmtNum(r.asof_close,3), value:r=>r.asof_close},
  ], { pageSize: 50, pageSizes:[25,50,100,250,500], defaultSort:'ticker', defaultDir:'asc', note: 'Search covers every loaded live prediction row, not just the first tickers. This table is display-only and never used to compute hit/PnL.' });
}

function renderHealth() {
  const data = bundle.source_health || [];
  renderDataGrid('sourceHealth', 'healthGrid', data, [
    {key:'group', label:'group', render:r=>esc(r.group), value:r=>r.group},
    {key:'kind', label:'kind', render:r=>esc(r.kind), value:r=>r.kind},
    {key:'ok', label:'status', render:r=>r.ok ? pill('loaded','ok') : pill('failed','bad'), value:r=>r.ok ? 1 : 0},
    {key:'schema_mode', label:'schema', render:r=>esc(r.schema_mode || ''), value:r=>r.schema_mode},
    {key:'rows', label:'parsed', cls:'num', render:r=>r.rows ?? 0, value:r=>r.rows},
    {key:'raw_rows', label:'raw', cls:'num', render:r=>r.raw_rows ?? '', value:r=>r.raw_rows},
    {key:'note', label:'note', render:r=>esc(r.warning || r.error || ''), value:r=>r.warning || r.error || ''},
    {key:'url', label:'url', render:r=>`<span class="mono">${esc(r.url)}</span>`, value:r=>r.url},
  ], { pageSize: 25, note: 'Source Health separates “loaded” from “recognized”. A loaded file can still be unusable if its schema changed.' });
}

function axisColor(){return getComputedStyle(document.body).getPropertyValue('--muted').trim() || '#8ea4ad'}
function textColor(){return getComputedStyle(document.body).getPropertyValue('--text').trim() || '#e8f1f4'}
function gridLineColor(){return document.body.classList.contains('light') ? 'rgba(11,31,39,.12)' : 'rgba(128,128,128,.18)'}
function initChart() { if (!chart) chart = echarts.init($('mainChart')); }
function chartLimit(base, maxed) { return chartMaximized ? maxed : base; }
function chartGrid(left=110, top=62, bottom=76, right=34) { return { left, right, top, bottom, containLabel:true }; }
function axisValue(name, formatter) {
  return { type:'value', name, nameLocation:'middle', nameGap:48, nameTextStyle:{color:axisColor(),fontSize:11,fontWeight:600}, axisLabel:{formatter:formatter || undefined,color:axisColor(),hideOverlap:true}, axisLine:{lineStyle:{color:axisColor()}}, splitLine:{lineStyle:{color:gridLineColor()}} };
}
function axisCategory(name, data, rotate=0) {
  return { type:'category', name, nameLocation:'middle', nameGap:42, nameTextStyle:{color:axisColor(),fontSize:11,fontWeight:600}, data, axisLabel:{color:axisColor(),hideOverlap:true,rotate}, axisLine:{lineStyle:{color:axisColor()}} };
}
function chartTitle(text, subtext='') {
  return { text, subtext, left:10, top:6, textStyle:{color:textColor(),fontSize:12,fontWeight:700}, subtextStyle:{color:axisColor(),fontSize:10} };
}
function setChartNarrative(cards) {
  const el = $('chartNarrative');
  if (!el) return;
  el.innerHTML = cards.map(c => `<div class="chart-note"><b>${esc(c.title)}</b><span>${c.body}</span></div>`).join('');
}
function renderChart() {
  initChart();
  if (!bundle) {
    setChartNarrative([{title:'Waiting', body:'Run the workflow to generate the strict artifact bundle. The chart will not use dummy data.'}]);
    chart.setOption({ title:{ text:'Waiting for generated bundle', left:'center', top:'middle', textStyle:{ color:'#8ea4ad', fontSize:13 } } }, true);
    return;
  }
  if (activeTab === 'cycle') return renderCycleChart();
  if (activeTab === 'horizon') return renderHorizonChart();
  if (activeTab === 'pnl') return renderPnlChart();
  if (activeTab === 'beta') return renderBetaChart();
  if (activeTab === 'backtest') return renderBacktestChart();
  renderCouplingChart();
}
function emptyChart(text, narrative='No source rows were available for this view.') {
  setChartNarrative([{title:'Empty view', body:esc(narrative)}, {title:'Strict mode', body:'The app leaves charts empty instead of inventing placeholder values.'}]);
  chart.setOption({ title:{ text, left:'center', top:'middle', textStyle:{ color:axisColor(), fontSize:13 } }, xAxis:[], yAxis:[], series:[] }, true);
}
function renderCycleChart(){
  const rows=(bundle.topic_summaries||[]).slice(0,chartLimit(16,40)).reverse();
  if (!rows.length) return emptyChart('No cycle rows parsed', 'No usable cycle rows were parsed from cycles/history/news_s2 JSON.');
  setChartNarrative([
    {title:'What this shows', body:'Retained pressure by topic from historical cycle JSON. Higher bars mean the topic has stronger retained news-cycle structure.'},
    {title:'What it does not show', body:'This chart is not market performance. It is the upstream public-information clock.'},
    {title:'Use it with', body:'Compare this with the Horizon and Coupling tabs to see whether strong cycle pressure lines up with matured h5/h10 market lift.'}
  ]);
  chart.setOption({backgroundColor:'transparent',title:chartTitle('Retained cycle pressure by topic','x-axis: retained pressure score'),grid:chartGrid(138,64,82,38),tooltip:{trigger:'axis',axisPointer:{type:'shadow'}},xAxis:axisValue('retained pressure score'),yAxis:{type:'category',name:'topic',nameLocation:'middle',nameGap:92,nameTextStyle:{color:axisColor(),fontSize:11,fontWeight:600},data:rows.map(r=>r.topic),axisLabel:{color:axisColor(),hideOverlap:false},axisLine:{lineStyle:{color:axisColor()}}},series:[{name:'β-adjusted pressure',type:'bar',data:rows.map(r=>betaAdjustedPressure(r)),itemStyle:{color:'#6fb7ff'}},{name:'published pressure',type:'bar',data:rows.map(r=>r.retained_pressure_score),itemStyle:{color:'#b197fc'}}]},true);
}
function renderHorizonChart(){
  const scored = horizonSort(bundle.market_horizons || []);
  const backtest = horizonSort(bundle.backtest_horizons || []);
  const liveCounts = horizonSort(bundle.live_horizon_counts || []);
  const rows = scored.length ? scored : backtest;
  if (rows.length) {
    const title = scored.length ? 'Scored horizon ladder' : 'Backtest horizon reference — no live scorecard parsed';
    setChartNarrative([
      {title:'What this shows', body:'S2 minus baseline by scored horizon. Positive Δ hit means S2 guessed direction better after the prediction matured.'},
      {title:'Conservative rule', body:'A useful coupling needs more than hit-rate lift. Δ PnL should also be positive, otherwise the read stays mixed.'},
      {title:'h1 policy', body:'h1 is diagnostic/dust only. The research horizon starts at h5 and should expand to h10/h20 when scored artifacts exist.'}
    ]);
    chart.setOption({backgroundColor:'transparent',title:chartTitle(title,'x-axis: horizon · y-axis: S2 minus baseline'),legend:{top:34,textStyle:{color:textColor()}},grid:chartGrid(68,76,86,34),tooltip:{trigger:'axis',valueFormatter:v=>fmtSignedPct(v)},xAxis:axisCategory('scored horizon',rows.map(r=>r.horizon)),yAxis:axisValue('S2 - baseline',v=>`${(v*100).toFixed(1)}%`),series:[{name:'Δ hit',type:'bar',data:rows.map(r=>r.delta_hit),itemStyle:{color:'#66e3a1'}},{name:'Δ PnL',type:'bar',data:rows.map(r=>r.delta_pnl),itemStyle:{color:'#ffd166'}}]},true);
    return;
  }
  if (liveCounts.length) {
    setChartNarrative([
      {title:'Live rows only', body:'Live predictions show current state and coverage. They are not scored until future returns become observable.'},
      {title:'No hit/PnL math', body:'The app refuses to compute performance from live rows.'},
      {title:'Next step', body:'Wait for prediction_scorecard.csv to mature and publish h5/h10/h20 score rows.'}
    ]);
    chart.setOption({backgroundColor:'transparent',title:chartTitle('Live prediction horizon coverage — not scored','x-axis: live horizon · y-axis: row count'),grid:chartGrid(70,70,84,34),tooltip:{trigger:'axis'},xAxis:axisCategory('live prediction horizon',liveCounts.map(r=>r.horizon)),yAxis:axisValue('live rows'),series:[{name:'live rows',type:'bar',data:liveCounts.map(r=>r.rows),itemStyle:{color:'#6fb7ff'}}]},true);
    return;
  }
  emptyChart('No scored horizons, backtest horizons, or live horizon counts parsed', 'Source Health will identify whether the artifact was missing or its schema changed.');
}

function renderPnlChart(){
  const rows = horizonSort(bundle.pnl_audit || []);
  if (!rows.length) return emptyChart('No postfactum PnL audit parsed', 'The scorecard did not expose enough matured PnL fields for avg win/loss or cumulative proxy audit.');
  setChartNarrative([
    {title:'What this shows', body:'Paper-PnL proxy after predictions matured. It checks whether S2 direction improvements actually survive as payoff.'},
    {title:'Not portfolio PnL', body:'This excludes transaction costs, sizing, slippage, borrow, liquidity, and overlapping exposure.'},
    {title:'Conservative rule', body:'A real edge needs positive Δ hit and positive Δ PnL; hit-only lift is academically interesting but not economically confirmed.'}
  ]);
  chart.setOption({backgroundColor:'transparent',title:chartTitle('Postfactum PnL audit by horizon','x-axis: horizon · y-axis: S2 minus baseline'),legend:{top:34,textStyle:{color:textColor()}},grid:chartGrid(70,78,86,34),tooltip:{trigger:'axis',valueFormatter:v=>fmtSignedPct(v)},xAxis:axisCategory('matured horizon',rows.map(r=>r.horizon)),yAxis:axisValue('S2 - baseline',v=>`${(v*100).toFixed(1)}%`),series:[{name:'Δ PnL',type:'bar',data:rows.map(r=>r.delta_pnl),itemStyle:{color:'#ffd166'}},{name:'Δ hit',type:'bar',data:rows.map(r=>r.delta_hit),itemStyle:{color:'#66e3a1'}},{name:'Δ cumulative proxy',type:'line',smooth:true,data:rows.map(r=>r.delta_cumulative_pnl),itemStyle:{color:'#b197fc'}}]},true);
}

function renderBacktestChart(){
  const rows=bundle.backtest_horizons||[];
  if (!rows.length) return emptyChart('No backtest comparison parsed', 'model_comparison.json loaded zero recognized aggregate rows. Live scorecard can still work without this panel.');
  setChartNarrative([
    {title:'What this shows', body:'Historical model-comparison reference only. It is not the live prior scorecard.'},
    {title:'Why it matters', body:'Backtest lift can guide research, but live matured rows are the source of truth for current coupling.'},
    {title:'Interpretation', body:'Look for the same horizon pattern repeating in both backtest and live scorecard.'}
  ]);
  chart.setOption({backgroundColor:'transparent',title:chartTitle('Backtest reference by horizon','x-axis: horizon · y-axis: backtest S2 minus baseline'),legend:{top:34,textStyle:{color:textColor()}},grid:chartGrid(68,76,86,34),tooltip:{trigger:'axis',valueFormatter:v=>fmtSignedPct(v)},xAxis:axisCategory('backtest horizon',rows.map(r=>r.horizon)),yAxis:axisValue('backtest delta',v=>`${(v*100).toFixed(1)}%`),series:[{name:'Δ hit',type:'bar',data:rows.map(r=>r.delta_hit),itemStyle:{color:'#66e3a1'}},{name:'Δ PnL',type:'bar',data:rows.map(r=>r.delta_pnl),itemStyle:{color:'#ffd166'}}]},true);
}
function renderBetaChart(){
  const rows=(bundle.topic_summaries||[]).slice(0,chartLimit(20,44)).reverse();
  if (!rows.length) return emptyChart('No beta diagnostics parsed', 'No topic summaries were available for beta audit.');
  setChartNarrative([
    {title:'Plain-English beta', body:'β floor share means how often a topic selected the lowest allowed curve-shape value.'},
    {title:'Why this matters', body:'High floor share says the cycle wants a very shallow/slow-tailed shape, but exact β is not yet trustworthy.'},
    {title:'Research action', body:'Use cycle pressure as a clock, but only trust exact β after the upstream cycle app publishes an expanded lower-grid refit.'}
  ]);
  chart.setOption({backgroundColor:'transparent',title:chartTitle('β floor share by topic','x-axis: share of fits at watched beta floor'),legend:{top:34,textStyle:{color:textColor()}},grid:chartGrid(138,70,84,40),tooltip:{trigger:'axis',valueFormatter:v=>`${(v*100).toFixed(1)}%`},xAxis:axisValue('β floor share',v=>`${(v*100).toFixed(0)}%`),yAxis:{type:'category',name:'topic',nameLocation:'middle',nameGap:92,nameTextStyle:{color:axisColor(),fontSize:11,fontWeight:600},data:rows.map(r=>r.topic),axisLabel:{color:axisColor(),hideOverlap:false},axisLine:{lineStyle:{color:axisColor()}}},series:[{name:'β floor share',type:'bar',data:rows.map(r=>r.beta_floor_share),itemStyle:{color:'#b197fc'}}]},true);
}
function renderCouplingChart(){
  const rows=adjustedCouplingRows().filter(r=>r.status !== 'dust diagnostic').sort((a,b)=>(b.beta_adjusted_coupling_score??-999)-(a.beta_adjusted_coupling_score??-999)).slice(0,chartLimit(28,60)).reverse();
  if (rows.length) {
    setChartNarrative([
      {title:'What this shows', body:'Research coupling score: retained topic pressure crossed with matured non-h1 S2 lift.'},
      {title:'Candidate rule', body:'Confirmed coupling needs positive hit lift and positive PnL lift. Hit-only improvement remains mixed.'},
      {title:'No trade instruction', body:'Rows rank structure alignment. They do not authorize execution or position sizing.'}
    ]);
    chart.setOption({backgroundColor:'transparent',title:chartTitle('β-adjusted coupling score from cycle pressure × scored horizon lift','x-axis: β-adjusted research coupling score · y-axis: topic/horizon'),grid:chartGrid(210,70,86,44),tooltip:{trigger:'axis'},xAxis:axisValue('research coupling score'),yAxis:{type:'category',name:'topic / horizon',nameLocation:'middle',nameGap:142,nameTextStyle:{color:axisColor(),fontSize:11,fontWeight:600},data:rows.map(r=>`${r.topic} / ${r.horizon}`),axisLabel:{color:axisColor(),hideOverlap:false},axisLine:{lineStyle:{color:axisColor()}}},series:[{name:'coupling score',type:'bar',data:rows.map(r=>r.beta_adjusted_coupling_score),itemStyle:{color:p=>p.value>=0?'#66e3a1':'#ff6b6b'}}]},true);
    return;
  }
  const topics=(bundle.topic_summaries||[]).slice(0,chartLimit(18,40)).reverse();
  if (topics.length) {
    setChartNarrative([
      {title:'No scored coupling yet', body:'The app found cycle pressure but no trusted non-h1 scored market lift to cross with it.'},
      {title:'Fallback view', body:'Showing real cycle pressure only. This keeps the graph useful without fabricating coupling.'},
      {title:'Needed input', body:'A matured h5/h10/h20 scorecard with recognized baseline and S2 rows.'}
    ]);
    chart.setOption({backgroundColor:'transparent',title:chartTitle('No confirmed coupling — showing real cycle pressure only','x-axis: retained pressure score'),grid:chartGrid(138,70,84,38),tooltip:{trigger:'axis'},xAxis:axisValue('retained pressure score'),yAxis:{type:'category',name:'topic',nameLocation:'middle',nameGap:92,nameTextStyle:{color:axisColor(),fontSize:11,fontWeight:600},data:topics.map(r=>r.topic),axisLabel:{color:axisColor(),hideOverlap:false},axisLine:{lineStyle:{color:axisColor()}}},series:[{name:'retained pressure',type:'bar',data:topics.map(r=>r.retained_pressure_score),itemStyle:{color:'#6fb7ff'}}]},true);
    return;
  }
  emptyChart('No cycle rows parsed. Coupling cannot be evaluated.', 'No coupling and no cycle pressure rows are available.');
}
function toggleChartMaximized() {
  const panel = document.querySelector('.chart-panel');
  if (!panel) return;
  chartMaximized = !chartMaximized;
  panel.classList.toggle('is-maximized', chartMaximized);
  document.body.classList.toggle('chart-maximized', chartMaximized);
  const btn = $('chartMaxBtn');
  if (btn) btn.textContent = chartMaximized ? 'Collapse graph' : 'Max graph';
  let backdrop = document.querySelector('.chart-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.className = 'chart-backdrop';
    backdrop.addEventListener('click', () => { if (chartMaximized) toggleChartMaximized(); });
    document.body.appendChild(backdrop);
  }
  setTimeout(() => { chart && chart.resize(); renderChart(); }, 80);
}

function bind() {
  document.querySelectorAll('.tab[data-tab]').forEach(btn => btn.addEventListener('click', () => {
    document.querySelectorAll('.tab[data-tab]').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active'); activeTab = btn.dataset.tab; renderChart();
  }));
  $('chartMaxBtn')?.addEventListener('click', toggleChartMaximized);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && chartMaximized) toggleChartMaximized(); });
  $('refreshBtn').addEventListener('click', () => loadBundle(true));
  $('themeBtn').addEventListener('click', () => { const light=document.body.classList.toggle('light'); $('themeBtn').textContent = light ? 'Dark' : 'Light'; setTimeout(renderChart, 80); });
  const betaAssumed = $('betaAssumed');
  const betaPenalty = $('betaPenalty');
  if (betaAssumed) betaAssumed.addEventListener('input', e => { betaPlay.assumedBeta = Number(e.target.value) || 0.35; renderBetaPlay(); renderBetaAdjusted(); if (['cycle','coupling','beta'].includes(activeTab)) renderChart(); });
  if (betaPenalty) betaPenalty.addEventListener('input', e => { betaPlay.floorPenalty = Number(e.target.value) || 0; renderBetaPlay(); renderBetaAdjusted(); if (['cycle','coupling','beta'].includes(activeTab)) renderChart(); });
  window.addEventListener('resize', () => chart && chart.resize());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadBundle(false); });
}
bind();
loadBundle(false);
setInterval(() => loadBundle(false), POLL_MS);
