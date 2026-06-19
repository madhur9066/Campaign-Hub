// File: emailer/frontend/static/js/pages/analytics/index.js
// ═══════════════════════════════════════════════════════
//  ANALYTICS  –  pages/analytics/index.js
// ═══════════════════════════════════════════════════════

var _anaRange = '14';
var _anaData  = null; // cached for export

async function page_analytics() {
  setTopbarAction(
    '<select class="form-select" style="width:150px" onchange="_anaRange=this.value;_renderAnalytics()">' +
      '<option value="7">Last 7 days</option>' +
      '<option value="14" selected>Last 14 days</option>' +
      '<option value="30">Last 30 days</option>' +
      '<option value="90">Last 90 days</option>' +
    '</select>' +
    '<button class="btn btn-secondary btn-sm" onclick="_anaExportCSV()" title="Export analytics as CSV">' +
      '<svg viewBox="0 0 24 24" style="width:13px;height:13px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>' +
      'Export CSV' +
    '</button>'
  );
  await _renderAnalytics();
}

async function _renderAnalytics() {
  var results = await Promise.allSettled([
    GET('/api/v1/analytics/dashboard'),
    GET('/api/v1/analytics/campaigns?days=' + _anaRange),
    GET('/api/v1/analytics/smtp-stats'),
  ]);

  var dash      = results[0].status === 'fulfilled' ? results[0].value : {};
  var campsData = results[1].status === 'fulfilled' ? (results[1].value || {}) : {};
  var camps     = Array.isArray(campsData) ? campsData : (campsData.items || []);
  var smtpStats = results[2].status === 'fulfilled' ? (results[2].value || null) : null;

  // Cache for export
  _anaData = { dash: dash, camps: camps, smtpStats: smtpStats, range: _anaRange };

  var daily     = dash.daily_stats || [];
  var totalSent    = daily.reduce(function(a,b){ return a+(b.sent||0); }, 0);
  var totalFailed  = daily.reduce(function(a,b){ return a+(b.failed||0); }, 0);
  var totalOpens   = camps.reduce(function(a,b){ return a+(b.opened_count||0); }, 0);
  var totalClicks  = camps.reduce(function(a,b){ return a+(b.clicked_count||0); }, 0);
  var openRate  = pct(totalOpens,  totalSent);
  var clickRate = pct(totalClicks, totalSent);
  var delivRate = pct(totalSent - totalFailed, totalSent);

  // ── Campaign rows ──────────────────────────────────────
  var campRows = camps.length === 0
    ? '<tr><td colspan="8">' + _anaEmptyState() + '</td></tr>'
    : camps.map(function(c) {
        var openPct  = pct(c.opened_count||0, c.sent_count||0);
        var clickPct = pct(c.clicked_count||0, c.sent_count||0);
        var failPct  = pct(c.failed_count||0, c.total_recipients||0);

        var openBar = c.sent_count > 0
          ? '<div style="display:flex;align-items:center;gap:6px">' +
              '<div class="progress" style="width:48px"><div class="progress-bar progress-bar-blue" style="width:' + parseInt(openPct) + '%"></div></div>' +
              '<span class="mono" style="font-size:11px">' + openPct + '</span>' +
            '</div>'
          : '<span class="text-dim">—</span>';

        return '<tr>' +
          '<td style="font-weight:600;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(c.name) + '">' + escHtml(c.name) + '</td>' +
          '<td>' + campaignStatusBadge(c.status) + '</td>' +
          '<td class="mono" style="font-size:12px">' + fmtNum(c.total_recipients||0) + '</td>' +
          '<td class="mono text-green" style="font-size:12px">' + fmtNum(c.sent_count||0) + '</td>' +
          '<td>' + openBar + '</td>' +
          '<td>' +
            '<span class="mono" style="font-size:12px">' + fmtNum(c.clicked_count||0) + '</span>' +
            ' <span class="text-dim" style="font-size:11px">(' + clickPct + ')</span>' +
          '</td>' +
          '<td><span class="mono text-red" style="font-size:12px">' + fmtNum(c.failed_count||0) + '</span>' +
            (parseInt(failPct) > 5 ? ' <span style="font-size:10px;color:var(--orange)">⚠ ' + failPct + '</span>' : '') +
          '</td>' +
          '<td>' +
            '<button class="btn btn-ghost btn-sm" onclick="_campView(' + c.id + ')">View stats</button>' +
            (c.clicked_count > 0 ? ' <button class="btn btn-ghost btn-sm" onclick="_anaShowLinkBreakdown(' + c.id + ',\'' + escHtml(c.name).replace(/'/g,"\\'") + '\')">Links ↗</button>' : '') +
          '</td>' +
        '</tr>';
      }).join('');

  // ── SMTP rows ──────────────────────────────────────────
  var smtpRows = !smtpStats
    ? '<tr><td colspan="5">' + _anaSmtpEmptyState() + '</td></tr>'
    : '<tr>' +
        '<td class="mono text-green" style="font-size:13px;font-weight:700">' + fmtNum(smtpStats.healthy||0) + '</td>' +
        '<td class="mono" style="font-size:13px;font-weight:700;color:var(--orange)">' + fmtNum(smtpStats.degraded||0) + '</td>' +
        '<td class="mono text-red" style="font-size:13px;font-weight:700">' + fmtNum(smtpStats.down||0) + '</td>' +
        '<td class="mono" style="font-size:13px">' + fmtNum(smtpStats.total_active||0) + '</td>' +
        '<td>' +
          '<button class="btn btn-ghost btn-sm" onclick="navigate(\'smtp\')">Manage SMTP →</button>' +
        '</td>' +
      '</tr>';

  setContent(
    '<div class="stat-grid">' +
      _aStatCard('Delivered',    fmtNum(totalSent - totalFailed), delivRate + ' success rate',   'var(--green)',  'var(--cyan)') +
      _aStatCard('Open Rate',    openRate,  fmtNum(totalOpens)  + ' total opens',    'var(--accent)', 'var(--violet)') +
      _aStatCard('Click Rate',   clickRate, fmtNum(totalClicks) + ' total clicks',   'var(--violet)', 'var(--accent)') +
      _aStatCard('Failed',       fmtNum(totalFailed), pct(totalFailed, totalSent+totalFailed) + ' failure rate', 'var(--red)', 'var(--orange)') +
    '</div>' +

    '<div class="card" style="margin-bottom:20px">' +
      '<div class="card-header">' +
        '<span class="card-title">Email Volume — Last ' + _anaRange + ' Days</span>' +
        '<div style="display:flex;gap:10px;align-items:center">' +
          '<span style="font-size:11px;color:var(--text-dim)">' +
            '<span style="color:var(--accent)">——</span> Sent &nbsp;' +
            '<span style="color:var(--red)">– –</span> Failed' +
          '</span>' +
        '</div>' +
      '</div>' +
      _buildAnaChart(daily) +
    '</div>' +

    '<div class="section-hdr"><h2>Campaign Breakdown</h2></div>' +
    '<div class="table-wrap" style="margin-bottom:20px"><table>' +
      '<thead><tr><th>Campaign</th><th>Status</th><th>Recipients</th><th>Sent</th><th>Opens</th><th>Clicks</th><th>Failed</th><th></th></tr></thead>' +
      '<tbody>' + campRows + '</tbody>' +
    '</table></div>' +

    '<div class="section-hdr"><h2>SMTP Performance</h2></div>' +
    '<div class="table-wrap"><table>' +
      '<thead><tr><th>Healthy</th><th>Degraded</th><th>Down</th><th>Total Active</th><th></th></tr></thead>' +
      '<tbody>' + smtpRows + '</tbody>' +
    '</table></div>'
  );

  var sel = document.querySelector('.topbar-actions select');
  if (sel) sel.value = _anaRange;
}

// ── Context-aware empty states ─────────────────────────
function _anaEmptyState() {
  return '<div class="empty-state" style="padding:40px 20px">' +
    '<svg viewBox="0 0 24 24" style="width:36px;height:36px;stroke:var(--text-xs);fill:none;stroke-width:1.5;margin-bottom:12px"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>' +
    '<p style="margin-bottom:14px">No campaign data for the last ' + _anaRange + ' days.</p>' +
    '<div style="display:flex;gap:8px;justify-content:center">' +
      '<button class="btn btn-primary btn-sm" onclick="navigate(\'compose\')">Create campaign</button>' +
      '<button class="btn btn-secondary btn-sm" onclick="_anaRange=\'90\';_renderAnalytics()">Try last 90 days</button>' +
    '</div>' +
  '</div>';
}

function _anaSmtpEmptyState() {
  return '<div class="empty-state" style="padding:30px 20px">' +
    '<p style="margin-bottom:12px">No SMTP servers configured.</p>' +
    '<button class="btn btn-secondary btn-sm" onclick="navigate(\'smtp\')">Add SMTP server</button>' +
  '</div>';
}

// ── Export CSV ─────────────────────────────────────────
function _anaExportCSV() {
  if (!_anaData || !_anaData.camps || _anaData.camps.length === 0) {
    toastError('No data to export. Load analytics first.');
    return;
  }
  var rows = [['Campaign','Status','Recipients','Sent','Opened','Open Rate','Clicks','Click Rate','Failed','Failure Rate']];
  _anaData.camps.forEach(function(c) {
    rows.push([
      c.name,
      c.status,
      c.total_recipients || 0,
      c.sent_count       || 0,
      c.opened_count     || 0,
      pct(c.opened_count||0, c.sent_count||0),
      c.clicked_count    || 0,
      pct(c.clicked_count||0, c.sent_count||0),
      c.failed_count     || 0,
      pct(c.failed_count||0, c.total_recipients||0),
    ]);
  });
  var csv = rows.map(function(row) {
    return row.map(function(cell) {
      var s = String(cell);
      return s.includes(',') || s.includes('"') || s.includes('\n') ? '"' + s.replace(/"/g,'""') + '"' : s;
    }).join(',');
  }).join('\n');

  var blob = new Blob([csv], { type:'text/csv;charset=utf-8;' });
  var url  = URL.createObjectURL(blob);
  var a    = document.createElement('a');
  a.href     = url;
  a.download = 'analytics-last-' + _anaRange + 'days.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toastSuccess('Exported ' + _anaData.camps.length + ' campaigns as CSV.');
}

function _aStatCard(label, value, sub, ca, cb) {
  return '<div class="stat-card" style="--sa:' + ca + ';--sb:' + cb + '">' +
    '<div class="stat-label">' + label + '</div>' +
    '<div class="stat-val mono">' + value + '</div>' +
    '<div class="stat-sub">' + sub + '</div>' +
  '</div>';
}

function _buildAnaChart(stats) {
  var days   = parseInt(_anaRange, 10) || 14;
  var filled = [], lookup = {};
  (stats || []).forEach(function(s) { lookup[s.date] = s; });
  for (var i = days - 1; i >= 0; i--) {
    var d = new Date(); d.setDate(d.getDate() - i);
    var key = d.toISOString().slice(0,10);
    filled.push(lookup[key] || { date:key, sent:0, failed:0 });
  }

  var maxVal = Math.max.apply(null, filled.map(function(s){ return Math.max(s.sent||0, s.failed||0); })) || 1;
  var W = 700, H = 120, pad = 8;
  var n = filled.length;
  var step = (W - pad*2) / (n - 1 || 1);

  var sentPts  = filled.map(function(s,i){ return (pad+i*step).toFixed(1)+','+(H-pad-((s.sent||0)/maxVal)*(H-pad*2)).toFixed(1); }).join(' ');
  var failPts  = filled.map(function(s,i){ return (pad+i*step).toFixed(1)+','+(H-pad-((s.failed||0)/maxVal)*(H-pad*2)).toFixed(1); }).join(' ');

  // Dot markers on both lines
  var sentDots = filled.map(function(s,i){
    if (!s.sent) return '';
    var cx = (pad+i*step).toFixed(1);
    var cy = (H-pad-((s.sent||0)/maxVal)*(H-pad*2)).toFixed(1);
    return '<circle cx="' + cx + '" cy="' + cy + '" r="2.5" style="fill:var(--accent);opacity:.85"/>';
  }).join('');

  var failDots = filled.map(function(s,i){
    if (!s.failed) return '';
    var cx = (pad+i*step).toFixed(1);
    var cy = (H-pad-((s.failed||0)/maxVal)*(H-pad*2)).toFixed(1);
    return '<circle cx="' + cx + '" cy="' + cy + '" r="2.5" style="fill:var(--red);opacity:.85"/>';
  }).join('');

  // Hover hit areas with tooltip
  var hitRects = filled.map(function(s,i){
    var x   = (pad + i*step - step/2).toFixed(1);
    var w   = step.toFixed(1);
    var lbl = s.date + ': ' + fmtNum(s.sent) + ' sent, ' + fmtNum(s.failed||0) + ' failed';
    return '<rect x="' + x + '" y="' + pad + '" width="' + w + '" height="' + (H-pad) + '" fill="transparent" style="cursor:crosshair"' +
      ' onmouseenter="_anaTip(event,\'' + lbl + '\')" onmouseleave="_anaTipHide()"/>';
  }).join('');

  var firstX = pad.toFixed(1), lastX = (pad+(n-1)*step).toFixed(1);
  var areaPath = 'M' + sentPts.split(' ').join('L') + 'L' + lastX + ',' + (H-pad) + 'L' + firstX + ',' + (H-pad) + 'Z';

  var labelIdxs = days <= 14 ? [0, Math.floor(n/2), n-1] : [0, Math.floor(n/3), Math.floor(n*2/3), n-1];
  var labelHtml = labelIdxs.map(function(idx){
    var s  = filled[idx]; if (!s) return '';
    var d  = new Date(s.date + 'T00:00:00');
    var lx = pad + idx * step;
    var anchor = lx < 40 ? 'start' : (lx > W-40 ? 'end' : 'middle');
    return '<text x="' + lx.toFixed(1) + '" y="' + (H+16) + '" style="font-size:9px;fill:var(--text-xs);font-family:var(--mono)" text-anchor="' + anchor + '">' +
      (d.getMonth()+1) + '/' + d.getDate() + '</text>';
  }).join('');

  return '<div style="min-height:' + (H+34) + 'px;position:relative;padding:0 4px">' +
    '<svg viewBox="0 0 ' + W + ' ' + (H+18) + '" width="100%" height="' + (H+18) + '" style="overflow:visible;display:block">' +
      '<defs>' +
        '<linearGradient id="anaAreaFill" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0%" style="stop-color:var(--accent);stop-opacity:.18"/>' +
          '<stop offset="100%" style="stop-color:var(--accent);stop-opacity:0"/>' +
        '</linearGradient>' +
      '</defs>' +
      '<path d="' + areaPath + '" style="fill:url(#anaAreaFill)"/>' +
      '<polyline points="' + sentPts + '" style="fill:none;stroke:var(--accent);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round"/>' +
      '<polyline points="' + failPts + '" style="fill:none;stroke:var(--red);stroke-width:1.5;stroke-dasharray:4,3;stroke-linejoin:round"/>' +
      sentDots + failDots + hitRects + labelHtml +
    '</svg>' +
  '</div>';
}

// Chart tooltip helpers
function _anaTip(e, label) {
  var tip = document.getElementById('_anaTip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = '_anaTip';
    tip.style.cssText = 'position:fixed;z-index:9999;background:var(--surface3);border:1px solid var(--border);' +
      'border-radius:6px;padding:5px 10px;font-size:11px;color:var(--text);pointer-events:none;white-space:nowrap;' +
      'box-shadow:0 2px 8px rgba(0,0,0,.2)';
    document.body.appendChild(tip);
  }
  tip.textContent    = label;
  tip.style.display  = 'block';
  tip.style.left     = (e.clientX + 12) + 'px';
  tip.style.top      = (e.clientY - 28) + 'px';
}
function _anaTipHide() {
  var tip = document.getElementById('_anaTip');
  if (tip) tip.style.display = 'none';
}
// ─── Per-campaign link breakdown modal ────────────────────────────────────────

async function _anaShowLinkBreakdown(campaignId, campaignName) {
  var existing = document.getElementById('linkBreakdownModal');
  if (existing) existing.remove();

  var el = document.createElement('div');
  el.id = 'linkBreakdownModal';
  el.className = 'modal-overlay';
  el.innerHTML =
    '<div class="modal modal-lg" style="width:620px">' +
      '<div class="modal-header">' +
        '<div><span class="modal-title">Link Breakdown</span>' +
        '<div style="font-size:11px;color:var(--text-dim);margin-top:2px">' + escHtml(campaignName) + '</div></div>' +
        '<button class="modal-close" onclick="closeModal(\'linkBreakdownModal\')">&times;</button>' +
      '</div>' +
      '<div class="modal-body" id="linkBreakdownBody">' + spinner() + '</div>' +
      '<div class="modal-footer">' +
        '<button class="btn btn-secondary btn-sm" onclick="_anaExportLinkCSV(' + campaignId + ',\'' + escHtml(campaignName).replace(/'/g,"\\'") + '\')">Export CSV</button>' +
        '<button class="btn btn-secondary btn-sm" onclick="closeModal(\'linkBreakdownModal\')">Close</button>' +
      '</div>' +
    '</div>';
  el.addEventListener('click', function(e) { if (e.target === el) closeModal('linkBreakdownModal'); });
  document.body.appendChild(el);
  openModal('linkBreakdownModal');

  try {
    var stats = await GET('/api/v1/analytics/campaigns/' + campaignId + '/links');
    var links = Array.isArray(stats) ? stats : (stats.links || stats.items || []);
    var body  = document.getElementById('linkBreakdownBody');
    if (!body) return;

    if (links.length === 0) {
      body.innerHTML = '<div class="empty-state" style="padding:40px 20px">' +
        '<p style="margin-bottom:12px">No click data for this campaign yet.</p>' +
        '<p style="font-size:11px;color:var(--text-dim)">Make sure click tracking is enabled and recipients have clicked links.</p>' +
      '</div>';
      return;
    }

    var maxClicks = Math.max.apply(null, links.map(function(l){ return l.clicks || l.click_count || 0; })) || 1;
    var rows = links.map(function(l, i) {
      var clicks = l.clicks || l.click_count || 0;
      var url    = l.url || l.link || '—';
      var pctW   = Math.round(clicks / maxClicks * 100);
      return '<tr>' +
        '<td style="font-size:11px;color:var(--text-dim);font-family:var(--mono)">' + (i+1) + '</td>' +
        '<td style="max-width:280px">' +
          '<div style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(url) + '">' +
            '<a href="' + escHtml(url) + '" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none">' + escHtml(url) + '</a>' +
          '</div>' +
        '</td>' +
        '<td style="min-width:140px">' +
          '<div style="display:flex;align-items:center;gap:8px">' +
            '<div class="progress" style="flex:1;height:8px"><div class="progress-bar progress-bar-blue" style="width:' + pctW + '%"></div></div>' +
            '<span class="mono" style="font-size:12px;font-weight:600;color:var(--accent);min-width:30px;text-align:right">' + fmtNum(clicks) + '</span>' +
          '</div>' +
        '</td>' +
        '<td class="text-dim" style="font-size:11px">' + (l.unique_clicks ? fmtNum(l.unique_clicks) + ' unique' : '—') + '</td>' +
      '</tr>';
    }).join('');

    body.innerHTML =
      '<div style="padding:10px 20px;background:var(--surface2);border-bottom:1px solid var(--border);font-size:12px;color:var(--text-dim)">' +
        fmtNum(links.length) + ' tracked link' + (links.length > 1 ? 's' : '') + ' · ' +
        fmtNum(links.reduce(function(a,l){ return a+(l.clicks||l.click_count||0); }, 0)) + ' total clicks' +
      '</div>' +
      '<div style="max-height:380px;overflow-y:auto"><table style="width:100%;border-collapse:collapse">' +
        '<thead><tr style="background:var(--surface2);border-bottom:1px solid var(--border)">' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-align:left">#</th>' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-align:left">URL</th>' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-align:left">Clicks</th>' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-align:left">Unique</th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>';

    // Cache links for export
    el._links = links;
    el._name  = campaignName;
  } catch(e) {
    var b = document.getElementById('linkBreakdownBody');
    if (b) b.innerHTML = '<div class="empty-state" style="padding:40px 20px">' +
      '<p style="margin-bottom:8px;color:var(--text-dim)">Link breakdown not available for this campaign.</p>' +
      '<p style="font-size:11px;color:var(--text-xs)">This endpoint may not be implemented in your backend version.</p>' +
    '</div>';
  }
}

function _anaExportLinkCSV(campaignId, campaignName) {
  var modal = document.getElementById('linkBreakdownModal');
  var links = modal && modal._links ? modal._links : [];
  if (!links.length) { toastError('No link data to export.'); return; }
  var rows = [['Rank','URL','Clicks','Unique Clicks']];
  links.forEach(function(l, i) {
    rows.push([i+1, l.url||l.link||'', l.clicks||l.click_count||0, l.unique_clicks||0]);
  });
  var csv = rows.map(function(r){ return r.map(function(c){ var s=String(c); return s.includes(',')?'"'+s+'"':s; }).join(','); }).join('\n');
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
  a.download = 'links-' + campaignName.replace(/[^a-z0-9]/gi,'-').toLowerCase() + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  toastSuccess('Link breakdown exported.');
}