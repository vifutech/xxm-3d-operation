/**
 * XXM 3D OPERATION — Trợ lý ảo Elon Musk (Gemini Free thuần chat)
 * - Chỉ giữ các mô hình Gemini Free chạy ổn định 200 OK (3.5 Flash-Lite / 3 Flash / 3.1 Flash-Lite / Flash-Lite Latest).
 * - Tự động đọc toàn bộ dữ liệu sống của app: Ca trực, Công việc Kanban, Tồn kho BCSX,
 *   Xe chờ & dữ liệu mở rộng từ NMBP / QLGH, kèm kiến thức máy nghiền Loesche LM 53.3+3.
 */

import {
  apiAskGemini,
  apiConfirmShift3Draft,
  apiDeleteChatSession,
  apiSaveChatSession
} from './api.js?v=20261226a';
import { hydrateChatArtifacts, renderChatMarkdown } from './chat-render.js?v=20261226a';
import {
  GEMINI_MODELS,
  escapeHtml,
  formatClock,
  formatDateVn,
  formatDueDisplay,
  formatErrorVi,
  getCurrentShiftInfo,
  getTodayIso,
  isTaskOverdue,
  refreshIcons,
  sortTasksOrdered,
  sourceLabelVi
} from './config.js?v=20261226a';
import { buildPlanMateContext } from './plan-mate.js?v=20261226a';
import { getNodeById, saveChatSessions, saveGeminiModel, state, subscribe } from './state.js';

const ragState = {
  loaded: false,
  snapshotText: '',
  incidents: [],
  lastDraftText: '',
  activeSessionId: null,
  messages: [],
  pendingAttachments: [],
  notify: null
};

function createSessionId() {
  return `CHT-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
}

function formatSessionTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getModelList() {
  const live = state.meta && Array.isArray(state.meta.geminiModels) ? state.meta.geminiModels : [];
  return live.length > 0 ? live : GEMINI_MODELS;
}

export function syncGeminiModelsUi(models = null) {
  const sel = document.getElementById('assistant-model-select');
  if (!sel) return;
  const list = Array.isArray(models) && models.length > 0 ? models : getModelList();
  sel.innerHTML = list
    .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label || m.id)}</option>`)
    .join('');

  if (state.geminiModel && list.some((m) => m.id === state.geminiModel)) {
    sel.value = state.geminiModel;
  } else if (list.length > 0) {
    saveGeminiModel(list[0].id);
    sel.value = list[0].id;
  }
}

function syncActiveSessionToStore() {
  if (!ragState.activeSessionId || ragState.messages.length === 0) return null;
  const list = [...state.chatSessions];
  const idx = list.findIndex((s) => s.id === ragState.activeSessionId);
  const existing = idx >= 0 ? list[idx] : null;
  const firstUser = ragState.messages.find((m) => m.role === 'user');
  const title = existing && existing.customTitle
    ? existing.title
    : (firstUser ? firstUser.text.slice(0, 48) : 'Hội thoại mới');
  const sessionObj = {
    id: ragState.activeSessionId,
    title,
    customTitle: Boolean(existing && existing.customTitle),
    model: state.geminiModel || getModelList()[0].id,
    messages: ragState.messages.slice(-40),
    updatedAt: new Date().toISOString()
  };

  if (idx >= 0) list[idx] = sessionObj;
  else list.unshift(sessionObj);
  list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  saveChatSessions(list);
  renderHistoryList();

  apiSaveChatSession(sessionObj).catch(() => {});
  return sessionObj;
}

function getActiveChatTitle() {
  if (ragState.activeSessionId && Array.isArray(state.chatSessions)) {
    const cur = state.chatSessions.find((s) => s.id === ragState.activeSessionId);
    if (cur && cur.title) return cur.title;
  }
  const firstUser = ragState.messages.find((m) => m && m.role === 'user' && m.text);
  if (firstUser) return String(firstUser.text).slice(0, 48);
  return 'Hội thoại mới';
}

function closeMobileHistorySidebar() {
  document.getElementById('chat-history-sidebar')?.classList.remove('is-mobile-open');
}

function startNewConversation() {
  ragState.activeSessionId = createSessionId();
  ragState.messages = [];
  closeMobileHistorySidebar();
  renderHistoryList();
  renderChatLog();
  document.getElementById('chat-input')?.focus();
}

function loadConversation(sessionId) {
  const s = state.chatSessions.find((c) => c.id === sessionId);
  if (!s) return;
  ragState.activeSessionId = s.id;
  ragState.messages = Array.isArray(s.messages) ? s.messages.map((m) => ({ ...m })) : [];
  if (s.model) {
    const list = getModelList();
    if (list.some((m) => m.id === s.model)) {
      saveGeminiModel(s.model);
      const sel = document.getElementById('assistant-model-select');
      if (sel) sel.value = s.model;
    }
  }
  closeMobileHistorySidebar();
  renderHistoryList();
  renderChatLog();
}

export function renderHistoryList(notify = null) {
  const listEl = document.getElementById('chat-history-list');
  if (!listEl) return;

  if (!state.chatSessions || state.chatSessions.length === 0) {
    listEl.innerHTML = `<div style="font-size:0.71rem;color:var(--text-muted);padding:10px 6px;text-align:center">Chưa có hội thoại cũ</div>`;
    return;
  }

  listEl.innerHTML = state.chatSessions.map((s) => `
    <div class="chat-history-item ${s.id === ragState.activeSessionId ? 'is-active' : ''}" data-load-chat="${escapeHtml(s.id)}">
      <div class="chat-history-meta">
        <div class="chat-history-title" title="${escapeHtml(s.title || 'Hội thoại mới')}">${escapeHtml(s.title || 'Hội thoại mới')}</div>
        <div class="chat-history-time">${escapeHtml(formatSessionTime(s.updatedAt))}</div>
      </div>
      <div class="chat-history-actions">
        <button type="button" class="task-icon-btn js-rename-chat" data-rename-chat="${escapeHtml(s.id)}" title="Đổi tên hội thoại" style="width:20px;height:20px">
          <i data-lucide="pencil" class="ic-blue"></i>
        </button>
        <button type="button" class="task-icon-btn js-del-chat" data-del-chat="${escapeHtml(s.id)}" title="Xóa hội thoại" style="width:20px;height:20px">
          <i data-lucide="trash-2" class="ic-red"></i>
        </button>
      </div>
    </div>
  `).join('');

  listEl.querySelectorAll('[data-load-chat]').forEach((item) => {
    item.addEventListener('click', (ev) => {
      if (ev.target.closest('.chat-history-actions') || ev.target.closest('.chat-rename-input')) return;
      loadConversation(item.getAttribute('data-load-chat'));
    });
  });

  listEl.querySelectorAll('.js-rename-chat').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const id = btn.getAttribute('data-rename-chat');
      const target = state.chatSessions.find((s) => s.id === id);
      const itemEl = btn.closest('.chat-history-item');
      const titleEl = itemEl?.querySelector('.chat-history-title');
      if (!target || !titleEl) return;

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'chat-rename-input';
      input.value = target.title || 'Hội thoại mới';
      input.maxLength = 80;
      titleEl.replaceWith(input);
      input.focus();
      input.select();

      let done = false;
      const finish = (save) => {
        if (done) return;
        done = true;
        if (save) {
          const newTitle = input.value.trim().slice(0, 80);
          if (newTitle && newTitle !== target.title) {
            const list = state.chatSessions.map((s) => (
              s.id === id ? { ...s, title: newTitle, customTitle: true } : s
            ));
            saveChatSessions(list);
            const updated = list.find((s) => s.id === id);
            if (updated) apiSaveChatSession(updated).catch(() => {});
            const fn = notify || ragState.notify;
            if (fn) fn('Đã đổi tên hội thoại.');
          }
        }
        renderHistoryList(notify || ragState.notify);
      };

      input.addEventListener('click', (e) => e.stopPropagation());
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
    });
  });

  listEl.querySelectorAll('.js-del-chat').forEach((btn) => {
    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const id = btn.getAttribute('data-del-chat');
      if (!id) return;
      saveChatSessions(state.chatSessions.filter((s) => s.id !== id));
      apiDeleteChatSession(id).catch(() => {});
      if (ragState.activeSessionId === id) startNewConversation();
      else renderHistoryList(notify || ragState.notify);
      const fn = notify || ragState.notify;
      if (fn) fn('Đã xóa hội thoại.');
    });
  });

  refreshIcons();
}

async function ensureRagLoaded() {
  if (ragState.loaded) return;
  try {
    const [snapRes, incRes] = await Promise.all([
      fetch('./knowledge-rag/tier1-snapshot/mill_snapshot.md'),
      fetch('./knowledge-rag/tier2-incidents/incidents_compact.jsonl')
    ]);
    if (snapRes.ok) ragState.snapshotText = await snapRes.text();
    if (incRes.ok) {
      const txt = await incRes.text();
      ragState.incidents = txt
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          try { return JSON.parse(l); } catch { return null; }
        })
        .filter(Boolean);
    }
    ragState.loaded = true;
  } catch {
    // Bỏ qua nếu không tải được tài liệu tĩnh
  }
}

function fmtN(v, digits = 0) {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '--';
  return Number(v).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
}

function buildLiveAppContext() {
  const now = new Date();
  const shift = getCurrentShiftInfo(now, state.shifts);
  const parts = [];

  parts.push(`### CA TRỰC HIỆN TẠI\n- Ngày ${formatDateVn(now)} ${formatClock(now)} • ${shift.name} (${shift.range})`);

  // Công việc Kanban
  const tasks = sortTasksOrdered(state.tasks || []);
  const todo = tasks.filter((t) => t.status === 'todo');
  const prog = tasks.filter((t) => t.status === 'in_progress');
  const done = tasks.filter((t) => t.status === 'done');
  const overdue = tasks.filter((t) => isTaskOverdue(t));

  const taskLines = [
    `### CÔNG VIỆC KANBAN (${tasks.length} tổng | ${todo.length} chưa làm | ${prog.length} đang làm | ${done.length} hoàn thành | ${overdue.length} quá hạn)`
  ];
  const openTasks = [...todo, ...prog].slice(0, 22);
  if (openTasks.length === 0) {
    taskLines.push('- Không còn công việc đang mở.');
  } else {
    openTasks.forEach((t) => {
      const node = getNodeById(t.nodeId);
      const stLbl = t.status === 'in_progress' ? 'Đang làm' : 'Chưa làm';
      const meta = [
        node ? (node.shortName || node.name) : '',
        stLbl,
        isTaskOverdue(t) ? 'QUÁ HẠN' : '',
        t.assigner ? `Giao: ${t.assigner}` : '',
        t.assignee ? `Nhận: ${t.assignee}` : '',
        sourceLabelVi(t.source),
        t.dueDate ? `Hạn: ${formatDueDisplay(t.dueDate, true)}` : ''
      ].filter(Boolean).join(' | ');
      taskLines.push(`- ${t.title} [${meta}]`);
    });
  }
  parts.push(taskLines.join('\n'));

  // Tồn kho & Xe chờ (BCSX / NMBP / QLGH)
  const tel = state.telemetry || {};
  const inv = tel.inventory || {};
  const q = tel.queues || {};
  const extra = tel.extra || {};

  const invLines = [
    `### TỒN KHO & XE CHỜ (BCSX ngày ${tel.reportDate || '--'} • đồng bộ ${tel.syncedAt || '--'})`,
    `- Tồn Clinker: ${fmtN(inv.clinkerTonCuoi, 3)} t`,
    `- Tồn cuối Xi măng: Tổng ${fmtN(inv.xmTongTonCuoi, 3)} t (PCB40: ${fmtN(inv.xmPcb40TonCuoi, 3)} t | XCN: ${fmtN(inv.xmXcnTonCuoi, 3)} t | C150: ${fmtN(inv.xmC150TonCuoi, 3)} t)`,
    `- Xe chờ Tro bay (NMBP): ${fmtN(q.xeChoTroBay)} xe (${q.troBayDetail || 'Không có'})`,
    `- Xe chờ nhận Clinker (NMBP): ${fmtN(q.xeChoClinker)} xe (${q.clinkerDetail || '--'})`,
    `- Xe nhận Xi măng trong NM (QLGH): ${fmtN(q.xeChoXiMang)} xe (${q.xiMangDetail || '--'})${q.xiMangStageDetail ? ` | Phân bổ: ${q.xiMangStageDetail}` : ''}${q.xiMangChoTB ? ` | Chờ TB: ${q.xiMangChoTB}` : ''}`
  ];
  parts.push(invLines.join('\n'));

  // Dữ liệu mở rộng từ các trang đã đăng nhập (QLGH & NMBP)
  const extLines = [];
  if (extra.qlghTonsToday !== undefined && extra.qlghTonsToday !== null) {
    extLines.push(`- Sản lượng xi măng đã nhận hôm nay (QLGH): ${fmtN(extra.qlghTonsToday, 1)} t (Bao: ${fmtN(extra.qlghTonsBao, 1)} t | Xá: ${fmtN(extra.qlghTonsXa, 1)} t | Số cầu/máng: ${fmtN(extra.qlghActiveBays)})`);
  }
  if (Array.isArray(extra.qlghTopWaiting) && extra.qlghTopWaiting.length > 0) {
    extLines.push('- Danh sách xe xi măng trong nhà máy lâu nhất (QLGH):');
    extra.qlghTopWaiting.slice(0, 8).forEach((v) => {
      extLines.push(`  * ${v.plate} | ${v.customer || '--'} | ${v.product || '--'} | ${fmtN(v.tons, 1)} t (${v.bulk ? 'Xá' : 'Bao'}) | ${v.stage} | chờ ${v.waitMin} phút`);
    });
  }
  if (Array.isArray(extra.nmbpActive) && extra.nmbpActive.length > 0) {
    extLines.push('- Các mặt hàng đang xếp tài trên NMBP (đã gọi/đăng ký):');
    extra.nmbpActive.slice(0, 12).forEach((r) => {
      extLines.push(`  * ${r.item}: ${r.called}/${r.reg} (chờ ${r.wait} xe)${r.customers ? ` — ${r.customers}` : ''}`);
    });
  }
  if (extLines.length > 0) {
    parts.push(`### DỮ LIỆU MỞ RỘNG TỪ CÁC TRANG ĐÃ KẾT NỐI\n${extLines.join('\n')}`);
  }

  return parts.join('\n\n');
}

async function assembleContext(promptText = '') {
  await ensureRagLoaded();
  const parts = [buildPlanMateContext(promptText), buildLiveAppContext()];
  if (ragState.snapshotText) parts.push(ragState.snapshotText.trim());
  const recent = ragState.incidents.slice(-5);
  if (recent.length > 0) {
    parts.push(
      '### SỰ CỐ GẦN NHẤT\n' +
      recent.map((r) => `- ${r.date} | ${r.shift} | ${r.unit} (${r.grade}): ${r.symptom} -> ${r.action}`).join('\n')
    );
  }
  return parts.filter(Boolean).join('\n\n');
}

function renderAttachmentPreview() {
  const el = document.getElementById('chat-attach-preview');
  if (!el) return;
  if (ragState.pendingAttachments.length === 0) {
    el.innerHTML = '';
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = ragState.pendingAttachments.map((att, idx) => `
    <div class="chat-attach-chip">
      ${att.isImage && att.previewUrl ? `<img src="${att.previewUrl}" alt="" class="chat-attach-thumb" />` : `<i data-lucide="file-spreadsheet" class="ic-green"></i>`}
      <span class="chat-attach-name">${escapeHtml(att.name)}</span>
      <button type="button" class="chat-attach-rm js-rm-attach" data-rm-idx="${idx}" title="Gỡ đính kèm">×</button>
    </div>
  `).join('');
  el.querySelectorAll('.js-rm-attach').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-rm-idx'));
      ragState.pendingAttachments.splice(idx, 1);
      renderAttachmentPreview();
    });
  });
  refreshIcons();
}

function resizeImageToJpegBase64(file, maxDim = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const base64 = dataUrl.split(',')[1] || '';
        resolve({ base64, previewUrl: dataUrl, mimeType: 'image/jpeg' });
      };
      img.onerror = () => reject(new Error('Không đọc được ảnh.'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
    reader.readAsDataURL(file);
  });
}

async function addFilesAsAttachments(fileList, notify) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (ragState.pendingAttachments.length >= 3) {
      if (notify) notify('Tối đa 3 tệp/ảnh mỗi lượt gửi.', 'warn');
      break;
    }
    const name = file.name || 'tep-dinh-kem';
    const ext = (name.split('.').pop() || '').toLowerCase();
    try {
      if (file.type && file.type.startsWith('image/')) {
        const img = await resizeImageToJpegBase64(file);
        if (img.base64.length > 580000) {
          if (notify) notify(`Ảnh "${name}" quá lớn sau khi nén.`, 'warn');
          continue;
        }
        ragState.pendingAttachments.push({
          name,
          isImage: true,
          mimeType: img.mimeType,
          data: img.base64,
          previewUrl: img.previewUrl
        });
      } else if ((ext === 'xlsx' || ext === 'xls') && window.XLSX) {
        const buf = await file.arrayBuffer();
        const wb = window.XLSX.read(buf, { type: 'array' });
        const parts = wb.SheetNames.slice(0, 2).map((sn) => {
          const csv = window.XLSX.utils.sheet_to_csv(wb.Sheets[sn]);
          return `--- Sheet: ${sn} ---\n${csv.slice(0, 3800)}`;
        });
        ragState.pendingAttachments.push({
          name,
          isImage: false,
          mimeType: 'text/csv',
          textContent: parts.join('\n\n').slice(0, 8000)
        });
      } else if (['csv', 'txt', 'md', 'json', 'log'].includes(ext) || (file.type && file.type.startsWith('text/'))) {
        const txt = await file.text();
        ragState.pendingAttachments.push({
          name,
          isImage: false,
          mimeType: file.type || 'text/plain',
          textContent: txt.slice(0, 8000)
        });
      } else if (notify) {
        notify(`Chưa hỗ trợ định dạng "${name}". Hãy chọn ảnh, .xlsx, .csv hoặc .txt.`, 'warn');
      }
    } catch (err) {
      if (notify) notify(`Không đọc được tệp "${name}": ${formatErrorVi(err)}`, 'error');
    }
  }
  renderAttachmentPreview();
}

function renderChatLog() {
  const logEl = document.getElementById('chat-log');
  if (!logEl) return;

  if (ragState.messages.length === 0) {
    logEl.innerHTML = `<div class="chat-empty-state">Hỏi mọi chủ đề như Gemini bình thường, đính kèm ảnh/Excel, yêu cầu vẽ biểu đồ, sơ đồ hoặc xuất file (.xlsx / .doc / .csv).</div>`;
    return;
  }

  logEl.innerHTML = ragState.messages.map((m, idx) => {
    if (m.role === 'user') {
      const filesHtml = Array.isArray(m.files) && m.files.length > 0
        ? `<div class="chat-user-files">${m.files.map((f) => `<span class="chat-user-file-tag">${f.isImage ? '🖼' : '📄'} ${escapeHtml(f.name)}</span>`).join('')}</div>`
        : '';
      return `<div class="chat-msg is-user">${filesHtml}<div class="chat-msg-text">${escapeHtml(m.text)}</div></div>`;
    }
    const showActions = !m.isError && m.meta !== 'Thông báo lỗi';
    const contentHtml = showActions
      ? `<div class="chat-msg-md">${renderChatMarkdown(m.text, idx)}</div>`
      : `<div class="chat-msg-text">${escapeHtml(m.text)}</div>`;
    const actionsHtml = showActions
      ? `<div class="chat-msg-actions"><button type="button" class="chat-chip-btn js-copy-msg" data-msg-idx="${idx}">Sao chép</button><button type="button" class="chat-chip-btn js-word-msg" data-msg-idx="${idx}">Xuất Word</button></div>`
      : '';
    return `<div class="chat-msg is-ai${showActions ? '' : ' is-error-msg'}"><div class="chat-msg-head"><span class="chat-msg-meta">${escapeHtml(m.meta || 'Gemini')}</span></div>${contentHtml}${actionsHtml}</div>`;
  }).join('');

  hydrateChatArtifacts(logEl, ragState.messages, ragState.notify, getActiveChatTitle);
  refreshIcons();
  logEl.scrollTop = logEl.scrollHeight;
}

async function sendPrompt(prompt, taskType, notify) {
  const text = String(prompt || '').trim();
  const attachmentsToSend = ragState.pendingAttachments.slice(0, 3);
  if (!text && attachmentsToSend.length === 0) return;

  if (notify) ragState.notify = notify;
  if (!ragState.activeSessionId) ragState.activeSessionId = createSessionId();

  const sendBtn = document.getElementById('chat-send-btn');
  if (sendBtn) sendBtn.disabled = true;

  const historySnapshot = ragState.messages
    .filter((m) => m && !m.isError && m.meta !== 'Thông báo lỗi' && !String(m.text || '').startsWith('Không thể kết nối Gemini:'))
    .slice(-8)
    .map((m) => ({ role: m.role, text: m.text }));

  const displayText = text || 'Phân tích tệp/ảnh đính kèm';
  const fileBadges = attachmentsToSend.map((a) => ({ name: a.name, isImage: Boolean(a.isImage) }));
  ragState.messages.push({ role: 'user', text: displayText, meta: '', files: fileBadges });
  ragState.pendingAttachments = [];
  renderAttachmentPreview();
  renderChatLog();

  try {
    const contextText = await assembleContext(text);
    const chosenModel = state.geminiModel || getModelList()[0].id;
    const res = await apiAskGemini({
      mode: 'compact',
      taskType,
      prompt: text || 'Hãy phân tích nội dung tệp/ảnh đính kèm này.',
      context: contextText,
      model: chosenModel,
      history: historySnapshot,
      attachments: attachmentsToSend.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        data: a.data || '',
        textContent: a.textContent || ''
      }))
    });

    const answer = res.answer || 'Chưa nhận được nội dung phản hồi từ Gemini.';
    if (taskType === 'shift3_mail') ragState.lastDraftText = answer;

    if (Array.isArray(res.availableModels) && res.availableModels.length > 0) {
      if (!state.meta) state.meta = {};
      state.meta.geminiModels = res.availableModels;
      syncGeminiModelsUi(res.availableModels);
    }

    if (res.model && res.model !== chosenModel) {
      saveGeminiModel(res.model);
      syncGeminiModelsUi();
    }

    const activeLabel = (getModelList().find((m) => m.id === (res.model || chosenModel)) || {}).label || (res.model || chosenModel);
    ragState.messages.push({
      role: 'ai',
      text: answer,
      meta: activeLabel
    });
    renderChatLog();
    syncActiveSessionToStore();
  } catch (err) {
    const msgVi = formatErrorVi(err);
    ragState.messages.push({
      role: 'ai',
      text: `Không thể kết nối Gemini: ${msgVi}`,
      meta: 'Thông báo lỗi',
      isError: true
    });
    renderChatLog();
    syncActiveSessionToStore();
    if (notify) notify(msgVi, 'error');
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}

export function appendAssistantLog(role, text, meta) {
  if (!ragState.activeSessionId) ragState.activeSessionId = createSessionId();
  ragState.messages.push({ role, text, meta });
  renderChatLog();
  syncActiveSessionToStore();
}

export function submitVoiceQuery(text, notify) {
  return sendPrompt(text, 'qa', notify);
}

export async function openAssistantDrawer() {
  await ensureRagLoaded();
  syncGeminiModelsUi();
  if (!ragState.activeSessionId) {
    if (state.chatSessions.length > 0) loadConversation(state.chatSessions[0].id);
    else startNewConversation();
  } else {
    renderHistoryList();
    renderChatLog();
  }
}

export function openShift3ConfirmModal(openBackdrop) {
  const modal = document.getElementById('mail-confirm-modal');
  if (!modal) return;

  const shift = getCurrentShiftInfo(new Date(), state.shifts);
  const dateVn = formatDateVn(new Date());
  const defaults = (state.meta && state.meta.shift3MailDefaults) || {};

  document.getElementById('mail-to').value = defaults.to || '';
  document.getElementById('mail-cc').value = defaults.cc || '';
  document.getElementById('mail-subject').value = `Báo cáo cuối ${shift.name} — Ngày ${dateVn}`;
  document.getElementById('mail-body').value = ragState.lastDraftText || [
    `Kính gửi Ban Quản đốc,`,
    ``,
    `Báo cáo cuối ${shift.name} (${shift.range}) ngày ${dateVn}:`,
    `1. Khu Nghiền (Loesche LM 53.3+3 — PC40 / PCB40): [CẦN BỔ SUNG]`,
    `2. 3 file báo cáo ca (BCSX ca XXM, Cân trọng lượng bao, Cửa rút silo xi măng): đã đối chiếu.`,
    `3. Tồn đọng bàn giao ca sau: ${state.tasks.filter((t) => t.status !== 'done').length} mục đang mở trên Kanban.`,
    ``,
    `Trân trọng.`
  ].join('\n');

  const cb = document.getElementById('mail-confirm-check');
  const submitBtn = document.getElementById('mail-confirm-submit-btn');
  cb.checked = false;
  submitBtn.disabled = true;

  if (openBackdrop) openBackdrop();
  modal.classList.remove('hidden');
}

export function initAssistantBindings({ notify, closeModal }) {
  ragState.notify = notify;
  syncGeminiModelsUi();

  subscribe((topic) => {
    if (topic === 'theme' && ragState.messages.length > 0) {
      const drawer = document.getElementById('assistant-drawer');
      if (drawer && !drawer.classList.contains('hidden')) renderChatLog();
    }
  });

  document.getElementById('assistant-model-select')?.addEventListener('change', (e) => {
    saveGeminiModel(e.target.value);
    const lbl = (getModelList().find((m) => m.id === e.target.value) || {}).label || e.target.value;
    if (notify) notify(`Đã chuyển sang ${lbl}`);
  });

  // Kéo cạnh trái để mở rộng / thu hẹp cả bảng chat tổng
  const drawerEl = document.getElementById('assistant-drawer');
  const drawerResizerEl = document.getElementById('assistant-drawer-resizer');
  const DRAWER_W_KEY = 'vicem_hub_assistant_drawer_w';
  const applyDrawerWidth = (px, persist = false) => {
    if (!drawerEl || window.innerWidth <= 720) return;
    const maxW = Math.max(460, window.innerWidth - 24);
    const w = Math.max(460, Math.min(maxW, Math.round(px)));
    drawerEl.style.width = `${w}px`;
    if (persist) {
      try { localStorage.setItem(DRAWER_W_KEY, String(w)); } catch {}
    }
  };
  try {
    const savedDW = Number(localStorage.getItem(DRAWER_W_KEY));
    if (Number.isFinite(savedDW) && savedDW >= 460) applyDrawerWidth(savedDW, false);
  } catch {}
  window.addEventListener('resize', () => {
    if (!drawerEl) return;
    if (window.innerWidth <= 720) drawerEl.style.width = '';
    else if (drawerEl.style.width) applyDrawerWidth(parseFloat(drawerEl.style.width) || 820, false);
  });
  if (drawerResizerEl && drawerEl) {
    let dDragging = false;
    let dStartX = 0;
    let dStartW = 820;
    drawerResizerEl.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      dDragging = true;
      dStartX = e.clientX;
      dStartW = drawerEl.getBoundingClientRect().width || 820;
      drawerResizerEl.classList.add('is-dragging');
      document.body.style.userSelect = 'none';
      try { drawerResizerEl.setPointerCapture(e.pointerId); } catch {}
    });
    drawerResizerEl.addEventListener('pointermove', (e) => {
      if (!dDragging) return;
      // Drawer bám mép phải nên kéo sang trái (clientX giảm) sẽ mở rộng bảng
      applyDrawerWidth(dStartW + (dStartX - e.clientX), false);
    });
    const endDrawerDrag = () => {
      if (!dDragging) return;
      dDragging = false;
      drawerResizerEl.classList.remove('is-dragging');
      document.body.style.userSelect = '';
      applyDrawerWidth(drawerEl.getBoundingClientRect().width || 820, true);
    };
    drawerResizerEl.addEventListener('pointerup', endDrawerDrag);
    drawerResizerEl.addEventListener('pointercancel', endDrawerDrag);
    drawerResizerEl.addEventListener('dblclick', () => {
      applyDrawerWidth(Math.min(820, window.innerWidth - 24), true);
    });
  }

  const sidebarEl = document.getElementById('chat-history-sidebar');
  const resizerEl = document.getElementById('chat-sidebar-resizer');
  const WIDTH_KEY = 'vicem_hub_chat_sidebar_w';
  const applySidebarWidth = (px, persist = false) => {
    if (!sidebarEl) return;
    const shell = sidebarEl.closest('.assistant-shell');
    const maxW = Math.min(380, shell && shell.clientWidth ? Math.round(shell.clientWidth * 0.48) : 380);
    const w = Math.max(140, Math.min(maxW, Math.round(px)));
    sidebarEl.style.width = `${w}px`;
    if (persist) {
      try { localStorage.setItem(WIDTH_KEY, String(w)); } catch {}
    }
  };
  try {
    const savedW = Number(localStorage.getItem(WIDTH_KEY));
    if (Number.isFinite(savedW) && savedW >= 140) applySidebarWidth(savedW, false);
  } catch {}

  if (resizerEl && sidebarEl) {
    let dragging = false;
    let startX = 0;
    let startW = 214;
    resizerEl.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      dragging = true;
      startX = e.clientX;
      startW = sidebarEl.getBoundingClientRect().width || 214;
      resizerEl.classList.add('is-dragging');
      document.body.style.userSelect = 'none';
      try { resizerEl.setPointerCapture(e.pointerId); } catch {}
    });
    resizerEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      applySidebarWidth(startW + (e.clientX - startX), false);
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      resizerEl.classList.remove('is-dragging');
      document.body.style.userSelect = '';
      applySidebarWidth(sidebarEl.getBoundingClientRect().width || 214, true);
    };
    resizerEl.addEventListener('pointerup', endDrag);
    resizerEl.addEventListener('pointercancel', endDrag);
    resizerEl.addEventListener('dblclick', () => {
      applySidebarWidth(214, true);
    });
  }

  document.getElementById('chat-history-toggle-btn')?.addEventListener('click', () => {
    if (window.innerWidth <= 720) {
      sidebarEl?.classList.toggle('is-mobile-open');
    } else {
      sidebarEl?.classList.toggle('is-collapsed');
    }
  });

  document.getElementById('chat-new-btn')?.addEventListener('click', () => {
    startNewConversation();
  });

  const fileInput = document.getElementById('chat-file-input');
  document.getElementById('chat-attach-btn')?.addEventListener('click', () => {
    fileInput?.click();
  });
  fileInput?.addEventListener('change', async (e) => {
    await addFilesAsAttachments(e.target.files, notify);
    fileInput.value = '';
  });

  document.getElementById('chat-input')?.addEventListener('paste', async (e) => {
    const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
    const imgFiles = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imgFiles.length > 0) {
      e.preventDefault();
      await addFilesAsAttachments(imgFiles, notify);
    }
  });

  document.getElementById('chat-send-btn')?.addEventListener('click', async () => {
    const input = document.getElementById('chat-input');
    const txt = input.value.trim();
    if (!txt && ragState.pendingAttachments.length === 0) return;
    input.value = '';
    await sendPrompt(txt, 'qa', notify);
  });

  document.getElementById('chat-input')?.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('chat-send-btn')?.click();
    }
  });

  document.getElementById('mail-confirm-check')?.addEventListener('change', (e) => {
    document.getElementById('mail-confirm-submit-btn').disabled = !e.target.checked;
  });

  document.getElementById('mail-copy-btn')?.addEventListener('click', async () => {
    const body = document.getElementById('mail-body').value;
    try {
      await navigator.clipboard.writeText(body);
      notify('Đã chép nội dung bản nháp.');
    } catch {
      notify('Không thể tự động chép. Anh chọn và chép thủ công nhé.', 'warn');
    }
  });

  document.getElementById('mail-confirm-submit-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('mail-confirm-submit-btn');
    btn.disabled = true;
    try {
      const res = await apiConfirmShift3Draft({
        to: document.getElementById('mail-to').value.trim(),
        cc: document.getElementById('mail-cc').value.trim(),
        subject: document.getElementById('mail-subject').value.trim(),
        body: document.getElementById('mail-body').value.trim(),
        confirmed: true,
        shiftDate: getTodayIso()
      });
      notify(res.message || 'Đã tạo bản nháp mail báo cáo cuối ca.');
      closeModal('mail-confirm-modal');
    } catch (err) {
      notify(`Lỗi tạo nháp mail: ${formatErrorVi(err)}`, 'error');
      btn.disabled = false;
    }
  });
}

/* ============================================================================
 * NHẬN DIỆN GIỌNG NÓI TIẾNG VIỆT (Web Speech API)
 * ============================================================================ */
let recognition = null;
let isListening = false;
let greetingTimer = null;

export function showElonGreeting(message = 'Em là Elon Musk. Gọi em khi cần nhé', durationMs = 6500) {
  const bubble = document.getElementById('elon-voice-bubble');
  const textEl = document.getElementById('elon-voice-text');
  if (!bubble || !textEl) return;
  if (greetingTimer) clearTimeout(greetingTimer);
  textEl.textContent = message;
  bubble.classList.add('is-greeting');
  bubble.classList.remove('hidden');

  const dismiss = () => {
    if (greetingTimer) { clearTimeout(greetingTimer); greetingTimer = null; }
    bubble.classList.remove('is-greeting');
    if (!isListening) bubble.classList.add('hidden');
  };
  bubble.onclick = dismiss;
  greetingTimer = setTimeout(dismiss, durationMs);
}

export function initVoiceAssistant({ notify, onVoiceCommand }) {
  const widget = document.getElementById('elon-floating-widget');
  const bubble = document.getElementById('elon-voice-bubble');
  const textEl = document.getElementById('elon-voice-text');
  const fabBtn = document.getElementById('elon-voice-btn');
  const chatMicBtn = document.getElementById('chat-voice-btn');

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

  const setListeningUi = (active, previewText = '') => {
    isListening = active;
    if (active && greetingTimer) {
      clearTimeout(greetingTimer);
      greetingTimer = null;
    }
    if (active && bubble) {
      bubble.classList.remove('is-greeting');
      bubble.onclick = null;
    }
    widget?.classList.toggle('is-listening', active);
    chatMicBtn?.classList.toggle('is-listening', active);
    if (bubble) bubble.classList.toggle('hidden', !active && !previewText);
    if (textEl && previewText) textEl.textContent = previewText;
  };

  const stopListening = () => {
    if (recognition) {
      try { recognition.stop(); } catch {}
    }
    setListeningUi(false, '');
  };

  const startListening = () => {
    if (!SpeechRec) {
      if (notify) notify('Trình duyệt này chưa hỗ trợ nhận diện giọng nói. Vui lòng dùng Chrome hoặc Edge.', 'warn');
      return;
    }
    if (isListening) {
      stopListening();
      return;
    }

    recognition = new SpeechRec();
    recognition.lang = 'vi-VN';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    setListeningUi(true, 'Đang lắng nghe anh nói...');

    recognition.onresult = (event) => {
      let interim = '';
      let finalTxt = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = (res[0] && res[0].transcript) || '';
        if (res.isFinal) finalTxt += transcript;
        else interim += transcript;
      }
      if (interim) setListeningUi(true, interim);
      if (finalTxt.trim()) {
        const cmd = finalTxt.trim();
        setListeningUi(false, `Đã nghe: "${cmd}"`);
        setTimeout(() => {
          if (!isListening && bubble) bubble.classList.add('hidden');
        }, 2400);
        if (typeof onVoiceCommand === 'function') onVoiceCommand(cmd);
      }
    };

    recognition.onerror = (ev) => {
      if (ev.error === 'not-allowed') {
        if (notify) notify('Vui lòng cấp quyền micro trên trình duyệt để ra lệnh bằng giọng nói.', 'warn');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        if (notify) notify('Không thể thu âm từ micro. Vui lòng kiểm tra lại thiết bị.', 'error');
      }
      setListeningUi(false, '');
    };

    recognition.onend = () => {
      setListeningUi(false, bubble && !bubble.classList.contains('hidden') ? (textEl?.textContent || '') : '');
    };

    try {
      recognition.start();
    } catch {
      setListeningUi(false, '');
    }
  };

  fabBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    startListening();
  });

  chatMicBtn?.addEventListener('click', () => startListening());
}
