// File: emailer/frontend/static/js/core/router.js
// ═══════════════════════════════════════════════════════
//  ROUTER  –  core/router.js
// ═══════════════════════════════════════════════════════

var currentPage = 'dashboard';

var PAGE_META = {
  dashboard:  { title: 'Dashboard',    sub: 'Overview of your email platform' },
  analytics:  { title: 'Analytics',    sub: 'Campaign performance & delivery stats' },
  campaigns:  { title: 'Campaigns',    sub: 'Manage email campaigns' },
  compose:    { title: 'Compose',      sub: 'Create a new email campaign' },
  templates:  { title: 'Templates',   sub: 'Manage reusable email templates' },
  recipients: { title: 'Recipients',  sub: 'Manage contacts and groups' },
  smtp:       { title: 'SMTP Servers', sub: 'Configure outgoing mail servers' },
  admin:      { title: 'Admin Panel',  sub: 'User management & system settings' },
};

var ADMIN_PAGES = ['admin'];
var _pageCleanup = null;

// ── Page transition ────────────────────────────────────
// Returns a promise that resolves once the fade-out is done and fn() has run,
// so callers can await it before showing real content.
function _fadeContent(fn) {
  var area = document.getElementById('contentArea');
  if (!area) { fn(); return Promise.resolve(); }
  area.style.transition = 'opacity .12s ease';
  area.style.opacity = '0';
  return new Promise(function(resolve) {
    setTimeout(function() {
      fn();
      area.style.opacity = '1';
      resolve();
    }, 120);
  });
}

// Restore contentArea to fully visible — called after real page data is set.
function _showContent() {
  var area = document.getElementById('contentArea');
  if (area) area.style.opacity = '1';
}

async function navigate(page, params) {
  if (!currentUser) {
    document.getElementById('appShell').style.display    = 'none';
    document.getElementById('mainWrapper').style.display = 'none';
    document.getElementById('loginPage').style.display   = 'flex';
    return;
  }
  if (ADMIN_PAGES.includes(page) && currentUser.role !== 'admin') {
    navigate('dashboard'); return;
  }

  if (typeof _pageCleanup === 'function') { try { _pageCleanup(); } catch(_) {} }
  _pageCleanup = null;

  // Update nav
  document.querySelectorAll('.nav-item').forEach(function(el) { el.classList.remove('active'); });
  var navEl = document.getElementById('nav-' + page);
  if (navEl) navEl.classList.add('active');

  // Update topbar
  var meta = PAGE_META[page] || { title: page, sub: '' };
  document.getElementById('pageTitle').textContent = meta.title;
  document.getElementById('pageSub').textContent   = meta.sub;
  document.getElementById('topbarActions').innerHTML = '';

  currentPage = page;

  var fn = window['page_' + page];
  if (typeof fn === 'function') {
    var skelHtml = page === 'dashboard' ? skeletonDashboard()
      : ['campaigns','templates','recipients','smtp','admin','analytics'].includes(page)
        ? skeletonTable(['','','','','',''], 7)
        : spinner();
    await _fadeContent(function() { setContent(skelHtml); });
    try {
      await fn(params);
      _showContent(); // ensure real content is visible after data loads
    } catch(e) {
      console.error('[router] page error:', e);
      setContent(errorState('Failed to load page: ' + e.message));
      _showContent();
    }
  } else {
    setContent(emptyState('Page "' + page + '" not implemented yet.'));
  }
}

function setTopbarAction(html) {
  document.getElementById('topbarActions').innerHTML = html;
}

// ── Sidebar collapse ───────────────────────────────────
var _sidebarCollapsed = false;

function toggleSidebar() {
  _sidebarCollapsed = !_sidebarCollapsed;
  var sidebar = document.querySelector('.sidebar');
  var shell   = document.getElementById('appShell');
  if (_sidebarCollapsed) {
    sidebar.classList.add('collapsed');
    shell.classList.add('sidebar-collapsed');
  } else {
    sidebar.classList.remove('collapsed');
    shell.classList.remove('sidebar-collapsed');
  }
}

// ── Keyboard shortcuts ─────────────────────────────────
// G then D = dashboard, G then C = campaigns, etc.
// Cmd/Ctrl+K = command palette
var _gPressed = false;
var _gTimer   = null;

document.addEventListener('keydown', function(e) {
  // Skip if typing in an input/textarea/select
  var tag = (e.target.tagName || '').toLowerCase();
  var inInput = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;

  // Cmd/Ctrl+K — command palette (always active)
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault();
    toggleCommandPalette();
    return;
  }

  if (inInput) return;

  // [ = toggle sidebar collapse
  if (e.key === '[' && !e.metaKey && !e.ctrlKey) {
    toggleSidebar();
    return;
  }

  // G-chord shortcuts
  if (e.key === 'g' || e.key === 'G') {
    _gPressed = true;
    clearTimeout(_gTimer);
    _gTimer = setTimeout(function() { _gPressed = false; }, 1000);
    return;
  }

  if (_gPressed) {
    _gPressed = false;
    clearTimeout(_gTimer);
    var map = {
      d: 'dashboard', a: 'analytics', c: 'campaigns',
      n: 'compose',   t: 'templates', r: 'recipients',
      s: 'smtp',
    };
    var dest = map[e.key.toLowerCase()];
    if (dest) { e.preventDefault(); navigate(dest); }
  }
});

// ── Command palette ────────────────────────────────────
var _paletteOpen = false;

var _PALETTE_ITEMS = [
  { label: 'Dashboard',        icon: '▦',  action: function() { navigate('dashboard'); } },
  { label: 'Analytics',        icon: '〜',  action: function() { navigate('analytics'); } },
  { label: 'Campaigns',        icon: '✆',  action: function() { navigate('campaigns'); } },
  { label: 'New Campaign',     icon: '+',  action: function() { navigate('compose'); } },
  { label: 'Templates',        icon: '▤',  action: function() { navigate('templates'); } },
  { label: 'Recipients',       icon: '👥', action: function() { navigate('recipients'); } },
  { label: 'SMTP Servers',     icon: '▣',  action: function() { navigate('smtp'); } },
  { label: 'Admin Panel',      icon: '⛨',  action: function() { navigate('admin'); }, adminOnly: true },
  { label: 'Sign Out',         icon: '→',  action: function() { doLogout(); } },
];

function toggleCommandPalette() {
  if (_paletteOpen) { _closePalette(); } else { _openPalette(); }
}

function _openPalette() {
  if (!currentUser) return;
  _paletteOpen = true;

  var overlay = document.createElement('div');
  overlay.id = 'cmdPalette';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9000;display:flex;align-items:flex-start;justify-content:center;padding-top:15vh;background:rgba(0,0,0,0.55);backdrop-filter:blur(3px);animation:fadeIn .12s ease';
  overlay.onclick = function(e) { if (e.target === overlay) _closePalette(); };

  var items = _PALETTE_ITEMS.filter(function(it) {
    return !it.adminOnly || (currentUser && currentUser.role === 'admin');
  });

  var itemsHtml = items.map(function(it, i) {
    return '<div class="pal-item" data-idx="' + i + '" onmouseenter="_palSelect(' + i + ')" onclick="_palRun(' + i + ')">' +
      '<span class="pal-icon">' + it.icon + '</span>' +
      '<span class="pal-label">' + it.label + '</span>' +
    '</div>';
  }).join('');

  overlay.innerHTML =
    '<div class="pal-box">' +
      '<div class="pal-search-wrap">' +
        '<svg class="pal-search-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
        '<input class="pal-input" id="palInput" placeholder="Type a command or page…" autocomplete="off" oninput="_palFilter(this.value)">' +
        '<kbd class="pal-esc">Esc</kbd>' +
      '</div>' +
      '<div class="pal-list" id="palList">' + itemsHtml + '</div>' +
      '<div class="pal-footer">' +
        '<span><kbd>↑↓</kbd> navigate</span>' +
        '<span><kbd>↵</kbd> open</span>' +
        '<span><kbd>G+D</kbd> dashboard &nbsp;<kbd>G+C</kbd> campaigns &nbsp;<kbd>[</kbd> sidebar</span>' +
      '</div>' +
    '</div>';

  document.body.appendChild(overlay);
  setTimeout(function() { var inp = document.getElementById('palInput'); if (inp) inp.focus(); }, 30);

  _palSelectedIdx = 0;
  _palVisibleItems = items.slice();
  _palHighlight(0);

  overlay.addEventListener('keydown', _palKeydown);
}

var _palSelectedIdx = 0;
var _palVisibleItems = [];

function _closePalette() {
  _paletteOpen = false;
  var el = document.getElementById('cmdPalette');
  if (el) el.remove();
}

function _palSelect(i) {
  _palSelectedIdx = i;
  _palHighlight(i);
}

function _palHighlight(i) {
  document.querySelectorAll('.pal-item').forEach(function(el, idx) {
    el.classList.toggle('pal-active', idx === i);
  });
}

function _palRun(i) {
  var item = _palVisibleItems[i];
  _closePalette();
  if (item) item.action();
}

function _palFilter(q) {
  q = q.toLowerCase().trim();
  var allItems = _PALETTE_ITEMS.filter(function(it) {
    return !it.adminOnly || (currentUser && currentUser.role === 'admin');
  });
  _palVisibleItems = q ? allItems.filter(function(it) {
    return it.label.toLowerCase().includes(q);
  }) : allItems;

  var list = document.getElementById('palList');
  if (!list) return;
  list.innerHTML = _palVisibleItems.map(function(it, i) {
    return '<div class="pal-item" data-idx="' + i + '" onmouseenter="_palSelect(' + i + ')" onclick="_palRun(' + i + ')">' +
      '<span class="pal-icon">' + it.icon + '</span>' +
      '<span class="pal-label">' + it.label + '</span>' +
    '</div>';
  }).join('');
  _palSelectedIdx = 0;
  _palHighlight(0);
}

function _palKeydown(e) {
  var items = document.querySelectorAll('.pal-item');
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    _palSelectedIdx = Math.min(_palSelectedIdx + 1, items.length - 1);
    _palHighlight(_palSelectedIdx);
    items[_palSelectedIdx] && items[_palSelectedIdx].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    _palSelectedIdx = Math.max(_palSelectedIdx - 1, 0);
    _palHighlight(_palSelectedIdx);
    items[_palSelectedIdx] && items[_palSelectedIdx].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    _palRun(_palSelectedIdx);
  } else if (e.key === 'Escape') {
    _closePalette();
  }
}