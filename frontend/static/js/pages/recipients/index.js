// File: emailer/frontend/static/js/pages/recipients/index.js
// ═══════════════════════════════════════════════════════
//  RECIPIENTS  –  pages/recipients/index.js
// ═══════════════════════════════════════════════════════

var _recTab = 'contacts';
var _recGroupId = '';
var _recPage = 1;
var _recGroups = [];
var _recStatus = '';
var _recSearch = '';
var _recSearchTimer = null;

async function page_recipients() {
  _recPage = 1;
  setTopbarAction(
    '<button class="btn btn-secondary" onclick="_openGroupModal()">' +
      '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
      'New Group' +
    '</button>' +
    '<button class="btn btn-primary" onclick="_openAddRecipientModal()">' +
      '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
      'Add Contact' +
    '</button>'
  );
  await _renderRecipients();
}

async function _renderRecipients(opts) {
  // opts.force = true skips the selection warning (used after bulk actions)
  opts = opts || {};
  if (!opts.force) {
    var selected = document.querySelectorAll('.rec-chk:checked');
    if (selected.length > 0) {
      // Silent re-renders (pagination, filter changes) would wipe active selections.
      // Show a one-line warning in the bulk bar instead of silently wiping.
      var bar = document.getElementById('recBulkBar');
      if (bar && bar.classList.contains('visible')) {
        var warn = document.getElementById('recSelectionWarn');
        if (!warn) {
          warn = document.createElement('span');
          warn.id = 'recSelectionWarn';
          warn.style.cssText = 'font-size:11px;color:var(--orange);margin-left:8px';
          warn.textContent = '\u26a0 Refreshing will clear your selection.';
          bar.querySelector('span').after(warn);
        }
        // Allow 800ms for user to see the warning, then proceed
        await new Promise(function(res) { setTimeout(res, 800); });
        if (warn && warn.parentNode) warn.remove();
      }
    }
  }
  var groupsData = await GET('/api/v1/recipients/groups');
  // Guard: API may return an array or a wrapped object
  _recGroups = Array.isArray(groupsData) ? groupsData : (groupsData.groups || []);

  var qs = '?page=' + _recPage + '&page_size=25';
  if (_recGroupId) qs += '&group_id=' + _recGroupId;
  if (_recStatus)  qs += '&status=' + encodeURIComponent(_recStatus);
  if (_recSearch)  qs += '&search=' + encodeURIComponent(_recSearch);
  var data = await GET('/api/v1/recipients/' + qs);

  // Guard: API may return an array or a paginated object { recipients, total }
  var recipients = Array.isArray(data) ? data : (data.recipients || []);
  var total = data.total || recipients.length;

  var groupOpts = '<option value="">All Groups</option>' + _recGroups.map(function(g) {
    return '<option value="' + g.id + '"' + (String(_recGroupId) === String(g.id) ? ' selected' : '') + '>' +
      escHtml(g.name) + ' (' + fmtNum(g.total_count) + ')' +
    '</option>';
  }).join('');

  var groupCards = _recGroups.map(function(g) {
    return '<div class="card" style="flex:1;min-width:160px;max-width:200px">' +
      '<div style="font-size:22px;font-weight:700;font-family:var(--mono);color:var(--accent)">' + fmtNum(g.total_count) + '</div>' +
      '<div style="font-weight:600;margin:4px 0 2px">' + escHtml(g.name) + '</div>' +
      '<div style="font-size:11px;color:var(--text-dim)">' + (g.description || 'No description') + '</div>' +
      '<div style="margin-top:10px;display:flex;gap:6px">' +
        '<button class="btn btn-secondary btn-sm" onclick="_recGroupId=\'' + g.id + '\';_recPage=1;page_recipients()">Filter</button>' +
        '<button class="btn btn-danger btn-sm" onclick="_deleteGroup(' + g.id + ')">Delete</button>' +
      '</div>' +
    '</div>';
  }).join('');

  var rows = recipients.length === 0
    ? '<tr><td colspan="8">' + emptyState('No contacts found. Import or add recipients to get started.') + '</td></tr>'
    : recipients.map(function(r) {
        var name = [r.first_name, r.last_name].filter(Boolean).join(' ') || '—';
        var statusCls = r.status === 'active' ? 'badge-green' : r.status === 'unsubscribed' ? 'badge-yellow' : 'badge-red';
        return '<tr data-id="' + r.id + '">' +
          '<td><input type="checkbox" class="rec-chk" data-id="' + r.id + '" onchange="_recCheckChange()" style="cursor:pointer"></td>' +
          '<td class="mono text-dim">#' + r.id + '</td>' +
          '<td style="font-weight:600">' + escHtml(r.email) + '</td>' +
          '<td class="text-dim">' + escHtml(name) + '</td>' +
          '<td class="text-dim">' + escHtml(r.company || '—') + '</td>' +
          '<td>' + (r.group_name ? '<span class="badge badge-blue">' + escHtml(r.group_name) + '</span>' : '—') + '</td>' +
          '<td><span class="badge ' + statusCls + '">' + escHtml(r.status) + '</span></td>' +
          '<td>' +
            '<button class="btn-icon" onclick="_deleteRecipient(' + r.id + ')" title="Delete">' +
              '<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>' +
            '</button>' +
          '</td>' +
        '</tr>';
      }).join('');

  setContent(
    // Group overview
    '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:20px">' +
      groupCards +
      '<div class="card" style="flex:1;min-width:160px;max-width:200px;display:flex;align-items:center;justify-content:center;border-style:dashed;cursor:pointer" onclick="_openGroupModal()">' +
        '<div style="text-align:center;color:var(--text-dim)">' +
          '<div style="font-size:24px">+</div>' +
          '<div style="font-size:12px">New Group</div>' +
        '</div>' +
      '</div>' +
    '</div>' +

    // Filter bar
    '<div class="filter-bar">' +
      '<input class="search-input" placeholder="Search by email, name…" id="recSearch" value="' + escHtml(_recSearch) + '" oninput="_recSearchDebounce(this.value)">' +
      '<select class="form-select" style="width:180px" onchange="_recGroupId=this.value;_recPage=1;_renderRecipients()">' + groupOpts + '</select>' +
      '<select class="form-select" style="width:160px" id="recStatusFilter" onchange="_recStatus=this.value;_recPage=1;_renderRecipients()">' +
        '<option value=""' + (!_recStatus ? ' selected' : '') + '>All Statuses</option>' +
        '<option value="active"' + (_recStatus==='active' ? ' selected' : '') + '>Active</option>' +
        '<option value="unsubscribed"' + (_recStatus==='unsubscribed' ? ' selected' : '') + '>Unsubscribed</option>' +
        '<option value="bounced"' + (_recStatus==='bounced' ? ' selected' : '') + '>Bounced</option>' +
        '<option value="invalid"' + (_recStatus==='invalid' ? ' selected' : '') + '>Invalid</option>' +
      '</select>' +
      '<button class="btn btn-secondary btn-sm" onclick="_openImportModal()">↑ Import CSV/Text</button>' +
      '<button class="btn btn-secondary btn-sm" onclick="_exportRecipients()" title="Export contacts matching current filter">↓ Export CSV</button>' +
      ((_recGroupId || _recStatus || _recSearch) ? '<button class="btn btn-ghost btn-sm" onclick="_recClearFilters()">Clear Filters ×</button>' : '') +
    '</div>' +

    // Bulk action bar
    '<div class="bulk-bar" id="recBulkBar">' +
      '<span id="recBulkCount" style="font-weight:600;color:var(--accent)">0 selected</span>' +
      '<div style="margin-left:auto;display:flex;gap:6px">' +
        '<select class="form-select" style="width:160px;font-size:12px" id="recBulkMoveGroup">' +
          '<option value="">— Move to group —</option>' + _recGroups.map(function(g){ return '<option value="'+g.id+'">'+escHtml(g.name)+'</option>'; }).join('') +
        '</select>' +
        '<button class="btn btn-secondary btn-sm" onclick="_recBulkMove()">Move</button>' +
        '<button class="btn btn-warning btn-sm" onclick="_recBulkUnsubscribe()">Unsubscribe</button>' +
        '<button class="btn btn-danger btn-sm" onclick="_recBulkDelete()">Delete Selected</button>' +
      '</div>' +
    '</div>' +

    // Table
    '<div class="table-wrap"><table>' +
      '<thead><tr>' +
      '<th style="width:36px"><input type="checkbox" id="recSelectAll" onchange="_recToggleAll(this.checked)" style="cursor:pointer"></th>' +
      '<th>#</th><th>Email</th><th>Name</th><th>Company</th><th>Group</th><th>Status</th><th></th>' +
    '</tr></thead>' +
      '<tbody id="recTbody">' + rows + '</tbody>' +
    '</table></div>' +
    paginationHtml(_recPage, total, 25, '_recGoPage') +

    // Add recipient modal
    '<div class="modal-overlay" id="addRecModal">' +
      '<div class="modal">' +
        '<div class="modal-header"><span class="modal-title">Add Contact</span><button class="modal-close" onclick="closeModal(\'addRecModal\')">×</button></div>' +
        '<div class="modal-body">' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="form-label">Email *</label><input class="form-input" id="newRecEmail" type="email" placeholder="user@example.com"></div>' +
            '<div class="form-group"><label class="form-label">First Name</label><input class="form-input" id="newRecFirst" placeholder="John"></div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="form-label">Last Name</label><input class="form-input" id="newRecLast" placeholder="Doe"></div>' +
            '<div class="form-group"><label class="form-label">Company</label><input class="form-input" id="newRecCompany" placeholder="Acme Inc."></div>' +
          '</div>' +
          '<div class="form-group"><label class="form-label">Group</label><select class="form-select" id="newRecGroup"><option value="">— No group —</option>' + _recGroups.map(function(g){ return '<option value="'+g.id+'">'+escHtml(g.name)+'</option>'; }).join('') + '</select></div>' +
        '</div>' +
        '<div class="modal-footer">' +
          '<button class="btn btn-secondary" onclick="closeModal(\'addRecModal\')">Cancel</button>' +
          '<button class="btn btn-primary" onclick="_saveRecipient()">Add Contact</button>' +
        '</div>' +
      '</div>' +
    '</div>' +

    // New group modal
    '<div class="modal-overlay" id="newGroupModal">' +
      '<div class="modal">' +
        '<div class="modal-header"><span class="modal-title">New Group</span><button class="modal-close" onclick="closeModal(\'newGroupModal\')">×</button></div>' +
        '<div class="modal-body">' +
          '<div class="form-group"><label class="form-label">Group Name *</label><input class="form-input" id="newGroupName" placeholder="Newsletter subscribers"></div>' +
          '<div class="form-group"><label class="form-label">Description</label><input class="form-input" id="newGroupDesc" placeholder="Optional description"></div>' +
        '</div>' +
        '<div class="modal-footer">' +
          '<button class="btn btn-secondary" onclick="closeModal(\'newGroupModal\')">Cancel</button>' +
          '<button class="btn btn-primary" onclick="_saveGroup()">Create Group</button>' +
        '</div>' +
      '</div>' +
    '</div>' +

    // Import modal
    '<div class="modal-overlay" id="importModal">' +
      '<div class="modal modal-lg">' +
        '<div class="modal-header"><span class="modal-title">Import Contacts</span><button class="modal-close" onclick="closeModal(\'importModal\')">×</button></div>' +
        '<div class="modal-body">' +
          '<div class="form-group"><label class="form-label">Target Group</label><select class="form-select" id="importGroupId"><option value="">— No group —</option>' + _recGroups.map(function(g){ return '<option value="'+g.id+'">'+escHtml(g.name)+'</option>'; }).join('') + '</select></div>' +
          '<div class="form-group">' +
            '<label class="form-label">Paste Emails (one per line or comma-separated)</label>' +
            '<textarea class="form-textarea" id="importText" style="min-height:140px" placeholder="user1@example.com&#10;user2@example.com&#10;…"></textarea>' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Or upload CSV / XLSX file</label>' +
            '<input type="file" id="importFile" accept=".csv,.txt,.xlsx" class="form-input" style="padding:6px">' +
          '</div>' +
        '</div>' +
        '<div class="modal-footer">' +
          '<button class="btn btn-secondary" onclick="closeModal(\'importModal\')">Cancel</button>' +
          '<button class="btn btn-primary" onclick="_doImport()">Import</button>' +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

function _recSearchDebounce(q) {
  clearTimeout(_recSearchTimer);
  _recSearchTimer = setTimeout(function() {
    _recSearch = q.trim();
    _recPage = 1;
    _renderRecipients();
  }, 350);
}

function _recClearFilters() {
  _recGroupId = '';
  _recStatus  = '';
  _recSearch  = '';
  _recPage    = 1;
  _renderRecipients();
}

function _recGoPage(p) { _recPage = p; _renderRecipients(); }
function _openAddRecipientModal() { openModal('addRecModal'); }
function _openGroupModal() { openModal('newGroupModal'); }
function _openImportModal() { openModal('importModal'); }

async function _saveRecipient() {
  var email   = document.getElementById('newRecEmail').value.trim();
  var first   = document.getElementById('newRecFirst').value.trim();
  var last    = document.getElementById('newRecLast').value.trim();
  var company = document.getElementById('newRecCompany').value.trim();
  var groupId = document.getElementById('newRecGroup').value;
  if (!email) { toastError('Email is required.'); return; }
  try {
    await POST('/api/v1/recipients/', {
      email,
      first_name: first || null,
      last_name: last || null,
      company: company || null,
      group_id: groupId ? parseInt(groupId) : null,
    });
    toastSuccess('Contact added.');
    closeModal('addRecModal');
    _renderRecipients({force:true});
  } catch(e) { toastError(e.message); }
}

async function _saveGroup() {
  var name = document.getElementById('newGroupName').value.trim();
  var desc = document.getElementById('newGroupDesc').value.trim();
  if (!name) { toastError('Group name is required.'); return; }
  try {
    await POST('/api/v1/recipients/groups', { name, description: desc || null });
    toastSuccess('Group created.');
    closeModal('newGroupModal');
    _renderRecipients({force:true});
  } catch(e) { toastError(e.message); }
}

async function _deleteGroup(id) {
  confirmDialog('Delete this group? Recipients will not be deleted.', async function() {
    try { await DELETE('/api/v1/recipients/groups/' + id); toastSuccess('Group deleted.'); _renderRecipients({force:true}); }
    catch(e) { toastError(e.message); }
  });
}

async function _deleteRecipient(id) {
  confirmDialog('Remove this contact?', async function() {
    try { await DELETE('/api/v1/recipients/' + id); toastSuccess('Contact removed.'); _renderRecipients({force:true}); }
    catch(e) { toastError(e.message); }
  });
}

async function _doImport() {
  var groupId = document.getElementById('importGroupId').value;
  var text    = document.getElementById('importText').value.trim();
  var file    = document.getElementById('importFile').files[0];

  var fd = new FormData();
  if (groupId) fd.append('group_id', groupId);
  if (text)    fd.append('emails', text);
  if (file)    fd.append('file', file);

  try {
    var res = await fetch('/api/v1/recipients/import', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + getToken() },
      body: fd,
    });
    if (!res.ok) { var e = await res.json(); throw new Error(e.detail || 'Import failed'); }
    var data = await res.json();
    toastSuccess('Imported ' + fmtNum(data.imported || 0) + ' contacts. Skipped: ' + fmtNum(data.skipped || 0));
    closeModal('importModal');
    _renderRecipients({force:true});
  } catch(e) { toastError(e.message); }
}
// ─── Bulk selection helpers ────────────────────────────────────────────────────

function _recGetSelected() {
  return Array.from(document.querySelectorAll('.rec-chk:checked')).map(function(el) {
    return parseInt(el.dataset.id);
  });
}

function _recToggleAll(checked) {
  document.querySelectorAll('.rec-chk').forEach(function(el) { el.checked = checked; });
  _recCheckChange();
}

function _recCheckChange() {
  var ids  = _recGetSelected();
  var bar  = document.getElementById('recBulkBar');
  var cnt  = document.getElementById('recBulkCount');
  var all  = document.getElementById('recSelectAll');
  var total = document.querySelectorAll('.rec-chk').length;
  if (bar)  bar.classList.toggle('visible', ids.length > 0);
  if (cnt)  cnt.textContent = ids.length + ' selected';
  if (all)  all.indeterminate = ids.length > 0 && ids.length < total;
  if (all && ids.length === total && total > 0) all.checked = true;
}

async function _recBulkMove() {
  var ids     = _recGetSelected();
  var groupId = (document.getElementById('recBulkMoveGroup') || {}).value;
  if (!ids.length) { toastError('No contacts selected.'); return; }
  if (!groupId)    { toastError('Select a target group.'); return; }
  try {
    await PATCH('/api/v1/recipients/bulk', { ids: ids, group_id: parseInt(groupId) });
    toastSuccess('Moved ' + ids.length + ' contacts.');
    _renderRecipients({force:true});
  } catch(e) {
    // Fallback: patch one by one if bulk endpoint not available
    var ok = 0;
    for (var id of ids) {
      try { await PATCH('/api/v1/recipients/' + id, { group_id: parseInt(groupId) }); ok++; } catch(_) {}
    }
    if (ok > 0) { toastSuccess('Moved ' + ok + ' contacts.'); _renderRecipients({force:true}); }
    else toastError('Move failed: ' + e.message);
  }
}

async function _recBulkUnsubscribe() {
  var ids = _recGetSelected();
  if (!ids.length) { toastError('No contacts selected.'); return; }
  confirmDialog('Unsubscribe ' + ids.length + ' selected contact' + (ids.length > 1 ? 's' : '') + '?', async function() {
    try {
      await PATCH('/api/v1/recipients/bulk', { ids: ids, status: 'unsubscribed' });
      toastSuccess('Unsubscribed ' + ids.length + ' contacts.');
      _renderRecipients({force:true});
    } catch(e) {
      var ok = 0;
      for (var id of ids) {
        try { await PATCH('/api/v1/recipients/' + id, { status: 'unsubscribed' }); ok++; } catch(_) {}
      }
      if (ok > 0) { toastSuccess('Unsubscribed ' + ok + ' contacts.'); _renderRecipients({force:true}); }
      else toastError(e.message);
    }
  }, { confirmLabel: 'Unsubscribe', danger: false });
}

async function _recBulkDelete() {
  var ids = _recGetSelected();
  if (!ids.length) { toastError('No contacts selected.'); return; }
  confirmDialog('Delete ' + ids.length + ' selected contact' + (ids.length > 1 ? 's' : '') + '? This cannot be undone.', async function() {
    try {
      await POST('/api/v1/recipients/bulk-delete', { ids: ids });
      toastSuccess('Deleted ' + ids.length + ' contacts.');
      _renderRecipients({force:true});
    } catch(e) {
      var ok = 0;
      for (var id of ids) {
        try { await DELETE('/api/v1/recipients/' + id); ok++; } catch(_) {}
      }
      if (ok > 0) { toastSuccess('Deleted ' + ok + ' contacts.'); _renderRecipients({force:true}); }
      else toastError(e.message);
    }
  });
}

// ─── Export ───────────────────────────────────────────────────────────────────

function _exportRecipients(fmt) {
  fmt = fmt || 'csv';
  var qs = '?fmt=' + fmt;
  if (_recGroupId) qs += '&group_id=' + _recGroupId;

  if (_recStatus) qs += '&status=' + encodeURIComponent(_recStatus);
  if (_recSearch) qs += '&search=' + encodeURIComponent(_recSearch);

  // Use a temporary <a> to trigger a real browser download (keeps auth header via cookie/token)
  var a = document.createElement('a');
  a.href = '/api/v1/recipients/export' + qs;
  // Attach the auth token as a query param so the browser GET carries credentials
  a.href += '&token=' + encodeURIComponent(getToken());
  a.download = '';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}