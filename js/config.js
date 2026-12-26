/**
 * VICEM 3D Operational Hub — Constants & Shared Helpers
 * Lưu ý: KHÔNG đặt mật khẩu thật, API URL bí mật hay dữ liệu cá nhân thật tại đây.
 */

export const STORAGE_KEYS = {
  THEME: 'vicem_hub_theme',
  SETTINGS: 'vicem_hub_settings',
  API_URL: 'vicem_hub_api_url',
  SESSION: 'vicem_hub_session',
  AI_SKILLS: 'vicem_hub_ai_skills',
  CHAT_SESSIONS: 'vicem_hub_chat_sessions',
  GEMINI_MODEL: 'vicem_hub_gemini_model'
};

export const GEMINI_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Mặc định)' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (Thông minh)' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite (Ổn định)' },
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite Mới nhất' }
];

export const LOCAL_BRIDGE_URL = 'http://127.0.0.1:8788';

export const PORTAL_LINKS = [
  {
    id: 'nmbp',
    name: 'NMBP — Xếp tài cân',
    desc: 'Xe chờ Tro bay (lọc theo NPP) & Xe chờ nhận Clinker (HT1 / Bán)',
    url: 'https://nmbp.vicemhatien.vn/DanhSach/index'
  },
  {
    id: 'qlgh',
    name: 'QLGH — Bãi xuất hàng 3D',
    desc: 'Xe chờ nhận Xi măng (Bao / Xá / thời gian chờ)',
    url: 'https://qlgh.vicemhatien.com.vn/ords/r/ereport/ereport/bai-xuat-hang-3d'
  }
];

export const DEFAULT_TELEMETRY = {
  reportDate: '',
  syncedAt: '',
  portals: {
    bcsx: { status: 'unknown', note: 'Đọc từ BCSX ca XXM (ổ Z:)' },
    nmbp: { status: 'unknown', note: 'Chờ đồng bộ từ máy trạm' },
    qlgh: { status: 'unknown', note: 'Chờ đồng bộ từ máy trạm' }
  },
  inventory: {
    clinkerTonCuoi: null,
    xmPcb40TonCuoi: null,
    xmXcnTonCuoi: null,
    xmC150TonCuoi: null,
    xmTongTonCuoi: null
  },
  queues: {
    xeChoTroBay: null,
    troBayDetail: '',
    xeChoClinker: null,
    clinkerHt1: null,
    clinkerBan: null,
    clinkerDetail: '',
    xeChoXiMang: null,
    xiMangDetail: '',
    xiMangPlantDetail: '',
    xiMangStageDetail: '',
    xiMangTongNhaMay: null,
    xiMangChoBai: null,
    xiMangDaGoi: null,
    xiMangDangNhan: null,
    xiMangChoCanRa: null,
    xiMangCho180p: null,
    xiMangChoTB: ''
  }
};

export const DEFAULT_AI_SKILLS = [
  {
    id: 'shift_report_mail',
    name: 'Gửi báo cáo cuối ca',
    defaultAgent: 'Antigravity',
    requireMailConfirm: true,
    prompt: [
      'Vai trò: Trợ lý điều hành ca sản xuất xi măng VICEM (Loesche LM 53.3+3 — PC40 / PCB40).',
      'Mục tiêu: Lập báo cáo tổng kết cuối {{SHIFT}} ngày {{DATE}} và soạn bản nháp email chốt ca súc tích, chuyên nghiệp.',
      'Yêu cầu định dạng:',
      '1. Tiêu đề email rõ ngày và ca.',
      '2. Tóm tắt tình hình Khu Nghiền (Loesche LM 53.3+3), mác sản xuất, độ mịn R0.09/Blaine, rung động/DP (ghi [CẦN BỔ SUNG] nếu thiếu số liệu).',
      '3. Xác nhận 3 file báo cáo ca (BCSX ca XXM, Cân trọng lượng bao, Cửa rút silo xi măng) và danh sách công việc tồn đọng bàn giao ca sau (hiện có {{OPEN_TASKS}} việc mở).',
      '4. Ghi chú từ thẻ công việc "{{TASK_TITLE}}": {{TASK_DESC}}'
    ].join('\n')
  },
  {
    id: 'shift_report_build',
    name: 'Làm báo cáo ca',
    defaultAgent: 'Antigravity',
    requireMailConfirm: false,
    prompt: [
      'Vai trò: Trợ lý tổng hợp số liệu ca sản xuất xi măng VICEM (Loesche LM 53.3+3).',
      'Mục tiêu: Tạo bản dự thảo báo cáo {{SHIFT}} ngày {{DATE}} ngắn gọn bằng gạch đầu dòng, tham chiếu 3 file báo cáo ca (BCSX ca XXM, Cân trọng lượng bao, Cửa rút silo xi măng).',
      'Ngữ cảnh công việc: "{{TASK_TITLE}}" — {{TASK_DESC}}.',
      'Lưu ý: Không bịa số đo; phần nào thiếu số liệu đánh dấu [CẦN BỔ SUNG]. Hiện còn {{OPEN_TASKS}} việc mở trên Kanban.'
    ].join('\n')
  },
  {
    id: 'mill_analysis',
    name: 'Phân tích kỹ thuật nghiền',
    defaultAgent: 'Elon Musk',
    requireMailConfirm: false,
    prompt: [
      'Vai trò: Chuyên gia vận hành máy nghiền đứng Loesche LM 53.3+3 (PC40 / PCB40).',
      'Yêu cầu: Phân tích nguyên nhân khả dĩ và đề xuất checklist kiểm tra theo thứ tự ưu tiên cho vấn đề: "{{TASK_TITLE}}".',
      'Chi tiết ghi nhận: {{TASK_DESC}}.',
      'Ưu tiên câu trả lời ngắn gọn, thực chiến, tham chiếu ngưỡng an toàn trong mill_snapshot.md.'
    ].join('\n')
  },
  {
    id: 'custom_ai',
    name: 'Thực hiện theo mô tả việc',
    defaultAgent: 'Elon Musk',
    requireMailConfirm: false,
    prompt: [
      'Vai trò: Trợ lý ảo điều hành xưởng xi măng VICEM ({{SHIFT}} ngày {{DATE}}).',
      'Nhiệm vụ từ thẻ Kanban: "{{TASK_TITLE}}".',
      'Hướng dẫn chi tiết: {{TASK_DESC}}.',
      'Hãy trả lời rõ ràng, có thể áp dụng ngay bằng tiếng Việt.'
    ].join('\n')
  }
];

export const DEFAULT_SETTINGS = {
  autoRotate: false,
  rotateSpeed: 0.3,
  cameraPitch: 22,
  particleDensity: 'medium',
  glassFrost: 0.24,
  glassShine: 0.80,
  glassTint: 'auto'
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

export function formatDueDisplay(val, short = false) {
  if (!val) return short ? '' : 'Chọn ngày & giờ...';
  const raw = String(val).trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/);
  if (!m) return raw;
  const datePart = short ? `${m[3]}/${m[2]}` : `${m[3]}/${m[2]}/${m[1]}`;
  return m[4] ? `${datePart} ${m[4]}` : datePart;
}

export function formatMailTag(task) {
  if (!task) return 'Mail';
  const rawWho = `${task.shift || ''} ${task.assignee || ''}`.trim();
  let who = '';
  if (/vũ/i.test(rawWho)) who = 'A. Vũ';
  else if (/hưng/i.test(rawWho)) who = 'A. Hưng';
  else if (task.shift) who = String(task.shift).replace(/_(PQĐ|QĐ)$/i, '').trim();
  else if (task.assignee) who = String(task.assignee).trim();

  let when = '';
  if (task.createdAt) {
    const d = new Date(task.createdAt);
    if (!Number.isNaN(d.getTime())) {
      when = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
  }
  return ['Mail', who, when].filter(Boolean).join(' • ');
}

export function isTaskOverdue(task) {
  if (!task || task.status === 'done' || !task.dueDate) return false;
  const raw = String(task.dueDate).trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) {
    const dueMs = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0).getTime();
    return Number.isFinite(dueMs) && dueMs < Date.now();
  }
  return raw.slice(0, 10) < getTodayIso();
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

export function sourceLabelVi(source) {
  switch (String(source || '').toLowerCase()) {
    case 'zalo': return 'Zalo';
    case 'mail':
    case 'outlook': return 'Mail';
    case 'periodic': return 'Định kỳ';
    case 'direct': return 'Trực tiếp';
    default: return '';
  }
}

export function sortTasksOrdered(list) {
  const rank = { todo: 0, in_progress: 1, done: 2 };
  const tsOf = (t) => {
    const raw = (t && (t.createdAt || t.updatedAt)) || '';
    const ms = raw ? Date.parse(raw) : 0;
    return Number.isFinite(ms) ? ms : 0;
  };
  return (Array.isArray(list) ? list.slice() : []).sort((a, b) => {
    const ra = rank[a.status] ?? 9;
    const rb = rank[b.status] ?? 9;
    if (ra !== rb) return ra - rb;
    return tsOf(b) - tsOf(a);
  });
}

export function formatErrorVi(err) {
  const raw = String((err && err.message) || err || '').trim();
  if (!raw) return 'Đã xảy ra lỗi không xác định. Vui lòng thử lại.';
  const low = raw.toLowerCase();
  if (low.includes('failed to fetch') || low.includes('networkerror') || low.includes('load failed')) {
    return 'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng Internet rồi thử lại.';
  }
  if (low.includes('aborterror') || low.includes('timed out') || low.includes('timeout')) {
    return 'Quá thời gian chờ phản hồi từ máy chủ. Vui lòng thử lại.';
  }
  if (low.includes('no longer available') || low.includes('deprecated') || (low.includes('model') && low.includes('not found'))) {
    return 'Mô hình Gemini đang chọn đã ngừng hỗ trợ. Vui lòng chọn mô hình khác trong danh sách.';
  }
  if (low.includes('api key not valid') || low.includes('api_key_invalid')) {
    return 'Khóa API Gemini không hợp lệ. Vui lòng kiểm tra lại cấu hình máy chủ.';
  }
  if (low.includes('quota') || low.includes('resource_exhausted') || low.includes('rate limit')) {
    return 'Gemini đang chạm giới hạn lượt gọi. Vui lòng chờ vài giây hoặc đổi sang mô hình Flash-Lite.';
  }
  if (low.includes('overloaded') || low.includes('service unavailable') || low.includes('http 503')) {
    return 'Máy chủ đang quá tải tạm thời. Vui lòng thử lại sau ít giây.';
  }
  if (low.includes('unauthorized_remote_bridge')) {
    return 'Phiên kết nối từ xa chưa hợp lệ. Vui lòng tải lại trang.';
  }
  if (low.includes('local_only')) {
    return 'Thao tác này chỉ thực hiện được trực tiếp trên máy trạm.';
  }
  if (low.includes('unexpected token') || low.includes('json')) {
    return 'Dữ liệu phản hồi chưa đúng định dạng. Vui lòng thử lại.';
  }
  const httpMatch = raw.match(/HTTP\s*(\d{3})/i);
  if (httpMatch) {
    const code = Number(httpMatch[1]);
    if (code === 401 || code === 403) return 'Không có quyền truy cập hoặc phiên đăng nhập đã hết hạn.';
    if (code === 404) return 'Không tìm thấy đường dẫn hoặc tài nguyên yêu cầu.';
    if (code >= 500) return `Lỗi máy chủ tạm thời (mã ${code}). Vui lòng thử lại sau.`;
    return `Yêu cầu không thành công (mã ${code}).`;
  }
  return raw;
}

export function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}
