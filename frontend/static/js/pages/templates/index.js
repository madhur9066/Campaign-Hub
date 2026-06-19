// File: emailer/frontend/static/js/pages/templates/index.js
// ═══════════════════════════════════════════════════════
//  TEMPLATES  –  pages/templates/index.js
// ═══════════════════════════════════════════════════════

var _templates = [];
var _tplPreviewTimer = null;

async function page_templates() {
  setTopbarAction(
    '<button class="btn btn-primary" onclick="_tplOpenCreate()">' +
      '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
      'New Template' +
    '</button>'
  );
  await _renderTemplates();
}

async function _renderTemplates() {
  setContent(spinner());
  try {
    var _tplRes = await GET('/api/v1/templates/');
    _templates = Array.isArray(_tplRes) ? _tplRes : (_tplRes.templates || []);
  } catch (e) {
    setContent(errorState('Failed to load templates: ' + e.message));
    return;
  }

  var rows = _templates.length === 0
    ? '<tr><td colspan="5">' + emptyState('No templates yet. Create one to get started.') + '</td></tr>'
    : _templates.map(function(t) {
        var vars = (t.variables && t.variables.length)
          ? t.variables.map(function(v) {
              return '<span class="badge badge-blue">' + escHtml(v) + '</span>';
            }).join(' ')
          : '<span class="text-dim" style="font-size:11px">none</span>';
        return '<tr>' +
          '<td style="font-weight:600">' + escHtml(t.name) + '</td>' +
          '<td class="text-dim">' + escHtml(t.subject) + '</td>' +
          '<td>' + vars + '</td>' +
          '<td>' + (t.is_public
            ? '<span class="badge badge-green">Public</span>'
            : '<span class="badge badge-gray">Private</span>') + '</td>' +
          '<td>' +
            '<button class="btn btn-sm btn-secondary" onclick="_tplOpenEdit(' + t.id + ')">Edit</button> ' +
            '<button class="btn btn-sm btn-danger" onclick="_tplDelete(' + t.id + ', \'' + escHtml(t.name).replace(/'/g, "\\'") + '\')">Delete</button>' +
          '</td>' +
        '</tr>';
      }).join('');

  setContent(
    '<div class="table-wrap">' +
      '<table>' +
        '<thead><tr>' +
          '<th>Name</th><th>Subject</th><th>Variables</th><th>Visibility</th><th>Actions</th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table>' +
    '</div>' +

    '<div class="modal-overlay" id="tplModal">' +
      '<div class="modal modal-lg" style="display:flex;flex-direction:column;max-height:90vh;overflow:hidden">' +
        '<div class="modal-header">' +
          '<span class="modal-title" id="tplModalTitle">New Template</span>' +
          '<button class="modal-close" onclick="closeModal(\'tplModal\')">✕</button>' +
        '</div>' +
        '<div class="modal-body" style="padding-top:12px;max-height:70vh;overflow-y:auto;overflow-x:hidden">' +

          '<div class="form-row" style="margin-bottom:12px">' +
            '<div class="form-group" style="margin-bottom:0">' +
              '<label class="form-label">Name <span style="color:var(--red)">*</span></label>' +
              '<input class="form-input" id="tplName" placeholder="e.g. Welcome Email" />' +
            '</div>' +
            '<div class="form-group" style="margin-bottom:0">' +
              '<label class="form-label">Subject <span style="color:var(--red)">*</span></label>' +
              '<input class="form-input" id="tplSubject" placeholder="e.g. Welcome to {{company}}!" />' +
            '</div>' +
          '</div>' +

          '<div class="form-group" style="margin-bottom:12px">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">' +
              '<label class="form-label" style="margin:0">HTML Content</label>' +
              '<div style="display:flex;border:1px solid var(--border);border-radius:var(--r);overflow:hidden">' +
                '<button id="tplTabEdit" onclick="_tplSwitchTab(\'edit\')" style="padding:4px 12px;font-size:11.5px;font-weight:600;border:none;cursor:pointer;background:var(--accent);color:#fff;font-family:var(--font);transition:all .15s">Edit</button>' +
                '<button id="tplTabPreview" onclick="_tplSwitchTab(\'preview\')" style="padding:4px 12px;font-size:11.5px;font-weight:600;border:none;cursor:pointer;background:var(--surface2);color:var(--text-dim);font-family:var(--font);transition:all .15s">Preview</button>' +
              '</div>' +
            '</div>' +
            '<div id="tplHtmlEditPane">' +
              '<textarea class="form-input" id="tplHtml" rows="12" style="font-family:var(--mono);font-size:12px;resize:vertical" placeholder="<p>Hi {{name}},</p>" oninput="_tplDirtyPreview()"></textarea>' +
            '</div>' +
            '<div id="tplHtmlPreviewPane" style="display:none">' +
              '<iframe id="tplPreviewFrame" style="width:100%;height:360px;border:1px solid var(--border);border-radius:var(--r);background:#fff;display:block;overflow:hidden" sandbox="allow-same-origin"></iframe>' +
            '</div>' +
          '</div>' +

          '<label class="toggle">' +
            '<input type="checkbox" id="tplPublic" checked />' +
            '<span class="toggle-track"><span class="toggle-thumb"></span></span>' +
            '<span class="toggle-label">Public (visible to all users)</span>' +
          '</label>' +

        '</div>' +
        '<div class="modal-footer" style="flex-shrink:0">' +
          '<button class="btn btn-secondary" onclick="closeModal(\'tplModal\')">Cancel</button>' +
          '<button class="btn btn-primary" id="tplSaveBtn" onclick="_tplSave()">Create Template</button>' +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

var _tplActiveTab = 'edit';

function _tplSwitchTab(tab) {
  _tplActiveTab = tab;
  var editPane    = document.getElementById('tplHtmlEditPane');
  var previewPane = document.getElementById('tplHtmlPreviewPane');
  var editBtn     = document.getElementById('tplTabEdit');
  var previewBtn  = document.getElementById('tplTabPreview');
  if (!editPane) return;
  if (tab === 'preview') {
    editPane.style.display    = 'none';
    previewPane.style.display = 'block';
    editBtn.style.background    = 'var(--surface2)';
    editBtn.style.color         = 'var(--text-dim)';
    previewBtn.style.background = 'var(--accent)';
    previewBtn.style.color      = '#fff';
    _tplRefreshPreview();
  } else {
    editPane.style.display    = 'block';
    previewPane.style.display = 'none';
    editBtn.style.background    = 'var(--accent)';
    editBtn.style.color         = '#fff';
    previewBtn.style.background = 'var(--surface2)';
    previewBtn.style.color      = 'var(--text-dim)';
  }
}

function _tplDirtyPreview() {
  // Always refresh if already on preview tab
  if (_tplActiveTab === 'preview') {
    _tplRefreshPreview();
    return;
  }
  // While on the edit tab: debounce-refresh the hidden iframe so switching
  // to Preview is instant (no flash of stale content)
  clearTimeout(_tplPreviewTimer);
  _tplPreviewTimer = setTimeout(function() {
    _tplRefreshPreview();
  }, 400);
}

function _tplRefreshPreview() {
  var html  = (document.getElementById('tplHtml') || {}).value || '';
  var frame = document.getElementById('tplPreviewFrame');
  if (!frame) return;
  frame.srcdoc = html ||
    '<div style="font-family:sans-serif;color:#8c959f;padding:40px;text-align:center;font-size:13px">No HTML content yet.</div>';
  frame.onload = function() {
    try {
      var doc = frame.contentDocument || frame.contentWindow.document;
      // Suppress inner scrollbar on the iframe body
      if (doc.body) doc.body.style.overflow = 'hidden';
      var h = doc.documentElement.scrollHeight || doc.body.scrollHeight;
      frame.style.height = (h > 80 ? h : 360) + 'px';
    } catch(e) {}
  };
}

function _tplOpenCreate() {
  _tplActiveTab = 'edit';
  document.getElementById('tplModalTitle').textContent = 'New Template';
  document.getElementById('tplSaveBtn').textContent    = 'Create Template';
  document.getElementById('tplName').value    = '';
  document.getElementById('tplSubject').value = '';
  document.getElementById('tplHtml').value    = '';
  document.getElementById('tplPublic').checked = true;
  delete document.getElementById('tplModal')._editId;
  _tplSwitchTab('edit');
  openModal('tplModal');
}

async function _tplOpenEdit(id) {
  var t;
  try {
    t = await GET('/api/v1/templates/' + id);
  } catch (e) {
    toastError('Could not load template: ' + e.message);
    return;
  }
  _tplActiveTab = 'edit';
  document.getElementById('tplModalTitle').textContent = 'Edit Template';
  document.getElementById('tplSaveBtn').textContent    = 'Save Changes';
  document.getElementById('tplName').value    = t.name    || '';
  document.getElementById('tplSubject').value = t.subject || '';
  document.getElementById('tplHtml').value    = t.html_content || '';
  document.getElementById('tplPublic').checked = !!t.is_public;
  document.getElementById('tplModal')._editId = id;
  _tplSwitchTab('edit');
  openModal('tplModal');
}

async function _tplSave() {
  var name    = document.getElementById('tplName').value.trim();
  var subject = document.getElementById('tplSubject').value.trim();
  if (!name)    { toastError('Name is required.'); return; }
  if (!subject) { toastError('Subject is required.'); return; }

  var payload = {
    name:         name,
    subject:      subject,
    html_content: document.getElementById('tplHtml').value || null,
    is_public:    document.getElementById('tplPublic').checked,
  };

  var btn    = document.getElementById('tplSaveBtn');
  var editId = document.getElementById('tplModal')._editId;
  var orig   = btn.textContent;
  btn.disabled    = true;
  btn.textContent = 'Saving…';

  try {
    if (editId) {
      await PATCH('/api/v1/templates/' + editId, payload);
      toastSuccess('Template updated.');
    } else {
      await POST('/api/v1/templates/', payload);
      toastSuccess('Template created.');
    }
    closeModal('tplModal');
    await _renderTemplates();
  } catch (e) {
    toastError('Save failed: ' + e.message);
    btn.disabled    = false;
    btn.textContent = orig;
  }
}

async function _tplDelete(id, name) {
  confirmDialog(
    'Delete template "' + name + '"? This cannot be undone.',
    async function() {
      try {
        await DELETE('/api/v1/templates/' + id);
        toastSuccess('Template deleted.');
        await _renderTemplates();
      } catch (e) {
        toastError('Delete failed: ' + e.message);
      }
    },
    { title: 'Delete Template', confirmLabel: 'Delete', danger: true }
  );
}