/**
 * VICEM 3D Operational Hub — Main App Controller
 */

import {
  apiBootstrap,
  apiChangeCredentials,
  apiDeleteTask,
  apiLogin,
  apiLogout,
  localBridgeGetCredentials,
  localBridgeHealth,
  localBridgeOpenPortal,
  localBridgeRefreshTelemetry,
  localBridgeSaveCredentials
} from './api.js?v=20261226c';
import {
  initAssistantBindings,
  initVoiceAssistant,
  openAssistantDrawer,
  showElonGreeting,
  submitVoiceQuery,
  syncGeminiModelsUi
} from './assistant.js?v=20261226c';
import {
  PORTAL_LINKS,
  escapeHtml,
  formatClock,
  formatDueDisplay,
  formatErrorVi,
  formatMailTag,
  getCurrentShiftInfo,
  initVicemLogos,
  isTaskOverdue,
  refreshIcons,
  sortTasksOrdered,
  sourceLabelVi
} from './config.js?v=20261226c';
import {
  initKanbanBindings,
  moveTaskWithSync,
  openTaskModal,
  renderKanbanBoard,
  renderKanbanFilters
} from './kanban.js?v=20261226c';
import { initPlanMateBindings, openPlanMateDrawer } from './plan-mate.js?v=20261226c';
import { VicemScene3D } from './scene3d.js?v=20261226c';
import {
  applyGlassSettings,
  clearSession,
  emit,
  getNodeById,
  getNodeStats,
  loadSavedSession,
  saveAiSkills,
  saveApiUrl,
  saveChatSessions,
  saveSession,
  saveSettings,
  saveTheme,
  state,
  subscribe
} from './state.js';

let scene3d = null;
let clockTimer = null;
let nodeDrawerFilter = 'all';
let lastNodeDrawerId = null;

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
  'plan-mate-drawer',
  'task-modal',
  'skill-modal',
  'mail-confirm-modal',
  'portal-connect-modal',
  'settings-modal',
  'confirm-delete-modal'
];

let pendingDeleteTask = null;
let pendingDeleteCallback = null;

function confirmDeleteTask(task, onAfterDelete = null) {
  if (!task || !task.id) return;
  pendingDeleteTask = task;
  pendingDeleteCallback = typeof onAfterDelete === 'function' ? onAfterDelete : null;
  const titleEl = document.getElementById('confirm-delete-title');
  if (titleEl) titleEl.textContent = task.title || task.id;
  const okBtn = document.getElementById('confirm-delete-ok');
  if (okBtn) okBtn.disabled = false;
  openOverlay('confirm-delete-modal', false);
  setTimeout(() => document.getElementById('confirm-delete-cancel')?.focus(), 20);
}

function initGlassSpotlight() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const SELECTOR = '.glass-fx, .sidebar-kpi, .sidebar-dept-card, .inv-clinker-card, .inv-cem-card, .inv-queue-card, .task-card, .node-stat-pill, .stat-box, .portal-connect-row, .settings-card';
  let rafPending = false;
  let lastTarget = null;
  let lastX = 0;
  let lastY = 0;

  document.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'touch') return;
    const card = ev.target instanceof Element ? ev.target.closest(SELECTOR) : null;
    if (!card) return;
    lastTarget = card;
    lastX = ev.clientX;
    lastY = ev.clientY;
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (!lastTarget) return;
      const rect = lastTarget.getBoundingClientRect();
      lastTarget.style.setProperty('--x', `${(lastX - rect.left).toFixed(1)}px`);
      lastTarget.style.setProperty('--y', `${(lastY - rect.top).toFixed(1)}px`);
    });
  }, { passive: true });
}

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
  if (id === 'task-modal') document.getElementById('task-calendar-pop')?.classList.add('hidden');
  if (id === 'node-drawer') state.selectedNodeId = null;
  updateBackdrop();
}

function closeAllOverlays() {
  OVERLAY_IDS.forEach((id) => document.getElementById(id)?.classList.add('hidden'));
  document.getElementById('task-calendar-pop')?.classList.add('hidden');
  state.selectedNodeId = null;
  updateBackdrop();
}

/* ============================================================================
 * UI RENDERERS (Shift, Core HUD, Node Drawer, 3D Stats)
 * ============================================================================ */

function fmtTon(val) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '--';
  return Number(val).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

function fmtInt(val) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '--';
  return Number(val).toLocaleString('vi-VN');
}

function portalStatusLabel(st) {
  switch (st) {
    case 'ok': return 'Đã kết nối';
    case 'login_required': return 'Cần đăng nhập';
    case 'tab_closed': return 'Chưa mở tab';
    case 'wrong_page': return 'Sai trang báo cáo';
    case 'error': return 'Lỗi đọc';
    default: return 'Chờ đồng bộ';
  }
}

function renderShiftAndCoreHud() {
  const now = new Date();
  const shift = getCurrentShiftInfo(now, state.shifts);
  const clock = formatClock(now);

  if (scene3d) scene3d.updateCoreShift(shift);

  const hName = document.getElementById('header-shift-name');
  const hClock = document.getElementById('header-shift-clock');
  if (hName) hName.textContent = shift.name;
  if (hClock) hClock.textContent = clock;

  const mName = document.getElementById('mobile-shift-name');
  const mClock = document.getElementById('mobile-shift-clock');
  if (mName) mName.textContent = shift.name;
  if (mClock) mClock.textContent = clock;

  const p = (state.telemetry && state.telemetry.portals) || {};
  const bcsxSt = (p.bcsx || p.xhq)?.status;
  const hasWarn = [bcsxSt, p.nmbp?.status, p.qlgh?.status].some((st) => st && st !== 'ok' && st !== 'unknown');
  const liveDot = document.getElementById('header-live-dot');
  if (liveDot) liveDot.classList.toggle('is-warn', hasWarn);
  const mLiveDot = document.getElementById('mobile-live-dot');
  if (mLiveDot) mLiveDot.classList.toggle('is-warn', hasWarn);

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

  const teleDetail = document.getElementById('core-telemetry-detail');
  if (teleDetail) {
    const t = state.telemetry || {};
    const inv = t.inventory || {};
    const q = t.queues || {};
    teleDetail.innerHTML = `
      <div class="stat-box" style="display:flex;flex-direction:column;gap:5px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong style="font-size:0.84rem">Tồn kho BCSX ca XXM (${escapeHtml(t.reportDate || '--')})</strong>
          <span class="status-pill ${(p.bcsx?.status || p.xhq?.status) === 'ok' ? 'status-fresh' : 'status-unknown'}">${portalStatusLabel(p.bcsx?.status || p.xhq?.status)}</span>
        </div>
        <div style="font-size:0.76rem;color:var(--text-secondary)">Tồn Clinker: <strong>${fmtTon(inv.clinkerTonCuoi)}</strong> tấn</div>
        <div style="font-size:0.76rem;color:var(--text-secondary)">PCB40: <strong>${fmtTon(inv.xmPcb40TonCuoi)}</strong> • XCN: <strong>${fmtTon(inv.xmXcnTonCuoi)}</strong> • C150: <strong>${fmtTon(inv.xmC150TonCuoi)}</strong></div>
      </div>
      <div class="stat-box" style="display:flex;flex-direction:column;gap:5px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong style="font-size:0.84rem">Xe chờ (NMBP &amp; QLGH)</strong>
          <span class="status-pill ${(p.nmbp?.status === 'ok' && p.qlgh?.status === 'ok') ? 'status-fresh' : 'status-unknown'}">${(p.nmbp?.status === 'ok' && p.qlgh?.status === 'ok') ? 'Đã kết nối' : 'Kiểm tra cổng'}</span>
        </div>
        <div style="font-size:0.76rem;color:var(--text-secondary)">Tro bay: <strong>${fmtInt(q.xeChoTroBay)}</strong> xe ${Array.isArray(q.troBayByNpp) && q.troBayByNpp.length ? `(${q.troBayByNpp.map((n) => `${escapeHtml(n.name)}: ${fmtInt(n.canLan1 || 0)}/${fmtInt(n.daXepLuot || 0)}`).join(' • ')})` : (q.troBayDetail ? `(${escapeHtml(q.troBayDetail)})` : '')}</div>
        <div style="font-size:0.76rem;color:var(--text-secondary)">Clinker: <strong>${fmtInt(q.xeChoClinker)}</strong> xe ${q.clinkerDetail ? `(${escapeHtml(q.clinkerDetail)})` : ''}</div>
        <div style="font-size:0.76rem;color:var(--text-secondary)">Xi măng: <strong>${fmtInt(q.xeChoXiMang)}</strong> xe ${q.xiMangDetail ? `(${escapeHtml(q.xiMangDetail)})` : ''} ${q.xiMangStageDetail ? `• ${escapeHtml(q.xiMangStageDetail)}` : ''}</div>
      </div>
    `;
  }
}

function fmtTonParts(val) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) {
    return { intPart: '--', decPart: '' };
  }
  const full = Number(val).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const idx = full.lastIndexOf('.');
  return idx >= 0 ? { intPart: full.slice(0, idx), decPart: full.slice(idx) } : { intPart: full, decPart: '' };
}

function fmtTonCompact(val) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '--';
  return Math.round(Number(val)).toLocaleString('en-US');
}

function renderTelemetryPanel() {
  const bodyEl = document.getElementById('telemetry-body');
  const footEl = document.getElementById('telemetry-foot');
  const subEl = document.getElementById('inv-report-date-sub');
  if (!bodyEl || !footEl) return;

  const t = state.telemetry || {};
  const inv = t.inventory || {};
  const q = t.queues || {};
  const p = t.portals || {};

  if (subEl) {
    subEl.textContent = t.reportDate ? `BCSX ngày ${t.reportDate}` : 'Tự cập nhật khi mở app / bấm Làm mới';
  }

  const clk = fmtTonParts(inv.clinkerTonCuoi);
  const pcb = Number(inv.xmPcb40TonCuoi) || 0;
  const xcn = Number(inv.xmXcnTonCuoi) || 0;
  const c150 = Number(inv.xmC150TonCuoi) || 0;
  const sumXm = Number(inv.xmTongTonCuoi) || (pcb + xcn + c150);
  const denom = sumXm > 0 ? sumXm : 1;
  const pctPcb = sumXm > 0 ? Math.round((pcb / denom) * 100) : 0;
  const pctXcn = sumXm > 0 ? Math.round((xcn / denom) * 100) : 0;
  const pctC150 = sumXm > 0 ? Math.max(0, 100 - pctPcb - pctXcn) : 0;

  const syncTimeText = t.syncedAt
    ? (() => {
        const d = new Date(t.syncedAt);
        return Number.isNaN(d.getTime()) ? t.syncedAt.slice(11, 16) : `${formatClock(d)} • ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
      })()
    : 'Chưa đồng bộ';

  const troBayNpp = Array.isArray(q.troBayByNpp) ? q.troBayByNpp : [];
  const troBaySubHtml = troBayNpp.length > 0
    ? `<div class="tele-npp-list">${troBayNpp.map((npp) => {
        const c1 = Number(npp.canLan1) || 0;
        const dxl = Number(npp.daXepLuot) || 0;
        const tip = `${npp.name}: ${fmtInt(c1)} xe cân lần 1 / ${fmtInt(dxl)} xe đã xếp lượt (tổng ${fmtInt(npp.count)} xe)`;
        return `<div class="tele-npp-chip" title="${escapeHtml(tip)}"><span class="tele-npp-name">${escapeHtml(npp.name)}</span><strong class="tele-npp-cnt">${fmtInt(c1)}/${fmtInt(dxl)}</strong></div>`;
      }).join('')}</div>`
    : `<span class="tele-q-sub">${escapeHtml(q.troBayDetail || 'Không có xe chờ')}</span>`;

  bodyEl.innerHTML = `
    <div class="tele-section">
      <div class="inv-clinker-card">
        <div class="inv-clinker-left">
          <span class="inv-clinker-tag">Tồn Clinker</span>
        </div>
        <div class="inv-clinker-num">
          <span class="num-int">${escapeHtml(clk.intPart)}</span><span class="num-dec">${escapeHtml(clk.decPart)}</span><span class="tele-unit">t</span>
        </div>
      </div>
    </div>

    <div class="tele-section">
      <div class="tele-section-head">
        <span>Tồn cuối Xi măng</span>
        <span class="inv-total-pill">${fmtTonCompact(sumXm > 0 ? sumXm : inv.xmTongTonCuoi)} t</span>
      </div>
      <div class="inv-cement-grid">
        <div class="inv-cem-card is-pcb40" title="${fmtTon(inv.xmPcb40TonCuoi)} tấn">
          <span class="inv-cem-name">PCB40</span>
          <span class="inv-cem-val">${fmtTonCompact(inv.xmPcb40TonCuoi)}</span>
          <span class="inv-cem-pct">${sumXm > 0 ? pctPcb + '%' : '--'}</span>
        </div>
        <div class="inv-cem-card is-xcn" title="${fmtTon(inv.xmXcnTonCuoi)} tấn">
          <span class="inv-cem-name">XCN</span>
          <span class="inv-cem-val">${fmtTonCompact(inv.xmXcnTonCuoi)}</span>
          <span class="inv-cem-pct">${sumXm > 0 ? pctXcn + '%' : '--'}</span>
        </div>
        <div class="inv-cem-card is-c150" title="${fmtTon(inv.xmC150TonCuoi)} tấn">
          <span class="inv-cem-name">C150</span>
          <span class="inv-cem-val">${fmtTonCompact(inv.xmC150TonCuoi)}</span>
          <span class="inv-cem-pct">${sumXm > 0 ? pctC150 + '%' : '--'}</span>
        </div>
      </div>
      <div class="inv-mix-bar" title="Tỷ trọng tồn cuối: PCB40 ${pctPcb}% • XCN ${pctXcn}% • C150 ${pctC150}%">
        <span class="inv-mix-seg is-pcb40" style="width:${pctPcb}%"></span>
        <span class="inv-mix-seg is-xcn" style="width:${pctXcn}%"></span>
        <span class="inv-mix-seg is-c150" style="width:${pctC150}%"></span>
      </div>
    </div>

    <div class="tele-section">
      <div class="tele-section-head">
        <span>Xe chờ giao nhận</span>
        <span>${q.xiMangChoTB ? 'TB ' + escapeHtml(q.xiMangChoTB) : 'NMBP • QLGH'}</span>
      </div>
      <div class="tele-queue-grid">
        <div class="inv-queue-card is-green is-tro-bay">
          <div class="inv-q-main-row">
            <span class="inv-q-icon"><i data-lucide="wind"></i></span>
            <div class="tele-q-info">
              <span class="tele-q-name">Tro bay</span>
              ${troBayNpp.length > 0 ? '<span class="tele-q-sub">Cân lần 1 / Đã xếp lượt</span>' : ''}
            </div>
            <span class="tele-q-val">${fmtInt(q.xeChoTroBay)}<span class="tele-unit">xe</span></span>
          </div>
          ${troBaySubHtml}
        </div>
        <div class="inv-queue-card is-amber">
          <span class="inv-q-icon"><i data-lucide="truck"></i></span>
          <div class="tele-q-info">
            <span class="tele-q-name">Nhận Clinker</span>
            <span class="tele-q-sub">${escapeHtml(q.clinkerDetail || 'Từ NMBP')}</span>
          </div>
          <span class="tele-q-val">${fmtInt(q.xeChoClinker)}<span class="tele-unit">xe</span></span>
        </div>
        <div class="inv-queue-card is-blue" title="${escapeHtml(q.xiMangStageDetail || q.xiMangPlantDetail || 'Từ QLGH')}">
          <span class="inv-q-icon"><i data-lucide="package"></i></span>
          <div class="tele-q-info">
            <span class="tele-q-name">Nhận Xi măng</span>
            <span class="tele-q-sub">${escapeHtml(q.xiMangDetail || 'Từ QLGH')}</span>
            ${q.xiMangStageDetail ? `<span class="tele-q-sub" style="opacity:0.86">${escapeHtml(q.xiMangStageDetail)}</span>` : ''}
          </div>
          <span class="tele-q-val">${fmtInt(q.xeChoXiMang)}<span class="tele-unit">xe</span></span>
        </div>
      </div>
    </div>
  `;

  const dot = (key, label) => {
    const info = key === 'bcsx' ? (p.bcsx || p.xhq || {}) : (p[key] || {});
    const st = info.status || 'unknown';
    const cls = st === 'ok' ? 'is-ok' : (st === 'unknown' ? '' : 'is-warn');
    return `<button type="button" class="tele-dot-btn ${cls}" data-open-portal-modal="1" title="${label}: ${portalStatusLabel(st)} ${info.note ? '— ' + escapeHtml(info.note) : ''}"><i></i>${label}</button>`;
  };

  footEl.innerHTML = `
    <span>${escapeHtml(syncTimeText)}</span>
    <span class="tele-portal-dots">${dot('bcsx', 'BCSX')}${dot('nmbp', 'NMBP')}${dot('qlgh', 'QLGH')}</span>
  `;

  footEl.querySelectorAll('[data-open-portal-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openPortalConnectModal();
    });
  });

  refreshIcons();
}

function setPortalWorkState(mode, text = '') {
  const workBanner = document.getElementById('portal-work-banner');
  const workText = document.getElementById('portal-work-text');
  const refreshBtn = document.getElementById('portal-refresh-now-btn');
  const saveBtn = document.getElementById('portal-save-creds-btn');
  const openAllBtn = document.getElementById('portal-open-all-btn');

  if (workBanner) {
    workBanner.classList.remove('hidden', 'is-done', 'is-warn');
    if (mode === 'idle') workBanner.classList.add('hidden');
    else if (mode === 'done') workBanner.classList.add('is-done');
    else if (mode === 'warn') workBanner.classList.add('is-warn');
  }
  if (workText && text) workText.textContent = text;

  const isWorking = mode === 'working';
  if (refreshBtn) {
    refreshBtn.disabled = isWorking;
    refreshBtn.classList.toggle('is-busy', isWorking);
    const lbl = refreshBtn.querySelector('span');
    if (lbl) lbl.textContent = isWorking ? 'Đang quét...' : 'Quét ngay';
  }
  if (saveBtn) {
    saveBtn.disabled = isWorking;
    saveBtn.classList.toggle('is-busy', isWorking);
    const lbl = saveBtn.querySelector('span');
    if (lbl) lbl.textContent = isWorking ? 'Đang xử lý...' : 'Lưu & Đăng nhập ngầm';
  }
  if (openAllBtn) openAllBtn.disabled = isWorking;

  if (isWorking) {
    document.querySelectorAll('#portal-connect-list .status-pill').forEach((el) => {
      el.className = 'status-pill status-unknown';
      el.textContent = 'Đang kiểm tra...';
    });
  }
}

function summarizePortalResults(telemetry) {
  const p = (telemetry && telemetry.portals) || {};
  const bcsxSt = (p.bcsx || p.xhq)?.status;
  const allOk = [bcsxSt, p.nmbp?.status, p.qlgh?.status].every((st) => st === 'ok');
  return {
    allOk,
    text: [
      `BCSX: ${portalStatusLabel(bcsxSt)}`,
      `NMBP: ${portalStatusLabel(p.nmbp?.status)}`,
      `QLGH: ${portalStatusLabel(p.qlgh?.status)}`
    ].join(' • ')
  };
}

async function openPortalConnectModal(preserveWorkBanner = false) {
  openOverlay('portal-connect-modal', false);
  const banner = document.getElementById('portal-bridge-status');
  const listEl = document.getElementById('portal-connect-list');
  if (!preserveWorkBanner) setPortalWorkState('idle');

  if (banner) {
    banner.className = 'portal-bridge-banner';
    banner.textContent = 'Đang kiểm tra cầu nối cục bộ trên máy trạm...';
  }

  let bridgeOnline = false;
  let openPortals = {};
  let savedCreds = {};
  try {
    const [h, cRes] = await Promise.all([
      localBridgeHealth(),
      localBridgeGetCredentials().catch(() => ({}))
    ]);
    bridgeOnline = Boolean(h && h.ok);
    openPortals = (h && h.openPortals) || {};
    savedCreds = (cRes && cRes.credentials) || {};
    if (h && h.lastTelemetry) {
      state.telemetry = h.lastTelemetry;
      renderTelemetryPanel();
      renderShiftAndCoreHud();
    }
    if (banner) {
      banner.className = `portal-bridge-banner ${bridgeOnline ? 'is-online' : 'is-offline'}`;
      if (bridgeOnline) {
        banner.innerHTML = h.remote
          ? `<span><strong>Kết nối từ xa qua Cloudflare Tunnel</strong> (Đọc trực tiếp máy trạm LM 53.3+3)</span><span class="status-pill status-fresh">Sẵn sàng</span>`
          : `<span><strong>Cầu nối máy trạm đang bật</strong> (Cục bộ 127.0.0.1:8788 • 0% Chrome)</span><span class="status-pill status-fresh">Sẵn sàng</span>`;
      } else {
        banner.innerHTML = `<span>Chưa kết nối được cầu nối cục bộ.</span><span class="status-pill status-stale">Chờ cầu nối</span>`;
      }
    }
  } catch {
    if (banner) {
      banner.className = 'portal-bridge-banner is-offline';
      banner.innerHTML = `<span>Không thấy cầu nối cục bộ (<code>127.0.0.1:8788</code>). Để lưu tài khoản &amp; chạy ngầm, hãy mở từ máy trạm.</span><span class="status-pill status-unknown">Chế độ xem</span>`;
    }
  }

  const p = (state.telemetry && state.telemetry.portals) || {};

  if (listEl) {
    const bcsxInfo = p.bcsx || p.xhq || {};
    const bcsxSt = bcsxInfo.status || 'unknown';
    const bcsxPill = bcsxSt === 'ok' ? 'status-fresh' : (bcsxSt === 'unknown' ? 'status-unknown' : 'status-stale');
    const bcsxHtml = `
      <div class="portal-connect-row" data-portal-row="bcsx">
        <div class="portal-connect-top">
          <div class="portal-connect-meta">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <strong>BCSX ca XXM (ổ Z:)</strong>
              <span class="status-pill ${bcsxPill}">${portalStatusLabel(bcsxSt)}</span>
            </div>
            <span>Tự đọc ô I17 (Tồn Clinker) &amp; hàng 44 (Tồn cuối Xi măng) — không cần đăng nhập</span>
            <span style="color:var(--text-muted);font-size:0.67rem">Trước 07:00 tự lùi sang Ca 3 ngày hôm trước${bcsxInfo.note ? ' • ' + escapeHtml(bcsxInfo.note) : ''}</span>
          </div>
        </div>
      </div>
    `;
    const portalHints = {
      nmbp: 'Tự đăng nhập form /Auth/Login & giữ phiên',
      qlgh: 'Tự đăng nhập APEX & tự nhận mã ?session= mới mỗi lần mở'
    };
    listEl.innerHTML = bcsxHtml + PORTAL_LINKS.map((item) => {
      const info = p[item.id] || {};
      const st = info.status || 'unknown';
      const pillCls = st === 'ok' ? 'status-fresh' : (st === 'unknown' ? 'status-unknown' : 'status-stale');
      const cred = savedCreds[item.id] || {};
      const tabNote = bridgeOnline ? (openPortals[item.id] ? ' • Đang chạy ngầm' : ' • Sẽ tự mở ngầm') : '';
      const passPh = cred.hasPassword ? '•••••••• (để trống nếu giữ nguyên)' : 'Nhập mật khẩu...';
      return `
        <div class="portal-connect-row" data-portal-row="${escapeHtml(item.id)}">
          <div class="portal-connect-top">
            <div class="portal-connect-meta">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <strong>${escapeHtml(item.name)}</strong>
                <span class="status-pill ${pillCls}">${portalStatusLabel(st)}</span>
                ${cred.hasPassword ? `<span class="tag" style="color:#4ade80;border-color:rgba(34,197,94,0.4)">Đã lưu TK</span>` : ''}
              </div>
              <span>${escapeHtml(item.desc)}${escapeHtml(tabNote)}</span>
              <span style="color:var(--text-muted);font-size:0.67rem">${escapeHtml(portalHints[item.id] || '')}${info.note ? ' • ' + escapeHtml(info.note) : ''}</span>
            </div>
            <button type="button" class="btn btn-sm js-open-portal" data-portal-id="${escapeHtml(item.id)}" data-portal-url="${escapeHtml(item.url)}" title="Mở trang này để xem trực tiếp">
              <i data-lucide="external-link" class="ic-cyan"></i>
            </button>
          </div>
          <div class="portal-cred-grid">
            <input class="input" type="text" autocomplete="off" data-cred-user="${escapeHtml(item.id)}" value="${escapeHtml(cred.username || '')}" placeholder="Tài khoản ${escapeHtml(item.id.toUpperCase())}..." />
            <input class="input" type="password" autocomplete="new-password" data-cred-pass="${escapeHtml(item.id)}" placeholder="${escapeHtml(passPh)}" />
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.js-open-portal').forEach((btn) => {
      btn.addEventListener('click', () => {
        const url = btn.getAttribute('data-portal-url');
        if (url) window.open(url, '_blank', 'noopener');
      });
    });
    refreshIcons();
  }
}

let telemetryRefreshInFlight = false;

function setRefreshButtonsBusy(busy, extraBtn = null) {
  const btns = new Set([
    document.getElementById('telemetry-refresh-btn'),
    document.getElementById('portal-refresh-now-btn'),
    extraBtn
  ].filter(Boolean));
  btns.forEach((b) => {
    b.disabled = Boolean(busy);
    b.setAttribute('aria-busy', String(Boolean(busy)));
  });
  document.getElementById('telemetry-refresh-btn')?.classList.toggle('is-spinning', Boolean(busy));
}

async function handleRefreshTelemetry(btnEl = null) {
  if (telemetryRefreshInFlight) return;
  telemetryRefreshInFlight = true;
  setRefreshButtonsBusy(true, btnEl);
  try {
    let bridgeOk = false;
    try {
      const res = await localBridgeRefreshTelemetry({ mode: 'all', pushSheets: true, forceReload: true });
      if (res && res.telemetry) {
        state.telemetry = res.telemetry;
        renderTelemetryPanel();
        renderShiftAndCoreHud();
        notify('Đã cập nhật số liệu mới nhất.');
        bridgeOk = true;
      }
    } catch {
      // Fallback sang Google Sheets nếu không kết nối được cầu nối
    }

    if (!bridgeOk) {
      const data = await apiBootstrap();
      if (data && data.telemetry) state.telemetry = data.telemetry;
      renderTelemetryPanel();
      renderShiftAndCoreHud();
      notify('Đã tải số liệu mới nhất từ Google Sheets.');
    }
  } catch (err) {
    notify(`Không làm mới được số liệu: ${formatErrorVi(err)}`, 'error');
  } finally {
    setRefreshButtonsBusy(false, btnEl);
    telemetryRefreshInFlight = false;
  }
}

function formatShortDate(iso) {
  if (!iso) return '';
  const p = String(iso).slice(0, 10).split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}` : iso;
}

function renderNodeDrawer(nodeId) {
  const node = getNodeById(nodeId);
  if (!node) return;
  if (lastNodeDrawerId !== nodeId) {
    lastNodeDrawerId = nodeId;
    nodeDrawerFilter = 'all';
  }

  const stats = getNodeStats(nodeId);
  const swatchEl = document.getElementById('node-drawer-swatch');
  const titleEl = document.getElementById('node-drawer-title');
  if (swatchEl) {
    const col = node.color || '#3b82f6';
    swatchEl.style.background = col;
    swatchEl.style.boxShadow = `0 0 8px ${col}`;
  }
  if (titleEl) titleEl.textContent = node.name;

  const statsEl = document.getElementById('node-drawer-stats');
  if (statsEl) {
    const pill = (key, cls, num, lbl) => `
      <button type="button" class="node-stat-pill ${cls} ${nodeDrawerFilter === key ? 'is-active' : ''}" data-nd-filter="${key}">
        <span class="ns-num">${num}</span>
        <span class="ns-lbl">${lbl}</span>
      </button>`;
    statsEl.innerHTML =
      pill('todo', 'is-todo', stats.todo, 'Chưa làm') +
      pill('in_progress', 'is-progress', stats.inProgress, 'Đang làm') +
      pill('done', 'is-done', stats.done, 'Hoàn thành') +
      pill('overdue', 'is-overdue', stats.overdue, 'Quá hạn');

    statsEl.querySelectorAll('[data-nd-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-nd-filter') || 'all';
        nodeDrawerFilter = nodeDrawerFilter === key ? 'all' : key;
        renderNodeDrawer(nodeId);
      });
    });
  }

  const listEl = document.getElementById('node-task-list');
  const nodeTasks = sortTasksOrdered(
    state.tasks
      .filter((t) => t.nodeId === nodeId)
      .filter((t) => {
        if (nodeDrawerFilter === 'all') return true;
        if (nodeDrawerFilter === 'overdue') return isTaskOverdue(t);
        return t.status === nodeDrawerFilter;
      })
  );

  if (listEl) {
    if (nodeTasks.length === 0) {
      listEl.innerHTML = `<div style="font-size:0.78rem;color:var(--text-muted);padding:18px 10px;text-align:center;border:1px dashed var(--divider);border-radius:10px">Không có công việc phù hợp.</div>`;
    } else {
      listEl.innerHTML = nodeTasks.map((t) => {
        const overdue = isTaskOverdue(t);
        const isMail = t.source === 'outlook' || t.source === 'mail';
        const srcLbl = sourceLabelVi(t.source);
        const nextStatus = t.status === 'todo' ? 'in_progress' : (t.status === 'in_progress' ? 'done' : null);
        const dateText = formatDueDisplay(t.dueDate, true);
        return `
          <div class="task-card is-status-${escapeHtml(t.status || 'todo')} ${overdue ? 'is-overdue' : ''}" data-open-task="${escapeHtml(t.id)}">
            <div class="task-card-title">${escapeHtml(t.title)}</div>
            <div class="task-card-foot">
              <div class="task-card-tags">
                ${t.priority === 'high' ? `<span class="tag tag-high">Gấp</span>` : ''}
                ${isMail ? `<span class="tag tag-outlook">${escapeHtml(formatMailTag(t))}</span>` : (srcLbl ? `<span class="tag">${escapeHtml(srcLbl)}</span>` : '')}
                ${t.assigner && !isMail ? `<span class="tag">Giao: ${escapeHtml(t.assigner)}</span>` : ''}
                ${t.assignee ? `<span class="tag tag-ai">${escapeHtml(t.assignee)}</span>` : ''}
                ${overdue ? `<span class="tag tag-overdue">Trễ ${escapeHtml(dateText)}</span>` : (dateText ? `<span class="tag">${escapeHtml(dateText)}</span>` : '')}
              </div>
              <div class="task-card-actions" style="gap:4px">
                <button type="button" class="task-icon-btn js-nd-edit" data-task-id="${escapeHtml(t.id)}" title="Sửa">
                  <i data-lucide="pencil" class="ic-blue"></i>
                </button>
                <button type="button" class="task-icon-btn js-nd-del" data-task-id="${escapeHtml(t.id)}" title="Xóa">
                  <i data-lucide="trash-2" class="ic-red"></i>
                </button>
                ${nextStatus ? `<button type="button" class="task-icon-btn js-nd-next" data-task-id="${escapeHtml(t.id)}" data-next-status="${nextStatus}" title="${nextStatus === 'done' ? 'Đánh dấu hoàn thành' : 'Chuyển sang Đang làm'}">
                  <i data-lucide="arrow-right"></i>
                </button>` : ''}
              </div>
            </div>
          </div>
        `;
      }).join('');

      listEl.querySelectorAll('.js-nd-edit').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const task = state.tasks.find((t) => t.id === btn.getAttribute('data-task-id'));
          if (task) openTaskModal(task);
        });
      });
      listEl.querySelectorAll('.js-nd-del').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const taskId = btn.getAttribute('data-task-id');
          const task = state.tasks.find((t) => t.id === taskId);
          if (task) confirmDeleteTask(task);
        });
      });
      listEl.querySelectorAll('.js-nd-next').forEach((btn) => {
        btn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const taskId = btn.getAttribute('data-task-id');
          const nextSt = btn.getAttribute('data-next-status');
          if (taskId && nextSt) await moveTaskWithSync(taskId, nextSt, notify);
        });
      });
      refreshIcons();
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
  const gf = document.getElementById('setting-glass-frost');
  const gfVal = document.getElementById('setting-glass-frost-val');
  const gs = document.getElementById('setting-glass-shine');
  const gsVal = document.getElementById('setting-glass-shine-val');
  const uInfo = document.getElementById('setting-user-info');
  const uHandle = document.getElementById('setting-user-handle');

  if (ar) ar.checked = Boolean(state.settings.autoRotate);
  if (sp) sp.value = String(state.settings.rotateSpeed);
  if (spVal) spVal.textContent = Number(state.settings.rotateSpeed).toFixed(2);
  if (pi) pi.value = String(state.settings.cameraPitch);
  if (piVal) piVal.textContent = `${state.settings.cameraPitch}°`;
  if (pd) pd.value = state.settings.particleDensity || 'medium';
  const frostPct = Math.round(Number(state.settings.glassFrost ?? 0.24) * 100);
  const shinePct = Math.round(Number(state.settings.glassShine ?? 0.80) * 100);
  const activeTint = state.settings.glassTint || 'auto';
  if (gf) gf.value = String(frostPct);
  if (gfVal) gfVal.textContent = `${frostPct}%`;
  if (gs) gs.value = String(shinePct);
  if (gsVal) gsVal.textContent = `${shinePct}%`;
  document.querySelectorAll('[data-glass-tint-btn]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-glass-tint-btn') === activeTint);
  });
  if (uInfo) {
    uInfo.textContent = state.user
      ? (state.user.displayName || state.user.username)
      : 'Chưa đăng nhập';
  }
  if (uHandle) {
    uHandle.textContent = state.user
      ? (state.demoMode ? 'Mô phỏng' : `@${state.user.username}`)
      : '';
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
  const telePanel = document.getElementById('right-telemetry-panel');
  const appShell = document.getElementById('app-shell');
  const isMobile = window.innerWidth <= 768;
  let leftInset = 0;
  let rightInset = 0;
  let bottomInset = 0;

  if (!isMobile) {
    if (sidebar && !sidebar.classList.contains('hidden')) {
      const rect = sidebar.getBoundingClientRect();
      leftInset = Math.max(0, Math.round(rect.right));
    }
    if (telePanel && !telePanel.classList.contains('hidden')) {
      const rect = telePanel.getBoundingClientRect();
      if (rect.width > 0) rightInset = Math.max(0, Math.round(window.innerWidth - rect.left));
    }
  }
  if (appShell) {
    appShell.style.setProperty('--sidebar-half-offset', `${Math.round((leftInset - rightInset) / 2)}px`);
  }
  scene3d?.setViewportInsets(leftInset, rightInset, bottomInset);
}

let bootQueueRefreshInFlight = false;
let bootLiveTelemetryReady = false;
let pendingRemoteRetryAfterBoot = false;

async function refreshLiveQueuesOnBoot() {
  if (bootQueueRefreshInFlight || telemetryRefreshInFlight) {
    if (!bootLiveTelemetryReady && state.remoteBridge?.url && state.remoteBridge?.token) {
      pendingRemoteRetryAfterBoot = true;
    }
    return;
  }
  bootQueueRefreshInFlight = true;
  telemetryRefreshInFlight = true;
  pendingRemoteRetryAfterBoot = false;
  setRefreshButtonsBusy(true);
  try {
    // 1. Hiện tức thì bản cục bộ mới nhất từ cầu nối (~4ms)
    const h = await localBridgeHealth().catch(() => null);
    if (h && h.lastTelemetry) {
      state.telemetry = h.lastTelemetry;
      bootLiveTelemetryReady = true;
      renderTelemetryPanel();
      renderShiftAndCoreHud();
    }
    if (!h || !h.ok) return;

    // 2. Nạp số liệu sống mới nhất (0 lượt ghi Google Sheets!)
    const res = await localBridgeRefreshTelemetry({ mode: 'all', pushSheets: false, forceReload: false });
    if (res && res.telemetry) {
      state.telemetry = res.telemetry;
      bootLiveTelemetryReady = true;
      renderTelemetryPanel();
      renderShiftAndCoreHud();
    }
  } catch {
    // Mở ngoài máy trạm hoặc cầu nối chưa bật: giữ dữ liệu mới nhất từ Google Sheets
  } finally {
    setRefreshButtonsBusy(false);
    bootQueueRefreshInFlight = false;
    telemetryRefreshInFlight = false;
    if (pendingRemoteRetryAfterBoot && !bootLiveTelemetryReady && state.remoteBridge?.url && state.remoteBridge?.token) {
      pendingRemoteRetryAfterBoot = false;
      refreshLiveQueuesOnBoot();
    }
  }
}

function syncMobilePanelsMenu() {
  const sb = document.getElementById('left-sidebar');
  const tp = document.getElementById('right-telemetry-panel');
  const sbOpen = Boolean(sb && !sb.classList.contains('hidden'));
  const tpOpen = Boolean(tp && !tp.classList.contains('hidden'));
  const stSb = document.getElementById('mp-state-sidebar');
  const stTp = document.getElementById('mp-state-telemetry');
  const optSb = document.querySelector('[data-toggle-panel="sidebar"]');
  const optTp = document.querySelector('[data-toggle-panel="telemetry"]');
  stSb?.classList.toggle('hidden', !sbOpen);
  stTp?.classList.toggle('hidden', !tpOpen);
  optSb?.classList.toggle('is-open', sbOpen);
  optTp?.classList.toggle('is-open', tpOpen);
}

function initDraggableElonWidget() {
  const widget = document.getElementById('elon-floating-widget');
  if (!widget) return;
  const POS_KEY = 'vicem_hub_elon_pos';

  const applyClampedPos = (left, top, save = false) => {
    const rect = widget.getBoundingClientRect();
    const w = rect.width || 60;
    const h = rect.height || 60;
    const minTop = window.innerWidth <= 768 ? 64 : 76;
    const maxLeft = Math.max(8, window.innerWidth - w - 8);
    const maxTop = Math.max(minTop, window.innerHeight - h - 8);
    const x = Math.min(maxLeft, Math.max(8, Math.round(left)));
    const y = Math.min(maxTop, Math.max(minTop, Math.round(top)));
    widget.style.left = `${x}px`;
    widget.style.top = `${y}px`;
    widget.style.right = 'auto';
    widget.style.bottom = 'auto';
    widget.classList.toggle('is-left-side', x + w / 2 < window.innerWidth / 2);
    if (save) {
      try { localStorage.setItem(POS_KEY, JSON.stringify({ x, y })); } catch {}
    }
  };

  try {
    const raw = localStorage.getItem(POS_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        requestAnimationFrame(() => applyClampedPos(saved.x, saved.y, false));
      }
    }
  } catch {}

  let dragActive = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;
  let suppressClickUntil = 0;

  widget.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    if (e.target.closest('.elon-voice-bubble')) return;
    const rect = widget.getBoundingClientRect();
    dragActive = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    origLeft = rect.left;
    origTop = rect.top;
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragActive) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && Math.hypot(dx, dy) < 8) return;
    moved = true;
    widget.classList.add('is-dragging');
    applyClampedPos(origLeft + dx, origTop + dy, false);
  });

  const endDrag = () => {
    if (!dragActive) return;
    dragActive = false;
    widget.classList.remove('is-dragging');
    if (moved) {
      const rect = widget.getBoundingClientRect();
      applyClampedPos(rect.left, rect.top, true);
      suppressClickUntil = Date.now() + 260;
    }
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  widget.addEventListener('click', (e) => {
    if (Date.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  window.addEventListener('resize', () => {
    if (widget.style.left && widget.style.top) {
      applyClampedPos(parseFloat(widget.style.left), parseFloat(widget.style.top), false);
    }
  });
}

async function enterAppAndLoadData() {
  document.getElementById('auth-gate')?.classList.add('hidden');
  document.getElementById('app-shell')?.classList.remove('hidden');

  if (window.innerWidth <= 768) {
    document.getElementById('left-sidebar')?.classList.add('hidden');
    document.getElementById('sidebar-expand-btn')?.classList.add('hidden');
    document.getElementById('right-telemetry-panel')?.classList.add('hidden');
    document.getElementById('telemetry-expand-btn')?.classList.add('hidden');
  }
  syncMobilePanelsMenu();

  initSceneIfNeeded();
  requestAnimationFrame(() => {
    scene3d?._handleResize();
    syncSceneSidebarOffset();
  });
  setTimeout(() => scene3d?._handleResize(), 180);
  refreshIcons();

  // Chạy SONG SONG ngay lập tức với apiBootstrap() để bảng Quản lý tồn hiển thị tức thì (< 1s)
  bootLiveTelemetryReady = false;
  refreshLiveQueuesOnBoot();

  const data = await apiBootstrap();
  state.nodes = Array.isArray(data.nodes) ? data.nodes : [];
  state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
  if (Array.isArray(data.zFiles) && data.zFiles.length > 0) state.zFiles = data.zFiles;
  if (data.telemetry && !bootLiveTelemetryReady) {
    const curMs = state.telemetry?.syncedAt ? Date.parse(state.telemetry.syncedAt) : 0;
    const sheetMs = data.telemetry?.syncedAt ? Date.parse(data.telemetry.syncedAt) : 0;
    if (!state.telemetry?.syncedAt || sheetMs > curMs) state.telemetry = data.telemetry;
  }
  state.kpiItems = Array.isArray(data.kpiItems) ? data.kpiItems : [];
  if (Array.isArray(data.skills) && data.skills.length > 0) saveAiSkills(data.skills);
  if (Array.isArray(data.chatSessions) && data.chatSessions.length > 0) saveChatSessions(data.chatSessions);
  if (data.meta) {
    state.meta = data.meta;
    if (Array.isArray(data.meta.geminiModels) && data.meta.geminiModels.length > 0) {
      syncGeminiModelsUi(data.meta.geminiModels);
    }
  }
  if (data.remoteBridge) state.remoteBridge = data.remoteBridge;
  if (data.user) state.user = data.user;

  scene3d.setNodes(state.nodes);
  emit('all');
  syncSettingsUi();

  if (clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(renderShiftAndCoreHud, 15000);

  // Nếu mở từ điện thoại/máy ngoài (lúc cầu nối cục bộ không có), thử gọi lại qua Cloudflare Tunnel vừa nhận từ bootstrap
  if (!bootLiveTelemetryReady && state.remoteBridge?.url && state.remoteBridge?.token) {
    refreshLiveQueuesOnBoot();
  }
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
  const uEl = document.getElementById('login-username');
  const pEl = document.getElementById('login-password');
  if (uEl) { uEl.value = ''; uEl.setAttribute('readonly', 'readonly'); }
  if (pEl) { pEl.value = ''; pEl.setAttribute('readonly', 'readonly'); }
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

  // Compact Delete Task Confirmation Modal
  document.getElementById('confirm-delete-cancel')?.addEventListener('click', () => {
    pendingDeleteTask = null;
    pendingDeleteCallback = null;
    closeOverlay('confirm-delete-modal');
  });
  document.getElementById('confirm-delete-ok')?.addEventListener('click', async () => {
    const task = pendingDeleteTask;
    const cb = pendingDeleteCallback;
    if (!task) {
      closeOverlay('confirm-delete-modal');
      return;
    }
    const okBtn = document.getElementById('confirm-delete-ok');
    if (okBtn) okBtn.disabled = true;
    try {
      await apiDeleteTask(task.id);
      state.tasks = state.tasks.filter((t) => t.id !== task.id);
      emit('tasks');
      pendingDeleteTask = null;
      pendingDeleteCallback = null;
      closeOverlay('confirm-delete-modal');
      if (cb) cb();
      notify('Đã xóa công việc.');
    } catch (err) {
      notify(`Lỗi xóa việc: ${err.message}`, 'error');
    } finally {
      if (okBtn) okBtn.disabled = false;
    }
  });

  // Mobile Header Dropdown cho Tổng quan công việc & Quản lý tồn
  const mpBtn = document.getElementById('mobile-panels-btn');
  const mpMenu = document.getElementById('mobile-panels-menu');
  const closeMpMenu = () => {
    mpMenu?.classList.add('hidden');
    mpBtn?.setAttribute('aria-expanded', 'false');
  };
  mpBtn?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!mpMenu) return;
    const willOpen = mpMenu.classList.contains('hidden');
    mpMenu.classList.toggle('hidden', !willOpen);
    mpBtn.setAttribute('aria-expanded', String(willOpen));
    syncMobilePanelsMenu();
  });
  mpMenu?.querySelectorAll('[data-toggle-panel]').forEach((item) => {
    item.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const target = item.getAttribute('data-toggle-panel');
      const sb = document.getElementById('left-sidebar');
      const tp = document.getElementById('right-telemetry-panel');
      if (target === 'sidebar' && sb) {
        const show = sb.classList.contains('hidden');
        sb.classList.toggle('hidden', !show);
        if (show && tp) tp.classList.add('hidden');
      } else if (target === 'telemetry' && tp) {
        const show = tp.classList.contains('hidden');
        tp.classList.toggle('hidden', !show);
        tp.classList.toggle('is-force-open', show);
        if (show && sb) sb.classList.add('hidden');
      }
      closeMpMenu();
      syncMobilePanelsMenu();
      requestAnimationFrame(syncSceneSidebarOffset);
    });
  });
  document.addEventListener('click', (ev) => {
    if (!mpMenu || mpMenu.classList.contains('hidden')) return;
    if (!ev.target.closest('.mobile-panels-wrap')) closeMpMenu();
  });

  // Left Sidebar controls
  document.getElementById('sidebar-collapse-btn')?.addEventListener('click', () => {
    document.getElementById('left-sidebar')?.classList.add('hidden');
    document.getElementById('sidebar-expand-btn')?.classList.toggle('hidden', window.innerWidth <= 768);
    syncMobilePanelsMenu();
    syncSceneSidebarOffset();
  });
  document.getElementById('sidebar-expand-btn')?.addEventListener('click', () => {
    document.getElementById('left-sidebar')?.classList.remove('hidden');
    document.getElementById('sidebar-expand-btn')?.classList.add('hidden');
    syncMobilePanelsMenu();
    requestAnimationFrame(syncSceneSidebarOffset);
  });
  window.addEventListener('resize', () => {
    syncMobilePanelsMenu();
    syncSceneSidebarOffset();
  });
  document.getElementById('sidebar-add-task-btn')?.addEventListener('click', () => {
    openTaskModal(null, null);
    updateBackdrop();
  });

  // Right Telemetry Panel controls
  document.getElementById('telemetry-collapse-btn')?.addEventListener('click', () => {
    const panel = document.getElementById('right-telemetry-panel');
    panel?.classList.add('hidden');
    panel?.classList.remove('is-force-open');
    document.getElementById('telemetry-expand-btn')?.classList.toggle('hidden', window.innerWidth <= 768);
    syncMobilePanelsMenu();
    syncSceneSidebarOffset();
  });
  document.getElementById('telemetry-expand-btn')?.addEventListener('click', () => {
    const panel = document.getElementById('right-telemetry-panel');
    panel?.classList.remove('hidden');
    panel?.classList.add('is-force-open');
    document.getElementById('telemetry-expand-btn')?.classList.add('hidden');
    syncMobilePanelsMenu();
    requestAnimationFrame(syncSceneSidebarOffset);
  });
  document.getElementById('open-portals-btn')?.addEventListener('click', openPortalConnectModal);
  document.getElementById('telemetry-refresh-btn')?.addEventListener('click', (ev) => {
    handleRefreshTelemetry(ev.currentTarget);
  });
  document.getElementById('portal-open-all-btn')?.addEventListener('click', async () => {
    try {
      const res = await localBridgeOpenPortal('all');
      if (res && res.ok) {
        notify('Đã mở cả 3 cổng trên Cốc Cốc máy trạm. Anh đăng nhập 1 lần là xong.');
        return;
      }
    } catch {
      // Fallback
    }
    PORTAL_LINKS.forEach((p) => window.open(p.url, '_blank', 'noopener'));
  });
  document.getElementById('portal-refresh-now-btn')?.addEventListener('click', async () => {
    if (telemetryRefreshInFlight) return;
    setPortalWorkState('working', 'Đang nạp trực tiếp BCSX ca XXM / NMBP / QLGH...');
    try {
      await handleRefreshTelemetry();
      const s = summarizePortalResults(state.telemetry);
      setPortalWorkState(s.allOk ? 'done' : 'warn', s.text);
      await openPortalConnectModal(true);
    } catch (err) {
      setPortalWorkState('warn', `Lỗi quét: ${formatErrorVi(err)}`);
    }
  });
  document.getElementById('portal-save-creds-btn')?.addEventListener('click', async () => {
    const creds = {};
    PORTAL_LINKS.forEach((item) => {
      const uEl = document.querySelector(`[data-cred-user="${item.id}"]`);
      const pEl = document.querySelector(`[data-cred-pass="${item.id}"]`);
      creds[item.id] = {
        username: uEl ? uEl.value.trim() : '',
        password: pEl ? pEl.value : ''
      };
    });
    setPortalWorkState('working', 'Đang lưu tài khoản cục bộ & đăng nhập ngầm NMBP / QLGH...');
    try {
      await localBridgeSaveCredentials(creds);
      await handleRefreshTelemetry();
      const s = summarizePortalResults(state.telemetry);
      setPortalWorkState(s.allOk ? 'done' : 'warn', s.text);
      await openPortalConnectModal(true);
    } catch (err) {
      setPortalWorkState('warn', `Không lưu được tài khoản cục bộ: ${err.message}`);
      notify(`Không lưu được tài khoản cục bộ: ${err.message}`, 'error');
    }
  });

  // Header & Core Triggers
  const openCoreDrawer = () => {
    renderShiftAndCoreHud();
    openOverlay('core-drawer', true);
  };
  document.getElementById('core-status-pill')?.addEventListener('click', openCoreDrawer);
  document.getElementById('mobile-shift-pill')?.addEventListener('click', openCoreDrawer);
  initPlanMateBindings({ notify });
  document.getElementById('open-plan-mate-btn')?.addEventListener('click', () => {
    openPlanMateDrawer();
    openOverlay('plan-mate-drawer', true);
  });
  document.getElementById('mobile-open-plan-mate-btn')?.addEventListener('click', () => {
    closeMpMenu();
    openPlanMateDrawer();
    openOverlay('plan-mate-drawer', true);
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
    openTaskModal(null, state.selectedNodeId, Boolean(state.selectedNodeId));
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
  document.getElementById('setting-glass-frost')?.addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    const lbl = document.getElementById('setting-glass-frost-val');
    if (lbl) lbl.textContent = `${pct}%`;
    saveSettings({ glassFrost: pct / 100 });
  });
  document.getElementById('setting-glass-shine')?.addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    const lbl = document.getElementById('setting-glass-shine-val');
    if (lbl) lbl.textContent = `${pct}%`;
    saveSettings({ glassShine: pct / 100 });
  });
  document.querySelectorAll('[data-glass-tint-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tint = btn.getAttribute('data-glass-tint-btn') || 'auto';
      saveSettings({ glassTint: tint });
    });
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
    onRequestDelete: confirmDeleteTask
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
        openTaskModal(title ? { title, nodeId: 'ban-quan-doc', status: 'todo', priority: 'medium', source: '' } : null);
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

  // Settings: Đổi tên đăng nhập & mật khẩu
  document.getElementById('change-cred-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const curEl = document.getElementById('cred-current-password');
    const newUserEl = document.getElementById('cred-new-username');
    const newPassEl = document.getElementById('cred-new-password');
    const confirmEl = document.getElementById('cred-confirm-password');
    const saveBtn = document.getElementById('cred-save-btn');

    const currentPassword = curEl ? curEl.value : '';
    const newUsername = newUserEl ? newUserEl.value.trim().toLowerCase() : '';
    const newPassword = newPassEl ? newPassEl.value : '';
    const confirmPassword = confirmEl ? confirmEl.value : '';

    if (!currentPassword) {
      notify('Vui lòng nhập mật khẩu hiện tại.', 'warn');
      return;
    }
    if (!newUsername && !newPassword) {
      notify('Vui lòng nhập tên đăng nhập mới hoặc mật khẩu mới.', 'warn');
      return;
    }
    if (newPassword && newPassword.length < 4) {
      notify('Mật khẩu mới phải có ít nhất 4 ký tự.', 'warn');
      return;
    }
    if (newPassword && newPassword !== confirmPassword) {
      notify('Xác nhận mật khẩu mới không khớp.', 'error');
      return;
    }

    if (saveBtn) saveBtn.disabled = true;
    try {
      const res = await apiChangeCredentials({ currentPassword, newUsername, newPassword });
      if (res && res.user) {
        saveSession(state.token, res.user);
        syncSettingsUi();
      }
      if (curEl) curEl.value = '';
      if (newUserEl) newUserEl.value = '';
      if (newPassEl) newPassEl.value = '';
      if (confirmEl) confirmEl.value = '';
      const details = document.getElementById('change-cred-details');
      if (details) details.open = false;
      notify('Đã cập nhật tên đăng nhập / mật khẩu thành công.');
    } catch (err) {
      notify(err.message || 'Không đổi được thông tin đăng nhập.', 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  // Auth Gate Form (chặn trình duyệt tự điền & chạy xe 1 lần trong nút đăng nhập)
  const apiUrlInput = document.getElementById('login-api-url');
  if (apiUrlInput) apiUrlInput.value = state.apiUrl;

  ['login-username', 'login-password'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const unlock = () => {
      if (el.hasAttribute('readonly')) el.removeAttribute('readonly');
    };
    el.addEventListener('pointerdown', unlock);
    el.addEventListener('focus', unlock);
    el.addEventListener('keydown', unlock);
  });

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
    const labelTextEl = document.querySelector('#login-btn-label span');
    const origLabel = labelTextEl ? labelTextEl.textContent : 'Đăng nhập hệ thống';
    btn.disabled = true;
    if (labelTextEl) labelTextEl.textContent = 'Đang đăng nhập...';
    try {
      saveApiUrl(apiUrl);
      const res = await apiLogin(username, password);
      state.demoMode = false;
      saveSession(res.token, res.user);
      await enterAppAndLoadData();
      showElonGreeting('Em là Elon Musk. Gọi em khi cần nhé');
    } catch (err) {
      showAuthError(formatErrorVi(err));
    } finally {
      if (labelTextEl) labelTextEl.textContent = origLabel;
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
      renderTelemetryPanel();
    }
  });
}

async function bootstrapApp() {
  document.documentElement.setAttribute('data-theme', state.theme);
  applyGlassSettings();
  const uEl = document.getElementById('login-username');
  const pEl = document.getElementById('login-password');
  if (uEl) { uEl.value = ''; uEl.setAttribute('readonly', 'readonly'); }
  if (pEl) { pEl.value = ''; pEl.setAttribute('readonly', 'readonly'); }
  initVicemLogos();
  initGlassSpotlight();
  initDraggableElonWidget();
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
