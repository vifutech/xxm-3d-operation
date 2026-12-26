/**
 * VICEM 3D Operational Hub — Apps Script API Client + Isolated Demo Data
 *
 * Lưu ý CORS với Google Apps Script Web App:
 * Luôn gửi POST với `Content-Type: text/plain;charset=utf-8` (body JSON string)
 * và `redirect: 'follow'` để tránh lỗi preflight OPTIONS trên GitHub Pages.
 */

import { LOCAL_BRIDGE_URL, formatErrorVi, getTodayIso } from './config.js?v=20261226a';
import { state } from './state.js';

let refreshingTunnelPromise = null;

async function postAppsScript(payload, timeoutMs = 30000) {
  const url = state.apiUrl;
  if (!url) {
    throw new Error('Chưa cấu hình đường dẫn máy chủ dữ liệu.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Quá thời gian chờ phản hồi từ máy chủ dữ liệu.');
    }
    throw new Error(formatErrorVi(err));
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    throw new Error(formatErrorVi(`HTTP ${resp.status}`));
  }
  let data;
  try {
    data = await resp.json();
  } catch (err) {
    throw new Error(formatErrorVi(err));
  }
  if (!data || data.ok === false) {
    const err = new Error(formatErrorVi((data && data.message) || 'Yêu cầu thất bại.'));
    err.code = (data && data.code) || 'API_ERROR';
    throw err;
  }
  return data;
}

export async function loadStaticNodeConfig() {
  const resp = await fetch('./config_nodes.json', { cache: 'no-store' });
  if (!resp.ok) throw new Error('Không thể đọc config_nodes.json');
  return resp.json();
}

export async function apiLogin(username, password) {
  return postAppsScript({
    action: 'login',
    username,
    password
  });
}

export async function apiLogout() {
  if (!state.token || state.demoMode || !state.apiUrl) return { ok: true };
  try {
    return await postAppsScript({ action: 'logout', token: state.token });
  } catch {
    return { ok: true };
  }
}

export async function apiBootstrap() {
  if (state.demoMode) {
    return buildDemoBootstrap();
  }
  const data = await postAppsScript({
    action: 'bootstrap',
    token: state.token
  });
  // Fallback config_nodes.json nếu sheet CAU_HINH_KHU chưa có dòng nào
  if (!Array.isArray(data.nodes) || data.nodes.length === 0) {
    const cfg = await loadStaticNodeConfig();
    data.nodes = (cfg.nodes || []).filter((n) => n.enabled !== false);
  }
  return data;
}

export async function apiUpsertTask(task) {
  if (state.demoMode) {
    const now = new Date().toISOString();
    const id = task.id || `DEMO-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    return {
      ok: true,
      task: {
        id,
        nodeId: task.nodeId || 'ban-quan-doc',
        title: task.title,
        description: task.description || '',
        status: task.status || 'todo',
        priority: task.priority || 'medium',
        dueDate: task.dueDate || '',
        source: task.source || '',
        sourceRef: task.sourceRef || '',
        assignee: task.assignee || '',
        assigner: task.assigner || '',
        shift: task.shift || '',
        createdAt: task.createdAt || now,
        updatedAt: now,
        updatedBy: 'demo',
        aiAgent: task.aiAgent || '',
        aiAction: task.aiAction || '',
        aiStatus: task.aiStatus || '',
        aiResult: task.aiResult || ''
      }
    };
  }
  return postAppsScript({
    action: 'upsert_task',
    token: state.token,
    task
  });
}

export async function apiMoveTask(taskId, status) {
  if (state.demoMode) {
    return { ok: true, taskId, status };
  }
  return postAppsScript({
    action: 'move_task',
    token: state.token,
    taskId,
    status
  });
}

export async function apiDeleteTask(taskId) {
  if (state.demoMode) {
    return { ok: true, deletedId: taskId };
  }
  return postAppsScript({
    action: 'delete_task',
    token: state.token,
    taskId
  });
}

export async function apiUpdateKpiItem(patch) {
  if (state.demoMode) {
    return { ok: true, item: patch };
  }
  return postAppsScript({
    action: 'update_kpi_item',
    token: state.token,
    ...patch
  });
}

export async function apiAskGemini({ mode, taskType, prompt, context, model, history, attachments = [] }) {
  if (state.demoMode) {
    await new Promise((r) => setTimeout(r, 420));
    return {
      ok: true,
      model: model || 'gemini-3.5-flash-lite',
      usage: null,
      answer: buildDemoAssistantReply(taskType, prompt, mode)
    };
  }
  return postAppsScript({
    action: 'gemini_assist',
    token: state.token,
    mode,
    taskType,
    prompt,
    context,
    model,
    history,
    attachments: Array.isArray(attachments) ? attachments : []
  }, 55000);
}

export async function apiListGeminiModels(forceRefresh = false) {
  if (state.demoMode) return { ok: true, models: [] };
  return postAppsScript({
    action: 'list_gemini_models',
    token: state.token,
    forceRefresh: Boolean(forceRefresh)
  });
}

export async function apiUpsertSkill(skill) {
  if (state.demoMode) return { ok: true, skill };
  return postAppsScript({
    action: 'upsert_skill',
    token: state.token,
    skill
  });
}

export async function apiDeleteSkill(skillId) {
  if (state.demoMode) return { ok: true, deletedId: skillId };
  return postAppsScript({
    action: 'delete_skill',
    token: state.token,
    skillId
  });
}

export async function apiSaveChatSession(session) {
  if (state.demoMode) return { ok: true, session };
  return postAppsScript({
    action: 'save_chat_session',
    token: state.token,
    session
  });
}

export async function apiDeleteChatSession(sessionId) {
  if (state.demoMode) return { ok: true, deletedId: sessionId };
  return postAppsScript({
    action: 'delete_chat_session',
    token: state.token,
    sessionId
  });
}

export async function apiCalcPlanMate(tab, inputs) {
  if (state.demoMode) return { ok: true, tab, localOnly: true };
  return postAppsScript({
    action: 'calc_plan_mate',
    token: state.token,
    tab,
    inputs
  });
}

export async function apiChangeCredentials({ currentPassword, newUsername, newPassword }) {
  if (state.demoMode) return { ok: true, user: { ...state.user, username: newUsername || state.user?.username } };
  return postAppsScript({
    action: 'change_credentials',
    token: state.token,
    currentPassword,
    newUsername,
    newPassword
  });
}

export async function apiConfirmShift3Draft({ to, cc, subject, body, confirmed, shiftDate }) {
  if (state.demoMode) {
    return {
      ok: true,
      deliveryMode: 'demo_preview',
      message: '[Chế độ mô phỏng] Đã xác nhận bản nháp mail chốt Ca 3 (chưa gửi sang Gmail thật).'
    };
  }
  return postAppsScript({
    action: 'confirm_shift3_draft',
    token: state.token,
    to,
    cc,
    subject,
    body,
    confirmed,
    shiftDate
  });
}

/* ============================================================================
 * LOCAL BRIDGE API (chỉ hoạt động khi mở trên máy trạm có chạy sync_bridge --serve)
 * ============================================================================ */

async function fetchSingleBridge(baseUrl, path, options = {}, timeoutMs = 8000, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers: { ...(options.headers || {}), ...extraHeaders },
      signal: controller.signal
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data.error || `HTTP ${resp.status}`);
      err.status = resp.status;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function refreshRemoteBridgeFromServer() {
  if (!state.token || state.demoMode || !state.apiUrl) return false;
  if (!refreshingTunnelPromise) {
    refreshingTunnelPromise = postAppsScript({ action: 'bootstrap', token: state.token }, 12000)
      .then((data) => {
        if (data && data.remoteBridge && data.remoteBridge.url && data.remoteBridge.token) {
          state.remoteBridge = data.remoteBridge;
          return true;
        }
        return false;
      })
      .catch(() => false)
      .finally(() => { refreshingTunnelPromise = null; });
  }
  return refreshingTunnelPromise;
}

let preferredBridgeRoute = null; // 'local' | 'remote' | null

function isLocalhostPage() {
  try {
    const h = String(window.location.hostname || '').toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '';
  } catch {
    return false;
  }
}

async function resolveBridgeRoute(allowRemote = false) {
  if (preferredBridgeRoute === 'local') return 'local';
  if (preferredBridgeRoute === 'remote' && allowRemote) return 'remote';

  const probeTimeout = isLocalhostPage() ? 2500 : 800;
  try {
    await fetchSingleBridge(LOCAL_BRIDGE_URL, '/api/health', { method: 'GET' }, probeTimeout);
    preferredBridgeRoute = 'local';
    return 'local';
  } catch {
    if (allowRemote && state.remoteBridge && state.remoteBridge.url && state.remoteBridge.token) {
      preferredBridgeRoute = 'remote';
      return 'remote';
    }
    return 'local';
  }
}

async function fetchRemoteWithRetry(path, options = {}, timeoutMs = 8000) {
  const remoteUrl = state.remoteBridge && state.remoteBridge.url;
  const remoteToken = state.remoteBridge && state.remoteBridge.token;
  if (!remoteUrl || !remoteToken) {
    throw new Error('Không thể kết nối cầu nối máy trạm.');
  }
  try {
    return await fetchSingleBridge(remoteUrl, path, options, timeoutMs, {
      'X-Bridge-Token': remoteToken
    });
  } catch (remoteErr) {
    const updated = await refreshRemoteBridgeFromServer();
    const nextUrl = state.remoteBridge && state.remoteBridge.url;
    const nextToken = state.remoteBridge && state.remoteBridge.token;
    if (!updated || !nextUrl || !nextToken || (nextUrl === remoteUrl && nextToken === remoteToken)) {
      throw remoteErr;
    }
    return await fetchSingleBridge(nextUrl, path, options, timeoutMs, {
      'X-Bridge-Token': nextToken
    });
  }
}

async function fetchLocalBridge(path, options = {}, timeoutMs = 8000, allowRemote = false) {
  const route = (path === '/api/health') ? null : await resolveBridgeRoute(allowRemote);

  if (route === 'remote' && allowRemote) {
    try {
      return await fetchRemoteWithRetry(path, options, timeoutMs);
    } catch (remoteErr) {
      // Nếu tunnel đổi hoặc đang ngồi trực tiếp máy trạm thì thử lại cục bộ với đầy đủ timeout
      try {
        const localRes = await fetchSingleBridge(LOCAL_BRIDGE_URL, path, options, timeoutMs);
        preferredBridgeRoute = 'local';
        return localRes;
      } catch {
        throw remoteErr;
      }
    }
  }

  // Khi gọi từ điện thoại/trình duyệt ngoài đã có sẵn remoteBridge: ưu tiên gọi thẳng Cloudflare Tunnel
  if (path === '/api/health' && !isLocalhostPage() && allowRemote && state.remoteBridge?.url && state.remoteBridge?.token) {
    try {
      const remoteRes = await fetchRemoteWithRetry(path, options, timeoutMs);
      preferredBridgeRoute = 'remote';
      return remoteRes;
    } catch {
      // Nếu tunnel đổi thì thử fallback về local bên dưới
    }
  }

  // Khi gọi /api/health từ domain ngoài: thăm dò nhanh để biết local hay remote
  const localTimeout = (path === '/api/health' && !isLocalhostPage()) ? 800 : timeoutMs;
  try {
    const res = await fetchSingleBridge(LOCAL_BRIDGE_URL, path, options, localTimeout);
    preferredBridgeRoute = 'local';
    return res;
  } catch (localErr) {
    if (!allowRemote || !(state.remoteBridge && state.remoteBridge.url && state.remoteBridge.token)) {
      throw localErr;
    }
    const res = await fetchRemoteWithRetry(path, options, timeoutMs);
    preferredBridgeRoute = 'remote';
    return res;
  }
}

export async function localBridgeHealth() {
  return fetchLocalBridge('/api/health', { method: 'GET' }, 6000, true);
}

export async function localBridgeRefreshTelemetry(options = {}) {
  const mode = options && options.mode === 'queues' ? 'queues' : 'all';
  const pushSheets = Boolean(options && options.pushSheets);
  const forceReload = Boolean(options && options.forceReload);
  const timeoutMs = mode === 'queues' ? 20000 : 25000;
  return fetchLocalBridge('/api/refresh-telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, pushSheets, forceReload })
  }, timeoutMs, true);
}

export async function localBridgeOpenPortal(portal = 'all') {
  return fetchLocalBridge('/api/open-portal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ portal })
  }, 8000);
}

export async function localBridgeGetCredentials() {
  return fetchLocalBridge('/api/portal-credentials', { method: 'GET' }, 4000);
}

export async function localBridgeSaveCredentials(credentials) {
  return fetchLocalBridge('/api/portal-credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credentials })
  }, 6000);
}

/* ============================================================================
 * DỮ LIỆU MÔ PHỎNG (CHỈ DÙNG KHI NGƯỜI DÙNG CHỦ ĐỘNG BẤM "XEM THỬ GIAO DIỆN")
 * Không chứa thông tin cá nhân, email hay URL nội bộ thật.
 * ============================================================================ */

async function buildDemoBootstrap() {
  const cfg = await loadStaticNodeConfig();
  const today = getTodayIso();
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();
  const monthKey = today.slice(0, 7);

  const tasks = [
    {
      id: 'DEMO-01',
      nodeId: 'ban-quan-doc',
      title: '[Mẫu Mail] Rà soát tồn đọng thiết bị bàn giao Ca 3',
      description: 'Việc mô phỏng từ thư mục Outlook của quản lý (tự động chống trùng EntryID).',
      status: 'todo',
      priority: 'high',
      dueDate: yesterday,
      source: 'outlook',
      assignee: 'Quản lý ca',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'DEMO-02',
      nodeId: 'ban-quan-doc',
      title: 'Tổng hợp đề xuất nhân sự trực tuần tới',
      description: 'Cân đối nhân lực giữa 3 ca sản xuất.',
      status: 'done',
      priority: 'low',
      dueDate: today,
      source: 'manual',
      assignee: 'Đốc công',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'DEMO-03',
      nodeId: 'khu-nghien',
      title: 'Theo dõi độ rung Loesche LM 53.3+3 khi chạy PCB40',
      description: 'Giữ rung ổn định <= 4.5 mm/s và ghi nhận khi đổi lô clinker.',
      status: 'in_progress',
      priority: 'high',
      dueDate: today,
      source: 'zalo',
      assignee: 'Tổ vận hành nghiền',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'DEMO-04',
      nodeId: 'khu-nghien',
      title: 'Đối chiếu độ mịn R0.09 mẫu PC40 máy LM 53.3+3',
      description: 'Phối hợp PTN lấy mẫu mỗi 2 giờ và chỉnh phân ly nếu > 3.0%.',
      status: 'done',
      priority: 'medium',
      dueDate: today,
      source: 'manual',
      assignee: 'PTN & CCR',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'DEMO-05',
      nodeId: 'khu-nghien',
      title: 'Phân tích dao động DP & bướm gió tuần hoàn',
      description: 'Kéo sang "Đang thực hiện" để trợ lý Elon Musk tự phân tích kỹ thuật máy nghiền.',
      status: 'todo',
      priority: 'medium',
      dueDate: tomorrow,
      source: 'outlook',
      assignee: 'Elon Musk AI',
      aiAgent: 'Elon Musk',
      aiAction: 'mill_analysis',
      aiStatus: 'idle',
      aiResult: '',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'DEMO-06',
      nodeId: 'van-hanh-ccr',
      title: 'Kiểm tra lại thông số nhiệt độ đầu ra LM 53.3+3',
      description: 'Giữ dải 92–105 °C cho PCB40.',
      status: 'done',
      priority: 'medium',
      dueDate: today,
      source: 'manual',
      assignee: 'KTV CCR',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'DEMO-07',
      nodeId: 'van-hanh-ccr',
      title: 'Làm báo cáo ca và gửi báo cáo ca',
      description: 'Kéo thẻ này sang "Đang thực hiện" để AI Antigravity tự tạo dự thảo báo cáo ca và mở khung xác nhận gửi mail.',
      status: 'todo',
      priority: 'high',
      dueDate: today,
      source: 'manual',
      assignee: 'Antigravity AI',
      aiAgent: 'Antigravity',
      aiAction: 'shift_report_mail',
      aiStatus: 'idle',
      aiResult: '',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'DEMO-08',
      nodeId: 'khu-vo-bao',
      title: 'Theo dõi lưu lượng cửa rút silo số 2',
      description: 'Kiểm tra chu kỳ sục khí đáy silo nếu xả chậm.',
      status: 'in_progress',
      priority: 'high',
      dueDate: yesterday,
      source: 'zalo',
      assignee: 'Tổ vô bao',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'DEMO-09',
      nodeId: 'khu-vo-bao',
      title: 'Cập nhật đối soát cân trọng lượng bao ca',
      description: 'Ghi nhận sai số và xác nhận giao hàng LCR.',
      status: 'done',
      priority: 'low',
      dueDate: today,
      source: 'manual',
      assignee: 'Tổ đóng bao',
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ];

  const zFiles = [
    {
      id: 'silo-withdraw',
      name: 'Cửa rút silo xi măng',
      status: 'fresh',
      exists: true,
      modifiedAt: new Date(Date.now() - 45 * 60000).toISOString(),
      sizeKb: 148.2,
      staleHours: 10,
      summaryNote: '[Mẫu] Đã cập nhật cách đây 0.8h'
    },
    {
      id: 'clinker-cement',
      name: 'Báo cáo clinker - xi măng',
      status: 'fresh',
      exists: true,
      modifiedAt: new Date(Date.now() - 90 * 60000).toISOString(),
      sizeKb: 312.6,
      staleHours: 10,
      summaryNote: '[Mẫu] Đã cập nhật cách đây 1.5h'
    },
    {
      id: 'quick-report',
      name: 'Báo cáo nhanh',
      status: 'stale',
      exists: true,
      modifiedAt: new Date(Date.now() - 13 * 3600000).toISOString(),
      sizeKb: 96.4,
      staleHours: 10,
      summaryNote: '[Mẫu] Quá 10h chưa cập nhật mới'
    },
    {
      id: 'delivery-lcr',
      name: 'Báo cáo tình hình giao hàng xi măng LCR',
      status: 'fresh',
      exists: true,
      modifiedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
      sizeKb: 221.0,
      staleHours: 12,
      summaryNote: '[Mẫu] Đã cập nhật cách đây 2.0h'
    }
  ];

  const kpiItems = Array.from({ length: 13 }, (_, idx) => {
    const code = `NV${String(idx + 1).padStart(2, '0')}`;
    return {
      slotId: code,
      label: `Nhân sự mẫu ${code}`,
      fileHint: `KPI_${code}_${monthKey}.xlsx`,
      monthKey,
      excelFilled: idx < 5,
      zaloSent: idx < 3,
      note: ''
    };
  });

  return {
    ok: true,
    user: { username: 'demo', displayName: 'Xem thử giao diện', role: 'viewer' },
    nodes: (cfg.nodes || []).filter((n) => n.enabled !== false),
    tasks,
    zFiles,
    kpiItems,
    meta: {
      geminiConfigured: false,
      shift3MailDefaults: { to: '', cc: '' }
    }
  };
}

function buildDemoAssistantReply(taskType, prompt, mode) {
  const modeLabel = mode === 'deep' ? 'Sâu (có đính kèm giới hạn)' : 'Gọn (mill_snapshot + 3–5 sự cố)';
  if (taskType === 'shift3_mail') {
    return [
      `[BẢN NHÁP MẪU — Chế độ ${modeLabel}]`,
      'Tiêu đề: Báo cáo chốt Ca 3 — [CẦN BỔ SUNG NGÀY]',
      '',
      'Kính gửi Ban Quản đốc và các bộ phận liên quan,',
      'Xin gửi tóm tắt tình hình sản xuất Ca 3:',
      '1. Khu Nghiền (Loesche LM 53.3+3 — PC40 / PCB40):',
      '   - Sản lượng & điện năng riêng: [CẦN BỔ SUNG]',
      '   - Độ mịn R0.09 / Blaine: [CẦN BỔ SUNG]',
      '   - Tình trạng rung động & DP: [CẦN BỔ SUNG]',
      '2. Hồ sơ ổ Z: (4 file báo cáo): Đã rà soát đối chiếu số liệu.',
      '3. Tồn đọng bàn giao ca sáng: [CẦN BỔ SUNG]',
      '',
      'Trân trọng,',
      'Đốc công Ca 3'
    ].join('\n');
  }
  if (taskType === 'shift_report') {
    return [
      `[DỰ THẢO BÁO CÁO CA — Chế độ ${modeLabel}]`,
      '• Ca trực: [CẦN BỔ SUNG]',
      '• Máy nghiền LM 53.3+3: ổn định / mác [PC40 hoặc PCB40] — sản lượng [CẦN BỔ SUNG]',
      '• Độ mịn R0.09 & độ rung LM 53.3+3: [CẦN BỔ SUNG]',
      '• Khu Vô Bao & giao hàng LCR: đối chiếu file Cửa rút silo xi măng và Báo cáo tình hình giao hàng xi măng LCR.',
      '• Tồn đọng cần theo dõi ca kế tiếp: rà soát các mục đang mở trên bảng Kanban.'
    ].join('\n');
  }
  return [
    `[GỢI Ý MẪU — Chế độ ${modeLabel}]`,
    `Câu hỏi của anh: "${prompt}"`,
    '',
    '• Lưu ý: Đây là chế độ xem thử giao diện (chưa gọi Gemini API thật). Khi kết nối Apps Script đã cấu hình GEMINI_API_KEY, câu trả lời sẽ được tạo trực tiếp từ mô hình Gemini.',
    '• Tham chiếu nhanh từ mill_snapshot.md:',
    '  - Độ rung thân máy > 5.5 mm/s: giảm tải, kiểm tra lớp liệu & độ ẩm clinker.',
    '  - Chênh áp DP dao động: kiểm tra bướm gió tuần hoàn, lọc bụi túi & máng hồi.',
    '  - Độ mịn R0.09 lệch: chỉnh tốc độ phân ly từng nấc +2 rpm và kiểm chứng PTN.'
  ].join('\n');
}
