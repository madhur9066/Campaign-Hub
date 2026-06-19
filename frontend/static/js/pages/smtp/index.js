// File: emailer/frontend/static/js/pages/smtp/index.js
// ═══════════════════════════════════════════════════════
//  SMTP SETTINGS  –  pages/smtp/index.js
// ═══════════════════════════════════════════════════════

var _smtpList = [];
var _smtpEditId = null;

async function page_smtp() {
  setTopbarAction(
    '<button class="btn btn-primary" onclick="_openSmtpModal()">' +
      '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
      'Add SMTP Server' +
    '</button>'
  );
  await _renderSmtp();
}

async function _renderSmtp() {
  var data = await GET('/api/v1/smtp/');
  _smtpList = data.servers || data || [];

  var cards = _smtpList.map(function(s) {
    var dailyPct = s.daily_limit ? Math.round((s.emails_sent_today||0) / s.daily_limit * 100) : 0;
    return '<div class="card" style="margin-bottom:14px">' +
      '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px">' +
        '<div style="flex:1">' +
          '<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">' +
            '<span style="font-weight:700;font-size:14px">' + escHtml(s.name) + '</span>' +
            smtpHealthBadge(s.health_status) +
            (s.is_active ? '' : '<span class="badge badge-gray">Disabled</span>') +
          '</div>' +
          '<div style="display:flex;gap:20px;flex-wrap:wrap">' +
            '<span class="text-dim mono" style="font-size:12px">' + escHtml(s.host) + ':' + s.port + '</span>' +
            '<span class="text-dim" style="font-size:12px">From: <b>' + escHtml(s.from_email) + '</b>' + (s.from_name ? ' (' + escHtml(s.from_name) + ')' : '') + '</span>' +
            '<span class="text-dim" style="font-size:12px">User: ' + escHtml(s.username) + '</span>' +
            (s.use_tls ? '<span class="badge badge-green">TLS</span>' : '') +
            (s.use_ssl ? '<span class="badge badge-blue">SSL</span>' : '') +
          '</div>' +
          '<div style="margin-top:10px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">' +
            _smtpStat('Today', fmtNum(s.emails_sent_today||0) + ' / ' + (s.daily_limit ? fmtNum(s.daily_limit) : '∞'), 'progress-bar-blue', dailyPct) +
            _smtpStat('This Hour', fmtNum(s.emails_sent_hour||0) + ' / ' + (s.hourly_limit ? fmtNum(s.hourly_limit) : '∞'), 'progress-bar-green', s.hourly_limit ? Math.round((s.emails_sent_hour||0)/s.hourly_limit*100) : 0) +
            _smtpStat('Total Sent', fmtNum(s.total_sent||0), 'progress-bar-blue', 100) +
          '</div>' +
          (s.last_error ? '<div style="margin-top:8px;font-size:11px;color:var(--red)">⚠ Last error: ' + escHtml(s.last_error) + '</div>' : '') +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:6px;min-width:100px">' +
          '<button class="btn btn-secondary btn-sm" onclick="_testSmtp(' + s.id + ')">Test</button>' +
          '<button class="btn btn-secondary btn-sm" onclick="_openSmtpModal(' + s.id + ')">Edit</button>' +
          '<button class="btn btn-' + (s.is_active ? 'warning' : 'success') + ' btn-sm" onclick="_toggleSmtp(' + s.id + ',' + !s.is_active + ')">' + (s.is_active ? 'Disable' : 'Enable') + '</button>' +
          '<button class="btn btn-danger btn-sm" onclick="_deleteSmtp(' + s.id + ')">Delete</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');

  setContent(
    (cards || '<div class="card">' + emptyState('No SMTP servers configured yet. Add one to start sending.') + '</div>') +
    _smtpModal()
  );
}

function _smtpStat(label, value, cls, pct) {
  return '<div>' +
    '<div style="font-size:10px;color:var(--text-dim);margin-bottom:3px;text-transform:uppercase;letter-spacing:.05em">' + label + '</div>' +
    '<div style="font-size:12.5px;font-family:var(--mono);font-weight:600;margin-bottom:4px">' + value + '</div>' +
    '<div class="progress"><div class="progress-bar ' + cls + '" style="width:' + Math.min(pct,100) + '%"></div></div>' +
  '</div>';
}

function _smtpModal(s) {
  s = s || {};
  return '<div class="modal-overlay" id="smtpModal">' +
    '<div class="modal">' +
      '<div class="modal-header"><span class="modal-title" id="smtpModalTitle">Add SMTP Server</span><button class="modal-close" onclick="closeModal(\'smtpModal\')">×</button></div>' +
      '<div class="modal-body">' +
        '<div class="form-row">' +
          '<div class="form-group"><label class="form-label">Display Name *</label><input class="form-input" id="smtpName" placeholder="My SMTP" value="' + escHtml(s.name||'') + '"></div>' +
          '<div class="form-group"><label class="form-label">Priority (1-10)</label><input class="form-input" id="smtpPriority" type="number" min="1" max="10" value="' + (s.priority||5) + '"></div>' +
        '</div>' +
        '<div class="form-row">' +
          '<div class="form-group"><label class="form-label">Host *</label><input class="form-input" id="smtpHost" placeholder="smtp.gmail.com" value="' + escHtml(s.host||'') + '"></div>' +
          '<div class="form-group"><label class="form-label">Port</label><input class="form-input" id="smtpPort" type="number" value="' + (s.port||587) + '"></div>' +
        '</div>' +
        '<div class="form-row" id="smtpAuthRow">' +
          '<div class="form-group"><label class="form-label" id="smtpUsernameLabel">Username</label><input class="form-input" id="smtpUsername" placeholder="user@gmail.com" value="' + escHtml(s.username||'') + '"></div>' +
          '<div class="form-group"><label class="form-label" id="smtpPasswordLabel">Password</label>' +
            '<div style="position:relative">' +
              '<input class="form-input" id="smtpPassword" type="password" placeholder="' + (s.id ? '(unchanged)' : 'App password') + '" style="padding-right:38px">' +
              '<button type="button" onclick="_smtpTogglePassword()" title="Show/hide password" ' +
                'style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;padding:2px;color:var(--text-dim);line-height:1">' +
                '<svg id="smtpPwEye" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>' +
              '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="form-row">' +
          '<div class="form-group"><label class="form-label">From Email *</label><input class="form-input" id="smtpFromEmail" type="email" placeholder="noreply@you.com" value="' + escHtml(s.from_email||'') + '"></div>' +
          '<div class="form-group"><label class="form-label">From Name</label><input class="form-input" id="smtpFromName" placeholder="My Company" value="' + escHtml(s.from_name||'') + '"></div>' +
        '</div>' +
        '<div class="form-row">' +
          '<div class="form-group"><label class="form-label">Daily Limit</label><input class="form-input" id="smtpDailyLimit" type="number" placeholder="10000" value="' + (s.daily_limit||'') + '"></div>' +
          '<div class="form-group"><label class="form-label">Hourly Limit</label><input class="form-input" id="smtpHourlyLimit" type="number" placeholder="500" value="' + (s.hourly_limit||'') + '"></div>' +
        '</div>' +
        '<div style="display:flex;gap:20px;margin-top:4px">' +
          '<label class="toggle"><input type="checkbox" id="smtpUseTls"' + (s.use_tls !== false ? ' checked' : '') + '><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-label">Use TLS</span></label>' +
          '<label class="toggle"><input type="checkbox" id="smtpSkipAuth"' + (s.skip_auth ? ' checked' : '') + ' onchange="_smtpToggleAuth(this.checked)"><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-label">Skip AUTH (relay servers)</span></label>' +
          '<label class="toggle"><input type="checkbox" id="smtpUseSsl"' + (s.use_ssl ? ' checked' : '') + '><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-label">Use SSL</span></label>' +
        '</div>' +
      '</div>' +
      '<div class="modal-footer">' +
        '<button class="btn btn-secondary" onclick="closeModal(\'smtpModal\')">Cancel</button>' +
        '<button class="btn btn-primary" onclick="_saveSmtp()">Save</button>' +
      '</div>' +
    '</div>' +
  '</div>';
}

function _openSmtpModal(id) {
  _smtpEditId = id || null;
  var existing = document.getElementById('smtpModal');
  if (existing) existing.remove();
  var s = id ? _smtpList.find(function(x){ return x.id === id; }) : {};
  document.getElementById('contentArea').insertAdjacentHTML('beforeend', _smtpModal(s || {}));
  if (id) document.getElementById('smtpModalTitle').textContent = 'Edit SMTP Server';
  _smtpToggleAuth(!!(s && s.skip_auth));
  openModal('smtpModal');
}

function _smtpToggleAuth(skipAuth) {
  var row    = document.getElementById('smtpAuthRow');
  var uLabel = document.getElementById('smtpUsernameLabel');
  var pLabel = document.getElementById('smtpPasswordLabel');
  if (!row) return;
  if (skipAuth) {
    row.style.opacity = '0.4';
    row.style.pointerEvents = 'none';
    uLabel.textContent = 'Username (not required)';
    pLabel.textContent = 'Password (not required)';
  } else {
    row.style.opacity = '';
    row.style.pointerEvents = '';
    uLabel.textContent = 'Username *';
    pLabel.textContent = 'Password *';
  }
}

async function _saveSmtp() {
  var payload = {
    name:         document.getElementById('smtpName').value.trim(),
    host:         document.getElementById('smtpHost').value.trim(),
    port:         parseInt(document.getElementById('smtpPort').value) || 587,
    username:     document.getElementById('smtpUsername').value.trim(),
    from_email:   document.getElementById('smtpFromEmail').value.trim(),
    from_name:    document.getElementById('smtpFromName').value.trim() || null,
    daily_limit:  parseInt(document.getElementById('smtpDailyLimit').value) || null,
    hourly_limit: parseInt(document.getElementById('smtpHourlyLimit').value) || null,
    priority:     parseInt(document.getElementById('smtpPriority').value) || 5,
    use_tls:      document.getElementById('smtpUseTls').checked,
    skip_auth:    document.getElementById('smtpSkipAuth').checked,
    use_ssl:      document.getElementById('smtpUseSsl').checked,
  };
  var pw = document.getElementById('smtpPassword').value;
  var skipAuth = document.getElementById('smtpSkipAuth').checked;
  if (pw) payload.password = pw;
  else if (!_smtpEditId && !skipAuth) { toastError('Password is required.'); return; }

  if (!payload.name || !payload.host || !payload.from_email) {
    toastError('Please fill all required fields.'); return;
  }

  try {
    if (_smtpEditId) {
      await PATCH('/api/v1/smtp/' + _smtpEditId, payload);
      toastSuccess('SMTP server updated.');
    } else {
      await POST('/api/v1/smtp/', payload);
      toastSuccess('SMTP server added.');
    }
    closeModal('smtpModal');
    _renderSmtp();
  } catch(e) { toastError(e.message); }
}

async function _testSmtp(id) {
  toastInfo('Testing connection…');
  try {
    var r = await POST('/api/v1/smtp/' + id + '/test');
    if (r.success) toastSuccess('Connection successful! (' + r.latency_ms + 'ms)');
    else toastError('Test failed: ' + (r.error || 'Unknown error'));
  } catch(e) { toastError(e.message); }
}

async function _toggleSmtp(id, active) {
  try {
    await PATCH('/api/v1/smtp/' + id, { is_active: active });
    toastSuccess('SMTP server ' + (active ? 'enabled' : 'disabled') + '.');
    _renderSmtp();
  } catch(e) { toastError(e.message); }
}

async function _deleteSmtp(id) {
  confirmDialog('Delete this SMTP server?', async function() {
    try { await DELETE('/api/v1/smtp/' + id); toastSuccess('SMTP server deleted.'); _renderSmtp(); }
    catch(e) { toastError(e.message); }
  });
}

function _smtpTogglePassword() {
  var inp = document.getElementById('smtpPassword');
  var eye = document.getElementById('smtpPwEye');
  if (!inp) return;
  if (inp.type === 'password') {
    inp.type = 'text';
    // Switch to eye-off icon
    if (eye) eye.innerHTML = '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>';
  } else {
    inp.type = 'password';
    if (eye) eye.innerHTML = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
  }
}