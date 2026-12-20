/**
 * VICEM 3D Operational Hub — Constants & Shared Helpers
 * Lưu ý: KHÔNG đặt mật khẩu thật, API URL bí mật hay dữ liệu cá nhân thật tại đây.
 */

export const STORAGE_KEYS = {
  THEME: 'vicem_hub_theme',
  SETTINGS: 'vicem_hub_settings',
  API_URL: 'vicem_hub_api_url',
  SESSION: 'vicem_hub_session'
};

export const DEFAULT_SETTINGS = {
  autoRotate: false,
  rotateSpeed: 0.3,
  cameraPitch: 22,
  particleDensity: 'medium'
};

export const DEFAULT_SHIFTS = [
  { id: 'ca1', name: 'Ca 1', range: '07:00–15:00', startHour: 7, endHour: 15 },
  { id: 'ca2', name: 'Ca 2', range: '15:00–23:00', startHour: 15, endHour: 23 },
  { id: 'ca3', name: 'Ca 3', range: '23:00–07:00', startHour: 23, endHour: 7 }
];

export const DEFAULT_Z_FILES = [
  { id: 'silo-withdraw', name: 'Cửa rút silo xi măng', status: 'unknown', exists: false, staleHours: 10, summaryNote: 'Chờ đồng bộ từ cầu nối ổ Z:' },
  { id: 'clinker-cement', name: 'Báo cáo clinker - xi măng', status: 'unknown', exists: false, staleHours: 10, summaryNote: 'Chờ đồng bộ từ cầu nối ổ Z:' },
  { id: 'quick-report', name: 'Báo cáo nhanh', status: 'unknown', exists: false, staleHours: 10, summaryNote: 'Chờ đồng bộ từ cầu nối ổ Z:' },
  { id: 'delivery-lcr', name: 'Báo cáo tình hình giao hàng xi măng LCR', status: 'unknown', exists: false, staleHours: 12, summaryNote: 'Chờ đồng bộ từ cầu nối ổ Z:' }
];

export const KANBAN_COLUMNS = [
  { id: 'todo', title: 'Chưa thực hiện', accent: '#ef4444' },
  { id: 'in_progress', title: 'Đang thực hiện', accent: '#3b82f6' },
  { id: 'done', title: 'Hoàn thành', accent: '#22c55e' }
];

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatClock(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDateVn(date = new Date()) {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}/${m}/${y}`;
}

export function getCurrentShiftInfo(date = new Date(), shifts = DEFAULT_SHIFTS) {
  const h = date.getHours();
  if (h >= 7 && h < 15) return shifts[0] || DEFAULT_SHIFTS[0];
  if (h >= 15 && h < 23) return shifts[1] || DEFAULT_SHIFTS[1];
  return shifts[2] || DEFAULT_SHIFTS[2];
}

export function isTaskOverdue(task) {
  if (!task || task.status === 'done' || !task.dueDate) return false;
  return String(task.dueDate).slice(0, 10) < getTodayIso();
}

export function isEndOfMonthWindow(date = new Date()) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const lastDay = new Date(year, month + 1, 0).getDate();
  const remaining = lastDay - date.getDate();
  return {
    active: remaining <= 5,
    remainingDays: remaining,
    lastDay,
    monthKey: `${year}-${String(month + 1).padStart(2, '0')}`
  };
}

export function zStatusLabel(status) {
  switch (status) {
    case 'fresh': return 'Mới cập nhật';
    case 'stale': return 'Cần rà soát';
    case 'missing': return 'Thiếu file';
    case 'error': return 'Lỗi đọc';
    default: return 'Chờ đồng bộ';
  }
}

export function estimateTokens(text) {
  if (!text) return 0;
  // Ước lượng thực tế cho tiếng Việt + kỹ thuật (~3.5 ký tự / token)
  return Math.ceil(String(text).length / 3.5);
}

/**
 * Nạp logo VICEM gốc từ ./assets/vicem-logo.svg (fallback ./assets/vicem-logo.png).
 * Không tự vẽ SVG giả: nếu cả 2 file đều chưa có, ẩn thẻ <img> và hiện nhãn chữ tối giản "VICEM".
 */
export function initVicemLogos() {
  const wraps = document.querySelectorAll('[data-vicem-logo]');
  const hint = document.getElementById('auth-logo-hint');
  let missingCount = 0;

  wraps.forEach((wrap) => {
    const img = wrap.querySelector('img');
    const fallback = wrap.querySelector('.vicem-logo-fallback');
    if (!img || !fallback) return;

    let triedPng = false;
    const onFail = () => {
      if (!triedPng) {
        triedPng = true;
        const fbSrc = img.getAttribute('data-fallback-src');
        if (fbSrc) {
          img.src = fbSrc;
          return;
        }
      }
      img.classList.add('hidden');
      fallback.classList.remove('hidden');
      missingCount++;
      if (hint && missingCount > 0) hint.classList.remove('hidden');
    };

    const onLoad = () => {
      img.classList.remove('hidden');
      fallback.classList.add('hidden');
      if (hint) hint.classList.add('hidden');
    };

    img.addEventListener('error', onFail);
    img.addEventListener('load', onLoad);

    if (img.complete) {
      if (img.naturalWidth > 0) onLoad();
      else onFail();
    }
  });
}

export function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}
