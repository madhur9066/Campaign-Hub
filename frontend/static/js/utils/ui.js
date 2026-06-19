// File: emailer/frontend/static/js/utils/ui.js
// ═══════════════════════════════════════════════════════
//  UI UTILS  –  utils/ui.js
// ═══════════════════════════════════════════════════════

/* ── HTML helpers ── */
function escHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;');
}

function setContent(html) {
  var area = document.getElementById('contentArea');
  if (!area) return;
  area.innerHTML = html;
  // Always restore visibility — guards against the router fade-out race
  // where real data arrives before the 120 ms opacity transition completes.
  area.style.opacity = '1';
}

function emptyState(msg, icon) {
  var svg = icon || '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
  return '<div class="empty-state">' + svg + '<p>' + escHtml(msg) + '</p></div>';
}

function errorState(msg) {
  return '<div class="error-state">\u26a0 ' + escHtml(msg) + '</div>';
}

function spinner() {
  return '<div class="spinner-wrap"><div class="spinner"></div></div>';
}

/* ── Skeleton screens ── */
function skeletonLine(w, h) {
  w = w || '100%'; h = h || '13px';
  return '<div class="skel" style="width:' + w + ';height:' + h + ';border-radius:4px"></div>';
}

function skeletonDashboard() {
  function card(lines) {
    return '<div class="card" style="margin-bottom:0">' + lines.join('') + '</div>';
  }
  var statCards = [1,2,3,4].map(function() {
    return '<div class="stat-card">' +
      skeletonLine('55%', '11px') +
      '<div style="margin:8px 0 6px">' + skeletonLine('65%', '28px') + '</div>' +
      skeletonLine('40%', '10px') +
    '</div>';
  }).join('');

  var chartCard = card([
    skeletonLine('30%', '13px'),
    '<div style="margin-top:14px">' + skeletonLine('100%', '100px') + '</div>',
  ]);

  var statusCard = card(
    [1,2,3,4,5,6].map(function() {
      return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">' +
        skeletonLine('45%', '12px') +
        '<div style="width:70px">' + skeletonLine('70px', '20px') + '</div>' +
      '</div>';
    })
  );

  var tableRows = [1,2,3,4,5].map(function() {
    return '<tr>' +
      ['40px','140px','120px','70px','60px'].map(function(w) {
        return '<td><div class="skel" style="width:' + w + ';height:12px;border-radius:3px"></div></td>';
      }).join('') +
    '</tr>';
  }).join('');

  return '<div class="stat-grid">' + statCards + '</div>' +
    '<div class="page-grid" style="margin-bottom:20px">' + chartCard + statusCard + '</div>' +
    '<div class="table-wrap"><table>' +
      '<thead><tr>' + ['#','Recipient','Campaign','Status','When'].map(function(h) {
        return '<th>' + h + '</th>';
      }).join('') + '</tr></thead>' +
      '<tbody>' + tableRows + '</tbody>' +
    '</table></div>';
}

function skeletonTable(cols, rows) {
  rows = rows || 6;
  var headerCells = cols.map(function(c) { return '<th>' + c + '</th>'; }).join('');
  var bodyRows = Array(rows).fill(0).map(function() {
    return '<tr>' + cols.map(function() {
      return '<td><div class="skel" style="width:' + (50 + Math.random()*40|0) + '%;height:12px;border-radius:3px"></div></td>';
    }).join('') + '</tr>';
  }).join('');
  return '<div class="table-wrap"><table>' +
    '<thead><tr>' + headerCells + '</tr></thead>' +
    '<tbody>' + bodyRows + '</tbody>' +
  '</table></div>';
}

/* ── Toast notifications ── */
function toast(msg, type) {
  type = type || 'info';
  var area = document.getElementById('toastArea');
  var t = document.createElement('div');
  t.className = 'toast toast-' + type;
  t.setAttribute('role', 'alert');
  t.setAttribute('aria-live', 'polite');
  t.innerHTML =
    '<span class="toast-msg">' + escHtml(msg) + '</span>' +
    '<button class="toast-dismiss" onclick="this.parentElement._dismissToast()" aria-label="Dismiss">' +
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">' +
        '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>' +
      '</svg>' +
    '</button>';

  function dismiss() {
    t.style.opacity    = '0';
    t.style.transform  = 'translateX(20px)';
    t.style.transition = 'all .2s';
    setTimeout(function() { t.remove(); }, 220);
  }
  t._dismissToast = dismiss;

  area.appendChild(t);
  setTimeout(dismiss, 4000);
}

function toastSuccess(msg) { toast(msg, 'success'); }
function toastError(msg)   { toast(msg, 'error');   }
function toastInfo(msg)    { toast(msg, 'info');    }

/* ── Modal helpers ── */
function openModal(id) {
  var el = document.getElementById(id);
  if (el) el.classList.add('open');
}
function closeModal(id) {
  var el = document.getElementById(id);
  if (el) el.classList.remove('open');
}
function closeAllModals() {
  document.querySelectorAll('.modal-overlay.open').forEach(function(m) { m.classList.remove('open'); });
}

// Close topmost open modal on Escape. stopPropagation so nested modals
// (e.g. a confirm inside a form modal) close one at a time without
// triggering the outer modal's own Escape handler.
document.addEventListener('keydown', function(e) {
  if (e.key !== 'Escape') return;
  var open = document.querySelectorAll('.modal-overlay.open');
  if (!open.length) return;
  e.stopPropagation();
  open[open.length - 1].classList.remove('open');
});

/* ── Date/time formatters ── */
function fmtDate(ts) {
  if (!ts) return '\u2014';
  var d = new Date(ts);
  return d.toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' });
}

function fmtDateTime(ts) {
  if (!ts) return '\u2014';
  var d = new Date(ts);
  return d.toLocaleDateString('en-US', { month:'short', day:'numeric' }) + ' ' +
         d.toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit' });
}

function fmtAgo(ts) {
  if (!ts) return '\u2014';
  var diff = Date.now() - new Date(ts).getTime();
  var s = Math.floor(diff / 1000);
  if (s < 60)  return s + 's ago';
  var m = Math.floor(s / 60);
  if (m < 60)  return m + 'm ago';
  var h = Math.floor(m / 60);
  if (h < 24)  return h + 'h ago';
  return Math.floor(h / 24) + 'd ago';
}

function fmtNum(n) {
  if (n == null) return '0';
  return Number(n).toLocaleString();
}

function pct(a, b) {
  if (!b || b === 0) return '0%';
  return Math.round(a / b * 100) + '%';
}

/* ── Status badges ── */
function campaignStatusBadge(status) {
  var map = {
    draft:     ['gray',   'Draft'],
    scheduled: ['yellow', 'Scheduled'],
    sending:   ['blue',   'Sending'],
    paused:    ['yellow', 'Paused'],
    completed: ['green',  'Completed'],
    failed:    ['red',    'Failed'],
    cancelled: ['gray',   'Cancelled'],
  };
  var v = map[status] || ['gray', status];
  return '<span class="badge badge-' + v[0] + '">' + v[1] + '</span>';
}

function emailStatusBadge(status) {
  var map = {
    pending:      ['gray',   'Pending'],
    sent:         ['blue',   'Sent'],
    delivered:    ['cyan',   'Delivered'],
    opened:       ['green',  'Opened'],
    clicked:      ['violet', 'Clicked'],
    failed:       ['red',    'Failed'],
    bounced:      ['red',    'Bounced'],
    unsubscribed: ['yellow', 'Unsub'],
  };
  var v = map[status] || ['gray', status];
  return '<span class="badge badge-' + v[0] + '">' + v[1] + '</span>';
}

function smtpHealthBadge(status) {
  var map = {
    healthy:  ['green',  '\u25cf Healthy'],
    degraded: ['yellow', '\u25cf Degraded'],
    down:     ['red',    '\u25cf Down'],
    unknown:  ['gray',   '\u25cf Unknown'],
  };
  var v = map[status] || ['gray', status];
  return '<span class="badge badge-' + v[0] + '">' + v[1] + '</span>';
}

function roleBadge(role) {
  var map = {
    admin: ['violet', 'Admin'],
    user:  ['blue',   'User'],
  };
  var v = map[role] || ['gray', role];
  return '<span class="badge badge-' + v[0] + '">' + v[1] + '</span>';
}

/* ── HTTP helpers ── */
function getToken() {
  return localStorage.getItem('access_token') || '';
}

// Deduplicated refresh: if a refresh is already in-flight, reuse it
// so concurrent 401s don't fire multiple POST /auth/refresh calls.
var _refreshPromise = null;

async function tryRefreshToken() {
  if (_refreshPromise) return _refreshPromise;
  var refresh = localStorage.getItem('refresh_token');
  if (!refresh) return false;
  _refreshPromise = (async function() {
    try {
      var res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refresh }),
      });
      if (!res.ok) return false;
      var data = await res.json();
      localStorage.setItem('access_token', data.access_token);
      return true;
    } catch (e) {
      return false;
    } finally {
      _refreshPromise = null;
    }
  })();
  return _refreshPromise;
}

async function apiRequest(method, path, body) {
  var opts = {
    method: method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + getToken(),
    },
  };
  if (body !== undefined) opts.body = JSON.stringify(body);

  var res = await fetch(path, opts);

  if (res.status === 401) {
    var refreshed = await tryRefreshToken();
    if (refreshed) {
      opts.headers['Authorization'] = 'Bearer ' + getToken();
      res = await fetch(path, opts);
      if (res.status === 401) {
        doLogout();
        throw new Error('Session expired. Please sign in again.');
      }
    } else {
      doLogout();
      throw new Error('Session expired. Please sign in again.');
    }
  }

  if (!res.ok) {
    var err;
    try { err = await res.json(); } catch(e) { err = { detail: res.statusText }; }
    throw new Error(err.detail || JSON.stringify(err));
  }
  if (res.status === 204) return null;
  return res.json();
}

function GET(path)        { return apiRequest('GET',    path);       }
function POST(path, body) { return apiRequest('POST',   path, body); }
function PATCH(path,body) { return apiRequest('PATCH',  path, body); }
function PUT(path, body)  { return apiRequest('PUT',    path, body); }
function DELETE(path)     { return apiRequest('DELETE', path);       }

/* ── Form helpers ── */
function formData(ids) {
  var out = {};
  ids.forEach(function(id) {
    var el = document.getElementById(id);
    if (!el) return;
    if (el.type === 'checkbox') out[id] = el.checked;
    else if (el.value !== '') out[id] = el.value;
  });
  return out;
}

function setFormLoading(btnId, loading, label) {
  var btn = document.getElementById(btnId);
  if (!btn) return;
  btn.disabled    = loading;
  btn.textContent = loading ? 'Loading\u2026' : (label || btn.dataset.label || 'Submit');
}

/* ── Pagination ── */
function paginationHtml(page, total, pageSize, onClickFn) {
  var pages = Math.ceil(total / pageSize);
  if (pages <= 1) return '';
  var parts = ['<div style="display:flex;align-items:center;gap:4px;margin-top:14px;justify-content:flex-end;flex-wrap:wrap">'];

  function btn(i) {
    var cls = i === page ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
    return '<button class="' + cls + '" onclick="' + onClickFn + '(' + i + ')">' + i + '</button>';
  }
  function ellipsis() { return '<span style="padding:0 4px;color:var(--text-dim)">\u2026</span>'; }

  if (pages <= 7) {
    for (var i = 1; i <= pages; i++) parts.push(btn(i));
  } else {
    parts.push(btn(1));
    if (page > 3) parts.push(ellipsis());
    var lo = Math.max(2, page - 1), hi = Math.min(pages - 1, page + 1);
    for (var j = lo; j <= hi; j++) parts.push(btn(j));
    if (page < pages - 2) parts.push(ellipsis());
    parts.push(btn(pages));
  }

  parts.push('</div>');
  return parts.join('');
}

/* ── Confirm dialog ── */
// Keyboard-accessible: Enter = confirm, Escape = cancel.
// Cancel button is focused by default so Enter doesn't accidentally confirm.
// Supports opts: { title, confirmLabel, danger }
function confirmDialog(msg, onConfirm, opts) {
  opts = opts || {};
  var confirmLabel = opts.confirmLabel || 'Confirm';
  var confirmCls   = opts.danger !== false ? 'btn-danger' : 'btn-primary';
  var id = 'confirmModal_' + Date.now();

  var div = document.createElement('div');
  div.className = 'modal-overlay open';
  div.id = id;
  div.innerHTML =
    '<div class="modal" style="width:400px" role="dialog" aria-modal="true" aria-labelledby="' + id + '_title">' +
      '<div class="modal-header">' +
        '<span class="modal-title" id="' + id + '_title">' + escHtml(opts.title || 'Confirm') + '</span>' +
      '</div>' +
      '<div class="modal-body">' +
        '<p style="color:var(--text-dim);font-size:13px;line-height:1.55">' + escHtml(msg) + '</p>' +
      '</div>' +
      '<div class="modal-footer">' +
        '<button class="btn btn-secondary" id="' + id + '_cancel">Cancel</button>' +
        '<button class="btn ' + confirmCls + '" id="' + id + '_ok">' + escHtml(confirmLabel) + '</button>' +
      '</div>' +
    '</div>';

  document.body.appendChild(div);

  function close() { div.remove(); }

  var cancelBtn  = document.getElementById(id + '_cancel');
  var confirmBtn = document.getElementById(id + '_ok');

  cancelBtn.onclick  = close;
  confirmBtn.onclick = function() { close(); onConfirm(); };

  // Keyboard support inside the dialog
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); div.removeEventListener('keydown', onKey); }
    if (e.key === 'Enter')  { e.preventDefault(); close(); onConfirm(); div.removeEventListener('keydown', onKey); }
  }
  div.addEventListener('keydown', onKey);

  // Backdrop click = cancel
  div.addEventListener('click', function(e) { if (e.target === div) close(); });

  // Focus Cancel so accidental Enter doesn't immediately confirm
  setTimeout(function() { if (cancelBtn) cancelBtn.focus(); }, 30);
}