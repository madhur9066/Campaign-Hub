// File: emailer/frontend/static/js/pages/compose/index.js

// Returns ISO-8601 with local UTC offset e.g. "2026-05-10T14:00:00+05:30"
function _localISOString(d) {
  var off  = -d.getTimezoneOffset();
  var sign = off >= 0 ? '+' : '-';
  var pad  = function(n) { return String(Math.floor(Math.abs(n))).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()) + 'T' +
    pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
    sign + pad(off/60) + ':' + pad(off%60);
}

// ═══════════════════════════════════════════════════════
//  COMPOSE  –  pages/compose/index.js
// ═══════════════════════════════════════════════════════

var _composeMode       = 'create';
var _composeCampaignId = null;
var _composeGroups     = [];
var _composeSmtps      = [];
var _composeTemplates  = [];
var _composeTab        = 'html';
var _composeDirty      = false;
var _composeAutoTimer  = null;

async function page_compose(params) {
  params = params || {};
  _composeCampaignId = params.id || null;
  _composeMode       = _composeCampaignId ? 'edit' : 'create';
  _composeDirty      = false;

  _composeClearAutoSave();

  setTopbarAction('');

  _pageCleanup = function() {
    _composeClearAutoSave();
    window.removeEventListener('beforeunload', _composeBeforeUnload);
    document.removeEventListener('keydown', _composeKeyHandler);
  };

  document.addEventListener('keydown', _composeKeyHandler);

  var results = await Promise.allSettled([
    GET('/api/v1/recipients/groups'),
    GET('/api/v1/smtp/'),
    GET('/api/v1/templates/'),
  ]);
  _composeGroups    = results[0].status === 'fulfilled' ? results[0].value : [];
  _composeSmtps     = results[1].status === 'fulfilled' ? (results[1].value.servers || results[1].value || []) : [];
  var _tplRaw = results[2].status === 'fulfilled' ? results[2].value : [];
  _composeTemplates = Array.isArray(_tplRaw) ? _tplRaw : (_tplRaw.templates || []);

  var campaign = null;
  if (_composeCampaignId) {
    try { campaign = await GET('/api/v1/campaigns/' + _composeCampaignId); } catch(e) {}
  }

  _renderCompose(campaign);
}

function _renderCompose(c) {
  var groupOpts = _composeGroups.map(function(g) {
    return '<option value="' + g.id + '"' + (c && c.group_id === g.id ? ' selected' : '') + '>' +
      escHtml(g.name) + ' (' + fmtNum(g.total_count) + ')</option>';
  }).join('');

  var tplOpts = '<option value="">— No template —</option>' + _composeTemplates.map(function(t) {
    return '<option value="' + t.id + '"' + (c && c.template_id === t.id ? ' selected' : '') + '>' + escHtml(t.name) + '</option>';
  }).join('');

  var smtpIds      = c && c.smtp_ids      ? c.smtp_ids : [];
  var smtpRotation = c ? (c.smtp_rotation || 'round_robin') : 'round_robin';
  var subjectVal   = c ? escHtml(c.subject) : '';
  var subjectLen   = c && c.subject ? c.subject.length : 0;
  var preheaderVal = c ? escHtml(c.preheader || '') : '';

  var smtpMultiOpts = _composeSmtps.filter(function(s) { return s.is_active; }).map(function(s) {
    return '<option value="' + s.id + '"' + (smtpIds.indexOf(s.id) !== -1 ? ' selected' : '') + '>' +
      escHtml(s.name) + ' (' + escHtml(s.from_email) + ')</option>';
  }).join('');

  var initGroup     = c && c.group_id ? _composeGroups.find(function(g) { return g.id === c.group_id; }) : null;
  var initRecipient = initGroup ? fmtNum(initGroup.total_count) + ' recipients' : '';
  var subjectCounterColor = subjectLen > 78 ? 'var(--red)' : subjectLen > 60 ? 'var(--orange)' : 'var(--text-dim)';

  // Determine from_name for inbox preview
  var previewFrom = _composeSmtps.length > 0 && _composeSmtps[0].from_name
    ? _composeSmtps[0].from_name
    : (_composeSmtps.length > 0 ? _composeSmtps[0].from_email : 'Your Name');

  setContent(
    '<div>' +

    // ── Status bar ───────────────────────────────────────
    '<div id="cmpStatusBar" style="display:none;align-items:center;gap:8px;padding:6px 12px;margin-bottom:12px;' +
      'background:var(--surface2);border-radius:var(--r);border:1px solid var(--border);font-size:12px;color:var(--text-dim)">' +
      '<span id="cmpStatusDot" style="width:7px;height:7px;border-radius:50%;background:var(--text-dim);flex-shrink:0"></span>' +
      '<span id="cmpStatusMsg">Draft saved</span>' +
    '</div>' +

    // ── Campaign Details ─────────────────────────────────
    '<div class="card" style="margin-bottom:16px">' +
      '<div class="card-header"><span class="card-title">Campaign details</span></div>' +

      // Campaign name — full width
      '<div class="form-group">' +
        '<label class="form-label">Campaign name *</label>' +
        '<input class="form-input" id="cmpName" placeholder="e.g. March Newsletter" value="' + (c ? escHtml(c.name) : '') + '" oninput="_composeMakeDirty()">' +
      '</div>' +

      // Recipient group + Template — side by side
      '<div class="form-row">' +
        '<div class="form-group">' +
          '<label class="form-label">Recipient group</label>' +
          '<select class="form-select" id="cmpGroupId" onchange="_cmpGroupChange(this);_composeMakeDirty()">' +
            '<option value="">\u2014 Select group \u2014</option>' + groupOpts +
          '</select>' +
          '<span id="cmpRecipientPreview" class="form-hint" style="' + (initRecipient ? '' : 'display:none') + '">' +
            (initRecipient ? '\u2713 ' + initRecipient + ' will receive this campaign' : '') +
          '</span>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">Template (optional)</label>' +
          '<select class="form-select" id="cmpTemplateId" onchange="_composeLoadTemplate(this.value)">' + tplOpts + '</select>' +
        '</div>' +
      '</div>' +
    '</div>' +


      // Email subject — full width
      '<div class="form-group">' +
        '<label class="form-label" style="display:flex;justify-content:space-between">' +
          'Email subject *' +
          '<span id="cmpSubjectCounter" style="font-weight:400;font-size:11px;color:' + subjectCounterColor + '">' + subjectLen + ' / 78</span>' +
        '</label>' +
        '<input class="form-input" id="cmpSubject" placeholder="Subject line\u2026" value="' + subjectVal + '" oninput="_cmpSubjectCount(this)">' +
        '<span id="cmpSubjectHint" class="form-hint" style="' + (subjectLen > 60 ? '' : 'display:none') + '">' +
          (subjectLen > 78 ? '\u26a0 Over 78 chars \u2014 will be clipped in most clients' : '\u26a0 Over 60 chars \u2014 may be truncated on mobile') +
        '</span>' +
        '<div id="cmpInboxPreview" style="margin-top:8px;background:var(--surface2);border:1px solid var(--border);border-radius:6px;padding:10px 12px;' + (subjectVal ? '' : 'display:none') + '">' +
          '<div style="font-size:10px;font-weight:600;color:var(--text-xs);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">Inbox preview</div>' +
          '<div style="display:flex;gap:10px;align-items:flex-start">' +
            '<div style="width:32px;height:32px;border-radius:50%;background:linear-gradient(135deg,var(--accent),var(--violet));flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;color:#fff">' +
              previewFrom.charAt(0).toUpperCase() +
            '</div>' +
            '<div style="flex:1;min-width:0">' +
              '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:2px">' +
                '<span style="font-size:12.5px;font-weight:600;color:var(--text)">' + escHtml(previewFrom) + '</span>' +
                '<span style="font-size:11px;color:var(--text-dim);flex-shrink:0">now</span>' +
              '</div>' +
              '<div id="cmpPreviewSubject" style="font-size:12.5px;color:var(--text);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
                (subjectVal || 'Your subject line') +
              '</div>' +
              '<div id="cmpPreviewPreheader" style="font-size:11px;color:var(--text-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + (preheaderVal || 'Preview text will appear here…') + '</div>' +
            '</div>' +
            '<div style="border-left:1px solid var(--border);padding-left:10px;min-width:140px">' +
              '<div style="font-size:10px;color:var(--text-xs);margin-bottom:4px">Mobile</div>' +
              '<div id="cmpPreviewMobile" style="font-size:11px;font-weight:600;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:130px">' +
                (subjectVal ? (subjectVal.length > 35 ? subjectVal.substring(0,35) + '\u2026' : subjectVal) : '\u2014') +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // Preheader / preview text
      '<div class="form-group">' +
        '<label class="form-label" style="display:flex;justify-content:space-between">' +
          'Preview text (preheader) <span style="font-weight:400;font-size:11px;color:var(--text-dim)">optional · shown after subject in inbox</span>' +
        '</label>' +
        '<input class="form-input" id="cmpPreheader" maxlength="150" placeholder="Brief summary shown below the subject line\u2026" value="' + preheaderVal + '" oninput="_cmpPreheaderInput(this)">' +
      '</div>' +

    // ── Email Content ────────────────────────────────────
    '<div class="card" style="margin-bottom:16px">' +
      '<div class="card-header">' +
        '<span class="card-title">Email content</span>' +
        // Test send button lives here
        '<button class="btn btn-ghost btn-sm" onclick="_cmpOpenTestSend()" title="Send a test email to yourself">' +
          '<svg viewBox="0 0 24 24" style="width:13px;height:13px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>' +
          'Test send' +
        '</button>' +
      '</div>' +
      '<div class="tabs">' +
        '<button class="tab-btn active" id="tabHtml"    onclick="_composeTabSwitch(\'html\')">HTML</button>' +
        '<button class="tab-btn"        id="tabPreview" onclick="_composeTabSwitch(\'preview\')">Preview</button>' +
      '</div>' +

      '<div id="tabContentHtml">' +
        '<div class="editor-toolbar" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
          '<button onclick="_cmpInsertVar(\'{{first_name}}\')">{{first_name}}</button>' +
          '<button onclick="_cmpInsertVar(\'{{email}}\')">{{email}}</button>' +
          '<button onclick="_cmpInsertVar(\'{{unsubscribe_url}}\')">Unsub link</button>' +
          '<span style="margin-left:auto;font-size:11px;color:#888">Paste full HTML — Preview tab renders it</span>' +
        '</div>' +
        '<textarea class="form-textarea" id="cmpHtmlEditor" ' +
          'style="min-height:320px;font-family:var(--mono,monospace);font-size:12px;border-radius:0 0 var(--r) var(--r);resize:vertical" ' +
          'spellcheck="false" placeholder="Paste your HTML email here…" ' +
          'oninput="_composeMakeDirty()"></textarea>' +
      '</div>' +

      '<div id="tabContentPreview" style="display:none">' +
        '<div id="cmpPreviewFrame" style="background:#fff;border-radius:0 0 var(--r) var(--r);min-height:300px;overflow:auto"></div>' +
      '</div>' +
    '</div>' +

    // ── SMTP & Sending ───────────────────────────────────
    '<div class="card" style="margin-bottom:16px">' +
      '<div class="card-header"><span class="card-title">SMTP & sending options</span></div>' +
      '<div class="form-row">' +
        '<div class="form-group">' +
          '<label class="form-label">SMTP servers <span style="font-weight:400;color:var(--text-dim)">(optional — leave blank to use all active)</span></label>' +
          '<select class="form-select" id="cmpSmtpIds" multiple style="min-height:76px" onchange="_composeMakeDirty()">' + smtpMultiOpts + '</select>' +
          '<span class="form-hint">Ctrl/Cmd+click to select multiple. Leave unselected to rotate across all active servers.</span>' +
        '</div>' +
      '</div>' +
      '<div class="form-row-3">' +
        '<div class="form-group">' +
          '<label class="form-label">SMTP rotation</label>' +
          '<select class="form-select" id="cmpSmtpRotation" onchange="_composeMakeDirty()">' +
            '<option value="round_robin"' + (smtpRotation === 'round_robin' ? ' selected' : '') + '>Round robin</option>' +
            '<option value="random"'      + (smtpRotation === 'random'      ? ' selected' : '') + '>Random</option>' +
            '<option value="priority"'    + (smtpRotation === 'priority'    ? ' selected' : '') + '>Priority</option>' +
          '</select>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">Batch size</label>' +
          '<input class="form-input" id="cmpBatchSize" type="number" min="1" max="500" value="' + (c ? c.batch_size : 50) + '" oninput="_composeMakeDirty()">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">Batch delay (sec)</label>' +
          '<input class="form-input" id="cmpBatchDelay" type="number" min="0" max="3600" value="' + (c ? c.batch_delay_sec : 5) + '" oninput="_composeMakeDirty()">' +
        '</div>' +
      '</div>' +
      '<div class="form-row">' +
        '<div class="form-group">' +
          '<label class="form-label">Range start</label>' +
          '<input class="form-input" id="cmpRangeStart" type="number" min="1" value="' + (c ? (c.range_start||1) : 1) + '" oninput="_composeMakeDirty()">' +
          '<span class="form-hint">First recipient row to send to</span>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">Range end</label>' +
          '<input class="form-input" id="cmpRangeEnd" type="number" placeholder="All" value="' + (c && c.range_end ? c.range_end : '') + '" oninput="_composeMakeDirty()">' +
          '<span class="form-hint">Leave blank to send to all</span>' +
        '</div>' +
      '</div>' +

      '<div class="form-group">' +
        '<label class="form-label">Scheduled at (optional)</label>' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
          '<input class="form-input" id="cmpScheduledAt" type="datetime-local" ' +
            'style="flex:1;min-width:200px" ' +
            'value="' + (c && c.scheduled_at ? c.scheduled_at.slice(0,16) : '') + '" ' +
            'onchange="_composeMakeDirty()">' +
          '<button class="btn btn-ghost btn-sm" style="white-space:nowrap;flex-shrink:0" ' +
            'onclick="_cmpSuggestTime()" title="Suggest a good send time based on typical engagement">' +
            '\u23f0 Best time' +
          '</button>' +
        '</div>' +
        '<span id="cmpScheduleHint" class="form-hint" style="display:none"></span>' +
      '</div>' +

      '<div style="display:flex;gap:20px;margin-top:4px">' +
        '<label class="toggle"><input type="checkbox" id="cmpTrackOpens"'  + (c === null || c.track_opens  ? ' checked' : '') + ' onchange="_composeMakeDirty()"><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-label">Track opens</span></label>' +
        '<label class="toggle"><input type="checkbox" id="cmpTrackClicks"' + (c === null || c.track_clicks ? ' checked' : '') + ' onchange="_composeMakeDirty()"><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-label">Track clicks</span></label>' +
      '</div>' +
    '</div>' +

    // ── Actions ──────────────────────────────────────────
    '<div style="display:flex;gap:10px;justify-content:flex-end;align-items:center;margin-bottom:32px">' +
      '<button class="btn btn-secondary" onclick="_composeCancel()">Cancel</button>' +
      '<button class="btn btn-secondary" id="cmpSaveBtn" onclick="_composeSave(false)" title="Save draft (Ctrl+S)">Save as draft <kbd style="font-size:10px;opacity:.55;font-family:var(--mono);font-weight:400;background:rgba(0,0,0,.08);border-radius:3px;padding:1px 4px;margin-left:4px">⌃S</kbd></button>' +
      '<button class="btn btn-primary" id="cmpSendBtn" onclick="_composeSave(true)">' +
        '<svg viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>' +
        'Save & send' +
      '</button>' +
    '</div>' +

    // ── Test Send Modal ──────────────────────────────────
    '<div class="modal-overlay" id="testSendModal">' +
      '<div class="modal" style="width:440px">' +
        '<div class="modal-header">' +
          '<span class="modal-title">Send test email</span>' +
          '<button class="modal-close" onclick="closeModal(\'testSendModal\')">&times;</button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<p style="font-size:12.5px;color:var(--text-dim);margin-bottom:16px;line-height:1.55">' +
            'Send a preview of this campaign to a specific address. Merge variables like {{first_name}} will use sample values.' +
          '</p>' +
          '<div class="form-group">' +
            '<label class="form-label">Send to *</label>' +
            '<input class="form-input" id="testSendEmail" type="email" placeholder="you@example.com" ' +
              'value="' + (currentUser && currentUser.email ? escHtml(currentUser.email) : '') + '">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Sample first name (for merge tag)</label>' +
            '<input class="form-input" id="testSendName" placeholder="Test User" value="Test User">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Send via SMTP</label>' +
            '<select class="form-select" id="testSendSmtp">' +
              '<option value="">— Auto (use campaign / first active) —</option>' +
              _composeSmtps.filter(function(s) { return s.is_active; }).map(function(s) {
                return '<option value="' + s.id + '">' + escHtml(s.name) + ' (' + escHtml(s.from_email) + ')</option>';
              }).join('') +
            '</select>' +
            '<span class="form-hint">Pick a specific server to test deliverability per provider.</span>' +
          '</div>' +
          '<div id="testSendStatus" style="display:none;font-size:12px;padding:8px 10px;border-radius:var(--r);margin-top:8px"></div>' +
        '</div>' +
        '<div class="modal-footer">' +
          '<button class="btn btn-secondary" onclick="closeModal(\'testSendModal\')">Cancel</button>' +
          '<button class="btn btn-primary" id="testSendBtn" onclick="_doTestSend()">' +
            '<svg viewBox="0 0 24 24" style="width:13px;height:13px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>' +
            'Send test' +
          '</button>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '</div>'
  );

  var editor = document.getElementById('cmpHtmlEditor');
  if (editor) {
    if (c && c.html_content) {
      editor.value = c.html_content;
    } else if (c && c.template_id) {
      // Campaign is purely template-based — load template HTML into editor for visibility
      GET('/api/v1/templates/' + c.template_id).then(function(t) {
        if (editor && !editor.value && t && t.html_content) {
          editor.value = t.html_content;
        }
      }).catch(function() {});
    }
  }

  _composeStartAutoSave();
  window.addEventListener('beforeunload', _composeBeforeUnload);
}

// ── Test Send ──────────────────────────────────────────
function _cmpOpenTestSend() {
  var subject    = (document.getElementById('cmpSubject')    || {}).value || '';
  var html       = (document.getElementById('cmpHtmlEditor') || {}).value || '';
  var templateId = (document.getElementById('cmpTemplateId') || {}).value || '';
  if (!subject && !html && !templateId) {
    toastError('Add a subject and content before sending a test.');
    return;
  }
  var status = document.getElementById('testSendStatus');
  if (status) { status.style.display = 'none'; status.textContent = ''; }
  // Reset SMTP selector to auto each time the modal opens
  var smtpSel = document.getElementById('testSendSmtp');
  if (smtpSel) smtpSel.value = '';
  openModal('testSendModal');
  setTimeout(function() {
    var el = document.getElementById('testSendEmail');
    if (el) el.focus();
  }, 100);
}

async function _doTestSend() {
  var email      = (document.getElementById('testSendEmail') || {}).value || '';
  var name       = (document.getElementById('testSendName')  || {}).value || 'Test User';
  var subject    = (document.getElementById('cmpSubject')    || {}).value || '';
  var html       = (document.getElementById('cmpHtmlEditor') || {}).value || '';
  var templateId = (document.getElementById('cmpTemplateId') || {}).value || '';

  if (!email)   { toastError('Enter a recipient email.'); return; }
  if (!subject) { toastError('Subject is required.'); return; }

  var btn    = document.getElementById('testSendBtn');
  var status = document.getElementById('testSendStatus');
  btn.disabled    = true;
  btn.textContent = 'Sending…';

  // If no inline HTML but a template is selected, fetch it first
  if (!html && templateId) {
    try {
      var tpl = await GET('/api/v1/templates/' + templateId);
      html = tpl.html_content || '';
    } catch(e) {}
  }

  // Replace merge variables with sample data
  var sampleHtml = html
    .replace(/\{\{first_name\}\}/g, name.split(' ')[0])
    .replace(/\{\{name\}\}/g, name)
    .replace(/\{\{email\}\}/g, email)
    .replace(/\{\{unsubscribe_url\}\}/g, '#unsubscribe-test')
    .replace(/\{\{[^}]+\}\}/g, '');  // strip any remaining unresolved vars

  try {
    var testSmtpVal = (document.getElementById('testSendSmtp') || {}).value || '';
    var smtpIds     = testSmtpVal ? [parseInt(testSmtpVal)] : [];

    var payload = {
      to_email:     email,
      subject:      '[TEST] ' + subject,
      html_content: sampleHtml || null,
      smtp_ids:     smtpIds.length > 0 ? smtpIds : null,
    };

    var endpoint = _composeCampaignId
      ? '/api/v1/campaigns/' + _composeCampaignId + '/test-send'
      : '/api/v1/campaigns/test-send';

    await POST(endpoint, payload);

    if (status) {
      status.style.display      = 'block';
      status.style.background   = 'var(--green-bg)';
      status.style.color        = 'var(--green)';
      status.style.border       = '1px solid rgba(63,185,80,.25)';
      status.textContent        = '✓ Test email sent to ' + email;
    }
    toastSuccess('Test sent to ' + email);
  } catch(e) {
    if (status) {
      status.style.display    = 'block';
      status.style.background = 'var(--red-bg)';
      status.style.color      = 'var(--red)';
      status.style.border     = '1px solid rgba(248,81,73,.25)';
      status.textContent      = '✗ ' + (e.message || 'Send failed');
    }
  } finally {
    btn.disabled    = false;
    btn.innerHTML   = '<svg viewBox="0 0 24 24" style="width:13px;height:13px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg> Send test';
  }
}

// ── Dirty-state ────────────────────────────────────────
function _composeMakeDirty() {
  if (_composeDirty) return;
  _composeDirty = true;
  _cmpSetStatus('unsaved', 'Unsaved changes');
}

function _cmpSetStatus(state, msg) {
  var bar = document.getElementById('cmpStatusBar');
  var dot = document.getElementById('cmpStatusDot');
  var txt = document.getElementById('cmpStatusMsg');
  if (!bar) return;
  bar.style.display = 'flex';
  txt.textContent   = msg;
  dot.style.background = state === 'saved'  ? 'var(--green)'  :
                         state === 'saving' ? 'var(--orange)' :
                         state === 'error'  ? 'var(--red)'    : 'var(--text-dim)';
}

function _composeCancel() {
  if (_composeDirty) {
    confirmDialog('You have unsaved changes. Leave without saving?', function() {
      _composeClearAutoSave();
      window.removeEventListener('beforeunload', _composeBeforeUnload);
      navigate('campaigns');
    });
  } else {
    _composeClearAutoSave();
    window.removeEventListener('beforeunload', _composeBeforeUnload);
    navigate('campaigns');
  }
}

function _composeKeyHandler(e) {
  if (currentPage !== 'compose') return;
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    _composeSave(false);
  }
}

function _composeBeforeUnload(e) {
  if (!_composeDirty) return;
  e.preventDefault(); e.returnValue = '';
}

function _composeStartAutoSave() {
  _composeClearAutoSave();
  _composeAutoTimer = setInterval(function() {
    if (!_composeDirty || !_composeCampaignId) return;
    _composeAutoSaveNow();
  }, 30000);
}

function _composeClearAutoSave() {
  if (_composeAutoTimer) { clearInterval(_composeAutoTimer); _composeAutoTimer = null; }
}

async function _composeAutoSaveNow() {
  if (!_composeCampaignId) return;
  var name    = (document.getElementById('cmpName')    || {}).value || '';
  var subject = (document.getElementById('cmpSubject') || {}).value || '';
  if (!name || !subject) return;
  _cmpSetStatus('saving', 'Saving draft…');
  try {
    await PATCH('/api/v1/campaigns/' + _composeCampaignId, _composeBuildPayload());
    _composeDirty = false;
    _cmpSetStatus('saved', 'Draft saved ' + new Date().toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }));
  } catch(e) { _cmpSetStatus('error', 'Auto-save failed'); }
}

// ── Subject counter + inbox preview ───────────────────
function _cmpSubjectCount(input) {
  _composeMakeDirty();
  var len     = input.value.length;
  var counter = document.getElementById('cmpSubjectCounter');
  var hint    = document.getElementById('cmpSubjectHint');
  var preview = document.getElementById('cmpInboxPreview');
  var prevSub = document.getElementById('cmpPreviewSubject');
  var prevMob = document.getElementById('cmpPreviewMobile');

  if (counter) {
    counter.style.color = len > 78 ? 'var(--red)' : len > 60 ? 'var(--orange)' : 'var(--text-dim)';
    counter.textContent = len + ' / 78';
  }
  if (hint) {
    if (len > 78) {
      hint.style.display = ''; hint.textContent = '\u26a0 Over 78 chars \u2014 will be clipped in most clients'; hint.style.color = 'var(--red)';
    } else if (len > 60) {
      hint.style.display = ''; hint.textContent = '\u26a0 Over 60 chars \u2014 may be truncated on mobile'; hint.style.color = 'var(--orange)';
    } else {
      hint.style.display = 'none';
    }
  }

  // Update inbox preview
  if (preview) preview.style.display = input.value ? '' : 'none';
  if (prevSub) prevSub.textContent = input.value || 'Your subject line';
  if (prevMob) prevMob.textContent = input.value.length > 35 ? input.value.substring(0,35) + '…' : (input.value || '—');

  // Color the subject in the preview based on length warning
  if (prevSub && len > 78) prevSub.style.color = 'var(--red)';
  else if (prevSub && len > 60) prevSub.style.color = 'var(--orange)';
  else if (prevSub) prevSub.style.color = 'var(--text)';
}

function _cmpPreheaderInput(input) {
  _composeMakeDirty();
  var el = document.getElementById('cmpPreviewPreheader');
  if (el) el.textContent = input.value || 'Preview text will appear here\u2026';
}

function _cmpGroupChange(select) {
  var preview = document.getElementById('cmpRecipientPreview');
  if (!preview) return;
  var id = parseInt(select.value);
  if (!id) { preview.style.display = 'none'; return; }
  var group = _composeGroups.find(function(g) { return g.id === id; });
  if (!group) { preview.style.display = 'none'; return; }
  preview.style.display = '';
  preview.style.color   = 'var(--green)';
  preview.textContent   = '\u2713 ' + fmtNum(group.total_count) + ' recipients will receive this campaign';
}

function _cmpSuggestTime() {
  var now  = new Date();
  var hint = document.getElementById('cmpScheduleHint');
  var inp  = document.getElementById('cmpScheduledAt');
  if (!inp) return;
  var best = new Date(now);
  var dow  = best.getDay();
  var daysUntilTue = (2 - dow + 7) % 7 || 7;
  best.setDate(best.getDate() + daysUntilTue);
  best.setHours(10, 0, 0, 0);
  var pad2 = function(n) { return String(n).padStart(2, '0'); };
  inp.value = best.getFullYear() + '-' + pad2(best.getMonth()+1) + '-' + pad2(best.getDate()) + 'T' + pad2(best.getHours()) + ':' + pad2(best.getMinutes());
  _composeMakeDirty();
  if (hint) { hint.style.display = ''; hint.style.color = 'var(--accent)'; hint.textContent = '\u2728 Suggested: Tuesday 10 AM \u2014 typically highest open rates for newsletters'; }
}

function _composeTabSwitch(tab) {
  _composeTab = tab;
  ['html', 'preview'].forEach(function(t) {
    var cap = t.charAt(0).toUpperCase() + t.slice(1);
    document.getElementById('tabContent' + cap).style.display = t === tab ? '' : 'none';
    document.getElementById('tab' + cap).classList.toggle('active', t === tab);
  });
  if (tab === 'preview') {
    var html  = document.getElementById('cmpHtmlEditor').value;
    var frame = document.getElementById('cmpPreviewFrame');
    frame.innerHTML = '';
    if (!html || !html.trim()) {
      frame.innerHTML = '<p style="color:#999;padding:20px">No HTML content yet.</p>';
      return;
    }
    var iframe = document.createElement('iframe');
    iframe.style.cssText = 'width:100%;min-height:300px;border:none;border-radius:0 0 var(--r) var(--r);display:block;';
    iframe.setAttribute('sandbox', 'allow-same-origin');
    frame.appendChild(iframe);
    iframe.srcdoc = html;
    iframe.onload = function() {
      try { var h = iframe.contentDocument.documentElement.scrollHeight; if (h > 300) iframe.style.height = h + 'px'; } catch(e) {}
    };
  }
}

function _cmpInsertVar(v) {
  var el = document.getElementById('cmpHtmlEditor');
  var s  = el.selectionStart, e2 = el.selectionEnd;
  el.value = el.value.substring(0,s) + v + el.value.substring(e2);
  el.selectionStart = el.selectionEnd = s + v.length;
  el.focus();
  _composeMakeDirty();
}

function _composeBuildPayload() {
  var smtpIdsEl = document.getElementById('cmpSmtpIds');
  var smtpIds   = smtpIdsEl ? Array.from(smtpIdsEl.selectedOptions).map(function(o){ return parseInt(o.value); }) : [];
  var scheduledAt = document.getElementById('cmpScheduledAt').value;
  return {
    name:            document.getElementById('cmpName').value.trim(),
    subject:         document.getElementById('cmpSubject').value.trim(),
    preheader:       (document.getElementById('cmpPreheader') || {}).value || null,
    html_content:    document.getElementById('cmpHtmlEditor').value.trim() || null,
    group_id:        document.getElementById('cmpGroupId').value    ? parseInt(document.getElementById('cmpGroupId').value) : null,
    template_id:     document.getElementById('cmpTemplateId').value ? parseInt(document.getElementById('cmpTemplateId').value) : null,
    smtp_rotation:   document.getElementById('cmpSmtpRotation').value,
    smtp_ids:        smtpIds.length > 0 ? smtpIds : null,
    batch_size:      parseInt(document.getElementById('cmpBatchSize').value)  || 50,
    batch_delay_sec: parseInt(document.getElementById('cmpBatchDelay').value) || 5,
    range_start:     parseInt(document.getElementById('cmpRangeStart').value) || 1,
    range_end:       document.getElementById('cmpRangeEnd').value ? parseInt(document.getElementById('cmpRangeEnd').value) : null,
    scheduled_at:    scheduledAt ? _localISOString(new Date(scheduledAt)) : null,
    track_opens:     document.getElementById('cmpTrackOpens').checked,
    track_clicks:    document.getElementById('cmpTrackClicks').checked,
  };
}

async function _composeSave(andSend) {
  var payload = _composeBuildPayload();
  if (!payload.name)    { toastError('Campaign name is required.');  return; }
  if (!payload.subject) { toastError('Email subject is required.');  return; }

  var btn = document.getElementById(andSend ? 'cmpSendBtn' : 'cmpSaveBtn');
  btn.disabled = true;

  try {
    var campaign;
    if (_composeCampaignId) {
      campaign = await PATCH('/api/v1/campaigns/' + _composeCampaignId, payload);
      toastSuccess('Campaign updated.');
    } else {
      campaign = await POST('/api/v1/campaigns/', payload);
      toastSuccess('Campaign created.');
      _composeCampaignId = campaign.id;
      _composeMode = 'edit';
    }
    _composeDirty = false;
    _cmpSetStatus('saved', 'Draft saved ' + new Date().toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }));

    if (andSend && campaign) {
      if (!campaign.group_id) { toastError('Select a recipient group before sending.'); btn.disabled = false; return; }
      if (campaign.status === 'scheduled') {
        toastSuccess('Campaign scheduled for ' + fmtDateTime(campaign.scheduled_at) + '.');
        _composeClearAutoSave(); window.removeEventListener('beforeunload', _composeBeforeUnload); navigate('campaigns');
      } else {
        var r = await POST('/api/v1/campaigns/' + campaign.id + '/send');
        toastSuccess('Sending! ' + fmtNum(r.recipients) + ' recipients queued.');
        _composeClearAutoSave(); window.removeEventListener('beforeunload', _composeBeforeUnload); navigate('campaigns');
      }
    }
  } catch(e) { toastError(e.message); }
  finally { btn.disabled = false; }
}

async function _composeLoadTemplate(templateId) {
  if (!templateId) return;
  var t;
  try { t = await GET('/api/v1/templates/' + templateId); }
  catch(e) { toastError('Could not load template: ' + e.message); return; }
  var editor     = document.getElementById('cmpHtmlEditor');
  var hasContent = editor && editor.value.trim() !== '';
  if (hasContent) {
    confirmDialog('Load template "' + escHtml(t.name) + '"? This will replace the current content.', function() { _applyTemplate(t); });
    return;
  }
  _applyTemplate(t);
}

function _applyTemplate(t) {
  var subjectEl = document.getElementById('cmpSubject');
  if (subjectEl && t.subject) {
    subjectEl.value = t.subject;
    _cmpSubjectCount(subjectEl);  // always refresh counter + inbox preview
  } else if (subjectEl) {
    // template has no subject — still refresh preview in case subject was pre-filled
    _cmpSubjectCount(subjectEl);
  }
  var editor = document.getElementById('cmpHtmlEditor');
  if (editor) editor.value = t.html_content || '';
  _composeMakeDirty();
  toastSuccess('Template "' + escHtml(t.name) + '" loaded.');
}