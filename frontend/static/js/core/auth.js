// File: emailer/frontend/static/js/core/auth.js
// ═══════════════════════════════════════════════════════
//  AUTH  –  core/auth.js
// ═══════════════════════════════════════════════════════

var currentUser = null;

function switchAuthTab(tab) {
  document.getElementById('tabLogin').classList.toggle('active', tab === 'login');
  document.getElementById('tabRegister').classList.toggle('active', tab === 'register');
  document.getElementById('loginForm').style.display    = tab === 'login'    ? '' : 'none';
  document.getElementById('registerForm').style.display = tab === 'register' ? '' : 'none';
}

async function doLogin() {
  var email    = document.getElementById('loginEmail').value.trim();
  var password = document.getElementById('loginPassword').value;
  var errEl    = document.getElementById('loginError');
  errEl.style.display = 'none';
  if (!email || !password) { errEl.textContent = 'Email and password are required.'; errEl.style.display = 'block'; return; }
  document.getElementById('loginBtn').disabled = true;
  document.getElementById('loginBtn').textContent = 'Signing in…';
  try {
    // Use raw fetch — apiRequest would intercept the 401 and call doLogout()
    // before we can show the error message to the user.
    var res = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    var data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.detail || 'Login failed.';
      errEl.style.display = 'block';
      return;
    }
    localStorage.setItem('access_token', data.access_token);
    localStorage.setItem('refresh_token', data.refresh_token);
    currentUser = data.user;
    onLoginSuccess();
  } catch(e) {
    errEl.textContent = 'Could not reach the server. Please try again.';
    errEl.style.display = 'block';
  } finally {
    document.getElementById('loginBtn').disabled = false;
    document.getElementById('loginBtn').textContent = 'Sign In';
  }
}

async function doRegister() {
  var username  = document.getElementById('regUsername').value.trim();
  var full_name = document.getElementById('regFullName').value.trim();
  var email     = document.getElementById('regEmail').value.trim();
  var password  = document.getElementById('regPassword').value;
  var errEl     = document.getElementById('registerError');
  errEl.style.display = 'none';
  if (!username || !email || !password) { errEl.textContent = 'All fields required.'; errEl.style.display = 'block'; return; }
  document.getElementById('registerBtn').disabled = true;
  document.getElementById('registerBtn').textContent = 'Creating…';
  try {
    await POST('/api/v1/auth/register', { username, email, password, full_name: full_name || undefined });
    toastSuccess('Account created! Sign in below.');
    switchAuthTab('login');
    document.getElementById('loginEmail').value = email;
  } catch(e) {
    errEl.textContent = e.message || 'Registration failed.';
    errEl.style.display = 'block';
  } finally {
    document.getElementById('registerBtn').disabled = false;
    document.getElementById('registerBtn').textContent = 'Create Account';
  }
}

function doLogout() {
  // Guard against being called multiple times simultaneously (e.g. parallel 401s)
  if (doLogout._pending) return;
  doLogout._pending = true;
  localStorage.removeItem('access_token');
  localStorage.removeItem('refresh_token');
  currentUser = null;
  // Run any registered page cleanup (clears dashboard timer, etc.)
  if (typeof _pageCleanup === 'function') { try { _pageCleanup(); } catch(_) {} }
  _pageCleanup = null;
  document.getElementById('appShell').style.display    = 'none';
  document.getElementById('mainWrapper').style.display = 'none';
  showMarketingPage();
  // Allow future logins to call doLogout again
  doLogout._pending = false;
}

function onLoginSuccess() {
  document.getElementById('loginPage').style.display   = 'none';
  document.getElementById('appShell').style.display    = 'flex';
  document.getElementById('mainWrapper').style.display = 'flex';

  // Update sidebar user info
  document.getElementById('userNameEl').textContent  = currentUser.full_name || currentUser.username;
  document.getElementById('userRoleEl').textContent  = currentUser.role;
  document.getElementById('userAvatar').textContent  = (currentUser.full_name || currentUser.username || '?')[0].toUpperCase();

  // Show/hide admin nav
  var adminEls = document.querySelectorAll('.admin-only');
  adminEls.forEach(function(el) {
    el.style.display = currentUser.role === 'admin' ? '' : 'none';
  });

  navigate('dashboard');
}

// ── Marketing / Landing page helpers ──────────────────────
function showMarketingPage() {
  document.getElementById('marketingPage').style.display = 'flex';
  document.getElementById('loginPage').style.display     = 'none';
  document.getElementById('appShell').style.display      = 'none';
  document.getElementById('mainWrapper').style.display   = 'none';
}

function showLoginFromMarketing() {
  document.getElementById('marketingPage').style.display = 'none';
  document.getElementById('loginPage').style.display     = 'flex';
  switchAuthTab('login');
}

function showRegisterFromMarketing() {
  document.getElementById('marketingPage').style.display = 'none';
  document.getElementById('loginPage').style.display     = 'flex';
  switchAuthTab('register');
}
// ──────────────────────────────────────────────────────────

async function tryAutoLogin() {
  // Hide everything until we know auth state — prevents flash of app shell
  document.getElementById('marketingPage').style.display = 'none';
  document.getElementById('loginPage').style.display     = 'none';
  document.getElementById('appShell').style.display      = 'none';
  document.getElementById('mainWrapper').style.display   = 'none';

  var accessToken  = localStorage.getItem('access_token');
  var refreshToken = localStorage.getItem('refresh_token');

  // No tokens at all — show marketing landing page
  if (!accessToken && !refreshToken) {
    showMarketingPage();
    return;
  }

  // Use raw fetch to avoid triggering apiRequest's own refresh logic
  async function fetchMe(token) {
    var res = await fetch('/api/v1/auth/me', {
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }
    });
    if (!res.ok) throw new Error('unauthorized');
    return res.json();
  }

  try {
    // 1. Validate access token against the server first
    var user = await fetchMe(accessToken || '');
    currentUser = user;
    onLoginSuccess();
  } catch(e) {
    // 2. Access token rejected — attempt one silent refresh
    var refreshed = await tryRefreshToken();
    if (refreshed) {
      try {
        var userRetry = await fetchMe(localStorage.getItem('access_token') || '');
        currentUser = userRetry;
        onLoginSuccess();
        return;
      } catch(_) {}
    }
    // Both tokens dead — clear storage and show marketing page
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    currentUser = null;
    showMarketingPage();
  }
}

// Allow Enter key on login form
document.addEventListener('keydown', function(e) {
  if (e.key !== 'Enter') return;
  if (document.getElementById('loginPage').style.display !== 'none') {
    var loginVisible = document.getElementById('loginForm').style.display !== 'none';
    if (loginVisible) doLogin();
    else doRegister();
  }
});

// Run auth check before showing anything
document.addEventListener('DOMContentLoaded', tryAutoLogin);