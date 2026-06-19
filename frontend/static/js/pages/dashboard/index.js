// File: emailer/frontend/static/js/pages/dashboard/index.js
// ═══════════════════════════════════════════════════════
//  DASHBOARD  –  pages/dashboard/index.js
// ═══════════════════════════════════════════════════════

var _dashTimer      = null;
var _dashCountdown  = 30;
var _dashTickTimer  = null;
var _dashChartRange = 14;   // days shown in the chart: 7 | 14 | 30
var _dashData       = null; // last fetched payload — used by range toggle without re-fetch

async function page_dashboard() {
  if (_dashTimer)     { clearInterval(_dashTimer);    _dashTimer    = null; }
  if (_dashTickTimer) { clearInterval(_dashTickTimer); _dashTickTimer = null; }
  _dashCountdown = 30;

  _pageCleanup = function() {
    if (_dashTimer)     { clearInterval(_dashTimer);    _dashTimer    = null; }
    if (_dashTickTimer) { clearInterval(_dashTickTimer); _dashTickTimer = null; }
    // Remove tooltip if left dangling
    var tip = document.getElementById('_dashTooltip');
    if (tip) tip.remove();
  };

  _renderTopbarActions();
  await _renderDash();
  _startDashTimers();
}

function _renderTopbarActions() {
  setTopbarAction(
    '<span id="dashCountdownWrap" style="font-size:11px;color:var(--text-dim);display:flex;align-items:center;gap:6px;margin-right:4px">' +
      '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>' +
      'Refreshing in <span id="dashCountdownVal">30</span>s' +
    '</span>' +
    '<button class="btn btn-secondary btn-sm" onclick="page_dashboard()">' +
      '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg>' +
      'Refresh' +
    '</button>'
  );
}

function _startDashTimers() {
  // Countdown tick every second
  _dashTickTimer = setInterval(function() {
    if (currentPage !== 'dashboard') { clearInterval(_dashTickTimer); _dashTickTimer = null; return; }
    _dashCountdown--;
    var el = document.getElementById('dashCountdownVal');
    if (el) el.textContent = _dashCountdown;
  }, 1000);

  // Data refresh every 30s
  _dashTimer = setInterval(function() {
    if (currentPage !== 'dashboard') { clearInterval(_dashTimer); _dashTimer = null; return; }
    _dashCountdown = 30;
    _renderDash();
  }, 30000);
}

async function _renderDash() {
  var results = await Promise.allSettled([GET('/api/v1/analytics/dashboard')]);
  var data = results[0].status === 'fulfilled' ? results[0].value : null;

  if (!data) {
    setContent(errorState('Failed to load dashboard data.'));
    return;
  }

  _dashData = data; // cache for chart range toggle

  var queueOk    = data.redis_connected;
  var queStats   = data.queue_stats   || {};
  var smtpHealth = data.smtp_health   || {};
  var dailyStats = data.daily_stats   || [];

  var totalSent    = data.total_sent       || 0;
  var totalFailed  = data.total_failed     || 0;
  var activeCamps  = data.active_campaigns || 0;
  var totalCamps   = data.total_campaigns  || 0;
  var totalOpened  = data.total_opened     || 0;
  var totalDelivered = data.total_delivered || totalSent - totalFailed;

  // Derived rates
  var openRate     = totalSent  > 0 ? Math.round(totalOpened    / totalSent  * 100) : 0;
  var delivRate    = totalSent  > 0 ? Math.round(totalDelivered / totalSent  * 100) : 0;

  // Health score: 100 minus weighted penalties
  var healthScore = _calcHealthScore(data);

  // Build 14-day sparkline arrays from dailyStats
  var _sparkSent   = dailyStats.map(function(s) { return s.sent   || 0; });
  var _sparkFailed = dailyStats.map(function(s) { return s.failed || 0; });
  while (_sparkSent.length   < 14) _sparkSent.unshift(0);
  while (_sparkFailed.length < 14) _sparkFailed.unshift(0);

  // Trend: compare last 7 days vs previous 7 days
  var _trend = _calcTrend(_sparkSent);

  var recentRows = (data.recent_activity || []).length === 0
    ? '<tr><td colspan="5">' +
        '<div class="empty-state" style="padding:36px 20px">' +
          '<svg viewBox="0 0 24 24"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 9.81"/><path d="M1 1l22 22"/></svg>' +
          '<p>No email activity yet.</p>' +
          '<div style="display:flex;gap:8px;justify-content:center;margin-top:14px;flex-wrap:wrap">' +
            '<button class="btn btn-primary btn-sm" onclick="navigate(\'compose\')">Create campaign</button>' +
            '<button class="btn btn-secondary btn-sm" onclick="navigate(\'recipients\')">Import recipients</button>' +
            '<button class="btn btn-secondary btn-sm" onclick="navigate(\'smtp\')">Configure SMTP</button>' +
          '</div>' +
        '</div>' +
      '</td></tr>'
    : (data.recent_activity || []).map(function(log) {
        return '<tr>' +
          '<td class="mono text-dim">#' + log.id + '</td>' +
          '<td>' + escHtml(log.to_email) + '</td>' +
          '<td class="text-dim mono">' + escHtml(log.campaign_name || '\u2014') + '</td>' +
          '<td>' + emailStatusBadge(log.status) + '</td>' +
          '<td class="text-dim">' + fmtAgo(log.sent_at) + '</td>' +
        '</tr>';
      }).join('');

  setContent(
    // ── Stat cards ──────────────────────────────────────
    '<div class="stat-grid">' +
      _statCard('Emails Sent',      totalSent,            'total delivered',         'var(--green)',  'var(--cyan)',    'dash-stat-0', _sparkSent,   _trend) +
      _statCard('Failed',           totalFailed,          'delivery failures — click to view',  'var(--red)',    'var(--orange)',  'dash-stat-1', _sparkFailed, null, false, '_dashViewFailedLog()') +
      _statCard('Open Rate',        openRate + '%',       fmtNum(totalOpened) + ' opens',  'var(--accent)', 'var(--violet)', 'dash-stat-2', null, null, true) +
      _statCard('Delivery Rate',    delivRate + '%',      fmtNum(totalDelivered) + ' delivered', 'var(--cyan)',   'var(--green)',  'dash-stat-3', null, null, true) +
    '</div>' +

    // ── Chart + System status ────────────────────────────
    '<div class="page-grid" style="margin-bottom:20px">' +
      '<div class="card">' +
        '<div class="card-header">' +
          '<span class="card-title">Email volume</span>' +
          '<div style="display:flex;gap:4px">' +
            _chartRangeBtn(7)  +
            _chartRangeBtn(14) +
            _chartRangeBtn(30) +
          '</div>' +
        '</div>' +
        '<div id="dashChartWrap">' + _buildDailyChart(dailyStats, _dashChartRange) + '</div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-header">' +
          '<span class="card-title">System status</span>' +
          _healthBadge(healthScore) +
        '</div>' +
        _systemStatus(queueOk, queStats, smtpHealth, data) +
      '</div>' +
    '</div>' +

    // ── Recent activity ──────────────────────────────────
    '<div class="section-hdr">' +
      '<h2>Recent email activity</h2>' +
      '<button class="btn btn-ghost btn-sm" onclick="navigate(\'campaigns\')">View campaigns \u2192</button>' +
    '</div>' +
    '<div class="table-wrap"><table>' +
      '<thead><tr><th>#</th><th>Recipient</th><th>Campaign</th><th>Status</th><th>When</th></tr></thead>' +
      '<tbody>' + recentRows + '</tbody>' +
    '</table></div>'
  );

  // Animate numeric stat counters after DOM is ready
  _animateCounters([totalSent, totalFailed]);
}

// ── Chart range toggle button ──────────────────────────
function _chartRangeBtn(days) {
  var active = days === _dashChartRange;
  return '<button class="btn btn-' + (active ? 'primary' : 'ghost') + ' btn-sm" ' +
    'style="padding:2px 8px;font-size:11px" ' +
    'onclick="_dashSetRange(' + days + ')">' + days + 'd</button>';
}

// Called by range buttons — no refetch, just redraw from cached data
function _dashSetRange(days) {
  _dashChartRange = days;
  if (!_dashData) return;
  var wrap = document.getElementById('dashChartWrap');
  if (wrap) wrap.innerHTML = _buildDailyChart(_dashData.daily_stats || [], days);
  // Update button active states
  document.querySelectorAll('.card-header .btn').forEach(function(btn) {
    var label = btn.textContent.trim();
    var d = parseInt(label);
    if ([7, 14, 30].indexOf(d) !== -1) {
      btn.className = 'btn btn-' + (d === days ? 'primary' : 'ghost') + ' btn-sm';
      btn.style.cssText = 'padding:2px 8px;font-size:11px';
    }
  });
}

// ── Stat card ─────────────────────────────────────────
// isStatic=true  → value is pre-formatted string (rates), skip counter animation
function _statCard(label, value, sub, colorA, colorB, id, sparkData, trend, isStatic, onclick) {
  var spark = sparkData ? _miniSparkline(sparkData, colorA) : '';
  var trendHtml = trend !== null && trend !== undefined ? _trendChip(trend) : '';
  var clickStyle = onclick ? 'cursor:pointer;' : '';
  var clickAttr  = onclick ? ' onclick="' + onclick + '" title="Click for details"' : '';

  return '<div class="stat-card" style="--sa:' + colorA + ';--sb:' + colorB + ';' + clickStyle + '"' + clickAttr + '>' +
    '<div style="display:flex;justify-content:space-between;align-items:flex-start">' +
      '<div class="stat-label">' + label + '</div>' +
      (spark || trendHtml) +
    '</div>' +
    '<div class="stat-val mono" id="' + id + '" data-target="' + value + '">' +
      (isStatic ? value : '0') +
    '</div>' +
    '<div class="stat-sub">' + sub + '</div>' +
  '</div>';
}

// ── Trend chip (↑ / ↓ / — vs prior period) ─────────────
function _trendChip(pct) {
  if (pct === null || isNaN(pct)) return '';
  var up    = pct > 0;
  var flat  = pct === 0;
  var color = flat ? 'var(--text-dim)' : (up ? 'var(--green)' : 'var(--red)');
  var arrow = flat ? '—' : (up ? '↑' : '↓');
  var label = flat ? 'flat' : (Math.abs(pct) + '% vs prior 7d');
  return '<span style="font-size:10px;font-weight:600;color:' + color + ';display:flex;align-items:center;gap:2px;flex-shrink:0">' +
    arrow + ' ' + label +
  '</span>';
}

// Calculate % change: last 7d vs previous 7d from a 14-point sparkline array
function _calcTrend(spark14) {
  if (!spark14 || spark14.length < 14) return null;
  var prev = spark14.slice(0, 7).reduce(function(a, b) { return a + b; }, 0);
  var curr = spark14.slice(7).reduce(function(a, b) { return a + b; }, 0);
  if (prev === 0 && curr === 0) return 0;
  if (prev === 0) return 100;
  return Math.round((curr - prev) / prev * 100);
}

// ── Mini sparkline SVG ─────────────────────────────────
function _miniSparkline(points, color) {
  if (!points || points.length < 2) return '';
  var W = 56, H = 24, pad = 2;
  var max = Math.max.apply(null, points) || 1;
  var step = (W - pad * 2) / (points.length - 1);
  var pts = points.map(function(v, i) {
    var x = (pad + i * step).toFixed(1);
    var y = (H - pad - (v / max) * (H - pad * 2)).toFixed(1);
    return x + ',' + y;
  }).join(' ');
  var first = pts.split(' ')[0], last = pts.split(' ').slice(-1)[0];
  var area = 'M' + pts.split(' ').join('L') + 'L' + last.split(',')[0] + ',' + (H - pad) + 'L' + first.split(',')[0] + ',' + (H - pad) + 'Z';
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" style="flex-shrink:0;opacity:.7">' +
    '<path d="' + area + '" style="fill:' + color + ';opacity:.15"/>' +
    '<polyline points="' + pts + '" style="fill:none;stroke:' + color + ';stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round"/>' +
  '</svg>';
}

// ── Animated number counter (numeric stat cards only) ──
function _animateCounters(values) {
  var duration = 600;
  var start = performance.now();

  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }

  function tick(now) {
    var elapsed  = now - start;
    var progress = Math.min(elapsed / duration, 1);
    var ease     = easeOut(progress);

    values.forEach(function(target, i) {
      var el = document.getElementById('dash-stat-' + i);
      if (el) el.textContent = fmtNum(Math.round(target * ease));
    });

    if (progress < 1) requestAnimationFrame(tick);
    else values.forEach(function(target, i) {
      var el = document.getElementById('dash-stat-' + i);
      if (el) el.textContent = fmtNum(target);
    });
  }
  requestAnimationFrame(tick);
}

// ── Campaign health score ──────────────────────────────
function _calcHealthScore(data) {
  var score = 100;
  if (!data.redis_connected) score -= 30;
  var smtp = data.smtp_health || {};
  var totalSmtp = (smtp.healthy || 0) + (smtp.degraded || 0) + (smtp.down || 0);
  if (totalSmtp > 0) {
    score -= Math.round((smtp.down     || 0) / totalSmtp * 40);
    score -= Math.round((smtp.degraded || 0) / totalSmtp * 15);
  }
  var sent   = data.total_sent   || 0;
  var failed = data.total_failed || 0;
  if (sent + failed > 0) {
    var failRate = failed / (sent + failed);
    if (failRate > 0.1) score -= 20;
    else if (failRate > 0.05) score -= 10;
  }
  return Math.max(0, Math.min(100, score));
}

function _healthBadge(score) {
  var cls, label;
  if (score >= 85)      { cls = 'badge-green';  label = 'Healthy '  + score + '%'; }
  else if (score >= 60) { cls = 'badge-yellow'; label = 'Degraded ' + score + '%'; }
  else                  { cls = 'badge-red';    label = 'Critical '  + score + '%'; }
  return '<span class="badge ' + cls + '">' + label + '</span>';
}

// ── Daily chart with hover tooltips ───────────────────
function _buildDailyChart(stats, rangeDays) {
  rangeDays = rangeDays || 14;
  var filled = [], lookup = {};
  (stats || []).forEach(function(s) { lookup[s.date] = s; });
  for (var i = rangeDays - 1; i >= 0; i--) {
    var d = new Date(); d.setDate(d.getDate() - i);
    var key = d.toISOString().slice(0, 10);
    filled.push(lookup[key] || { date: key, sent: 0, failed: 0 });
  }

  var maxVal = Math.max.apply(null, filled.map(function(s) { return Math.max(s.sent || 0, s.failed || 0); })) || 1;
  var W = 420, H = 110, pad = 8;
  var n = filled.length;
  var step = (W - pad * 2) / (n - 1 || 1);

  var sentPoints = filled.map(function(s, i) {
    return (pad + i * step).toFixed(1) + ',' + (H - pad - ((s.sent || 0) / maxVal) * (H - pad * 2)).toFixed(1);
  }).join(' ');

  var failPoints = filled.map(function(s, i) {
    return (pad + i * step).toFixed(1) + ',' + (H - pad - ((s.failed || 0) / maxVal) * (H - pad * 2)).toFixed(1);
  }).join(' ');

  // Hover hit areas — invisible rects that trigger tooltip
  var hitRects = filled.map(function(s, i) {
    var x   = (pad + i * step - step / 2).toFixed(1);
    var w   = step.toFixed(1);
    var lbl = s.date + ': ' + fmtNum(s.sent) + ' sent, ' + fmtNum(s.failed || 0) + ' failed';
    return '<rect x="' + x + '" y="' + pad + '" width="' + w + '" height="' + (H - pad) +
      '" fill="transparent" style="cursor:crosshair"' +
      ' onmouseenter="_dashTip(event,\'' + lbl + '\')"' +
      ' onmouseleave="_dashTipHide()"' +
      '/>';
  }).join('');

  // Dot markers on data points
  var sentDots = filled.map(function(s, i) {
    if (!s.sent) return '';
    var cx = (pad + i * step).toFixed(1);
    var cy = (H - pad - ((s.sent || 0) / maxVal) * (H - pad * 2)).toFixed(1);
    return '<circle cx="' + cx + '" cy="' + cy + '" r="2.5" style="fill:var(--accent);opacity:.8"/>';
  }).join('');

  var failDots = filled.map(function(s, i) {
    if (!s.failed) return '';
    var cx = (pad + i * step).toFixed(1);
    var cy = (H - pad - ((s.failed || 0) / maxVal) * (H - pad * 2)).toFixed(1);
    return '<circle cx="' + cx + '" cy="' + cy + '" r="2.5" style="fill:var(--red);opacity:.85"/>';
  }).join('');

  var labels = [];
  if (rangeDays <= 14) {
    labels = [filled[0], filled[Math.floor(n / 2)], filled[n - 1]];
  } else {
    labels = [filled[0], filled[Math.floor(n / 3)], filled[Math.floor(n * 2 / 3)], filled[n - 1]];
  }
  var labelHtml = labels.map(function(s) {
    var d  = new Date(s.date + 'T00:00:00');
    var lx = (pad + filled.indexOf(s) * step);
    var anchor = lx < 30 ? 'start' : (lx > W - 30 ? 'end' : 'middle');
    return '<text x="' + lx.toFixed(1) + '" y="' + (H + 14) +
      '" style="font-size:9px;fill:var(--text-xs);font-family:var(--mono)" text-anchor="' + anchor + '">' +
      (d.getMonth() + 1) + '/' + d.getDate() + '</text>';
  }).join('');

  var firstX = pad.toFixed(1), lastX = (pad + (n - 1) * step).toFixed(1);
  var areaPath = 'M' + sentPoints.split(' ').join('L') + 'L' + lastX + ',' + (H - pad) + 'L' + firstX + ',' + (H - pad) + 'Z';

  return '<div style="min-height:' + (H + 34) + 'px;position:relative">' +
    '<svg viewBox="0 0 ' + W + ' ' + (H + 18) + '" width="100%" height="' + (H + 18) + '" style="overflow:visible;display:block">' +
      '<defs>' +
        '<linearGradient id="dashSentGrad" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0%" style="stop-color:var(--accent);stop-opacity:.22"/>' +
          '<stop offset="100%" style="stop-color:var(--accent);stop-opacity:0"/>' +
        '</linearGradient>' +
      '</defs>' +
      '<path d="' + areaPath + '" style="fill:url(#dashSentGrad)"/>' +
      '<polyline points="' + sentPoints + '" style="fill:none;stroke:var(--accent);stroke-width:2;stroke-linejoin:round;stroke-linecap:round"/>' +
      '<polyline points="' + failPoints + '" style="fill:none;stroke:var(--red);stroke-width:1.5;stroke-dasharray:3,3;stroke-linejoin:round"/>' +
      sentDots + failDots +
      hitRects +
      labelHtml +
    '</svg>' +
    '<div style="display:flex;gap:14px;margin-top:4px">' +
      '<span style="font-size:11px;color:var(--text-dim)"><span style="color:var(--accent)">\u2014</span> Sent</span>' +
      '<span style="font-size:11px;color:var(--text-dim)"><span style="color:var(--red)">- -</span> Failed</span>' +
    '</div>' +
  '</div>';
}

// Tooltip helpers
function _dashTip(e, label) {
  var tip = document.getElementById('_dashTooltip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = '_dashTooltip';
    tip.style.cssText = 'position:fixed;z-index:9999;background:var(--surface3);border:1px solid var(--border);' +
      'border-radius:6px;padding:5px 10px;font-size:11px;color:var(--text);pointer-events:none;white-space:nowrap;' +
      'box-shadow:0 2px 8px rgba(0,0,0,.15)';
    document.body.appendChild(tip);
  }
  tip.textContent = label;
  tip.style.display = 'block';
  _dashTipMove(e);
}
function _dashTipMove(e) {
  var tip = document.getElementById('_dashTooltip');
  if (!tip) return;
  tip.style.left = (e.clientX + 12) + 'px';
  tip.style.top  = (e.clientY - 28) + 'px';
}
function _dashTipHide() {
  var tip = document.getElementById('_dashTooltip');
  if (tip) tip.style.display = 'none';
}

// ── System status with active-campaign progress row ───
function _systemStatus(queueOk, queStats, smtpHealth, data) {
  var activeCamps = data ? (data.active_campaigns || 0) : 0;
  var totalSent   = data ? (data.total_sent   || 0) : 0;
  var totalFailed = data ? (data.total_failed || 0) : 0;

  // Fail-rate pill color
  var failRate    = (totalSent + totalFailed) > 0
    ? Math.round(totalFailed / (totalSent + totalFailed) * 100)
    : 0;
  var failCls = failRate > 10 ? 'badge-red' : failRate > 5 ? 'badge-yellow' : 'badge-green';

  var rows = [
    ['Redis queue',     queueOk ? 'badge-green' : 'badge-red', queueOk ? 'Connected' : 'Disconnected'],
    ['Queue (default)', 'badge-blue',   fmtNum(queStats.default_queued || 0) + ' jobs'],
    ['Queue (high)',    'badge-violet', fmtNum(queStats.high_queued    || 0) + ' jobs'],
    ['SMTP healthy',    'badge-green',  fmtNum(smtpHealth.healthy  || 0)],
    ['SMTP degraded',   'badge-yellow', fmtNum(smtpHealth.degraded || 0)],
    ['SMTP down',       'badge-red',    fmtNum(smtpHealth.down     || 0)],
    ['Fail rate',       failCls,        failRate + '%'],
  ];

  var rowsHtml = rows.map(function(row) {
    return '<div style="display:flex;align-items:center;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border)">' +
      '<span style="font-size:12.5px;color:var(--text-dim)">' + row[0] + '</span>' +
      '<span class="badge ' + row[1] + '">' + row[2] + '</span>' +
    '</div>';
  }).join('');

  // Active campaigns mini-bar
  var sendingList = data ? (data.sending_campaigns || []) : [];
  var campBar = activeCamps > 0
    ? '<div style="margin:10px 0 4px">' +
        '<div style="font-size:11px;font-weight:600;color:var(--text-dim);margin-bottom:5px">' +
          '\u25b6 ' + activeCamps + ' campaign' + (activeCamps > 1 ? 's' : '') + ' sending now' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:3px">' +
          sendingList.map(function(c) {
            return '<button onclick="_campView(' + c.id + ')" style="background:none;border:none;cursor:pointer;' +
              'text-align:left;padding:3px 8px;border-radius:4px;font-size:12px;color:var(--accent);' +
              'font-family:var(--font);transition:background .12s;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%"' +
              ' onmouseenter="this.style.background=\'var(--surface3)\'" onmouseleave="this.style.background=\'none\'"' +
              ' title="View ' + escHtml(c.name) + '">' +
              '\u2192 ' + escHtml(c.name) +
            '</button>';
          }).join('') +
        '</div>' +
      '</div>'
    : '';

  return rowsHtml +
    campBar +
    '<div style="margin-top:12px;display:flex;gap:8px">' +
      '<button class="btn btn-secondary btn-sm" onclick="navigate(\'smtp\')">Manage SMTP \u2192</button>' +
      '<button class="btn btn-secondary btn-sm" onclick="navigate(\'analytics\')">Full analytics \u2192</button>' +
    '</div>';
}
// ─── Dashboard: Failed emails drill-down ──────────────────────────────────────

async function _dashViewFailedLog() {
  var existing = document.getElementById('dashFailedModal');
  if (existing) existing.remove();

  var el = document.createElement('div');
  el.id = 'dashFailedModal';
  el.className = 'modal-overlay';
  el.innerHTML =
    '<div class="modal modal-lg" style="width:660px">' +
      '<div class="modal-header">' +
        '<div>' +
          '<span class="modal-title">Recent Delivery Failures</span>' +
          '<div style="font-size:11px;color:var(--text-dim);margin-top:2px">SMTP errors from all campaigns</div>' +
        '</div>' +
        '<button class="modal-close" onclick="closeModal(\'dashFailedModal\')">&times;</button>' +
      '</div>' +
      '<div class="modal-body" id="dashFailedBody" style="padding:0">' + spinner() + '</div>' +
      '<div class="modal-footer">' +
        '<button class="btn btn-secondary btn-sm" onclick="navigate(\'campaigns\');closeModal(\'dashFailedModal\')">View all campaigns →</button>' +
        '<button class="btn btn-secondary btn-sm" onclick="closeModal(\'dashFailedModal\')">Close</button>' +
      '</div>' +
    '</div>';
  el.addEventListener('click', function(e) { if (e.target === el) closeModal('dashFailedModal'); });
  document.body.appendChild(el);
  openModal('dashFailedModal');

  try {
    // Pull recent campaigns with failures
    var camps = await GET('/api/v1/campaigns/?page=1&page_size=50&status=completed');
    var list  = Array.isArray(camps) ? camps : (camps.campaigns || []);
    var failed = list.filter(function(c){ return (c.failed_count||0) > 0; })
      .sort(function(a,b){ return (b.failed_count||0)-(a.failed_count||0); })
      .slice(0, 15);

    var body = document.getElementById('dashFailedBody');
    if (!body) return;

    if (failed.length === 0) {
      body.innerHTML = '<div class="empty-state" style="padding:40px 20px">' +
        '<p style="color:var(--green);font-size:14px;font-weight:600">✓ No delivery failures found!</p>' +
        '<p style="color:var(--text-dim);font-size:12px;margin-top:6px">Your campaigns are delivering cleanly.</p>' +
      '</div>';
      return;
    }

    var rows = failed.map(function(c) {
      var rate = c.total_recipients > 0 ? Math.round(c.failed_count / c.total_recipients * 100) : 0;
      var rateColor = rate > 10 ? 'var(--red)' : rate > 5 ? 'var(--orange)' : 'var(--yellow)';
      return '<tr>' +
        '<td style="font-weight:600;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(c.name) + '">' + escHtml(c.name) + '</td>' +
        '<td class="mono text-red" style="font-weight:700">' + fmtNum(c.failed_count) + '</td>' +
        '<td><span style="color:' + rateColor + ';font-family:var(--mono);font-size:12px;font-weight:600">' + rate + '%</span></td>' +
        '<td class="text-dim" style="font-size:11px">' + fmtDate(c.created_at) + '</td>' +
        '<td>' +
          '<button class="btn btn-ghost btn-sm" onclick="closeModal(\'dashFailedModal\');setTimeout(function(){_campViewFailed(' + c.id + ',\'' + escHtml(c.name).replace(/'/g,"\\'") + '\')},200)">View errors</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    var totalFailed = failed.reduce(function(a,c){ return a+(c.failed_count||0); }, 0);

    body.innerHTML =
      '<div style="padding:10px 20px;background:var(--surface2);border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px">' +
        '<span style="background:var(--red-bg);color:var(--red);border:1px solid rgba(248,81,73,.25);border-radius:6px;padding:3px 10px;font-size:12px;font-weight:600">' + fmtNum(totalFailed) + ' total failures</span>' +
        '<span style="font-size:12px;color:var(--text-dim)">across ' + failed.length + ' campaign' + (failed.length>1?'s':'') + '</span>' +
      '</div>' +
      '<div style="max-height:400px;overflow-y:auto"><table style="width:100%;border-collapse:collapse">' +
        '<thead><tr style="background:var(--surface2);border-bottom:1px solid var(--border)">' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;text-align:left">Campaign</th>' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;text-align:left">Failed</th>' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;text-align:left">Rate</th>' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;text-align:left">Date</th>' +
          '<th></th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>';
  } catch(e) {
    var b = document.getElementById('dashFailedBody');
    if (b) b.innerHTML = '<div class="error-state" style="margin:20px">Could not load failure data.</div>';
  }
}