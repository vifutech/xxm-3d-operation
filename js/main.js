/**
 * VICEM 3D Operational Hub — Main App Controller
 */

import { apiBootstrap, apiLogin, apiLogout } from './api.js';
import {
  appendAssistantLog,
  initAssistantBindings,
  initVoiceAssistant,
  openAssistantDrawer,
  openShift3ConfirmModal,
  runAiTaskWorkflow,
  submitVoiceQuery
} from './assistant.js';
import {
  escapeHtml,
  formatClock,
  getCurrentShiftInfo,
  initVicemLogos,
  isTaskOverdue,
  refreshIcons,
  zStatusLabel
} from './config.js';
import {
  initKanbanBindings,
  openTaskModal,
  renderKanbanBoard,
  renderKanbanFilters
} from './kanban.js';
import { VicemScene3D } from './scene3d.js';
import {
  clearSession,
  emit,
  getNodeById,
  getNodeStats,
  loadSavedSession,
  saveApiUrl,
  saveSession,
  saveSettings,
  saveTheme,
  state,
  subscribe
} from './state.js';

let scene3d = null;
let clockTimer = null;

function notify(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast glass-strong ${type === 'error' ? 'is-error' : (type === 'warn' ? 'is-warn' : '')}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

const OVERLAY_IDS = [
  'node-drawer',
  'core-drawer',
  'kanban-drawer',
  'assistant-drawer',
  'task-modal',
  'mail-confirm-modal',
  'settings-modal'
];

function updateBackdrop() {
  const backdrop = document.getElementById('overlay-backdrop');
  if (!backdrop) return;
  const anyOpen = OVERLAY_IDS.some((id) => {
    const el = document.getElementById(id);
    return el && !el.classList.contains('hidden');
  });
  backdrop.classList.toggle('hidden', !anyOpen);
}

function openOverlay(id, closeOthers = false) {
  if (closeOthers) {
    OVERLAY_IDS.forEach((oid) => {
      if (oid !== id) document.getElementById(oid)?.classList.add('hidden');
    });
  }
  document.getElementById(id)?.classList.remove('hidden');
  updateBackdrop();
  refreshIcons();
}

function closeOverlay(id) {
  document.getElementById(id)?.classList.add('hidden');
  if (id === 'node-drawer') state.selectedNodeId = null;
  updateBackdrop();
}

function closeAllOverlays() {
  OVERLAY_IDS.forEach((id) => document.getElementById(id)?.classList.add('hidden'));
  state.selectedNodeId = null;
  updateBackdrop();
}

/* ============================================================================
 * UI RENDERERS (Shift, Core HUD, Node Drawer, 3D Stats)
 * ============================================================================ */

function renderShiftAndCoreHud() {
  const now = new Date();
  const shift = getCurrentShiftInfo(now, state.shifts);
  const clock = formatClock(now);

  if (scene3d) scene3d.updateCoreShift(shift);

  const hName = document.getElementById('header-shift-name');
  const hClock = document.getElementById('header-shift-clock');
  if (hName) hName.textContent = shift.name;
  if (hClock) hClock.textContent = clock;

  const hasWarn = state.zFiles.some((f) => f.status === 'stale' || f.status === 'missing' || f.status === 'error');
  const liveDot = document.getElementById('header-live-dot');
  if (liveDot) liveDot.classList.toggle('is-warn', hasWarn);

  // Core Drawer detail
  const shiftCards = document.getElementById('core-shift-cards');
  if (shiftCards) {
    shiftCards.innerHTML = state.shifts.map((s) => {
      const isActive = s.id === shift.id;
      return `
        <div class="stat-box" style="${isActive ? 'border-color: var(--accent-cyan); background: rgba(0,229,255,0.1)' : ''}">
          <div class="stat-label">${isActive ? 'Đang trực' : 'Khung ca'}</div>
          <div class="stat-val" style="font-size:1rem">${escapeHtml(s.name)}</div>
          <div style="font-size:0.72rem;color:var(--text-secondary);margin-top:2px">${escapeHtml(s.range)}</div>
        </div>
      `;
    }).join('');
  }

  const zDetail = document.getElementById('core-zfiles-detail');
  if (zDetail) {
    zDetail.innerHTML = state.zFiles.map((f) => `
      <div class="stat-box" style="display:flex;flex-direction:column;gap:4px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <strong style="font-size:0.84rem">${escapeHtml(f.name)}</strong>
          <span class="status-pill status-${escapeHtml(f.status || 'unknown')}">${zStatusLabel(f.status)}</span>
        </div>
        <div style="font-size:0.74rem;color:var(--text-secondary)">${escapeHtml(f.summaryNote || 'Chưa có dữ liệu đồng bộ')}</div>
        ${f.modifiedAt ? `<div style="font-size:0.69rem;color:var(--text-muted)">Sửa cuối: ${escapeHtml(f.modifiedAt.replace('T', ' ').slice(0, 16))} • ${Number(f.sizeKb || 0)} KB</div>` : ''}
      </div>
    `).join('');
  }
}

function renderNodeDrawer(nodeId) {
  const node = getNodeById(nodeId);
  if (!node) return;

  const stats = getNodeStats(nodeId);
  document.getElementById('node-drawer-title').textContent = node.name;
  document.getElementById('node-drawer-sub').textContent = node.subtitle || '';
  document.getElementById('node-stat-ratio').textContent = stats.ratioText;
  document.getElementById('node-stat-progress').textContent = String(stats.inProgress);
  document.getElementById('node-stat-overdue').textContent = String(stats.overdue);

  const hlEl = document.getElementById('node-highlights');
  if (hlEl) {
    hlEl.innerHTML = (node.highlights || [])
      .map((h) => `<li>${escapeHtml(h)}</li>`)
      .join('') || '<li>Chưa có ghi chú trọng tâm.</li>';
  }

  const listEl = document.getElementById('node-task-list');
  const nodeTasks = state.tasks.filter((t) => t.nodeId === nodeId);
  if (listEl) {
    if (nodeTasks.length === 0) {
      listEl.innerHTML = `<div style="font-size:0.8rem;color:var(--text-muted);padding:14px;text-align:center;border:1px dashed var(--divider);border-radius:10px">Chưa có công việc nào thuộc cụm này.</div>`;
    } else {
      listEl.innerHTML = nodeTasks.map((t) => {
        const overdue = isTaskOverdue(t);
        const stText = t.status === 'done' ? 'Hoàn thành' : (t.status === 'in_progress' ? 'Đang thực hiện' : 'Chưa thực hiện');
        const isMail = t.source === 'outlook' || t.source === 'mail';
        return `
          <div class="task-card is-status-${escapeHtml(t.status || 'todo')} ${overdue ? 'is-overdue' : ''}" data-open-task="${escapeHtml(t.id)}" style="cursor:pointer">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
              <div class="task-card-title">${escapeHtml(t.title)}</div>
              <span class="tag">${stText}</span>
            </div>
            <div class="task-card-tags">
              ${overdue ? `<span class="tag tag-overdue">Trễ hạn ${escapeHtml(t.dueDate)}</span>` : ''}
              ${isMail ? `<span class="tag tag-outlook">Mail</span>` : (t.source === 'zalo' ? `<span class="tag">Zalo</span>` : '')}
              ${t.assignee ? `<span class="tag">${escapeHtml(t.assignee)}</span>` : ''}
            </div>
          </div>
        `;
      }).join('');

      listEl.querySelectorAll('[data-open-task]').forEach((card) => {
        card.addEventListener('click', () => {
          const task = state.tasks.find((t) => t.id === card.getAttribute('data-open-task'));
          if (task) openTaskModal(task);
        });
      });
    }
  }
}

function renderLeftSidebar() {
  const overallEl = document.getElementById('sidebar-overall');
  const deptsEl = document.getElementById('sidebar-depts');
  if (!overallEl || !deptsEl) return;

  const total = state.tasks.length;
  const todo = state.tasks.filter((t) => t.status === 'todo').length;
  const inProgress = state.tasks.filter((t) => t.status === 'in_progress').length;
  const done = state.tasks.filter((t) => t.status === 'done').length;
  const overdue = state.tasks.filter((t) => isTaskOverdue(t)).length;
  const percent = total ? Math.round((done / total) * 100) : 0;

  overallEl.innerHTML = `
    <div class="sidebar-overall-bar">
      <div class="sidebar-overall-top">
        <span>Tiến độ chung</span>
        <strong>${done}/${total} (${percent}%)</strong>
      </div>
      <div class="node-progress-bar" style="height:6px;margin-top:0">
        <div class="node-progress-fill" style="width:${percent}%;background:#22c55e"></div>
      </div>
    </div>
    <div class="sidebar-kpi-grid">
      <button type="button" class="sidebar-kpi is-todo" data-sb-status="todo">
        <span class="k-num">${todo}</span>
        <span class="k-lbl">Chưa thực hiện</span>
      </button>
      <button type="button" class="sidebar-kpi is-progress" data-sb-status="in_progress">
        <span class="k-num">${inProgress}</span>
        <span class="k-lbl">Đang thực hiện</span>
      </button>
      <button type="button" class="sidebar-kpi is-done" data-sb-status="done">
        <span class="k-num">${done}</span>
        <span class="k-lbl">Hoàn thành</span>
      </button>
      <button type="button" class="sidebar-kpi is-overdue" data-sb-status="overdue">
        <span class="k-num">${overdue}</span>
        <span class="k-lbl">Quá hạn</span>
      </button>
    </div>
  `;

  overallEl.querySelectorAll('[data-sb-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.kanbanFilterNode = 'all';
      state.kanbanFilterStatus = btn.getAttribute('data-sb-status') || 'all';
      renderKanbanFilters();
      renderKanbanBoard(notify);
      openOverlay('kanban-drawer', true);
    });
  });

  deptsEl.innerHTML = state.nodes.map((n) => {
    const st = getNodeStats(n.id);
    return `
      <div class="sidebar-dept-card" data-sb-node="${escapeHtml(n.id)}">
        <div class="sidebar-dept-top">
          <span class="sidebar-dept-name">
            <span class="node-swatch" style="background:${escapeHtml(n.color || '#3b82f6')};box-shadow:0 0 8px ${escapeHtml(n.color || '#3b82f6')}"></span>
            <span>${escapeHtml(n.name)}</span>
          </span>
          <button type="button" class="task-icon-btn js-sb-kanban" data-sb-node-kb="${escapeHtml(n.id)}" title="Mở Kanban ${escapeHtml(n.name)}">
            <i data-lucide="layout-dashboard" class="ic-cyan"></i>
          </button>
        </div>
        <div class="sidebar-dept-stats">
          <span>${st.done}/${st.total} xong • ${st.inProgress} đang làm</span>
          ${st.overdue > 0 ? `<span style="color:#f59e0b;font-weight:700">${st.overdue} trễ</span>` : `<span>${st.percent}%</span>`}
        </div>
        <div class="node-progress-bar" style="height:4px;margin-top:0">
          <div class="node-progress-fill" style="width:${st.percent}%;background:${escapeHtml(n.color || '#3b82f6')}"></div>
        </div>
      </div>
    `;
  }).join('');

  deptsEl.querySelectorAll('[data-sb-node]').forEach((card) => {
    card.addEventListener('click', (ev) => {
      if (ev.target.closest('.js-sb-kanban')) return;
      const nodeId = card.getAttribute('data-sb-node');
      if (!nodeId) return;
      scene3d?.focusNode(nodeId);
      state.selectedNodeId = nodeId;
      renderNodeDrawer(nodeId);
      openOverlay('node-drawer', true);
    });
  });

  deptsEl.querySelectorAll('.js-sb-kanban').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const nodeId = btn.getAttribute('data-sb-node-kb') || 'all';
      state.kanbanFilterNode = nodeId;
      state.kanbanFilterStatus = 'all';
      renderKanbanFilters();
      renderKanbanBoard(notify);
      openOverlay('kanban-drawer', true);
    });
  });

  refreshIcons();
}

function syncSceneStats() {
  if (!scene3d) return;
  const map = new Map();
  state.nodes.forEach((n) => {
    map.set(n.id, getNodeStats(n.id));
  });
  scene3d.updateNodeStats(map);
}

function syncSettingsUi() {
  const isLight = state.theme === 'light';
  document.getElementById('theme-dark-btn')?.classList.toggle('is-active', !isLight);
  document.getElementById('theme-light-btn')?.classList.toggle('is-active', isLight);
  document.getElementById('auth-theme-btn')?.setAttribute('aria-checked', String(isLight));

  const ar = document.getElementById('setting-autorotate');
  const sp = document.getElementById('setting-speed');
  const spVal = document.getElementById('setting-speed-val');
  const pi = document.getElementById('setting-pitch');
  const piVal = document.getElementById('setting-pitch-val');
  const pd = document.getElementById('setting-particles');
  const uInfo = document.getElementById('setting-user-info');

  if (ar) ar.checked = Boolean(state.settings.autoRotate);
  if (sp) sp.value = String(state.settings.rotateSpeed);
  if (spVal) spVal.textContent = Number(state.settings.rotateSpeed).toFixed(2);
  if (pi) pi.value = String(state.settings.cameraPitch);
  if (piVal) piVal.textContent = `${state.settings.cameraPitch}°`;
  if (pd) pd.value = state.settings.particleDensity || 'medium';
  if (uInfo) {
    uInfo.textContent = state.user
      ? `${state.user.displayName} (${state.demoMode ? 'Chế độ mô phỏng' : state.user.username})`
      : 'Chưa đăng nhập';
  }
}

/* ============================================================================
 * AUTHENTICATION & BOOTSTRAP
 * ============================================================================ */

function initSceneIfNeeded() {
  if (scene3d) return;
  const container = document.getElementById('scene-container');
  const labels = document.getElementById('node-labels-layer');
  scene3d = new VicemScene3D(container, labels, {
    onSelectNode: (nodeId) => {
      state.selectedNodeId = nodeId;
      renderNodeDrawer(nodeId);
      openOverlay('node-drawer', true);
    },
    onSelectCore: () => {
      renderShiftAndCoreHud();
      openOverlay('core-drawer', true);
    }
  });
  scene3d.setTheme(state.theme);
  scene3d.setAutoRotate(state.settings.autoRotate);
  scene3d.setRotateSpeed(state.settings.rotateSpeed);
  scene3d.setCameraPitch(state.settings.cameraPitch);
  scene3d.setParticleDensity(state.settings.particleDensity);
}

function syncSceneSidebarOffset() {
  const sidebar = document.getElementById('left-sidebar');
  const appShell = document.getElementById('app-shell');
  let inset = 0;
  if (sidebar && !sidebar.classList.contains('hidden') && window.innerWidth > 720) {
    const rect = sidebar.getBoundingClientRect();
    inset = Math.max(0, Math.round(rect.right));
  }
  if (appShell) {
    appShell.style.setProperty('--sidebar-half-offset', `${Math.round(inset / 2)}px`);
  }
  scene3d?.setLeftInset(inset);
}

async function enterAppAndLoadData() {
  document.getElementById('auth-gate')?.classList.add('hidden');
  document.getElementById('app-shell')?.classList.remove('hidden');

  initSceneIfNeeded();
  requestAnimationFrame(syncSceneSidebarOffset);
  refreshIcons();

  const data = await apiBootstrap();
  state.nodes = Array.isArray(data.nodes) ? data.nodes : [];
  state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
  if (Array.isArray(data.zFiles) && data.zFiles.length > 0) state.zFiles = data.zFiles;
  state.kpiItems = Array.isArray(data.kpiItems) ? data.kpiItems : [];
  if (data.meta) state.meta = data.meta;
  if (data.user) state.user = data.user;

  scene3d.setNodes(state.nodes);
  emit('all');
  syncSettingsUi();

  if (clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(renderShiftAndCoreHud, 15000);
}

function showAuthError(msg) {
  const errEl = document.getElementById('auth-error');
  if (!errEl) return;
  if (!msg) {
    errEl.classList.add('hidden');
    errEl.textContent = '';
  } else {
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  }
}

function returnToAuthGate() {
  closeAllOverlays();
  if (clockTimer) clearInterval(clockTimer);
  document.getElementById('app-shell')?.classList.add('hidden');
  document.getElementById('auth-gate')?.classList.remove('hidden');
  document.getElementById('login-password').value = '';
  showAuthError('');
  refreshIcons();
}

/* ============================================================================
 * INIT & EVENT WIRING
 * ============================================================================ */

function bindGlobalUi() {
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeOverlay(btn.getAttribute('data-close')));
  });

  document.getElementById('overlay-backdrop')?.addEventListener('click', closeAllOverlays);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllOverlays();
  });

  // Left Sidebar controls
  document.getElementById('sidebar-collapse-btn')?.addEventListener('click', () => {
    document.getElementById('left-sidebar')?.classList.add('hidden');
    document.getElementById('sidebar-expand-btn')?.classList.remove('hidden');
    syncSceneSidebarOffset();
  });
  document.getElementById('sidebar-expand-btn')?.addEventListener('click', () => {
    document.getElementById('left-sidebar')?.classList.remove('hidden');
    document.getElementById('sidebar-expand-btn')?.classList.add('hidden');
    requestAnimationFrame(syncSceneSidebarOffset);
  });
  window.addEventListener('resize', syncSceneSidebarOffset);
  document.getElementById('sidebar-add-task-btn')?.addEventListener('click', () => {
    openTaskModal(null, null);
    updateBackdrop();
  });

  // Header & Core Triggers
  document.getElementById('core-status-pill')?.addEventListener('click', () => {
    renderShiftAndCoreHud();
    openOverlay('core-drawer', true);
  });
  document.getElementById('open-kanban-btn')?.addEventListener('click', () => {
    renderKanbanFilters();
    renderKanbanBoard(notify);
    openOverlay('kanban-drawer', true);
  });
  document.getElementById('open-assistant-btn')?.addEventListener('click', async () => {
    openOverlay('assistant-drawer', true);
    await openAssistantDrawer();
  });
  document.getElementById('open-settings-btn')?.addEventListener('click', () => {
    syncSettingsUi();
    openOverlay('settings-modal', true);
  });

  // Node Drawer Actions
  document.getElementById('node-open-kanban-btn')?.addEventListener('click', () => {
    state.kanbanFilterNode = state.selectedNodeId || 'all';
    renderKanbanFilters();
    renderKanbanBoard(notify);
    openOverlay('kanban-drawer', true);
  });
  document.getElementById('node-add-task-btn')?.addEventListener('click', () => {
    openTaskModal(null, state.selectedNodeId);
    updateBackdrop();
  });

  // Core Sync
  document.getElementById('core-sync-btn')?.addEventListener('click', async () => {
    try {
      await enterAppAndLoadData();
      notify('Đã đồng bộ lại dữ liệu.');
    } catch (err) {
      notify(`Lỗi đồng bộ: ${err.message}`, 'error');
    }
  });

  // Settings Bindings
  document.getElementById('theme-dark-btn')?.addEventListener('click', () => saveTheme('dark'));
  document.getElementById('theme-light-btn')?.addEventListener('click', () => saveTheme('light'));
  document.getElementById('auth-theme-btn')?.addEventListener('click', () => {
    saveTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  document.getElementById('setting-autorotate')?.addEventListener('change', (e) => {
    saveSettings({ autoRotate: e.target.checked });
  });
  document.getElementById('setting-speed')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    document.getElementById('setting-speed-val').textContent = val.toFixed(2);
    saveSettings({ rotateSpeed: val });
  });
  document.getElementById('setting-pitch')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    document.getElementById('setting-pitch-val').textContent = `${val}°`;
    saveSettings({ cameraPitch: val });
  });
  document.getElementById('setting-particles')?.addEventListener('change', (e) => {
    saveSettings({ particleDensity: e.target.value });
  });
  document.getElementById('setting-reset-cam-btn')?.addEventListener('click', () => {
    scene3d?.resetView();
    notify('Đã đặt lại góc nhìn trung tâm.');
  });
  document.getElementById('setting-sync-btn')?.addEventListener('click', async () => {
    try {
      await enterAppAndLoadData();
      notify('Đã làm mới dữ liệu từ hệ thống.');
    } catch (err) {
      notify(err.message, 'error');
    }
  });
  document.getElementById('logout-btn')?.addEventListener('click', async () => {
    await apiLogout();
    clearSession();
    returnToAuthGate();
    notify('Đã đăng xuất an toàn.');
  });

  // Sub-modules
  initKanbanBindings({
    notify,
    openModalBackdrop: updateBackdrop,
    closeModal: closeOverlay,
    onAiTaskTrigger: async (task) => runAiTaskWorkflow(task, {
      notify,
      openAssistant: async () => {
        openOverlay('assistant-drawer', true);
        await openAssistantDrawer();
      },
      openShift3Confirm: () => openShift3ConfirmModal(updateBackdrop)
    }),
    onViewAiResult: async (task) => {
      openOverlay('assistant-drawer', true);
      await openAssistantDrawer();
      appendAssistantLog('ai', task.aiResult || 'Chưa có kết quả AI.', `${task.aiAgent || 'AI'} • Kết quả "${task.title}"`);
    }
  });
  initAssistantBindings({
    notify,
    openBackdrop: updateBackdrop,
    closeModal: closeOverlay
  });
  initVoiceAssistant({
    notify,
    onVoiceCommand: async (rawText) => {
      const lower = rawText.toLowerCase().trim();
      const cleaned = rawText.replace(/^(elon\s*musk|trợ lý|hey elon)[,\s:]*/i, '').trim() || rawText;

      if (lower.includes('mở kanban') || lower.includes('bảng việc') || lower.includes('công việc')) {
        renderKanbanFilters();
        renderKanbanBoard(notify);
        openOverlay('kanban-drawer', true);
        notify('Đã mở bảng Kanban.');
      } else if (lower.includes('khu nghiền')) {
        scene3d?.focusNode('khu-nghien');
        renderNodeDrawer('khu-nghien');
        openOverlay('node-drawer', true);
      } else if (lower.includes('ban quản đốc') || lower.includes('quản đốc')) {
        scene3d?.focusNode('ban-quan-doc');
        renderNodeDrawer('ban-quan-doc');
        openOverlay('node-drawer', true);
      } else if (lower.includes('ccr')) {
        scene3d?.focusNode('van-hanh-ccr');
        renderNodeDrawer('van-hanh-ccr');
        openOverlay('node-drawer', true);
      } else if (lower.includes('vô bao') || lower.includes('đóng bao')) {
        scene3d?.focusNode('khu-vo-bao');
        renderNodeDrawer('khu-vo-bao');
        openOverlay('node-drawer', true);
      } else if (lower.includes('chế độ sáng') || lower.includes('nền sáng')) {
        saveTheme('light');
        notify('Đã chuyển sang chế độ Sáng.');
      } else if (lower.includes('chế độ tối') || lower.includes('nền tối')) {
        saveTheme('dark');
        notify('Đã chuyển sang chế độ Tối.');
      } else if (lower.includes('thêm việc')) {
        const title = cleaned.replace(/.*thêm việc\s*/i, '').trim();
        openTaskModal(title ? { title, nodeId: 'ban-quan-doc', status: 'todo', priority: 'medium', source: 'manual' } : null);
        updateBackdrop();
      } else if (lower.includes('đóng lại') || lower.includes('thoát')) {
        closeAllOverlays();
      } else {
        openOverlay('assistant-drawer', true);
        await openAssistantDrawer();
        await submitVoiceQuery(cleaned, notify);
      }
    }
  });

  // Auth Gate Form
  const apiUrlInput = document.getElementById('login-api-url');
  if (apiUrlInput) apiUrlInput.value = state.apiUrl;

  document.getElementById('login-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    showAuthError('');

    const apiUrl = (apiUrlInput?.value || '').trim();
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;

    if (!apiUrl) {
      document.getElementById('api-url-details').open = true;
      showAuthError('Vui lòng nhập URL Web App Google Apps Script trước khi đăng nhập.');
      return;
    }

    const btn = document.getElementById('login-submit-btn');
    const authCard = document.querySelector('.auth-card');
    btn.disabled = true;
    authCard?.classList.add('is-racing');
    const startedAt = Date.now();
    try {
      saveApiUrl(apiUrl);
      const res = await apiLogin(username, password);
      const elapsed = Date.now() - startedAt;
      // Giữ hiệu ứng siêu xe chạy đẹp trong ~1.85 giây dù server trả kết quả rất nhanh
      if (elapsed < 1850) {
        await new Promise((r) => setTimeout(r, 1850 - elapsed));
      }
      state.demoMode = false;
      saveSession(res.token, res.user);
      await enterAppAndLoadData();
      notify(`Xin chào ${res.user.displayName || res.user.username}!`);
    } catch (err) {
      showAuthError(err.message || 'Đăng nhập thất bại.');
    } finally {
      authCard?.classList.remove('is-racing');
      btn.disabled = false;
    }
  });
}

function registerStoreListeners() {
  subscribe((topic) => {
    if (topic === 'theme') {
      scene3d?.setTheme(state.theme);
      syncSettingsUi();
      return;
    }
    if (topic === 'settings') {
      if (scene3d) {
        scene3d.setAutoRotate(state.settings.autoRotate);
        scene3d.setRotateSpeed(state.settings.rotateSpeed);
        scene3d.setCameraPitch(state.settings.cameraPitch);
        scene3d.setParticleDensity(state.settings.particleDensity);
      }
      syncSettingsUi();
      return;
    }
    if (topic === 'tasks' || topic === 'all') {
      syncSceneStats();
      renderLeftSidebar();
      renderKanbanFilters();
      renderKanbanBoard(notify);
      if (state.selectedNodeId) renderNodeDrawer(state.selectedNodeId);
    }
    if (topic === 'all') {
      renderShiftAndCoreHud();
    }
  });
}

async function bootstrapApp() {
  document.documentElement.setAttribute('data-theme', state.theme);
  initVicemLogos();
  registerStoreListeners();
  bindGlobalUi();
  refreshIcons();

  // Kiểm tra phiên hợp lệ tạm thời trong sessionStorage (chỉ khi có URL API)
  const saved = loadSavedSession();
  if (saved && state.apiUrl) {
    saveSession(saved.token, saved.user);
    try {
      await enterAppAndLoadData();
      return;
    } catch {
      clearSession();
      returnToAuthGate();
    }
  }
}

document.addEventListener('DOMContentLoaded', bootstrapApp);
