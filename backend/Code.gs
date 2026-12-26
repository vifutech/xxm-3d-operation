/**
 * ============================================================================
 * VICEM 3D Operational Hub — Google Apps Script Backend (Code.gs)
 * ============================================================================
 * Kiến trúc tách biệt:
 * - Frontend tĩnh chạy trên GitHub Pages (KHÔNG chứa secret/API key/URL thật).
 * - Backend này quản lý xác thực (SHA-256 + salt trong Script Properties),
 *   phiên đăng nhập tạm thời qua CacheService (TTL tối đa 21600 giây = 6 giờ),
 *   đồng bộ 2 chiều với Google Sheets, proxy Gemini API và cầu nối local.
 *
 * LƯU Ý QUAN TRỌNG VỀ CÔNG THỨC GOOGLE SHEETS (LOCALE VIỆT NAM):
 * - Mọi công thức Google Sheets được ghi bởi script này ĐỀU dùng dấu chấm phẩy `;`
 *   để ngăn cách đối số (ví dụ: =COUNTIFS(CONG_VIEC!$B$2:$B; A2; CONG_VIEC!$E$2:$E; "done")).
 * - Nếu bảng tính Google Sheets của anh đang đặt Locale "United States", hãy đổi sang
 *   "Vietnam" (Tệp -> Cài đặt -> Ngôn ngữ & vùng -> Việt Nam) để công thức dấu `;` chạy đúng.
 *
 * LƯU Ý VỀ CORS / FETCH TỪ GITHUB PAGES:
 * - Frontend gọi POST bằng `Content-Type: text/plain;charset=utf-8` (body JSON string)
 *   kèm `redirect: 'follow'` để tránh preflight OPTIONS bị Google Apps Script chặn.
 */

const SESSION_TTL_SECONDS = 21600; // Giới hạn tối đa của CacheService.put() là 21600s (6 giờ)
const SESSION_PREFIX = 'vicem_sess_';

const SHEETS = {
  NODES: 'CAU_HINH_KHU',
  TASKS: 'CONG_VIEC',
  ZFILES: 'TRANG_THAI_FILE_Z',
  KPI: 'KPI_CUOI_THANG',
  SHIFT3_MAIL: 'LICH_SU_MAIL_CA3',
  SYNC_LOG: 'NHAT_KY_DONG_BO',
  SKILLS: 'SKILL_AI',
  CHATS: 'LICH_SU_HOI_THOAI',
  TELEMETRY: 'THONG_SO_VAN_HANH'
};

const GEMINI_FREE_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Mặc định)' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (Thông minh)' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite (Ổn định)' },
  { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite Mới nhất' }
];
const GEMINI_MODELS_CACHE_KEY = 'vicem_gemini_live_models_v2';
const GEMINI_DEAD_MODELS_KEY = 'vicem_gemini_dead_models_v1';
const GEMINI_FALLBACK_MODELS = GEMINI_FREE_MODELS;

const VALID_STATUSES = ['todo', 'in_progress', 'done'];
const VALID_PRIORITIES = ['low', 'medium', 'high'];

/* ============================================================================
 * 1. HTTP ENTRY POINTS (doGet / doPost)
 * ============================================================================ */

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || 'ping').trim();

    if (action === 'ping') {
      return jsonResponse_({
        ok: true,
        service: 'XXM 3D OPERATION API',
        version: '1.0.0',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'bootstrap') {
      const session = requireSession_(params.token);
      if (!session.ok) return jsonResponse_(session);
      return jsonResponse_(handleBootstrap_(session.user));
    }

    return jsonResponse_({ ok: false, code: 'UNKNOWN_ACTION', message: 'Yêu cầu không hợp lệ.' });
  } catch (err) {
    return jsonResponse_(errorResponse_(err));
  }
}

function doPost(e) {
  try {
    const payload = parseRequestBody_(e);
    const action = String(payload.action || '').trim();

    if (action === 'ping') {
      return jsonResponse_({
        ok: true,
        service: 'XXM 3D OPERATION API',
        version: '1.0.0',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'login') {
      return jsonResponse_(handleLogin_(payload));
    }

    if (action === 'logout') {
      return jsonResponse_(handleLogout_(payload));
    }

    // Các endpoint dành riêng cho script cầu nối local (xác thực bằng BRIDGE_API_KEY_HASH)
    if (action === 'bridge_sync_outlook') {
      const bridgeAuth = requireBridgeKey_(payload.bridgeKey);
      if (!bridgeAuth.ok) return jsonResponse_(bridgeAuth);
      return jsonResponse_(handleBridgeSyncOutlook_(payload));
    }

    if (action === 'bridge_sync_zfiles') {
      const bridgeAuth = requireBridgeKey_(payload.bridgeKey);
      if (!bridgeAuth.ok) return jsonResponse_(bridgeAuth);
      return jsonResponse_(handleBridgeSyncZFiles_(payload));
    }

    if (action === 'bridge_sync_telemetry') {
      const bridgeAuth = requireBridgeKey_(payload.bridgeKey);
      if (!bridgeAuth.ok) return jsonResponse_(bridgeAuth);
      return jsonResponse_(handleBridgeSyncTelemetry_(payload));
    }

    if (action === 'bridge_register_tunnel') {
      const bridgeAuth = requireBridgeKey_(payload.bridgeKey);
      if (!bridgeAuth.ok) return jsonResponse_(bridgeAuth);
      return jsonResponse_(handleBridgeRegisterTunnel_(payload));
    }

    if (action === 'bridge_diag_gemini') {
      const bridgeAuth = requireBridgeKey_(payload.bridgeKey);
      if (!bridgeAuth.ok) return jsonResponse_(bridgeAuth);
      return jsonResponse_(handleBridgeDiagGemini_(payload));
    }

    if (action === 'bridge_test_plan_mate') {
      const bridgeAuth = requireBridgeKey_(payload.bridgeKey);
      if (!bridgeAuth.ok) return jsonResponse_(bridgeAuth);
      return jsonResponse_(handleCalcPlanMate_(payload));
    }

    // Mọi endpoint đọc/ghi của người dùng đều bắt buộc token phiên hợp lệ
    const session = requireSession_(payload.token);
    if (!session.ok) return jsonResponse_(session);

    switch (action) {
      case 'bootstrap':
        return jsonResponse_(handleBootstrap_(session.user));
      case 'upsert_task':
        return jsonResponse_(handleUpsertTask_(payload, session.user));
      case 'move_task':
        return jsonResponse_(handleMoveTask_(payload, session.user));
      case 'delete_task':
        return jsonResponse_(handleDeleteTask_(payload, session.user));
      case 'update_kpi_item':
        return jsonResponse_(handleUpdateKpiItem_(payload, session.user));
      case 'gemini_assist':
        return jsonResponse_(handleGeminiAssist_(payload, session.user));
      case 'list_gemini_models':
        return jsonResponse_(handleListGeminiModels_(payload));
      case 'confirm_shift3_draft':
        return jsonResponse_(handleConfirmShift3Draft_(payload, session.user));
      case 'upsert_skill':
        return jsonResponse_(handleUpsertSkill_(payload, session.user));
      case 'delete_skill':
        return jsonResponse_(handleDeleteSkill_(payload, session.user));
      case 'save_chat_session':
        return jsonResponse_(handleSaveChatSession_(payload, session.user));
      case 'delete_chat_session':
        return jsonResponse_(handleDeleteChatSession_(payload, session.user));
      case 'change_credentials':
        return jsonResponse_(handleChangeCredentials_(payload, session.user, payload.token));
      case 'calc_plan_mate':
        return jsonResponse_(handleCalcPlanMate_(payload));
      default:
        return jsonResponse_({ ok: false, code: 'UNKNOWN_ACTION', message: 'Yêu cầu không được hỗ trợ.' });
    }
  } catch (err) {
    return jsonResponse_(errorResponse_(err));
  }
}

/* ============================================================================
 * 2. HÀM KHỞI TẠO (CHẠY THỦ CÔNG 1 LẦN TRONG TRÌNH SOẠN THẢO APPS SCRIPT)
 * ============================================================================ */

/**
 * Thiết lập thông tin đăng nhập ban đầu dạng hash SHA-256 trong Script Properties.
 * KHÔNG lưu mật khẩu/PIN dạng rõ, KHÔNG log mật khẩu ra console.
 *
 * Ví dụ chạy từ trình soạn thảo Apps Script (sau khi chỉnh giá trị tạm rồi XÓA khỏi code):
 *   setupInitialCredentials('doccong', 'MAT_KHAU_MANH_HOAC_PIN', 'KHOA_CAU_NOI_DAI_NGAU_NHIEN');
 */
function setupInitialCredentials(username, passwordOrPin, bridgeKey, displayName, role) {
  const props = PropertiesService.getScriptProperties();
  const cleanUser = String(username || '').trim().toLowerCase();
  if (!cleanUser || !passwordOrPin || String(passwordOrPin).length < 4) {
    throw new Error('Username không được rỗng và mật khẩu/PIN phải >= 4 ký tự.');
  }

  let salt = props.getProperty('AUTH_SALT');
  if (!salt) {
    salt = generateRandomToken_(24);
    props.setProperty('AUTH_SALT', salt);
  }

  const usersJson = props.getProperty('AUTH_USERS_JSON');
  const users = usersJson ? JSON.parse(usersJson) : {};
  users[cleanUser] = {
    hash: hashSecret_(salt, String(passwordOrPin)),
    displayName: displayName || 'Đốc công ca',
    role: role || 'foreman',
    updatedAt: new Date().toISOString()
  };

  props.setProperty('AUTH_USERS_JSON', JSON.stringify(users));

  if (bridgeKey && String(bridgeKey).length >= 16) {
    props.setProperty('BRIDGE_API_KEY_HASH', hashSecret_(salt, String(bridgeKey)));
  }

  Logger.log('Đã lưu thông tin xác thực dạng hash SHA-256 cho user: ' + cleanUser);
  Logger.log('Lưu ý: Xóa ngay mọi mật khẩu/bridgeKey tạm khỏi code nếu anh từng dán vào hàm gọi.');
}

/**
 * Khởi tạo đầy đủ 6 sheet dữ liệu + công thức tổng hợp dùng dấu chấm phẩy `;`.
 * Có thể chạy lại an toàn (không ghi đè dữ liệu đã có).
 */
function initDatabaseSheets() {
  const ss = getSpreadsheet_();

  // 1. Sheet CAU_HINH_KHU
  const nodeSheet = getOrCreateSheet_(ss, SHEETS.NODES);
  if (nodeSheet.getLastRow() === 0) {
    nodeSheet.appendRow([
      'id', 'name', 'short_name', 'subtitle', 'color', 'icon',
      'model_file', 'fallback_shape', 'order', 'enabled', 'highlights_json',
      'total_tasks', 'done_tasks', 'overdue_tasks'
    ]);

    const defaults = [
      [
        'ban-quan-doc', 'Ban Quản đốc', 'Quản đốc',
        'Điều phối ca, chỉ đạo từ mail & bàn giao',
        '#ef4444', 'shield-check', 'ban-quan-doc.glb', 'office-hq', 1, true,
        JSON.stringify([
          'Tiếp nhận chỉ đạo qua Outlook từ 2 anh quản lý',
          'Tổng hợp tồn đọng & điều phối nhân lực 3 ca',
          'Nhắc nhở định kỳ 13 file KPI cá nhân cuối tháng'
        ])
      ],
      [
        'khu-nghien', 'Khu Nghiền', 'Khu Nghiền',
        'Máy nghiền đứng Loesche LM 53.3+3 — PC40 / PCB40',
        '#22c55e', 'cog', 'khu-nghien.glb', 'mill-twin', 2, true,
        JSON.stringify([
          'Máy nghiền đứng Loesche LM 53.3+3 (PC40 / PCB40)',
          'Theo dõi độ mịn R0.09, Blaine, chênh áp DP & độ rung',
          'Kiểm soát nhiệt độ đầu ra & hiệu suất phân ly'
        ])
      ],
      [
        'van-hanh-ccr', 'Vận hành CCR', 'Vận hành CCR',
        'Giám sát trung tâm, cảnh báo & chốt số liệu ca',
        '#facc15', 'monitor-activity', 'van-hanh-ccr.glb', 'ccr-console', 3, true,
        JSON.stringify([
          'Giám sát nhiệt độ ra máy, dòng động cơ & lưu lượng cấp liệu',
          'Đối chiếu tồn silo xi măng & chuyển mác PC40 / PCB40',
          'Xuất số liệu báo cáo ca và lập dự thảo mail chốt Ca 3'
        ])
      ],
      [
        'khu-vo-bao', 'Khu Vô Bao', 'Khu Vô Bao',
        'Đóng bao, kiểm soát trọng lượng & giao hàng LCR',
        '#f97316', 'package-check', 'khu-vo-bao.glb', 'silo-pack', 4, true,
        JSON.stringify([
          'Theo dõi hoạt động cửa rút silo xi măng',
          'Kiểm tra cân trọng lượng bao đạt chuẩn',
          'Phối hợp tiến độ giao hàng xi măng LCR'
        ])
      ]
    ];

    defaults.forEach(function (row, idx) {
      const r = idx + 2;
      // Công thức Google Sheets locale Việt Nam dùng dấu chấm phẩy `;`
      const fTotal = '=COUNTIF(CONG_VIEC!$B$2:$B; A' + r + ')';
      const fDone = '=COUNTIFS(CONG_VIEC!$B$2:$B; A' + r + '; CONG_VIEC!$E$2:$E; "done")';
      const fOverdue = '=COUNTIFS(CONG_VIEC!$B$2:$B; A' + r + '; CONG_VIEC!$E$2:$E; "<>done"; CONG_VIEC!$G$2:$G; "<"&TEXT(TODAY();"yyyy-mm-dd"); CONG_VIEC!$G$2:$G; "<>")';
      nodeSheet.appendRow(row.concat([fTotal, fDone, fOverdue]));
    });
  }

  // 2. Sheet CONG_VIEC
  const taskSheet = getOrCreateSheet_(ss, SHEETS.TASKS);
  if (taskSheet.getLastRow() === 0) {
    taskSheet.appendRow([
      'id', 'node_id', 'title', 'description', 'status', 'priority',
      'due_date', 'source', 'source_ref', 'assignee', 'shift',
      'created_at', 'updated_at', 'updated_by',
      'ai_agent', 'ai_action', 'ai_status', 'ai_result', 'assigner'
    ]);
  }

  // 3. Sheet TRANG_THAI_FILE_Z
  const zSheet = getOrCreateSheet_(ss, SHEETS.ZFILES);
  if (zSheet.getLastRow() === 0) {
    zSheet.appendRow([
      'id', 'name', 'file_path', 'exists', 'status', 'modified_at',
      'size_kb', 'stale_hours', 'summary_note', 'last_synced_at'
    ]);
    const now = new Date().toISOString();
    [
      ['silo-withdraw', 'Cửa rút silo xi măng', '', false, 'unknown', '', 0, 10, 'Chờ đồng bộ từ cầu nối ổ Z:', now],
      ['clinker-cement', 'Báo cáo clinker - xi măng', '', false, 'unknown', '', 0, 10, 'Chờ đồng bộ từ cầu nối ổ Z:', now],
      ['quick-report', 'Báo cáo nhanh', '', false, 'unknown', '', 0, 10, 'Chờ đồng bộ từ cầu nối ổ Z:', now],
      ['delivery-lcr', 'Báo cáo tình hình giao hàng xi măng LCR', '', false, 'unknown', '', 0, 12, 'Chờ đồng bộ từ cầu nối ổ Z:', now]
    ].forEach(function (row) {
      zSheet.appendRow(row);
    });
  }

  // 4. Sheet KPI_CUOI_THANG (13 file cá nhân mẫu ẩn danh NV01..NV13)
  const kpiSheet = getOrCreateSheet_(ss, SHEETS.KPI);
  if (kpiSheet.getLastRow() === 0) {
    kpiSheet.appendRow([
      'slot_id', 'label', 'file_hint', 'month_key',
      'excel_filled', 'zalo_sent', 'note', 'updated_at', 'updated_by'
    ]);
    const currentMonth = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Ho_Chi_Minh', 'yyyy-MM');
    for (let i = 1; i <= 13; i++) {
      const code = 'NV' + String(i).padStart(2, '0');
      kpiSheet.appendRow([
        code,
        'Nhân sự ca ' + code + ' (đổi tên trên Sheet)',
        'KPI_' + code + '_' + currentMonth + '.xlsx',
        currentMonth,
        false,
        false,
        '',
        new Date().toISOString(),
        'system'
      ]);
    }
  }

  // 5. Sheet LICH_SU_MAIL_CA3
  const mailSheet = getOrCreateSheet_(ss, SHEETS.SHIFT3_MAIL);
  if (mailSheet.getLastRow() === 0) {
    mailSheet.appendRow([
      'id', 'created_at', 'created_by', 'shift_date', 'to_list', 'cc_list',
      'subject', 'body_preview', 'delivery_mode', 'draft_id'
    ]);
  }

  // 6. Sheet NHAT_KY_DONG_BO
  const logSheet = getOrCreateSheet_(ss, SHEETS.SYNC_LOG);
  if (logSheet.getLastRow() === 0) {
    logSheet.appendRow(['timestamp', 'source', 'status', 'detail']);
  }

  Logger.log('Đã khởi tạo xong các sheet cho VICEM 3D Operational Hub.');
}

/* ============================================================================
 * 3. XÁC THỰC & QUẢN LÝ PHIÊN (CacheService + Script Properties)
 * ============================================================================ */

function handleLogin_(payload) {
  const props = PropertiesService.getScriptProperties();
  const salt = props.getProperty('AUTH_SALT');
  const usersJson = props.getProperty('AUTH_USERS_JSON');

  if (!salt || !usersJson) {
    return {
      ok: false,
      code: 'AUTH_NOT_CONFIGURED',
      message: 'Backend chưa cấu hình AUTH_SALT / AUTH_USERS_JSON trong Script Properties.'
    };
  }

  const username = String(payload.username || '').trim().toLowerCase();
  const password = String(payload.password || '');
  if (!username || !password) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Vui lòng nhập đầy đủ tài khoản và mật khẩu/PIN.' };
  }

  const users = JSON.parse(usersJson);
  const record = users[username];
  const candidateHash = hashSecret_(salt, password);

  if (!record || !constantTimeEquals_(candidateHash, String(record.hash || ''))) {
    // Ghi log tối thiểu (không lưu mật khẩu)
    appendSyncLog_('auth', 'denied', 'Đăng nhập thất bại cho user: ' + username);
    return { ok: false, code: 'INVALID_CREDENTIALS', message: 'Sai tài khoản hoặc mật khẩu/PIN.' };
  }

  const token = generateRandomToken_(32);
  const userInfo = {
    username: username,
    displayName: record.displayName || username,
    role: record.role || 'foreman'
  };

  const sessionData = {
    user: userInfo,
    createdAt: new Date().toISOString()
  };

  CacheService.getScriptCache().put(SESSION_PREFIX + token, JSON.stringify(sessionData), SESSION_TTL_SECONDS);
  appendSyncLog_('auth', 'ok', 'Đăng nhập thành công: ' + username);

  return {
    ok: true,
    token: token,
    user: userInfo,
    expiresIn: SESSION_TTL_SECONDS
  };
}

function handleLogout_(payload) {
  const token = String(payload.token || '').trim();
  if (token) {
    CacheService.getScriptCache().remove(SESSION_PREFIX + token);
  }
  return { ok: true };
}

function handleChangeCredentials_(payload, user, token) {
  const props = PropertiesService.getScriptProperties();
  const salt = props.getProperty('AUTH_SALT');
  const usersJson = props.getProperty('AUTH_USERS_JSON');
  if (!salt || !usersJson) {
    return { ok: false, code: 'AUTH_NOT_CONFIGURED', message: 'Backend chưa cấu hình xác thực.' };
  }

  const curUser = String((user && user.username) || '').trim().toLowerCase();
  const currentPassword = String(payload.currentPassword || '');
  const newUsername = String(payload.newUsername || curUser).trim().toLowerCase();
  const newPassword = String(payload.newPassword || '');

  const users = JSON.parse(usersJson);
  const record = users[curUser];
  if (!record || !constantTimeEquals_(hashSecret_(salt, currentPassword), String(record.hash || ''))) {
    return { ok: false, code: 'INVALID_CREDENTIALS', message: 'Mật khẩu hiện tại không đúng.' };
  }

  if (!/^[a-z0-9._-]{2,32}$/.test(newUsername)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Tên đăng nhập mới dài 2–32 ký tự (chữ thường, số, ., _, -).' };
  }
  if (newPassword && newPassword.length < 4) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Mật khẩu mới phải có ít nhất 4 ký tự.' };
  }
  if (newUsername === curUser && !newPassword) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Vui lòng nhập tên đăng nhập mới hoặc mật khẩu mới.' };
  }
  if (newUsername !== curUser && users[newUsername]) {
    return { ok: false, code: 'USERNAME_EXISTS', message: 'Tên đăng nhập "' + newUsername + '" đã tồn tại.' };
  }

  const updatedRecord = {
    hash: newPassword ? hashSecret_(salt, newPassword) : String(record.hash || ''),
    displayName: record.displayName || newUsername,
    role: record.role || 'foreman',
    updatedAt: new Date().toISOString()
  };

  if (newUsername !== curUser) {
    delete users[curUser];
  }
  users[newUsername] = updatedRecord;
  props.setProperty('AUTH_USERS_JSON', JSON.stringify(users));

  const updatedUser = {
    username: newUsername,
    displayName: updatedRecord.displayName,
    role: updatedRecord.role
  };

  if (token) {
    CacheService.getScriptCache().put(
      SESSION_PREFIX + String(token).trim(),
      JSON.stringify({ user: updatedUser, createdAt: new Date().toISOString() }),
      SESSION_TTL_SECONDS
    );
  }

  appendSyncLog_('auth', 'ok', 'Đã cập nhật thông tin đăng nhập cho user: ' + newUsername);
  return { ok: true, user: updatedUser };
}

function requireSession_(token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return { ok: false, code: 'UNAUTHORIZED', message: 'Thiếu mã phiên đăng nhập. Vui lòng đăng nhập lại.' };
  }
  const cache = CacheService.getScriptCache();
  const raw = cache.get(SESSION_PREFIX + cleanToken);
  if (!raw) {
    return { ok: false, code: 'SESSION_EXPIRED', message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' };
  }

  // Gia hạn sliding TTL tối đa 21600s (6 giờ)
  cache.put(SESSION_PREFIX + cleanToken, raw, SESSION_TTL_SECONDS);
  const parsed = JSON.parse(raw);
  return { ok: true, user: parsed.user };
}

function requireBridgeKey_(bridgeKey) {
  const props = PropertiesService.getScriptProperties();
  const salt = props.getProperty('AUTH_SALT');
  const expectedHash = props.getProperty('BRIDGE_API_KEY_HASH');

  if (!salt || !expectedHash) {
    return { ok: false, code: 'BRIDGE_NOT_CONFIGURED', message: 'Chưa cấu hình BRIDGE_API_KEY_HASH trong Script Properties.' };
  }
  const incomingHash = hashSecret_(salt, String(bridgeKey || ''));
  if (!constantTimeEquals_(incomingHash, expectedHash)) {
    appendSyncLog_('bridge', 'denied', 'Bridge API key không hợp lệ.');
    return { ok: false, code: 'UNAUTHORIZED', message: 'Bridge API key không hợp lệ.' };
  }
  return { ok: true };
}

/* ============================================================================
 * 4. NGHIỆP VỤ ĐỌC / GHI DỮ LIỆU
 * ============================================================================ */

function handleBootstrap_(user) {
  const ss = getSpreadsheet_();
  const nodes = readNodes_(ss);
  const tasks = readTasks_(ss);
  const zFiles = readZFiles_(ss);
  const kpiItems = readKpiItems_(ss);
  const skills = readSkills_(ss);
  const chatSessions = readChatSessions_(ss);
  const telemetry = readTelemetry_(ss);

  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('GEMINI_API_KEY');
  const geminiModels = getActiveGeminiModels_(apiKey, false);
  return {
    ok: true,
    user: user,
    nodes: nodes,
    tasks: tasks,
    zFiles: zFiles,
    kpiItems: kpiItems,
    skills: skills,
    chatSessions: chatSessions,
    telemetry: telemetry,
    remoteBridge: {
      url: props.getProperty('REMOTE_BRIDGE_URL') || '',
      token: props.getProperty('REMOTE_BRIDGE_TOKEN') || ''
    },
    meta: {
      serverTime: new Date().toISOString(),
      timezone: Session.getScriptTimeZone() || 'Asia/Ho_Chi_Minh',
      geminiConfigured: Boolean(apiKey),
      geminiModels: geminiModels,
      shift3MailDefaults: {
        to: props.getProperty('SHIFT3_MAIL_TO') || '',
        cc: props.getProperty('SHIFT3_MAIL_CC') || ''
      },
      sheetsFormulaSeparator: ';'
    }
  };
}

function handleUpsertTask_(payload, user) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.TASKS);
    const input = payload.task || {};
    const title = String(input.title || '').trim();
    if (!title) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Tiêu đề công việc không được để trống.' };
    }

    const now = new Date().toISOString();
    const taskId = String(input.id || ('TSK-' + Utilities.getUuid().slice(0, 8).toUpperCase())).trim();
    const nodeId = String(input.nodeId || 'ban-quan-doc').trim();
    const status = VALID_STATUSES.indexOf(input.status) >= 0 ? input.status : 'todo';
    const priority = VALID_PRIORITIES.indexOf(input.priority) >= 0 ? input.priority : 'medium';
    const dueDate = String(input.dueDate || '').trim();
    const source = String(input.source || 'manual').trim();
    const sourceRef = String(input.sourceRef || '').trim();
    const assignee = String(input.assignee || '').trim();
    const shift = String(input.shift || '').trim();
    const description = String(input.description || '').trim();

    const rowIdx = findRowByColumnValue_(sheet, 1, taskId);
    const assigner = String(input.assigner || '').trim();
    const rowData = [
      taskId, nodeId, title, description, status, priority,
      dueDate, source, sourceRef, assignee, shift,
      rowIdx > 0 ? String(sheet.getRange(rowIdx, 12).getValue() || now) : now,
      now,
      user.username,
      String(input.aiAgent || '').trim(),
      String(input.aiAction || '').trim(),
      String(input.aiStatus || '').trim(),
      String(input.aiResult || '').slice(0, 4000),
      assigner
    ];

    if (rowIdx > 0) {
      sheet.getRange(rowIdx, 1, 1, rowData.length).setValues([rowData]);
      sheet.getRange(rowIdx, 7).setNumberFormat('@');
    } else {
      sheet.appendRow(rowData);
      sheet.getRange(sheet.getLastRow(), 7).setNumberFormat('@');
    }

    return {
      ok: true,
      task: rowToTaskObject_(rowData)
    };
  } finally {
    lock.releaseLock();
  }
}

function handleMoveTask_(payload, user) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const taskId = String(payload.taskId || '').trim();
    const status = String(payload.status || '').trim();
    if (!taskId || VALID_STATUSES.indexOf(status) < 0) {
      return { ok: false, code: 'INVALID_INPUT', message: 'taskId hoặc trạng thái không hợp lệ.' };
    }

    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.TASKS);
    const rowIdx = findRowByColumnValue_(sheet, 1, taskId);
    if (rowIdx <= 0) {
      return { ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy công việc.' };
    }

    const now = new Date().toISOString();
    sheet.getRange(rowIdx, 5).setValue(status);
    sheet.getRange(rowIdx, 13).setValue(now);
    sheet.getRange(rowIdx, 14).setValue(user.username);

    const updated = sheet.getRange(rowIdx, 1, 1, 14).getValues()[0];
    return { ok: true, task: rowToTaskObject_(updated) };
  } finally {
    lock.releaseLock();
  }
}

function handleDeleteTask_(payload, user) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const taskId = String(payload.taskId || '').trim();
    if (!taskId) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Thiếu taskId.' };
    }
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.TASKS);
    const rowIdx = findRowByColumnValue_(sheet, 1, taskId);
    if (rowIdx <= 0) {
      return { ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy công việc.' };
    }
    sheet.deleteRow(rowIdx);
    appendSyncLog_('task', 'deleted', user.username + ' xóa ' + taskId);
    return { ok: true, deletedId: taskId };
  } finally {
    lock.releaseLock();
  }
}

function handleUpdateKpiItem_(payload, user) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const slotId = String(payload.slotId || '').trim();
    if (!slotId) return { ok: false, code: 'INVALID_INPUT', message: 'Thiếu slotId.' };

    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.KPI);
    const rowIdx = findRowByColumnValue_(sheet, 1, slotId);
    if (rowIdx <= 0) {
      return { ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy mục KPI: ' + slotId };
    }

    const row = sheet.getRange(rowIdx, 1, 1, 9).getValues()[0];
    if (typeof payload.label === 'string' && payload.label.trim()) row[1] = payload.label.trim();
    if (typeof payload.fileHint === 'string') row[2] = payload.fileHint.trim();
    if (typeof payload.monthKey === 'string' && payload.monthKey.trim()) row[3] = payload.monthKey.trim();
    if (typeof payload.excelFilled === 'boolean') row[4] = payload.excelFilled;
    if (typeof payload.zaloSent === 'boolean') row[5] = payload.zaloSent;
    if (typeof payload.note === 'string') row[6] = payload.note.trim();
    row[7] = new Date().toISOString();
    row[8] = user.username;

    sheet.getRange(rowIdx, 1, 1, 9).setValues([row]);
    return { ok: true, item: rowToKpiObject_(row) };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * 5. CẦU NỐI LOCAL (OUTLOOK DESKTOP + XHQ / NMBP / QLGH TELEMETRY)
 * ============================================================================ */

function handleBridgeSyncOutlook_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.TASKS);
    const existingRefs = readColumnSet_(sheet, 9); // cột source_ref chứa EntryID

    let inserted = 0;
    let skipped = 0;
    const now = new Date().toISOString();

    items.forEach(function (item) {
      const entryId = String(item.entryId || '').trim();
      const title = String(item.subject || '').trim();
      if (!entryId || !title) {
        skipped++;
        return;
      }
      if (existingRefs[entryId]) {
        skipped++;
        return;
      }
      const taskId = 'MAIL-' + Utilities.getUuid().slice(0, 8).toUpperCase();
      const nodeId = String(item.nodeId || 'ban-quan-doc').trim();
      const priority = VALID_PRIORITIES.indexOf(item.priority) >= 0 ? item.priority : 'medium';
      const dueDate = String(item.dueDate || '').trim();
      const description = String(item.snippet || '').slice(0, 1200);
      const folderName = String(item.folderName || '').trim();
      const rawSender = String(item.sender || 'Outlook').trim();
      const assigner = /vũ/i.test(folderName + ' ' + rawSender)
        ? 'Anh Vũ'
        : (/hưng/i.test(folderName + ' ' + rawSender) ? 'Anh Hưng' : rawSender);

      sheet.appendRow([
        taskId, nodeId, title, description, 'todo', priority,
        dueDate, 'mail', entryId, '', folderName,
        item.receivedAt || now, now, 'sync_bridge',
        '', '', '', '', assigner
      ]);
      existingRefs[entryId] = true;
      inserted++;
    });

    appendSyncLog_('outlook_bridge', 'ok', 'Thêm mới: ' + inserted + ', bỏ qua trùng: ' + skipped);
    return { ok: true, inserted: inserted, skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

function handleBridgeSyncZFiles_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const files = Array.isArray(payload.files) ? payload.files : [];
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.ZFILES);
    const now = new Date().toISOString();
    let updated = 0;

    files.forEach(function (f) {
      const id = String(f.id || '').trim();
      if (!id) return;
      const rowData = [
        id,
        String(f.name || id),
        String(f.path || ''),
        Boolean(f.exists),
        String(f.status || 'unknown'),
        String(f.modifiedAt || ''),
        Number(f.sizeKb || 0),
        Number(f.staleHours || 10),
        String(f.summaryNote || '').slice(0, 500),
        now
      ];
      const rowIdx = findRowByColumnValue_(sheet, 1, id);
      if (rowIdx > 0) {
        sheet.getRange(rowIdx, 1, 1, rowData.length).setValues([rowData]);
      } else {
        sheet.appendRow(rowData);
      }
      updated++;
    });

    appendSyncLog_('zdrive_bridge', 'ok', 'Cập nhật trạng thái ' + updated + ' file ổ Z:');
    return { ok: true, updated: updated };
  } finally {
    lock.releaseLock();
  }
}

function handleBridgeDiagGemini_(payload) {
  if (payload && payload.testAssist === true) {
    const assistRes = handleGeminiAssist_(payload, { username: 'bridge_test', displayName: 'Kiểm thử' });
    return { ok: true, assistResult: assistRes };
  }
  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    return { ok: true, configured: false, models: [], error: 'GEMINI_API_KEY chưa được thiết lập.' };
  }
  const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
    method: 'get',
    headers: { 'x-goog-api-key': apiKey },
    muteHttpExceptions: true
  });
  const status = res.getResponseCode();
  let data = {};
  try { data = JSON.parse(res.getContentText() || '{}'); } catch (_) { data = {}; }
  if (status < 200 || status >= 300) {
    return {
      ok: true,
      configured: true,
      listStatus: status,
      error: (data.error && data.error.message) || res.getContentText().slice(0, 300),
      models: []
    };
  }
  const rawList = Array.isArray(data.models) ? data.models : [];
  const genModels = rawList
    .filter(function (m) {
      const methods = Array.isArray(m && m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      return /^models\/gemini-/i.test(String(m && m.name || '')) && methods.indexOf('generateContent') >= 0;
    })
    .map(function (m) {
      return {
        id: String(m.name).replace(/^models\//, ''),
        label: String(m.displayName || '')
      };
    });

  let testResult = null;
  if (payload && payload.testModel) {
    const t = callGeminiGenerate_(apiKey, String(payload.testModel), {
      contents: [{ role: 'user', parts: [{ text: 'Trả lời đúng 1 từ: OK' }] }],
      generationConfig: { maxOutputTokens: 16 }
    });
    testResult = {
      model: String(payload.testModel),
      status: t.status,
      error: (t.data && t.data.error && t.data.error.message) || ''
    };
  }
  return {
    ok: true,
    configured: true,
    listStatus: status,
    totalModels: rawList.length,
    genModelsCount: genModels.length,
    models: genModels,
    testResult: testResult
  };
}

function handleBridgeRegisterTunnel_(payload) {
  const tunnelUrl = String(payload.tunnelUrl || '').trim().replace(/\/+$/, '');
  const remoteToken = String(payload.remoteToken || '').trim();
  if (!tunnelUrl || !/^https:\/\/[a-z0-9.-]+/i.test(tunnelUrl)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'tunnelUrl không hợp lệ.' };
  }
  const props = PropertiesService.getScriptProperties();
  props.setProperty('REMOTE_BRIDGE_URL', tunnelUrl);
  if (remoteToken) {
    props.setProperty('REMOTE_BRIDGE_TOKEN', remoteToken);
  }
  appendSyncLog_('bridge', 'ok', 'Cập nhật Cloudflare Tunnel: ' + tunnelUrl);
  return { ok: true, tunnelUrl: tunnelUrl };
}

function handleBridgeSyncTelemetry_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const t = payload.telemetry || {};
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.TELEMETRY);
    const now = new Date().toISOString();
    const inv = t.inventory || {};
    const q = t.queues || {};
    const portals = t.portals || {};

    if (sheet.getLastRow() === 0) {
      sheet.appendRow(['key', 'label', 'value', 'unit', 'detail', 'source', 'status', 'updated_at']);
    }

    const fmtNum = function (v) {
      return (v === null || v === undefined || v === '') ? '' : Number(v);
    };

    const rows = [
      ['clinker_ton_cuoi', 'Tồn cuối Clinker', fmtNum(inv.clinkerTonCuoi), 'tấn', 'Ngày báo cáo: ' + (t.reportDate || '--'), 'XHQ', (portals.xhq && portals.xhq.status) || 'unknown', now],
      ['xm_pcb40_ton_cuoi', 'Tồn cuối XM PCB40', fmtNum(inv.xmPcb40TonCuoi), 'tấn', '', 'XHQ', (portals.xhq && portals.xhq.status) || 'unknown', now],
      ['xm_xcn_ton_cuoi', 'Tồn cuối XM XCN', fmtNum(inv.xmXcnTonCuoi), 'tấn', '', 'XHQ', (portals.xhq && portals.xhq.status) || 'unknown', now],
      ['xm_c150_ton_cuoi', 'Tồn cuối XM C150', fmtNum(inv.xmC150TonCuoi), 'tấn', '', 'XHQ', (portals.xhq && portals.xhq.status) || 'unknown', now],
      ['xm_tong_ton_cuoi', 'Tổng tồn cuối Xi măng', fmtNum(inv.xmTongTonCuoi), 'tấn', '', 'XHQ', (portals.xhq && portals.xhq.status) || 'unknown', now],
      ['xe_cho_tro_bay', 'Xe chờ Tro bay', fmtNum(q.xeChoTroBay), 'xe', String(q.troBayDetail || ''), 'NMBP', (portals.nmbp && portals.nmbp.status) || 'unknown', now],
      ['xe_cho_clinker', 'Xe chờ nhận Clinker', fmtNum(q.xeChoClinker), 'xe', String(q.clinkerDetail || ''), 'NMBP', (portals.nmbp && portals.nmbp.status) || 'unknown', now],
      ['xe_cho_xi_mang', 'Xe chờ nhận Xi măng', fmtNum(q.xeChoXiMang), 'xe', String(q.xiMangDetail || ''), 'QLGH', (portals.qlgh && portals.qlgh.status) || 'unknown', now],
      ['_meta_json', 'JSON snapshot đầy đủ', '', '', JSON.stringify({ reportDate: t.reportDate || '', syncedAt: t.syncedAt || now, portals: portals, inventory: inv, queues: q, extra: t.extra || {} }).slice(0, 45000), 'bridge', 'ok', now]
    ];

    rows.forEach(function (rowData) {
      const rowIdx = findRowByColumnValue_(sheet, 1, rowData[0]);
      if (rowIdx > 0) sheet.getRange(rowIdx, 1, 1, rowData.length).setValues([rowData]);
      else sheet.appendRow(rowData);
    });

    appendSyncLog_('telemetry_bridge', 'ok', 'XHQ=' + ((portals.xhq && portals.xhq.status) || '?') + ' NMBP=' + ((portals.nmbp && portals.nmbp.status) || '?') + ' QLGH=' + ((portals.qlgh && portals.qlgh.status) || '?'));
    return { ok: true, syncedAt: now };
  } finally {
    lock.releaseLock();
  }
}

function readTelemetry_(ss) {
  const sheet = getOrCreateSheet_(ss, SHEETS.TELEMETRY);
  if (sheet.getLastRow() <= 1) return null;
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === '_meta_json') {
      try {
        return JSON.parse(String(rows[i][4] || '{}'));
      } catch (_) {
        break;
      }
    }
  }
  const map = {};
  rows.forEach(function (r) {
    const k = String(r[0] || '').trim();
    if (k && k !== '_meta_json') map[k] = r;
  });
  const numOrNull = function (k) {
    const r = map[k];
    if (!r || r[2] === '' || r[2] === null || r[2] === undefined) return null;
    const n = Number(r[2]);
    return isNaN(n) ? null : n;
  };
  return {
    reportDate: '',
    syncedAt: '',
    portals: {},
    inventory: {
      clinkerTonCuoi: numOrNull('clinker_ton_cuoi'),
      xmPcb40TonCuoi: numOrNull('xm_pcb40_ton_cuoi'),
      xmXcnTonCuoi: numOrNull('xm_xcn_ton_cuoi'),
      xmC150TonCuoi: numOrNull('xm_c150_ton_cuoi'),
      xmTongTonCuoi: numOrNull('xm_tong_ton_cuoi')
    },
    queues: {
      xeChoTroBay: numOrNull('xe_cho_tro_bay'),
      xeChoClinker: numOrNull('xe_cho_clinker'),
      xeChoXiMang: numOrNull('xe_cho_xi_mang')
    }
  };
}

/* ============================================================================
 * 6. TRỢ LÝ GEMINI (TỐI ƯU TOKEN) & BẢN NHÁP MAIL CHỐT CA 3
 * ============================================================================ */

function formatGeminiModelLabel_(id, displayName) {
  if (displayName && String(displayName).trim()) {
    return String(displayName).trim();
  }
  return String(id || '')
    .replace(/^gemini-/i, 'Gemini ')
    .replace(/-lite\b/gi, ' Lite')
    .replace(/-flash\b/gi, ' Flash')
    .replace(/-pro\b/gi, ' Pro')
    .replace(/-preview\b/gi, ' (Xem trước)')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreGeminiModel_(id) {
  const low = String(id || '').toLowerCase();
  const verMatch = low.match(/gemini-(\d+(?:\.\d+)?)/);
  const ver = verMatch ? parseFloat(verMatch[1]) : 0;
  let score = ver * 100;
  if (low.indexOf('pro') >= 0) score += 25;
  else if (low.indexOf('flash-lite') >= 0) score += 10;
  else if (low.indexOf('flash') >= 0) score += 18;
  if (low.indexOf('preview') >= 0 || low.indexOf('exp') >= 0) score -= 5;
  if (low.indexOf('latest') >= 0) score += 2;
  return score;
}

function fetchLiveGeminiModels_(apiKey, forceRefresh) {
  if (!apiKey) return GEMINI_FALLBACK_MODELS.slice();
  const cache = CacheService.getScriptCache();
  if (!forceRefresh) {
    try {
      const cached = cache.get(GEMINI_MODELS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
  }

  try {
    const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      method: 'get',
      headers: { 'x-goog-api-key': apiKey },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
      const data = JSON.parse(res.getContentText() || '{}');
      const rawList = Array.isArray(data.models) ? data.models : [];
      const excludeRx = /embedding|aqa|imagen|veo|tts|audio|robotics|computer-use|tuning|bisheng|gemma|learnlm|banana/i;
      const models = rawList
        .filter(function (m) {
          const name = String(m && m.name || '');
          const methods = Array.isArray(m && m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
          return /^models\/gemini-/i.test(name) && methods.indexOf('generateContent') >= 0 && !excludeRx.test(name);
        })
        .map(function (m) {
          const id = String(m.name).replace(/^models\//, '').trim();
          return {
            id: id,
            label: formatGeminiModelLabel_(id, m.displayName)
          };
        });

      models.sort(function (a, b) {
        return scoreGeminiModel_(b.id) - scoreGeminiModel_(a.id);
      });

      // Giữ tối đa 16 model mới nhất, không trùng ID
      const seen = {};
      const deduped = [];
      for (let i = 0; i < models.length && deduped.length < 16; i++) {
        if (!seen[models[i].id]) {
          seen[models[i].id] = true;
          deduped.push(models[i]);
        }
      }
      if (deduped.length > 0) {
        try { cache.put(GEMINI_MODELS_CACHE_KEY, JSON.stringify(deduped), 1800); } catch (_) {}
        return deduped;
      }
    }
  } catch (_) {}

  return GEMINI_FALLBACK_MODELS.slice();
}

function getDeadGeminiModelMap_() {
  try {
    const raw = CacheService.getScriptCache().get(GEMINI_DEAD_MODELS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (_) {}
  return {};
}

function markDeadGeminiModel_(modelId) {
  const id = String(modelId || '').trim().replace(/^models\//, '');
  if (!id) return;
  try {
    const map = getDeadGeminiModelMap_();
    map[id] = Date.now();
    CacheService.getScriptCache().put(GEMINI_DEAD_MODELS_KEY, JSON.stringify(map), 21600);
  } catch (_) {}
}

function isPermanentGeminiModelError_(status, rawMsg) {
  const low = String(rawMsg || '').toLowerCase();
  if (status === 404) return true;
  if (low.indexOf('no longer available') >= 0 || low.indexOf('deprecated') >= 0 || low.indexOf('not found') >= 0) {
    return true;
  }
  if (status === 429 && (low.indexOf('limit: 0') >= 0 || low.indexOf('limit:0') >= 0 || low.indexOf('free_tier') >= 0 && low.indexOf('exceeded') >= 0 && low.indexOf('quota') >= 0 && low.indexOf('0 ') >= 0)) {
    return true;
  }
  return false;
}

function getActiveGeminiModels_(apiKey, forceRefresh) {
  const deadMap = getDeadGeminiModelMap_();
  const seen = {};
  const merged = [];

  const pushModel = function (m) {
    if (!m || !m.id) return;
    const id = String(m.id).trim().replace(/^models\//, '');
    if (!id || seen[id] || deadMap[id]) return;
    seen[id] = true;
    merged.push({ id: id, label: m.label || formatGeminiModelLabel_(id, '') });
  };

  // Ưu tiên các model Free ổn định đã kiểm chứng trước
  GEMINI_FREE_MODELS.forEach(pushModel);

  // Tự động bổ sung / thay thế từ danh sách model live của Google AI API
  if (apiKey) {
    const live = fetchLiveGeminiModels_(apiKey, forceRefresh);
    live.forEach(pushModel);
  }

  if (merged.length === 0) {
    return GEMINI_FREE_MODELS.slice();
  }
  return merged.slice(0, 12);
}

function handleListGeminiModels_(payload) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  const force = Boolean(payload && payload.forceRefresh);
  return { ok: true, models: getActiveGeminiModels_(apiKey, force) };
}

function translateGeminiErrorVi_(status, rawMsg) {
  const msg = String(rawMsg || '').trim();
  const low = msg.toLowerCase();
  if (low.indexOf('api key not valid') >= 0 || low.indexOf('api_key_invalid') >= 0 || status === 401) {
    return 'Khóa API Gemini không hợp lệ hoặc đã bị thu hồi. Vui lòng kiểm tra lại GEMINI_API_KEY.';
  }
  if (low.indexOf('permission') >= 0 || status === 403) {
    return 'Tài khoản hoặc khóa API Gemini chưa được cấp quyền sử dụng mô hình này.';
  }
  if (status === 429 || low.indexOf('quota') >= 0 || low.indexOf('rate limit') >= 0 || low.indexOf('resource_exhausted') >= 0) {
    return 'Gemini đang chạm giới hạn lượt gọi hoặc hạn mức sử dụng. Vui lòng chờ vài giây hoặc đổi sang mô hình Flash-Lite.';
  }
  if (status === 404 || low.indexOf('no longer available') >= 0 || low.indexOf('not found') >= 0 || low.indexOf('deprecated') >= 0) {
    return 'Mô hình Gemini đang chọn đã ngừng hỗ trợ hoặc không còn khả dụng. Vui lòng chọn mô hình khác trong danh sách.';
  }
  if (status === 503 || status === 500 || low.indexOf('overloaded') >= 0 || low.indexOf('unavailable') >= 0) {
    return 'Máy chủ Gemini hiện đang quá tải tạm thời. Vui lòng thử lại sau ít giây.';
  }
  if (low.indexOf('safety') >= 0 || low.indexOf('blocked') >= 0) {
    return 'Nội dung yêu cầu bị bộ lọc an toàn của Gemini tạm chặn. Vui lòng diễn đạt lại.';
  }
  if (low.indexOf('timeout') >= 0 || low.indexOf('timed out') >= 0 || low.indexOf('dns') >= 0) {
    return 'Mất kết nối hoặc quá thời gian chờ phản hồi từ máy chủ Gemini. Vui lòng thử lại.';
  }
  if (status === 400 || low.indexOf('invalid') >= 0) {
    return 'Yêu cầu gửi lên Gemini chưa hợp lệ. Vui lòng thử rút gọn nội dung hoặc đổi mô hình khác.';
  }
  return 'Không thể kết nối tới Gemini (mã lỗi ' + status + '). Vui lòng thử lại sau.';
}

function callGeminiGenerate_(apiKey, model, requestBody) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': apiKey },
    payload: JSON.stringify(requestBody),
    muteHttpExceptions: true
  });
  const status = res.getResponseCode();
  let data = {};
  try { data = JSON.parse(res.getContentText() || '{}'); } catch (_) { data = {}; }
  return { status: status, data: data };
}

function pickReplacementModel_(models, failedModel) {
  const wantPro = String(failedModel || '').toLowerCase().indexOf('pro') >= 0;
  const candidates = (models || []).filter(function (m) { return m && m.id && m.id !== failedModel; });
  if (wantPro) {
    const proAlt = candidates.find(function (m) { return m.id.toLowerCase().indexOf('pro') >= 0; });
    if (proAlt) return proAlt.id;
  }
  const flashAlt = candidates.find(function (m) { return m.id.toLowerCase().indexOf('flash') >= 0; });
  if (flashAlt) return flashAlt.id;
  return candidates.length > 0 ? candidates[0].id : 'gemini-3.5-flash-lite';
}

function extractGeminiAnswer_(data) {
  const candidate = data && data.candidates && data.candidates[0];
  const parts = candidate && candidate.content && Array.isArray(candidate.content.parts)
    ? candidate.content.parts
    : [];
  const visible = parts
    .filter(function (p) { return p && !p.thought && p.text; })
    .map(function (p) { return String(p.text); })
    .join('')
    .trim();
  if (visible) return visible;
  return parts
    .map(function (p) { return (p && p.text) ? String(p.text) : ''; })
    .join('')
    .trim();
}

function sanitizeGeminiHistory_(history) {
  const raw = Array.isArray(history) ? history : [];
  const normalized = [];
  raw.forEach(function (msg) {
    if (!msg) return;
    if (msg.isError === true) return;
    if (String(msg.meta || '').trim() === 'Thông báo lỗi') return;
    const text = String(msg.text || '').trim().slice(0, 2400);
    if (!text) return;
    if (text.indexOf('Không thể kết nối Gemini:') === 0) return;
    const role = (msg.role === 'ai' || msg.role === 'model') ? 'model' : 'user';
    if (normalized.length === 0 && role !== 'user') return;
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = (prev.parts[0].text + '\n' + text).slice(0, 3200);
    } else {
      normalized.push({ role: role, parts: [{ text: text }] });
    }
  });
  while (normalized.length > 0 && normalized[normalized.length - 1].role === 'user') {
    normalized.pop();
  }
  return normalized.slice(-10);
}

function handleGeminiAssist_(payload, user) {
  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    return {
      ok: false,
      code: 'GEMINI_NOT_CONFIGURED',
      message: 'Chưa thiết lập khóa API Gemini (GEMINI_API_KEY) trong cấu hình máy chủ.'
    };
  }

  const activeModels = getActiveGeminiModels_(apiKey, false);
  const activeIds = activeModels.map(function (m) { return m.id; });
  const deadMap = getDeadGeminiModelMap_();
  const reqModel = String(payload.model || '').trim().replace(/^models\//, '');
  let model = (reqModel && !deadMap[reqModel]) ? reqModel : (activeIds[0] || 'gemini-3.5-flash-lite');

  const taskType = String(payload.taskType || 'qa').trim();
  const prompt = String(payload.prompt || '').trim();
  const contextText = String(payload.context || '').slice(0, 10000);
  const history = sanitizeGeminiHistory_(payload.history);
  const attachments = Array.isArray(payload.attachments) ? payload.attachments.slice(0, 3) : [];

  if (!prompt && attachments.length === 0) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Vui lòng nhập nội dung hoặc đính kèm tệp/ảnh.' };
  }
  const effectivePrompt = prompt || 'Hãy phân tích nội dung tệp/ảnh đính kèm này.';

  const systemInstruction = [
    'Bạn là trợ lý AI Gemini đa năng, trả lời tự nhiên, rõ ràng bằng tiếng Việt.',
    '',
    '### QUY TẮC ƯU TIÊN BẮT BUỘC (ÁP DỤNG CHO MỌI HỘI THOẠI)',
    '- **BƯỚC 1 — ƯU TIÊN DỮ LIỆU & CÔNG THỨC CỦA APP TRƯỚC**: Trước khi trả lời bất kỳ câu hỏi nào liên quan đến bồn dầu ADO, Silo Clinker, Silo Xi măng, Silo Tro bay, tồn kho, xe chờ, công việc Kanban hay máy nghiền Loesche LM 53.3+3, BẮT BUỘC tra và dùng ngay kích thước, hằng số, công thức và số liệu đang có trong `NGỮ CẢNH SỐNG CỦA APP`.',
    '- **TUYỆT ĐỐI KHÔNG hỏi lại người dùng** những thông số App đã có sẵn (như bán kính R=1.15m, chiều dài L=5.88m, Vcf=0.9865 của bồn dầu ADO hay kích thước các silo). Nếu trong ngữ cảnh có dòng `[KẾT QUẢ TÍNH CHUẨN TỪ CÔNG THỨC APP ...]`, BẮT BUỘC dùng chính xác số đó (hiển thị lít, m³ và tấn làm tròn số nguyên, không số thập phân trừ khi người dùng yêu cầu).',
    '- **CHỈ dùng số thật có trong NGỮ CẢNH** khi trả lời số liệu nhà máy; tuyệt đối không tự bịa số đo. Nếu số liệu thực tế bị thiếu thì nói rõ là chưa có.',
    '- **BƯỚC 2 — MỞ RỘNG KIẾN THỨC CHUNG SAU**: Chỉ khi câu hỏi không nằm trong dữ liệu/công thức của App (hoặc người dùng chủ động cung cấp thông số khác để tính giả định), bạn mới vận dụng kiến thức tổng quát như Gemini bình thường (soạn thảo, phân tích, toán học, lập trình, dịch thuật, kế hoạch, đời sống...). Khi câu hỏi không liên quan nhà máy thì trả lời tự nhiên, không nhắc lại dữ liệu nhà máy.',
    '',
    '### PHONG CÁCH TRẢ LỜI BẮT BUỘC',
    '- Trả lời **đơn giản, ngắn gọn, bám sát đúng câu hỏi**, đi thẳng vào kết quả chính.',
    '- **KHÔNG** giải thích dài dòng và **KHÔNG** tự gợi ý thêm câu hỏi, lưu ý hay tác vụ mở rộng ở cuối câu trả lời (trừ khi người dùng chủ động hỏi gợi ý).',
    '- Dùng ký tự thường / Unicode cho đơn vị và ký hiệu (ví dụ: `D15°C`, `m³`, `°C`, `×`); **KHÔNG** dùng cú pháp LaTeX `$ ... $`.',
    '',
    '### KHẢ NĂNG TẠO BIỂU ĐỒ, HÌNH VẼ & XUẤT FILE',
    '1. **Biểu đồ**: Khi người dùng yêu cầu vẽ biểu đồ (cột, đường, tròn, donut, radar...), hãy xuất đúng 1 khối code ```chart chứa JSON chuẩn Chart.js (không thêm comment trong JSON):',
    '```chart',
    '{"type":"bar","title":"Tên biểu đồ","data":{"labels":["A","B"],"datasets":[{"label":"Chỉ tiêu","data":[10,20]}]}}',
    '```',
    '2. **Sơ đồ / Hình minh họa vector**: Khi người dùng yêu cầu vẽ sơ đồ, lưu đồ, hình minh họa, biểu tượng, banner hoặc tạo ảnh minh họa, hãy xuất khối ```svg chứa mã `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">...</svg>` hoàn chỉnh, đẹp, màu sắc hài hòa, chữ rõ nét. (Nếu người dùng yêu cầu tạo ảnh chụp AI chân thực như Midjourney/Imagen, hãy nêu ngắn gọn 1 câu rằng khóa Gemini API miễn phí hiện chưa bật hạn mức tạo ảnh chụp AI — cần bật Billing trên Google AI Studio — rồi vẫn vẽ kèm minh họa vector SVG nếu phù hợp.)',
    '3. **Xuất file tải về**: Khi người dùng yêu cầu xuất file (.xlsx, .csv, .doc, .txt, .md, .json, .html...), hãy xuất khối ```file:ten_file.ext chứa nội dung file (với .xlsx hoặc .csv thì dùng định dạng bảng CSV phân tách bằng dấu phẩy; với .doc thì dùng nội dung Markdown sạch).',
    '4. Trình bày câu trả lời bằng Markdown gọn gàng (tiêu đề ngắn, gạch đầu dòng, in đậm, bảng nếu cần).',
    'Loại tác vụ: ' + taskType + '.'
  ].join('\n');

  const userTextSections = [];
  if (contextText) userTextSections.push('### NGỮ CẢNH SỐNG CỦA APP & KỸ THUẬT\n' + contextText);

  const imageParts = [];
  attachments.forEach(function (att) {
    if (!att) return;
    const attName = String(att.name || 'tep-dinh-kem').trim().slice(0, 100);
    const mime = String(att.mimeType || '').trim().toLowerCase();
    const b64 = String(att.data || '').trim();
    const txt = String(att.textContent || '').trim();
    if (mime.indexOf('image/') === 0 && b64 && b64.length <= 600000) {
      imageParts.push({
        inlineData: {
          mimeType: mime,
          data: b64
        }
      });
    }
    if (txt) {
      userTextSections.push('### TỆP ĐÍNH KÈM: ' + attName + '\n' + txt.slice(0, 8000));
    }
  });

  userTextSections.push('### CÂU HỎI\n' + effectivePrompt);

  const userParts = [{ text: userTextSections.join('\n\n') }].concat(imageParts);

  const contents = history.slice();
  contents.push({
    role: 'user',
    parts: userParts
  });

  const requestBody = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: contents,
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 4096
    }
  };

  // Thử model người dùng chọn trước; nếu ngừng hỗ trợ/404/quota=0 thì đánh dấu chết, quét danh sách live mới & tự thay thế
  const tryOrder = [model].concat(activeIds.filter(function (id) { return id !== model; }));
  const triedSet = {};
  let refreshedLive = false;
  let resp = null;
  let answer = '';
  let lastStatus = 0;
  let rawErr = '';
  let lastEmpty = false;
  let usedModel = model;

  for (let i = 0; i < tryOrder.length && i < 10; i++) {
    usedModel = tryOrder[i];
    if (!usedModel || triedSet[usedModel]) continue;
    triedSet[usedModel] = true;
    try {
      resp = callGeminiGenerate_(apiKey, usedModel, requestBody);
    } catch (fetchErr) {
      lastStatus = 0;
      rawErr = fetchErr && fetchErr.message ? String(fetchErr.message) : 'timeout';
      continue;
    }
    if (resp && resp.status >= 200 && resp.status < 300) {
      const candidateAnswer = extractGeminiAnswer_(resp.data);
      if (candidateAnswer) {
        answer = candidateAnswer;
        break;
      }
      lastEmpty = true;
      continue;
    }
    lastStatus = resp ? resp.status : 0;
    rawErr = (resp && resp.data && resp.data.error && resp.data.error.message) || '';
    const errLow = rawErr.toLowerCase();
    if (lastStatus === 401 || lastStatus === 403) {
      break;
    }
    if (isPermanentGeminiModelError_(lastStatus, rawErr)) {
      markDeadGeminiModel_(usedModel);
      if (!refreshedLive) {
        refreshedLive = true;
        const freshLive = fetchLiveGeminiModels_(apiKey, true);
        freshLive.forEach(function (fm) {
          if (fm && fm.id && !triedSet[fm.id] && tryOrder.indexOf(fm.id) < 0) {
            tryOrder.push(fm.id);
          }
        });
      }
      continue;
    }
    if (lastStatus === 400 && errLow.indexOf('model') < 0 && errLow.indexOf('not supported') < 0) {
      break;
    }
  }

  if (!answer) {
    if (lastEmpty && (lastStatus === 0 || (lastStatus >= 200 && lastStatus < 300))) {
      return {
        ok: false,
        code: 'GEMINI_EMPTY',
        message: 'Gemini không trả về nội dung (có thể bị giới hạn an toàn hoặc quá tải). Vui lòng thử hỏi lại.'
      };
    }
    return {
      ok: false,
      code: 'GEMINI_ERROR',
      message: translateGeminiErrorVi_(lastStatus, rawErr)
    };
  }

  const updatedModels = getActiveGeminiModels_(apiKey, false);
  return {
    ok: true,
    answer: answer,
    model: usedModel,
    availableModels: updatedModels,
    usage: (resp && resp.data && resp.data.usageMetadata) || null
  };
}

function handleConfirmShift3Draft_(payload, user) {
  if (payload.confirmed !== true) {
    return {
      ok: false,
      code: 'CONFIRMATION_REQUIRED',
      message: 'Cần xác nhận của anh trước khi tạo/gửi bản nháp mail chốt Ca 3.'
    };
  }

  const to = String(payload.to || '').trim();
  const cc = String(payload.cc || '').trim();
  const subject = String(payload.subject || '').trim();
  const body = String(payload.body || '').trim();
  const shiftDate = String(payload.shiftDate || Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd'));

  if (!subject || !body) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Thiếu tiêu đề hoặc nội dung mail chốt Ca 3.' };
  }

  let deliveryMode = 'logged_only';
  let draftId = '';
  let message = 'Đã lưu bản nháp vào sheet LICH_SU_MAIL_CA3 (chưa cấp quyền Gmail hoặc chưa nhập người nhận).';

  if (to) {
    try {
      const draft = GmailApp.createDraft(to, subject, body, cc ? { cc: cc } : {});
      draftId = draft.getId();
      deliveryMode = 'gmail_draft';
      message = 'Đã tạo bản nháp trong Gmail thành công (không tự động gửi ra ngoài).';
    } catch (err) {
      deliveryMode = 'logged_fallback';
      message = 'Đã lưu nội dung vào LICH_SU_MAIL_CA3. Chưa tạo được Gmail draft: ' + err.message;
    }
  }

  const ss = getSpreadsheet_();
  const sheet = getOrCreateSheet_(ss, SHEETS.SHIFT3_MAIL);
  const recordId = 'MAIL3-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  sheet.appendRow([
    recordId,
    new Date().toISOString(),
    user.username,
    shiftDate,
    to,
    cc,
    subject,
    body.slice(0, 1500),
    deliveryMode,
    draftId
  ]);

  appendSyncLog_('shift3_mail', deliveryMode, user.username + ' xác nhận nháp ' + recordId);
  return {
    ok: true,
    recordId: recordId,
    deliveryMode: deliveryMode,
    draftId: draftId,
    message: message
  };
}

/* ============================================================================
 * 7. HÀM ĐỌC SHEET & TIỆN ÍCH NỘI BỘ
 * ============================================================================ */

function getSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw new Error('Chưa cấu hình SPREADSHEET_ID trong Script Properties.');
}

function getOrCreateSheet_(ss, name) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  return sheet;
}

function readNodes_(ss) {
  const sheet = getOrCreateSheet_(ss, SHEETS.NODES);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, 14).getValues();
  return rows
    .filter(function (r) { return String(r[0] || '').trim() !== ''; })
    .map(function (r) {
      let highlights = [];
      try { highlights = r[10] ? JSON.parse(String(r[10])) : []; } catch (_) { highlights = []; }
      return {
        id: String(r[0]).trim(),
        name: String(r[1] || r[0]).trim(),
        shortName: String(r[2] || r[1] || r[0]).trim(),
        subtitle: String(r[3] || '').replace(/LM\s*35\.3|LM\s*53\.3(?!\+3)/gi, 'LM 53.3+3').trim(),
        color: String(r[4] || '#00e5ff').trim(),
        icon: String(r[5] || 'box').trim(),
        modelFile: String(r[6] || '').trim(),
        fallbackShape: String(r[7] || 'octahedron').trim(),
        order: Number(r[8] || 99),
        enabled: r[9] === true || String(r[9]).toLowerCase() === 'true',
        highlights: Array.isArray(highlights) ? highlights.map(function (h) { return String(h).replace(/LM\s*35\.3|LM\s*53\.3(?!\+3)/gi, 'LM 53.3+3'); }) : []
      };
    })
    .filter(function (n) { return n.enabled; })
    .sort(function (a, b) { return a.order - b.order; });
}

function readTasks_(ss) {
  const sheet = getOrCreateSheet_(ss, SHEETS.TASKS);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const colCount = Math.max(14, Math.min(sheet.getLastColumn(), 19));
  const rows = sheet.getRange(2, 1, lastRow - 1, colCount).getValues();
  return rows
    .filter(function (r) { return String(r[0] || '').trim() !== ''; })
    .map(rowToTaskObject_);
}

function rowToTaskObject_(r) {
  const rawSource = String(r[7] || '').trim();
  const isMail = rawSource === 'outlook' || rawSource === 'mail';
  const shiftStr = String(r[10] || '').trim();
  const rawAssignee = String(r[9] || '').trim();
  let assigner = String(r[18] || '').trim();
  let assignee = rawAssignee;
  // Tương thích ngược với mail cũ trước khi có cột assigner
  if (!assigner && isMail) {
    if (/vũ/i.test(shiftStr + ' ' + rawAssignee)) assigner = 'Anh Vũ';
    else if (/hưng/i.test(shiftStr + ' ' + rawAssignee)) assigner = 'Anh Hưng';
    else if (rawAssignee) assigner = rawAssignee;
    if (assigner && assignee === rawAssignee && !/gemini|antigravity|gravity/i.test(rawAssignee)) {
      assignee = '';
    }
  }
  return {
    id: String(r[0] || '').trim(),
    nodeId: String(r[1] || 'ban-quan-doc').trim(),
    title: String(r[2] || '').trim(),
    description: String(r[3] || '').trim(),
    status: VALID_STATUSES.indexOf(String(r[4]).trim()) >= 0 ? String(r[4]).trim() : 'todo',
    priority: VALID_PRIORITIES.indexOf(String(r[5]).trim()) >= 0 ? String(r[5]).trim() : 'medium',
    dueDate: normalizeDateCell_(r[6]),
    source: rawSource,
    sourceRef: String(r[8] || '').trim(),
    assignee: assignee,
    assigner: assigner,
    shift: shiftStr,
    createdAt: normalizeDateTimeCell_(r[11]),
    updatedAt: normalizeDateTimeCell_(r[12]),
    updatedBy: String(r[13] || '').trim(),
    aiAgent: String(r[14] || '').trim(),
    aiAction: String(r[15] || '').trim(),
    aiStatus: String(r[16] || '').trim(),
    aiResult: String(r[17] || '').trim()
  };
}

function readZFiles_(ss) {
  const sheet = getOrCreateSheet_(ss, SHEETS.ZFILES);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, 10).getValues();
  return rows
    .filter(function (r) { return String(r[0] || '').trim() !== ''; })
    .map(function (r) {
      return {
        id: String(r[0]).trim(),
        name: String(r[1] || r[0]).trim(),
        path: String(r[2] || '').trim(),
        exists: r[3] === true || String(r[3]).toLowerCase() === 'true',
        status: String(r[4] || 'unknown').trim(),
        modifiedAt: normalizeDateTimeCell_(r[5]),
        sizeKb: Number(r[6] || 0),
        staleHours: Number(r[7] || 10),
        summaryNote: String(r[8] || '').trim(),
        lastSyncedAt: normalizeDateTimeCell_(r[9])
      };
    });
}

function readKpiItems_(ss) {
  const sheet = getOrCreateSheet_(ss, SHEETS.KPI);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  return rows
    .filter(function (r) { return String(r[0] || '').trim() !== ''; })
    .map(rowToKpiObject_);
}

function rowToKpiObject_(r) {
  return {
    slotId: String(r[0]).trim(),
    label: String(r[1] || r[0]).trim(),
    fileHint: String(r[2] || '').trim(),
    monthKey: String(r[3] || '').trim(),
    excelFilled: r[4] === true || String(r[4]).toLowerCase() === 'true',
    zaloSent: r[5] === true || String(r[5]).toLowerCase() === 'true',
    note: String(r[6] || '').trim(),
    updatedAt: normalizeDateTimeCell_(r[7]),
    updatedBy: String(r[8] || '').trim()
  };
}

function findRowByColumnValue_(sheet, colIndex, value) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return -1;
  const values = sheet.getRange(2, colIndex, lastRow - 1, 1).getValues();
  const target = String(value).trim();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0]).trim() === target) {
      return i + 2;
    }
  }
  return -1;
}

function readColumnSet_(sheet, colIndex) {
  const set = {};
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return set;
  const values = sheet.getRange(2, colIndex, lastRow - 1, 1).getValues();
  values.forEach(function (v) {
    const k = String(v[0] || '').trim();
    if (k) set[k] = true;
  });
  return set;
}

function appendSyncLog_(source, status, detail) {
  try {
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.SYNC_LOG);
    sheet.appendRow([new Date().toISOString(), source, status, String(detail || '').slice(0, 400)]);
  } catch (_) {
    // Bỏ qua lỗi ghi log phụ để không làm gián đoạn luồng chính
  }
}

function normalizeDateCell_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    const tz = Session.getScriptTimeZone() || 'Asia/Ho_Chi_Minh';
    const hhmm = Utilities.formatDate(val, tz, 'HH:mm');
    return hhmm !== '00:00'
      ? Utilities.formatDate(val, tz, 'yyyy-MM-dd HH:mm')
      : Utilities.formatDate(val, tz, 'yyyy-MM-dd');
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  if (m) return m[1] + ' ' + m[2];
  return s.slice(0, 10);
}

function normalizeDateTimeCell_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val).trim();
}

function hashSecret_(salt, secret) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    salt + ':' + secret,
    Utilities.Charset.UTF_8
  );
  return digest
    .map(function (b) {
      const v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    })
    .join('');
}

function constantTimeEquals_(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function generateRandomToken_(byteLen) {
  const raw = Utilities.getUuid() + Utilities.getUuid() + Date.now().toString(36);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return digest
    .slice(0, Math.min(byteLen || 32, 32))
    .map(function (b) {
      const v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    })
    .join('');
}

function parseRequestBody_(e) {
  if (!e || !e.postData || !e.postData.contents) return {};
  return JSON.parse(e.postData.contents);
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function errorResponse_(err) {
  const raw = err && err.message ? String(err.message) : String(err || '');
  const low = raw.toLowerCase();
  let msg = raw;
  if (!raw || low.indexOf('unexpected token') >= 0 || low.indexOf('json') >= 0) {
    msg = 'Dữ liệu phản hồi từ máy chủ chưa hợp lệ. Vui lòng thử lại.';
  } else if (low.indexOf('timeout') >= 0 || low.indexOf('timed out') >= 0) {
    msg = 'Quá thời gian chờ xử lý trên máy chủ. Vui lòng thử lại.';
  } else if (low.indexOf('permission') >= 0 || low.indexOf('access denied') >= 0) {
    msg = 'Tài khoản máy chủ chưa đủ quyền thực hiện thao tác này.';
  } else if (low.indexOf('lock') >= 0) {
    msg = 'Hệ thống đang bận đồng bộ dữ liệu khác. Vui lòng thử lại sau vài giây.';
  }
  return {
    ok: false,
    code: 'SERVER_ERROR',
    message: msg
  };
}

/* ============================================================================
 * 8. QUẢN LÝ SKILL AI & LỊCH SỬ HỘI THOẠI GEMINI
 * ============================================================================ */

function readSkills_(ss) {
  const sheet = getOrCreateSheet_(ss, SHEETS.SKILLS);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['id', 'name', 'default_agent', 'require_mail_confirm', 'prompt', 'updated_at', 'updated_by']);
    return [];
  }
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
  return rows
    .filter(function (r) { return String(r[0] || '').trim() !== ''; })
    .map(function (r) {
      return {
        id: String(r[0]).trim(),
        name: String(r[1] || r[0]).trim(),
        defaultAgent: String(r[2] || 'Antigravity').trim(),
        requireMailConfirm: r[3] === true || String(r[3]).toLowerCase() === 'true',
        prompt: String(r[4] || '').trim(),
        updatedAt: normalizeDateTimeCell_(r[5]),
        updatedBy: String(r[6] || '').trim()
      };
    });
}

function handleUpsertSkill_(payload, user) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.SKILLS);
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(['id', 'name', 'default_agent', 'require_mail_confirm', 'prompt', 'updated_at', 'updated_by']);
    }
    const input = payload.skill || {};
    const name = String(input.name || '').trim();
    const prompt = String(input.prompt || '').trim();
    if (!name || !prompt) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Tên skill và nội dung prompt không được để trống.' };
    }
    const id = String(input.id || ('skill_' + Utilities.getUuid().slice(0, 8))).trim();
    const defaultAgent = String(input.defaultAgent || 'Antigravity').trim();
    const requireMailConfirm = Boolean(input.requireMailConfirm);
    const now = new Date().toISOString();
    const rowData = [id, name, defaultAgent, requireMailConfirm, prompt.slice(0, 6000), now, user.username];

    const rowIdx = findRowByColumnValue_(sheet, 1, id);
    if (rowIdx > 0) sheet.getRange(rowIdx, 1, 1, rowData.length).setValues([rowData]);
    else sheet.appendRow(rowData);

    return {
      ok: true,
      skill: { id: id, name: name, defaultAgent: defaultAgent, requireMailConfirm: requireMailConfirm, prompt: prompt, updatedAt: now, updatedBy: user.username }
    };
  } finally {
    lock.releaseLock();
  }
}

function handleDeleteSkill_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const skillId = String(payload.skillId || '').trim();
    if (!skillId) return { ok: false, code: 'INVALID_INPUT', message: 'Thiếu skillId.' };
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.SKILLS);
    const rowIdx = findRowByColumnValue_(sheet, 1, skillId);
    if (rowIdx > 0) sheet.deleteRow(rowIdx);
    return { ok: true, deletedId: skillId };
  } finally {
    lock.releaseLock();
  }
}

function readChatSessions_(ss) {
  const sheet = getOrCreateSheet_(ss, SHEETS.CHATS);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['id', 'title', 'model', 'messages_json', 'updated_at', 'updated_by']);
    return [];
  }
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  return rows
    .filter(function (r) { return String(r[0] || '').trim() !== ''; })
    .map(function (r) {
      let messages = [];
      try { messages = r[3] ? JSON.parse(String(r[3])) : []; } catch (_) { messages = []; }
      return {
        id: String(r[0]).trim(),
        title: String(r[1] || 'Hội thoại mới').trim(),
        model: String(r[2] || 'gemini-3.5-flash-lite').trim(),
        messages: Array.isArray(messages) ? messages : [],
        updatedAt: normalizeDateTimeCell_(r[4]),
        updatedBy: String(r[5] || '').trim()
      };
    })
    .sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); })
    .slice(0, 50);
}

function handleSaveChatSession_(payload, user) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.CHATS);
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(['id', 'title', 'model', 'messages_json', 'updated_at', 'updated_by']);
    }
    const s = payload.session || {};
    const id = String(s.id || ('CHT-' + Utilities.getUuid().slice(0, 8).toUpperCase())).trim();
    const title = String(s.title || 'Hội thoại mới').trim().slice(0, 120);
    const model = String(s.model || 'gemini-3.5-flash-lite').trim();
    const msgs = Array.isArray(s.messages) ? s.messages.slice(-40) : [];
    const jsonStr = JSON.stringify(msgs).slice(0, 45000);
    const now = new Date().toISOString();
    const rowData = [id, title, model, jsonStr, now, user.username];

    const rowIdx = findRowByColumnValue_(sheet, 1, id);
    if (rowIdx > 0) sheet.getRange(rowIdx, 1, 1, rowData.length).setValues([rowData]);
    else sheet.appendRow(rowData);

    return { ok: true, session: { id: id, title: title, model: model, messages: msgs, updatedAt: now, updatedBy: user.username } };
  } finally {
    lock.releaseLock();
  }
}

function handleDeleteChatSession_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sessionId = String(payload.sessionId || '').trim();
    if (!sessionId) return { ok: false, code: 'INVALID_INPUT', message: 'Thiếu sessionId.' };
    const ss = getSpreadsheet_();
    const sheet = getOrCreateSheet_(ss, SHEETS.CHATS);
    const rowIdx = findRowByColumnValue_(sheet, 1, sessionId);
    if (rowIdx > 0) sheet.deleteRow(rowIdx);
    return { ok: true, deletedId: sessionId };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * 8. PLAN MATE — TÍNH TỒN KIỂM KÊ SILO & DẦU ADO (KHÔNG GHI GOOGLE SHEET)
 * Khớp chính xác 100% công thức Google Sheet Plan Mate (sai số < 1e-9).
 * ============================================================================ */

function pmNum_(v, fb) {
  if (v === '' || v === null || v === undefined) return fb;
  const n = Number(v);
  return isFinite(n) ? n : fb;
}

function sheetRound_(val, digits) {
  const f = Math.pow(10, digits || 0);
  const n = val * f;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.floor(Math.abs(n) + 0.5 + 1e-12)) / f;
}

function sheetRoundDown_(val, digits) {
  const f = Math.pow(10, digits || 0);
  const n = val * f;
  return (n < 0 ? Math.ceil(n - 1e-12) : Math.floor(n + 1e-12)) / f;
}

function pmCalcClinker_(raw) {
  const inp = raw || {};
  const offsets = [2.63, 4.1, 7.3, 0, 0, 0, 2.63];
  const ptsIn = Array.isArray(inp.points) ? inp.points : [2.1, 2.1, 2.1, 2.1, 2.1, 2.1, 2.1];
  const weight = pmNum_(inp.weight, 0);
  const density = pmNum_(inp.density, 1.5);

  let sum = 0;
  for (let i = 0; i < 7; i++) {
    sum += pmNum_(ptsIn[i], 2.1) + offsets[i] + weight;
  }
  const htb = sum / 7;

  const h1 = 1.4, d1 = 49.6;
  const v1f = (Math.PI * d1 * d1 / 4) * h1;
  const h2 = 28.5 - 1.4, d2 = 50;
  const v2f = (Math.PI * d2 * d2 / 4) * h2;
  const h3 = 44.698 - h2 - h1;
  const tanA = Math.tan(40 * Math.PI / 180);
  const dBot = (d2 / 2 - h3 / tanA) * 2;
  const v3f = Math.PI * h3 * (d2 * d2 + dBot * dBot + d2 * dBot) / 12;
  const hTotal = h1 + h2 + h3;

  let volume = 0;
  let emptyFlag = false;
  if (htb >= hTotal) {
    emptyFlag = true;
    volume = 0;
  } else if (htb >= h3 + h2) {
    volume = (Math.PI * d1 * d1 / 4) * (hTotal - htb);
  } else if (htb >= h3) {
    volume = v1f + (Math.PI * d2 * d2 / 4) * (hTotal - htb - h1);
  } else {
    const hCone = hTotal - htb - h1 - h2;
    const rTop = d2 / 2;
    const rBot = rTop - hCone / tanA;
    volume = v2f + v1f + (Math.PI * hCone / 3) * (rTop * rTop + rTop * rBot + rBot * rBot);
  }

  return {
    htb: htb,
    v1f: v1f,
    v2f: v2f,
    v3f: v3f,
    dBot: dBot,
    volume: volume,
    mass: emptyFlag ? 0 : volume * density,
    emptyFlag: emptyFlag
  };
}

function pmCalcCement_(raw) {
  const inp = raw || {};
  const w = pmNum_(inp.weight, 0.6);
  const dPcb = pmNum_(inp.densityPcb40, 1.22);
  const dXcn = pmNum_(inp.densityXcn, 1.32);
  const dC150 = pmNum_(inp.densityC150, 1.36);
  const adj = function (v, fb) {
    const x = pmNum_(v, fb);
    return x > 0 ? x + w : 0;
  };
  const hE = sheetRoundDown_(adj(inp.e1, 4.0), 3);
  const hA = sheetRound_((adj(inp.a1, 2.1) + adj(inp.a2, 2.1)) / 2, 3);
  const hB = sheetRound_((adj(inp.b1, 2.1) + adj(inp.b2, 2.1)) / 2, 3);
  const hC = sheetRound_((adj(inp.c1, 2.1) + adj(inp.c2, 2.1)) / 2, 3);
  const hD = sheetRound_((adj(inp.d1, 2.1) + adj(inp.d2, 2.1)) / 2, 3);
  const PI_S = 3.14;

  // CTY (QT108-02)
  const cD1 = 27.9, cD2 = 17, cH = 49.6, cH1 = 0.73, cH2 = 3.7, cH5 = 1.5, cH6 = 13.542;
  const cV1 = 0.5 * ((PI_S * cD1 * cD1 - PI_S * cD2 * cD2) / 4 / 4) * (cH2 + cH1);
  const cV2 = (PI_S * cD1 * cD1 - PI_S * cD2 * cD2) / 4 / 4;
  const cV3 = ((PI_S * cD2 * cD2) / 4) * 13.5 - (1 / 3) * ((PI_S * cD2 * cD2) / 4) * 13.5;
  const cV4 = (PI_S * cD2 * cD2) / 4;
  const cVE = cV3 + cV4 * (cH - cH1 - cH2 - cH6 - cH5 - hE);
  const cVA = cV1 + cV2 * (cH - cH1 - cH2 - cH5 - hA);
  const cVB = cV1 + cV2 * (cH - cH1 - cH2 - cH5 - hB);
  const cVC = cV1 + cV2 * (cH - cH1 - cH2 - cH5 - hC);
  const cVD = cV1 + cV2 * (cH - cH1 - cH2 - cH5 - hD);
  const cME = cVE * dPcb, cMA = cVA * dPcb, cMB = cVB * dXcn, cMC = cVC * dXcn, cMD = cVD * dC150;

  // NMBP (QT108-02)
  const nD1 = 28, nD2 = 17, nH = 49.6, nH2 = 28.333 - 22.886, nH6 = 43.748 - 28.333;
  const nH1 = nH - (71 - 43.748) - nH6 - nH2, nH5 = 1.86, nD2eff = nD2 + 0.8;
  const nV1 = 0.5 * ((PI_S * nD1 * nD1 - PI_S * nD2eff * nD2eff) / 4 / 4) * (nH2 + nH1);
  const nV2 = (PI_S * nD1 * nD1 - PI_S * nD2eff * nD2eff) / 4 / 4;
  const nV3 = ((PI_S * nD2 * nD2) / 4) * nH6 - (1 / 3) * ((PI_S * nD2 * nD2) / 4) * nH6;
  const nV4 = (PI_S * nD2 * nD2) / 4;
  const nVE = sheetRound_(nV3 + nV4 * (nH - nH1 - nH2 - nH6 - hE), 3);
  const nVA = sheetRound_(nV1 + nV2 * (nH - nH1 - nH2 - nH5 - hA), 3);
  const nVB = sheetRound_(nV1 + nV2 * (nH - nH1 - nH2 - nH5 - hB), 3);
  const nVC = sheetRound_(nV1 + nV2 * (nH - nH1 - nH2 - nH5 - hC), 3);
  const nVD = sheetRound_(nV1 + nV2 * (nH - nH1 - nH2 - nH5 - hD), 3);
  const nME = sheetRound_(nVE * dPcb, 3), nMA = sheetRound_(nVA * dPcb, 3);
  const nMB = sheetRound_(nVB * dXcn, 3), nMC = sheetRound_(nVC * dXcn, 3), nMD = sheetRound_(nVD * dC150, 3);

  return {
    hEmpty: { E: hE, A: hA, B: hB, C: hC, D: hD },
    cty: { vE: cVE, vA: cVA, vB: cVB, vC: cVC, vD: cVD, pcb40: cME + cMA, xcn: cMB + cMC, c150: cMD, total: cME + cMA + cMB + cMC + cMD },
    nmbp: { vE: nVE, vA: nVA, vB: nVB, vC: nVC, vD: nVD, pcb40: nME + nMA, xcn: nMB + nMC, c150: nMD, total: nME + nMA + nMB + nMC + nMD }
  };
}

function pmCalcFlyAsh_(raw) {
  const inp = raw || {};
  const emptyM = pmNum_(inp.emptyM, 2.0);
  const density = pmNum_(inp.density, 1.017);
  const moisturePct = pmNum_(inp.moisturePct, 0.16);
  const matH = 15.5 - emptyM;
  const bc = matH < 3.5 ? 3.5 - matH : 0;
  const ac = bc / Math.tan(60 * Math.PI / 180);
  const bd = 4.6 - ac * 2;
  const d2 = 0.31;
  const hCone = matH < 3.5 ? Math.max(0, matH) : 3.5;
  const vCone = sheetRound_(Math.PI * hCone * (d2 * d2 + bd * bd + d2 * bd) / 12, 3);
  const hCyl = matH > 3.5 ? matH - 3.5 : 0;
  const vCyl = sheetRoundDown_((Math.PI * 4.6 * 4.6 / 4) * hCyl, 3);
  const totalV = sheetRound_(vCyl + vCone, 3);
  const mass = sheetRound_((totalV * density * (100 - moisturePct)) / 100, 3);
  return { matH: matH, vCyl: vCyl, vCone: vCone, totalV: totalV, mass: mass };
}

function pmCalcAdo_(raw) {
  const inp = raw || {};
  const a = pmNum_(inp.a, 1.067);
  const r = pmNum_(inp.r, 1.15);
  const l = pmNum_(inp.l, 5.88);
  const vcf = pmNum_(inp.vcf, 0.9865);
  const reportStock = pmNum_(inp.reportStock, 3472.4320000000007);
  const importL = pmNum_(inp.importL, 0);
  const exportL = pmNum_(inp.exportL, 0);
  const ratio = r > 0 ? Math.max(-1, Math.min(1, (a - r) / r)) : -1;
  const theta = Math.acos(ratio);
  const vAmbient = -(r * r) * ((theta - Math.PI) - 0.5 * Math.sin(2 * theta)) * l * 1000;
  const v15 = vAmbient * vcf;
  const bookStock = reportStock + importL - exportL;
  const diff = v15 - bookStock;
  return { vAmbient: vAmbient, v15: v15, bookStock: bookStock, diff: diff, diffLabel: diff > 0 ? 'Dương' : (diff < 0 ? 'Âm' : 'Cân bằng') };
}

function handleCalcPlanMate_(payload) {
  const tab = String((payload && payload.tab) || 'all').trim();
  const inputs = (payload && payload.inputs) || {};
  if (tab === 'clinker') return { ok: true, tab: tab, result: pmCalcClinker_(inputs.clinker || inputs) };
  if (tab === 'cement') return { ok: true, tab: tab, result: pmCalcCement_(inputs.cement || inputs) };
  if (tab === 'flyAsh') return { ok: true, tab: tab, result: pmCalcFlyAsh_(inputs.flyAsh || inputs) };
  if (tab === 'ado') return { ok: true, tab: tab, result: pmCalcAdo_(inputs.ado || inputs) };
  return {
    ok: true,
    tab: 'all',
    result: {
      clinker: pmCalcClinker_(inputs.clinker),
      cement: pmCalcCement_(inputs.cement),
      flyAsh: pmCalcFlyAsh_(inputs.flyAsh),
      ado: pmCalcAdo_(inputs.ado)
    }
  };
}
