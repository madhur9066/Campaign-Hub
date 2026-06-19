// File: emailer/frontend/static/js/pages/admin/index.js
// ═══════════════════════════════════════════════════════
//  ADMIN PANEL  –  pages/admin/index.js
// ═══════════════════════════════════════════════════════

var _adminTab = 'users';
var _adminUsers = [];

async function page_admin() {
  setTopbarAction(
    '<span class="badge badge-violet" style="font-size:12px;padding:5px 10px">Admin Only</span>'
  );
  await _renderAdmin();
}

async function _renderAdmin() {
  _adminUsers = await GET('/api/v1/auth/users');

  var userRows = _adminUsers.length === 0
    ? '<tr><td colspan="7">' + emptyState('No users found.') + '</td></tr>'
    : _adminUsers.map(function(u) {
        var isMe = currentUser && u.id === currentUser.id;
        return '<tr' + (isMe ? ' style="background:var(--accent-dim)"' : '') + '>' +
          '<td class="mono text-dim">#' + u.id + '</td>' +
          '<td style="font-weight:600">' + escHtml(u.username) + (isMe ? ' <span class="badge badge-blue" style="font-size:10px">you</span>' : '') + '</td>' +
          '<td class="text-dim">' + escHtml(u.email) + '</td>' +
          '<td>' + escHtml(u.full_name || '—') + '</td>' +
          '<td>' +
            '<select class="role-select" onchange="_changeRole(' + u.id + ', this.value)">' +
              '<option value="user"' + (u.role === 'user' ? ' selected' : '') + '>user</option>' +
              '<option value="admin"' + (u.role === 'admin' ? ' selected' : '') + '>admin</option>' +
            '</select>' +
          '</td>' +
          '<td>' +
            '<span class="badge ' + (u.is_active ? 'badge-green' : 'badge-red') + '">' + (u.is_active ? 'Active' : 'Disabled') + '</span>' +
          '</td>' +
          '<td>' +
            '<div style="display:flex;gap:4px">' +
              (isMe ? '' : '<button class="btn btn-' + (u.is_active ? 'ghost' : 'success') + ' btn-sm" onclick="_toggleUser(' + u.id + ',' + !u.is_active + ')">' + (u.is_active ? 'Disable' : 'Enable') + '</button>') +
              '<button class="btn btn-secondary btn-sm" onclick="_resetApiKey(' + u.id + ')">Reset API Key</button>' +
            '</div>' +
          '</td>' +
        '</tr>';
      }).join('');

  // System info section
  var sysHtml =
    '<div class="page-grid">' +
      '<div class="card">' +
        '<div class="card-header"><span class="card-title">API Documentation</span></div>' +
        '<p class="text-dim" style="font-size:12.5px;margin-bottom:12px">The full REST API is documented via OpenAPI/Swagger.</p>' +
        '<div style="display:flex;gap:8px">' +
          '<a href="/api/docs" target="_blank" class="btn btn-secondary btn-sm">Swagger UI →</a>' +
          '<a href="/api/redoc" target="_blank" class="btn btn-secondary btn-sm">ReDoc →</a>' +
        '</div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-header"><span class="card-title">Your API Key</span></div>' +
        '<p class="text-dim" style="font-size:12.5px;margin-bottom:10px">Use this key for programmatic access.</p>' +
        '<div class="code-block" id="myApiKeyEl">' + escHtml(currentUser && currentUser.api_key ? currentUser.api_key : '(not generated)') + '</div>' +
        '<div style="display:flex;gap:8px;margin-top:10px">' +
          '<button class="btn btn-secondary btn-sm" onclick="_genMyApiKey()">Generate New Key</button>' +
          '<button class="btn btn-danger btn-sm" onclick="_revokeMyApiKey()">Revoke Key</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  setContent(
    '<div class="tabs">' +
      '<button class="tab-btn' + (_adminTab==='users'?' active':'') + '" onclick="_adminTabSwitch(\'users\')">Users</button>' +
      '<button class="tab-btn' + (_adminTab==='system'?' active':'') + '" onclick="_adminTabSwitch(\'system\')">System</button>' +
    '</div>' +

    '<div id="adminUsers" style="' + (_adminTab==='users' ? '' : 'display:none') + '">' +
      '<div class="filter-bar">' +
        '<input class="search-input" placeholder="Search users…" oninput="_filterAdminUsers(this.value)">' +
        '<button class="btn btn-primary" onclick="_openCreateUserModal()">' +
          '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
          'Add User' +
        '</button>' +
      '</div>' +
      '<div class="table-wrap"><table>' +
        '<thead><tr><th>#</th><th>Username</th><th>Email</th><th>Full Name</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>' +
        '<tbody id="adminUserTbody">' + userRows + '</tbody>' +
      '</table></div>' +
    '</div>' +

    '<div id="adminSystem" style="' + (_adminTab==='system' ? '' : 'display:none') + '">' +
      sysHtml +
    '</div>' +

    // Create user modal
    '<div class="modal-overlay" id="createUserModal">' +
      '<div class="modal">' +
        '<div class="modal-header"><span class="modal-title">Create User</span><button class="modal-close" onclick="closeModal(\'createUserModal\')">×</button></div>' +
        '<div class="modal-body">' +
          '<div class="form-group"><label class="form-label">Username *</label><input class="form-input" id="newUserName" placeholder="johndoe"></div>' +
          '<div class="form-group"><label class="form-label">Full Name</label><input class="form-input" id="newUserFull" placeholder="John Doe"></div>' +
          '<div class="form-group"><label class="form-label">Email *</label><input class="form-input" id="newUserEmail" type="email" placeholder="john@example.com"></div>' +
          '<div class="form-group"><label class="form-label">Password *</label><input class="form-input" id="newUserPw" type="password" placeholder="Min 8 chars"></div>' +
          '<div class="form-group"><label class="form-label">Role</label><select class="form-select" id="newUserRole"><option value="user">User</option><option value="admin">Admin</option></select></div>' +
        '</div>' +
        '<div class="modal-footer">' +
          '<button class="btn btn-secondary" onclick="closeModal(\'createUserModal\')">Cancel</button>' +
          '<button class="btn btn-primary" onclick="_createUser()">Create</button>' +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

function _adminTabSwitch(tab) {
  _adminTab = tab;
  document.getElementById('adminUsers').style.display  = tab === 'users'  ? '' : 'none';
  document.getElementById('adminSystem').style.display = tab === 'system' ? '' : 'none';
  document.querySelectorAll('.tabs .tab-btn').forEach(function(b,i) {
    b.classList.toggle('active', (i===0&&tab==='users')||(i===1&&tab==='system'));
  });
}

function _filterAdminUsers(q) {
  q = q.toLowerCase();
  document.querySelectorAll('#adminUserTbody tr').forEach(function(row) {
    row.style.display = row.textContent.toLowerCase().includes(q) ? '' : 'none';
  });
}

function _openCreateUserModal() { openModal('createUserModal'); }

async function _createUser() {
  var username  = document.getElementById('newUserName').value.trim();
  var full_name = document.getElementById('newUserFull').value.trim();
  var email     = document.getElementById('newUserEmail').value.trim();
  var password  = document.getElementById('newUserPw').value;
  var role      = document.getElementById('newUserRole').value;
  if (!username || !email || !password) { toastError('Username, email and password are required.'); return; }
  if (password.length < 8) { toastError('Password must be at least 8 characters.'); return; }
  try {
    await POST('/api/v1/auth/users', { username, email, password, full_name: full_name || null, role });
    toastSuccess('User created.');
    closeModal('createUserModal');
    _renderAdmin();
  } catch(e) { toastError(e.message); }
}

async function _changeRole(id, role) {
  try {
    await PATCH('/api/v1/auth/users/' + id, { role });
    toastSuccess('Role updated.');
  } catch(e) { toastError(e.message); _renderAdmin(); }
}

async function _toggleUser(id, active) {
  try {
    await PATCH('/api/v1/auth/users/' + id, { is_active: active });
    toastSuccess('User ' + (active ? 'enabled' : 'disabled') + '.');
    _renderAdmin();
  } catch(e) { toastError(e.message); }
}

async function _resetApiKey(userId) {
  confirmDialog('Reset API key for this user?', async function() {
    try {
      await POST('/api/v1/auth/users/' + userId + '/generate-api-key');
      toastSuccess('API key reset.');
    } catch(e) { toastError(e.message); }
  });
}

async function _genMyApiKey() {
  try {
    var r = await POST('/api/v1/auth/generate-api-key');
    document.getElementById('myApiKeyEl').textContent = r.api_key;
    if (currentUser) currentUser.api_key = r.api_key;
    toastSuccess('New API key generated.');
  } catch(e) { toastError(e.message); }
}

async function _revokeMyApiKey() {
  confirmDialog('Revoke your API key?', async function() {
    try {
      await DELETE('/api/v1/auth/revoke-api-key');
      document.getElementById('myApiKeyEl').textContent = '(revoked)';
      if (currentUser) currentUser.api_key = null;
      toastSuccess('API key revoked.');
    } catch(e) { toastError(e.message); }
  });
}