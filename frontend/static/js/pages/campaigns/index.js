// File: emailer/frontend/static/js/pages/campaigns/index.js
// ═══════════════════════════════════════════════════════
//  CAMPAIGNS  –  pages/campaigns/index.js
// ═══════════════════════════════════════════════════════

var _campaignPage   = 1;
var _campaignStatus = '';
var _campaignSearch = '';
var _campaigns      = [];
var _campListTimer  = null;   // background poller — refreshes list while any campaign is sending
var _campSearchTimer = null;

// Start/stop the list poller based on whether any campaign is still sending.
function _campListPollSync() {
  var hasSending = _campaigns.some(function(c) { return c.status === 'sending'; });
  if (hasSending && !_campListTimer) {
    _campListTimer = setInterval(function() {
      // Stop immediately if we navigated away
      if (typeof currentPage !== 'undefined' && currentPage !== 'campaigns') {
        clearInterval(_campListTimer); _campListTimer = null; return;
      }
      _renderCampaigns();
    }, 5000);
  } else if (!hasSending && _campListTimer) {
    clearInterval(_campListTimer);
    _campListTimer = null;
  }
}

async function page_campaigns() {
  _campaignPage   = 1;
  _campaignStatus = '';

  setTopbarAction(
    '<button class="btn btn-primary" onclick="navigate(\'compose\')">' +
      '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
      'New Campaign' +
 //     '<kbd style="margin-left:6px;font-size:10px;opacity:.55;font-family:var(--mono);font-weight:400;background:rgba(255,255,255,.12);border-radius:3px;padding:1px 4px">N</kbd>' +
    '</button>'
  );

  // Keyboard shortcuts
  _pageCleanup = function() {
    document.removeEventListener('keydown', _campKeyHandler);
    if (_campListTimer) { clearInterval(_campListTimer); _campListTimer = null; }
  };
  document.addEventListener('keydown', _campKeyHandler);

  await _renderCampaigns();
}

function _campKeyHandler(e) {
  if (currentPage !== 'campaigns') return;
  if (['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)) return;
  if (e.key === 'n' || e.key === 'N') { navigate('compose'); return; }
  if (e.key === '/') {
    e.preventDefault();
    var s = document.getElementById('campSearch');
    if (s) s.focus();
  }
}

async function _renderCampaigns() {
  var qs = '?page=' + _campaignPage + '&page_size=20';
  if (_campaignStatus) qs += '&status=' + _campaignStatus;
  if (_campaignSearch) qs += '&search=' + encodeURIComponent(_campaignSearch);

  var data = await GET('/api/v1/campaigns/' + qs);
  _campaigns = data.campaigns || data || [];
  var total  = data.total || _campaigns.length;

  var rows = _campaigns.length === 0
    ? '<tr><td colspan="11">' + _campEmptyState() + '</td></tr>'
    : _campaigns.map(function(c) {
        var sentPct  = c.total_recipients > 0 ? Math.round((c.sent_count||0) / c.total_recipients * 100) : 0;
        var openRate = c.sent_count > 0 ? Math.round((c.opened_count||0) / c.sent_count * 100) : 0;

        var progress = c.total_recipients > 0
          ? '<div style="display:flex;align-items:center;gap:6px">' +
              '<div class="progress" style="width:56px"><div class="progress-bar progress-bar-blue" style="width:' + sentPct + '%"></div></div>' +
              '<span class="mono text-dim" style="font-size:10px">' + sentPct + '%</span>' +
            '</div>'
          : '<span class="text-dim">—</span>';

        var openCell = c.sent_count > 0
          ? '<div style="display:flex;align-items:center;gap:5px">' +
              '<span class="text-green mono" style="font-size:12px">' + fmtNum(c.opened_count||0) + '</span>' +
              '<span class="text-dim" style="font-size:10px">(' + openRate + '%)</span>' +
            '</div>'
          : '<span class="text-dim">—</span>';

        // Clickable failed count
        var failedCell = (c.failed_count||0) > 0
          ? '<button style="background:none;border:none;cursor:pointer;color:var(--red);font-family:var(--mono);font-size:12.5px;padding:0;text-decoration:underline dotted;transition:opacity .15s" ' +
              'onmouseenter="this.style.opacity=\'.6\'" onmouseleave="this.style.opacity=\'1\'" ' +
              'onclick="_campViewFailed(' + c.id + ',\'' + escHtml(c.name).replace(/'/g,"\\'") + '\')" title="View failure details">' +
              fmtNum(c.failed_count) +
            '</button>'
          : '<span class="text-dim">0</span>';

        return '<tr>' +
          '<td class="mono text-dim" style="font-size:11px">#' + c.id + '</td>' +
          '<td style="font-weight:600;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(c.name) + '">' + escHtml(c.name) + '</td>' +
          '<td>' + campaignStatusBadge(c.status) + '</td>' +
          '<td class="text-dim mono" style="font-size:12px">' + fmtNum(c.total_recipients||0) + '</td>' +
          '<td>' + progress + '</td>' +
          '<td>' + openCell + '</td>' +
          '<td class="text-dim mono" style="font-size:12px">' + fmtNum(c.clicked_count||0) + '</td>' +
          '<td>' + failedCell + '</td>' +
          '<td class="text-dim" style="font-size:12px">' + escHtml(c.created_by_full_name || c.created_by_username || '—') + '</td>' +
          '<td class="text-dim" style="font-size:12px">' + fmtDate(c.created_at) + '</td>' +
          '<td>' + _campaignActions(c) + '</td>' +
        '</tr>';
      }).join('');

  setContent(
    '<div class="filter-bar">' +
      '<div style="position:relative;flex:1;min-width:200px">' +
        '<svg style="position:absolute;left:9px;top:50%;transform:translateY(-50%);width:13px;height:13px;stroke:var(--text-xs);fill:none;stroke-width:2;pointer-events:none" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
        '<input class="search-input" style="padding-left:30px;width:100%" placeholder="Search campaigns…" id="campSearch" value="' + escHtml(_campaignSearch) + '" oninput="_campSearchDebounce(this.value)">' +
      '</div>' +
      '<select class="form-select" style="width:140px" onchange="_campaignStatus=this.value;_campaignPage=1;_renderCampaigns()">' +
        '<option value="">All Status</option>' +
        '<option value="draft">Draft</option>' +
        '<option value="scheduled">Scheduled</option>' +
        '<option value="sending">Sending</option>' +
        '<option value="paused">Paused</option>' +
        '<option value="completed">Completed</option>' +
        '<option value="failed">Failed</option>' +
      '</select>' +
    '</div>' +

    '<div class="table-wrap"><table>' +
      '<thead><tr><th>#</th><th>Name</th><th>Status</th><th>Recipients</th><th>Progress</th><th>Opens</th><th>Clicks</th><th>Failed</th><th>Created By</th><th>Created</th><th>Actions</th></tr></thead>' +
      '<tbody id="campTbody">' + rows + '</tbody>' +
    '</table></div>' +
    paginationHtml(_campaignPage, total, 20, '_campGoPage')
  );

  var sel = document.querySelector('.filter-bar select');
  if (sel) sel.value = _campaignStatus;


  // Start or stop the background list poller depending on whether any
  // campaign is currently sending.
  _campListPollSync();
}

function _campEmptyState() {
  var icon = '<svg viewBox="0 0 24 24" style="width:36px;height:36px;stroke:var(--text-xs);fill:none;stroke-width:1.5;margin-bottom:12px"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>';
  var msg  = _campaignStatus ? 'No ' + _campaignStatus + ' campaigns found.' : 'No campaigns yet. Create your first one to get started.';
  return '<div class="empty-state"><div>' + icon + '</div><p style="margin-bottom:16px">' + escHtml(msg) + '</p>' +
    '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">' +
      '<button class="btn btn-primary btn-sm" onclick="navigate(\'compose\')">Create campaign</button>' +
      (_campaignStatus ? '<button class="btn btn-secondary btn-sm" onclick="_campaignStatus=\'\';_renderCampaigns()">Clear filter</button>' : '') +
      '<button class="btn btn-secondary btn-sm" onclick="navigate(\'recipients\')">Import contacts</button>' +
    '</div></div>';
}

function _campSearchDebounce(q) {
  clearTimeout(_campSearchTimer);
  _campSearchTimer = setTimeout(function() {
    _campaignSearch = q.trim();
    _campaignPage = 1;
    _renderCampaigns();
  }, 350);
}

function _filterCampaigns(q) {
  // kept for any legacy calls; routes through debounce
  _campSearchDebounce(q);
}

function _campaignActions(c) {
  var isAdminOrOwner = currentUser && (currentUser.role === 'admin' || currentUser.id === c.created_by);
  var isAdmin        = currentUser && currentUser.role === 'admin';
  var btns = [];

  btns.push('<button class="btn btn-ghost btn-sm" onclick="_campView(' + c.id + ')" title="View live stats">View</button>');

  if (c.status === 'draft' || c.status === 'scheduled') {
    btns.push('<button class="btn btn-success btn-sm" onclick="_campSend(' + c.id + ')">Send</button>');
    btns.push('<button class="btn btn-secondary btn-sm" onclick="navigate(\'compose\',{id:' + c.id + '})">Edit</button>');
  }
  if (c.status === 'sending') {
    btns.push('<button class="btn btn-secondary btn-sm" onclick="_campPause(' + c.id + ')">Pause</button>');
    btns.push('<button class="btn btn-danger btn-sm" onclick="_campCancel(' + c.id + ')">Cancel</button>');
  }
  if (c.status === 'paused') {
    btns.push('<button class="btn btn-success btn-sm" onclick="_campResume(' + c.id + ')">Resume</button>');
    if (isAdminOrOwner && (c.failed_count || 0) > 0) btns.push('<button class="btn btn-secondary btn-sm" onclick="_campRetry(' + c.id + ')">Retry Failed</button>');
    btns.push('<button class="btn btn-danger btn-sm" onclick="_campCancel(' + c.id + ')">Cancel</button>');
  }
  if (c.status === 'completed' || c.status === 'failed' || c.status === 'cancelled') {
    var hasFailed = (c.failed_count || 0) > 0;
    var allSent   = (c.total_recipients || 0) > 0 && (c.sent_count || 0) >= (c.total_recipients || 0);
    if (isAdminOrOwner && (hasFailed || !allSent)) btns.push('<button class="btn btn-secondary btn-sm" onclick="_campRetry(' + c.id + ')">Retry</button>');
    //btns.push('<button class="btn btn-ghost btn-sm" onclick="_campClone(' + c.id + ')" title="Clone as draft">Clone</button>');
    if (isAdmin) btns.push('<button class="btn btn-danger btn-sm" onclick="_deleteCampaign(' + c.id + ')">Delete</button>');
  }


  return '<div style="display:flex;gap:4px;flex-wrap:wrap">' + btns.join('') + '</div>';
}

function _campGoPage(p) { _campaignPage = p; _renderCampaigns(); }

async function _campSend(id) {
  confirmDialog('Send this campaign now?', async function() {
    try {
      var r = await POST('/api/v1/campaigns/' + id + '/send');
      toastSuccess('Campaign queued: ' + fmtNum(r.recipients) + ' recipients in ' + r.batches + ' batches.');
      _renderCampaigns();
    } catch(e) { toastError(e.message); }
  });
}

async function _campPause(id)  { try { await POST('/api/v1/campaigns/' + id + '/pause');  toastSuccess('Campaign paused.');   _renderCampaigns(); } catch(e) { toastError(e.message); } }
async function _campResume(id) { try { await POST('/api/v1/campaigns/' + id + '/resume'); toastSuccess('Campaign resumed.');  _renderCampaigns(); } catch(e) { toastError(e.message); } }
async function _campRetry(id)  { try { var r = await POST('/api/v1/campaigns/' + id + '/retry-failed'); toastSuccess(r.message); _renderCampaigns(); } catch(e) { toastError(e.message); } }
async function _campClone(id)  { try { await POST('/api/v1/campaigns/' + id + '/clone'); toastSuccess('Campaign cloned as draft.'); _renderCampaigns(); } catch(e) { toastError(e.message); } }

async function _campDelete(id) {
  confirmDialog('Delete this campaign? This cannot be undone.', async function() {
    try { await DELETE('/api/v1/campaigns/' + id); toastSuccess('Campaign deleted.'); _renderCampaigns(); }
    catch(e) { toastError(e.message); }
  });
}
function _deleteCampaign(id) { _campDelete(id); }

async function _campCancel(id) {
  confirmDialog('Cancel this campaign? Emails already queued may still be sent. This cannot be undone.', async function() {
    try { await POST('/api/v1/campaigns/' + id + '/cancel'); toastSuccess('Campaign cancelled.'); _renderCampaigns(); }
    catch(e) { toastError(e.message); }
  });
}

// ─── Failed Emails Drill-Down ─────────────────────────────────────────────────

async function _campViewFailed(id, name) {
  var existingModal = document.getElementById('campFailedModal');
  if (existingModal) existingModal.remove();

  var el = document.createElement('div');
  el.id        = 'campFailedModal';
  el.className = 'modal-overlay';
  el.innerHTML =
    '<div class="modal modal-lg" style="width:620px">' +
      '<div class="modal-header">' +
        '<div>' +
          '<span class="modal-title">Failed Emails</span>' +
          '<div style="font-size:11px;color:var(--text-dim);margin-top:2px">' + escHtml(name) + '</div>' +
        '</div>' +
        '<button class="modal-close" onclick="closeModal(\'campFailedModal\')">&times;</button>' +
      '</div>' +
      '<div class="modal-body" id="campFailedBody" style="padding:0">' + spinner() + '</div>' +
      '<div class="modal-footer" style="justify-content:space-between">' +
        '<span style="font-size:11px;color:var(--text-dim)">Most recent failures</span>' +
        '<div style="display:flex;gap:8px">' +
          '<button class="btn btn-secondary btn-sm" onclick="_campRetry(' + id + ');closeModal(\'campFailedModal\')">Retry All Failed</button>' +
          '<button class="btn btn-secondary btn-sm" onclick="closeModal(\'campFailedModal\')">Close</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  el.addEventListener('click', function(e) { if (e.target === el) closeModal('campFailedModal'); });
  document.body.appendChild(el);
  openModal('campFailedModal');

  try {
    var stats = await GET('/api/v1/campaigns/' + id + '/stats');
    var body  = document.getElementById('campFailedBody');
    if (!body) return;

    var failed = stats.failed || 0;
    if (failed === 0) {
      body.innerHTML = '<div class="empty-state" style="padding:40px 20px"><p style="color:var(--green)">✓ No failures found.</p></div>';
      return;
    }

    // Try detailed logs; gracefully fall back to summary
    var logs = [];
    try { logs = await GET('/api/v1/campaigns/' + id + '/logs?status=failed&page_size=50'); } catch(e) {}
    if (!Array.isArray(logs)) logs = logs && logs.items ? logs.items : [];

    var rows = logs.length > 0
      ? logs.map(function(log) {
          return '<tr>' +
            '<td style="font-weight:500;font-size:12px">' + escHtml(log.to_email || log.email || '—') + '</td>' +
            '<td class="text-dim" style="font-size:11px;max-width:260px;word-break:break-word">' + escHtml(log.error || log.error_message || '—') + '</td>' +
            '<td class="text-dim mono" style="white-space:nowrap;font-size:11px">' + fmtAgo(log.sent_at || log.failed_at) + '</td>' +
          '</tr>';
        }).join('')
      : '<tr><td colspan="3"><div style="padding:24px;text-align:center;color:var(--text-dim)">' +
          '<div style="font-size:28px;font-weight:700;color:var(--red);font-family:var(--mono);margin-bottom:6px">' + fmtNum(failed) + '</div>' +
          '<div>failures — detailed logs not available via this endpoint.</div>' +
        '</div></td></tr>';

    body.innerHTML =
      '<div style="padding:10px 20px;background:var(--surface2);border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px">' +
        '<span style="background:var(--red-bg);color:var(--red);border:1px solid rgba(248,81,73,.25);border-radius:6px;padding:3px 10px;font-size:12px;font-weight:600">' + fmtNum(failed) + ' failed</span>' +
        '<span style="font-size:12px;color:var(--text-dim)">' + pct(failed, stats.total_recipients||failed) + ' failure rate</span>' +
      '</div>' +
      '<div style="max-height:360px;overflow-y:auto"><table style="width:100%;border-collapse:collapse">' +
        '<thead><tr style="background:var(--surface2);border-bottom:1px solid var(--border)">' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;text-align:left">Email</th>' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;text-align:left">Error</th>' +
          '<th style="padding:8px 14px;font-size:11px;font-weight:700;color:var(--text-dim);text-transform:uppercase;letter-spacing:.05em;text-align:left">When</th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>';
  } catch(e) {
    var b = document.getElementById('campFailedBody');
    if (b) b.innerHTML = '<div class="error-state" style="margin:20px">Could not load failure data.</div>';
  }
}

// ─── Live Campaign Stats Modal ────────────────────────────────────────────────

var _campStatsTimer      = null;
var _campStatsId         = null;
var _campStatsTemplateId = null;
var _campStatsName       = null;

function _campView(id) {
  _campStatsId             = id;
  _campStatsTemplateId     = null;
  _campStatsName           = null;
  _csTplLoaded             = false;

  // Always rebuild so tab state is fresh
  var existing = document.getElementById('campStatsModal');
  if (existing) existing.remove();

  var el = document.createElement('div');
  el.id        = 'campStatsModal';
  el.className = 'modal-overlay';
  el.innerHTML =
    '<div class="modal modal-lg" style="width:680px;display:flex;flex-direction:column;max-height:92vh">' +
      '<div class="modal-header" style="flex-shrink:0">' +
        '<span class="modal-title" id="csTitle">Campaign Stats</span>' +
        '<button class="modal-close" onclick="_campStatsClose()">&times;</button>' +
      '</div>' +

      // Tab bar — Template tab hidden until we know there's a template
      '<div id="csTabBar" style="display:flex;border-bottom:1px solid var(--border);background:var(--surface2);padding:0 20px;flex-shrink:0">' +
        '<button id="csTabStats" onclick="_csTab(\'stats\')" style="padding:10px 16px;font-size:12px;font-weight:600;border:none;background:none;cursor:pointer;border-bottom:2px solid var(--accent);color:var(--text);margin-bottom:-1px;transition:color .15s">Stats</button>' +
        '<button id="csTabTpl" onclick="_csTab(\'template\')" style="padding:10px 16px;font-size:12px;font-weight:600;border:none;background:none;cursor:pointer;border-bottom:2px solid transparent;color:var(--text-dim);margin-bottom:-1px;transition:color .15s;display:none">Template</button>' +
      '</div>' +

      // Stats panel
      '<div id="csBody" style="padding:24px 24px 8px;flex:1;overflow-y:auto">' + spinner() + '</div>' +

      // FIX: fixed height + overflow-y:auto so the panel itself scrolls the full email
      '<div id="csTplPanel" style="height:600px;overflow-y:auto;display:none;flex-direction:column;flex-shrink:0">' +
        '<div id="csTplPanelHtml" style="width:100%">' +
          '<iframe id="csTplFrame" style="width:100%;border:none;display:block;min-height:600px" sandbox="allow-same-origin"></iframe>' +
        '</div>' +
        '<div id="csTplPanelText" style="flex:1;overflow-y:auto;padding:20px;display:none">' +
          '<pre id="csTplTextPre" style="white-space:pre-wrap;font-family:var(--mono);font-size:12px;color:var(--text);margin:0"></pre>' +
        '</div>' +
      '</div>' +

      '<div class="modal-footer" style="flex-shrink:0;justify-content:space-between">' +
        '<span id="csLastUpdated" style="font-size:11px;color:var(--text-dim)"></span>' +
        '<button class="btn btn-secondary btn-sm" onclick="_campStatsClose()">Close</button>' +
      '</div>' +
    '</div>';
  el.addEventListener('click', function(e) { if (e.target === el) _campStatsClose(); });
  document.body.appendChild(el);

  openModal('campStatsModal');
  _campStatsFetch();

  clearInterval(_campStatsTimer);
  _campStatsTimer = setInterval(function() {
    var modal = document.getElementById('campStatsModal');
    if (!modal || !modal.classList.contains('open')) { clearInterval(_campStatsTimer); return; }
    _campStatsFetch();
  }, 2000);
}

// Switch between Stats / Template tabs
function _csTab(tab) {
  var statsBody  = document.getElementById('csBody');
  var tplPanel   = document.getElementById('csTplPanel');
  var tabStats   = document.getElementById('csTabStats');
  var tabTpl     = document.getElementById('csTabTpl');

  if (tab === 'stats') {
    if (statsBody)  { statsBody.style.display  = '';     statsBody.style.flex = '1'; }
    if (tplPanel)   { tplPanel.style.display   = 'none'; }
    if (tabStats)   { tabStats.style.borderBottomColor = 'var(--accent)'; tabStats.style.color = 'var(--text)'; }
    if (tabTpl)     { tabTpl.style.borderBottomColor   = 'transparent';   tabTpl.style.color   = 'var(--text-dim)'; }
  } else {
    if (statsBody)  { statsBody.style.display  = 'none'; }
    if (tplPanel)   { tplPanel.style.display   = 'block'; }
    if (tabStats)   { tabStats.style.borderBottomColor = 'transparent';   tabStats.style.color = 'var(--text-dim)'; }
    if (tabTpl)     { tabTpl.style.borderBottomColor   = 'var(--accent)'; tabTpl.style.color   = 'var(--text)'; }
    _csLoadTemplate();
  }
}

var _csTplLoaded = false;
function _csLoadTemplate() {
  if (_csTplLoaded || !_campStatsTemplateId) return;
  _csTplLoaded = true;

  var htmlPanel = document.getElementById('csTplPanelHtml');
  if (htmlPanel) htmlPanel.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:200px">' + spinner() + '</div>';

  GET('/api/v1/templates/' + _campStatsTemplateId).then(function(tpl) {
    var hasHtml = !!(tpl.html_content || '').trim();
    var hasText = !!(tpl.text_content || '').trim();

    var panelHtml = document.getElementById('csTplPanelHtml');
    var textPanel = document.getElementById('csTplPanelText');
    var textPre   = document.getElementById('csTplTextPre');

    if (hasHtml) {
      if (panelHtml) {
        panelHtml.style.display = 'block';
        panelHtml.innerHTML = '<iframe id="csTplFrame" style="width:100%;border:none;display:block;min-height:600px" sandbox="allow-same-origin"></iframe>';

        var frame = document.getElementById('csTplFrame');
        if (frame) {
          var doc = frame.contentDocument || frame.contentWindow.document;
          doc.open();
          doc.write(tpl.html_content);
          doc.close();

          // Expand iframe to its full content height so the parent panel scrolls.
          // Poll repeatedly to catch images/fonts that load after doc.write.
          var attempts = 0;
          var resizeFrame = function() {
            try {
              var inner = frame.contentDocument || frame.contentWindow.document;
              var h = Math.max(
                inner.documentElement ? inner.documentElement.scrollHeight : 0,
                inner.body ? inner.body.scrollHeight : 0
              );
              if (h > 100) frame.style.height = h + 'px';
            } catch(e) {}
            if (++attempts < 30) setTimeout(resizeFrame, 150);
          };
          setTimeout(resizeFrame, 100);
        }
      }
      if (textPanel) textPanel.style.display = 'none';

    } else if (hasText) {
      // No HTML — show plain text
      if (panelHtml) panelHtml.style.display = 'none';
      if (textPanel) textPanel.style.display = 'block';
      if (textPre)   textPre.textContent = tpl.text_content || '';

    } else {
      if (panelHtml) panelHtml.innerHTML = '<div style="padding:20px;color:var(--text-dim);font-size:12px">No content available.</div>';
    }

  }).catch(function() {
    var panelHtml = document.getElementById('csTplPanelHtml');
    if (panelHtml) panelHtml.innerHTML = '<div class="error-state" style="margin:20px">Could not load template.</div>';
  });
}


function _campStatsClose() {
  closeModal('campStatsModal');
  clearInterval(_campStatsTimer);
  _campStatsTimer = null;
}

async function _campStatsFetch() {
  var data;
  try { data = await GET('/api/v1/campaigns/' + _campStatsId + '/stats'); } catch(e) { return; }

  var body  = document.getElementById('csBody');
  var title = document.getElementById('csTitle');
  var lu    = document.getElementById('csLastUpdated');
  if (!body) return;

  title.textContent = data.name || ('Campaign #' + _campStatsId);
  lu.textContent    = 'Updated ' + new Date().toLocaleTimeString();

  // Show Template tab (and tab bar) only if campaign has a linked template
  _campStatsTemplateId = data.template_id || null;
  _campStatsName       = data.name || ('Campaign #' + _campStatsId);
  var tabTpl = document.getElementById('csTabTpl');
  var tabBar = document.getElementById('csTabBar');
  if (tabTpl) tabTpl.style.display = _campStatsTemplateId ? '' : 'none';
  if (tabBar) tabBar.style.display = _campStatsTemplateId ? '' : 'none';

  var total     = data.total_recipients || 0;
  var sent      = data.sent      || 0;
  var delivered = data.delivered || 0;
  var failed    = data.failed    || 0;
  var opened    = data.opened    || 0;
  var clicked   = data.clicked   || 0;
  var queued    = data.queued    || 0;
  var pctVal    = data.progress_pct || 0;

  var active = data.status === 'sending';
  if (!active) {
    clearInterval(_campStatsTimer);
    _campStatsTimer = null;
    // The campaign just finished — refresh the list row so it shows the
    // correct final status and counts without needing a page reload.
    _renderCampaigns();
  }

  body.innerHTML =
    '<div style="display:flex;align-items:center;gap:10px;margin-bottom:20px;flex-wrap:wrap">' +
      campaignStatusBadge(data.status) +
      (active ? '<span style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--accent)"><span style="width:7px;height:7px;border-radius:50%;background:var(--accent);animation:cs-pulse 1s infinite"></span>Live</span>' : '') +
      (data.status === 'scheduled' && data.scheduled_at ? '<span style="font-size:11px;color:var(--yellow)">⏰ ' + _fmtScheduled(data.scheduled_at) + '</span>' : '') +
      (data.started_at   ? '<span style="font-size:11px;color:var(--text-dim)">Started '   + fmtDateTime(data.started_at)   + '</span>' : '') +
      (data.completed_at ? '<span style="font-size:11px;color:var(--text-dim)">Completed ' + fmtDateTime(data.completed_at) + '</span>' : '') +
    '</div>' +

    '<div style="margin-bottom:20px">' +
      '<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-dim);margin-bottom:6px">' +
        '<span>Send progress</span><span>' + pctVal + '% &nbsp;(' + fmtNum(sent) + ' / ' + fmtNum(total) + ')</span>' +
      '</div>' +
      '<div style="height:10px;border-radius:6px;background:var(--surface3);overflow:hidden;position:relative">' +
        '<div style="height:100%;border-radius:6px;background:var(--accent);width:' + Math.min(pctVal,100) + '%;transition:width .4s"></div>' +
        (failed > 0 ? '<div style="position:absolute;top:0;right:0;height:100%;border-radius:0 6px 6px 0;background:var(--red);width:' + Math.min(failed/Math.max(total,1)*100,100) + '%"></div>' : '') +
      '</div>' +
    '</div>' +

    '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:20px">' +
      _csTile('Total',     fmtNum(total),     'var(--text-dim)') +
      _csTile('Queued',    fmtNum(queued),    'var(--text-dim)') +
      _csTile('Sent',      fmtNum(sent),      'var(--accent)')   +
      _csTile('Delivered', fmtNum(delivered), 'var(--green)')    +
      _csTile('Failed',    fmtNum(failed),    failed > 0 ? 'var(--red)' : 'var(--text-dim)', failed > 0 ? _campStatsId : null, data.name || '') +
      _csTile('Opened',    fmtNum(opened),    'var(--violet)')   +
      _csTile('Clicked',   fmtNum(clicked),   'var(--yellow)')   +
      _csTile('Open Rate', total > 0 ? pct_(opened, sent)  : '—', 'var(--text-dim)') +
      _csTile('CTR',       sent  > 0 ? pct_(clicked, sent) : '—', 'var(--text-dim)') +
    '</div>' +

    '<style>@keyframes cs-pulse{0%,100%{opacity:1}50%{opacity:.3}}</style>';
}

function _csTile(label, value, color, failId, failName) {
  var clickable = failId ? ' onclick="_campStatsClose();setTimeout(function(){_campViewFailed(' + failId + ',\'' + escHtml(failName||'').replace(/'/g,"\\'") + '\')},220)" title="Click to view failures" style="cursor:pointer;border-color:rgba(248,81,73,.35)"' : '';
  return '<div style="background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:12px 14px"' + clickable + '>' +
    '<div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">' + label + (failId ? ' <span style="opacity:.6">↗</span>' : '') + '</div>' +
    '<div style="font-size:20px;font-weight:700;color:' + color + '">' + value + '</div>' +
  '</div>';
}

function pct_(a, b) { return b > 0 ? Math.round(a / b * 100) + '%' : '0%'; }

function _fmtScheduled(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('en-US', {
    month:'short', day:'numeric', year:'numeric',
    hour:'2-digit', minute:'2-digit', timeZoneName:'short',
  });
}