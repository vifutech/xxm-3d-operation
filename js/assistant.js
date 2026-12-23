/**
 * XXM 3D OPERATION — Trợ lý ảo Elon Musk (Gemini Pro + Bảng chờ Antigravity)
 * - Tự động đồng bộ danh sách mô hình Gemini khả dụng từ tài khoản API đã cấu hình.
 * - Giao diện gọn sạch (đã loại bỏ các tác vụ gợi ý & chú thích thừa).
 * - Hỗ trợ chuyển tiếp tin nhắn/yêu cầu sang Bảng chờ Antigravity (đồng bộ Google Sheets + Kanban).
 * - Thông báo lỗi hoàn toàn bằng tiếng Việt.
 */

import {
  apiAskGemini,
  apiConfirmShift3Draft,
  apiDeleteChatSession,
  apiListGeminiModels,
  apiMoveTask,
  apiSaveChatSession,
  apiUpsertTask
} from './api.js?v=20261223d';
import {
  GEMINI_MODELS,
  escapeHtml,
  formatDateVn,
  formatErrorVi,
  getCurrentShiftInfo,
  getTodayIso,
  refreshIcons
} from './config.js?v=20261223d';
import { emit, getNodeById, getSkillById, saveChatSessions, saveGeminiModel, state } from './state.js';

const ragState = {
  loaded: false,
  snapshotText: '',
  incidents: [],
  lastDraftText: '',
  activeSessionId: null,
  activeTab: 'chat',
  messages: []
};

let deleteTaskHandler = null;
let editTaskHandler = null;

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
  const firstUser = ragState.messages.find((m) => m.role === 'user');
  const title = firstUser
    ? firstUser.text.replace(/^\[Tự động từ Kanban\]\s*/i, '').slice(0, 48)
    : 'Hội thoại mới';
  const sessionObj = {
    id: ragState.activeSessionId,
    title,
    model: state.geminiModel || getModelList()[0].id,
    messages: ragState.messages.slice(-40),
    updatedAt: new Date().toISOString()
  };

  const list = [...state.chatSessions];
  const idx = list.findIndex((s) => s.id === sessionObj.id);
  if (idx >= 0) list[idx] = sessionObj;
  else list.unshift(sessionObj);
  list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  saveChatSessions(list);
  renderHistoryList();

  apiSaveChatSession(sessionObj).catch(() => {});
  return sessionObj;
}

function startNewConversation() {
  ragState.activeSessionId = createSessionId();
  ragState.messages = [];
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
        <div class="chat-history-title">${escapeHtml(s.title || 'Hội thoại mới')}</div>
        <div class="chat-history-time">${escapeHtml(formatSessionTime(s.updatedAt))}</div>
      </div>
      <button type="button" class="task-icon-btn js-del-chat" data-del-chat="${escapeHtml(s.id)}" title="Xóa hội thoại" style="width:20px;height:20px;flex-shrink:0">
        <i data-lucide="trash-2" class="ic-red"></i>
      </button>
    </div>
  `).join('');

  listEl.querySelectorAll('[data-load-chat]').forEach((item) => {
    item.addEventListener('click', (ev) => {
      if (ev.target.closest('.js-del-chat')) return;
      switchAssistantTab('chat');
      loadConversation(item.getAttribute('data-load-chat'));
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
      else renderHistoryList(notify);
      if (notify) notify('Đã xóa hội thoại.');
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
    // Bỏ qua nếu không tải được ngữ cảnh phụ
  }
}

async function assembleContext() {
  await ensureRagLoaded();
  const parts = [];
  if (ragState.snapshotText) parts.push(ragState.snapshotText.trim());
  const recent = ragState.incidents.slice(-5);
  if (recent.length > 0) {
    parts.push(
      '### SỰ CỐ GẦN NHẤT\n' +
      recent.map((r) => `- ${r.date} | ${r.shift} | ${r.unit} (${r.grade}): ${r.symptom} -> ${r.action}`).join('\n')
    );
  }
  return parts.join('\n\n');
}

function getAntigravityTasks() {
  const rank = { in_progress: 0, todo: 1, done: 2 };
  return (state.tasks || [])
    .filter((t) => String(t.aiAgent || '').toLowerCase() === 'antigravity')
    .sort((a, b) => {
      const ra = rank[a.status] ?? 9;
      const rb = rank[b.status] ?? 9;
      if (ra !== rb) return ra - rb;
      return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
    });
}

function updateAgQueueBadge() {
  const badge = document.getElementById('ag-queue-badge');
  if (!badge) return;
  const openCount = getAntigravityTasks().filter((t) => t.status !== 'done').length;
  badge.textContent = String(openCount);
  badge.classList.toggle('hidden', openCount <= 0);
}

function populateAgNodeSelect() {
  const sel = document.getElementById('ag-queue-node');
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = (state.nodes || [])
    .map((n) => `<option value="${escapeHtml(n.id)}">${escapeHtml(n.shortName || n.name)}</option>`)
    .join('');
  if (prev && state.nodes.some((n) => n.id === prev)) sel.value = prev;
}

export function renderAntigravityQueue(notify = null) {
  updateAgQueueBadge();
  populateAgNodeSelect();
  const listEl = document.getElementById('ag-queue-list');
  if (!listEl) return;

  const items = getAntigravityTasks();
  if (items.length === 0) {
    listEl.innerHTML = `<div class="ag-queue-empty">Chưa có công việc nào trong bảng chờ Antigravity.</div>`;
    return;
  }

  listEl.innerHTML = items.map((t) => {
    const node = getNodeById(t.nodeId);
    const isDone = t.status === 'done';
    const isRunning = t.status === 'in_progress' || t.aiStatus === 'running';
    const badgeCls = isDone ? 'is-done' : (isRunning ? 'is-running' : 'is-queued');
    const badgeText = isDone ? 'Hoàn thành' : (isRunning ? 'Đang xử lý' : 'Chờ Antigravity');
    return `
      <div class="ag-queue-item glass-fx ${isDone ? 'is-done' : (isRunning ? 'is-progress' : 'is-amber')}">
        <div class="ag-queue-item-top">
          <div class="ag-queue-item-title">${escapeHtml(t.title)}</div>
          <span class="ag-status-badge ${badgeCls}">${badgeText}</span>
        </div>
        ${t.description ? `<div class="ag-queue-item-desc">${escapeHtml(t.description)}</div>` : ''}
        <div class="ag-queue-item-foot">
          <span class="tag">${escapeHtml(node ? (node.shortName || node.name) : 'Chung')}</span>
          <div class="task-card-actions" style="border-top:none;padding-top:0;gap:4px">
            ${!isDone ? `<button type="button" class="task-icon-btn js-ag-done" data-task-id="${escapeHtml(t.id)}" title="Đánh dấu hoàn thành">
              <i data-lucide="check" class="ic-green"></i>
            </button>` : ''}
            <button type="button" class="task-icon-btn js-ag-edit" data-task-id="${escapeHtml(t.id)}" title="Sửa công việc">
              <i data-lucide="pencil" class="ic-blue"></i>
            </button>
            <button type="button" class="task-icon-btn js-ag-del" data-task-id="${escapeHtml(t.id)}" title="Xóa công việc">
              <i data-lucide="trash-2" class="ic-red"></i>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.js-ag-done').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-task-id');
      const task = state.tasks.find((t) => t.id === id);
      if (!task) return;
      task.status = 'done';
      task.aiStatus = 'completed';
      task.updatedAt = new Date().toISOString();
      emit('tasks');
      try {
        await apiMoveTask(id, 'done');
        if (notify) notify('Đã hoàn thành công việc Antigravity.');
      } catch (err) {
        if (notify) notify(`Không cập nhật được trạng thái: ${formatErrorVi(err)}`, 'error');
      }
    });
  });

  listEl.querySelectorAll('.js-ag-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const task = state.tasks.find((t) => t.id === btn.getAttribute('data-task-id'));
      if (task && typeof editTaskHandler === 'function') editTaskHandler(task);
    });
  });

  listEl.querySelectorAll('.js-ag-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      const task = state.tasks.find((t) => t.id === btn.getAttribute('data-task-id'));
      if (task && typeof deleteTaskHandler === 'function') deleteTaskHandler(task);
    });
  });

  refreshIcons();
}

export async function enqueueAntigravityTask(rawText, nodeId = null, notify = null) {
  const cleaned = String(rawText || '').trim();
  if (!cleaned) {
    if (notify) notify('Vui lòng nhập nội dung cần chuyển cho Antigravity.', 'warn');
    return null;
  }
  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
  const title = (lines[0] || cleaned).slice(0, 96);
  const description = lines.length > 1 ? cleaned.slice(0, 1200) : (cleaned.length > 96 ? cleaned.slice(0, 1200) : '');
  const targetNode = nodeId || state.selectedNodeId || (state.nodes[0] && state.nodes[0].id) || 'ban-quan-doc';

  const payload = {
    nodeId: targetNode,
    title,
    description,
    status: 'todo',
    priority: 'medium',
    source: 'manual',
    assignee: 'Antigravity',
    aiAgent: 'Antigravity',
    aiAction: 'custom_ai',
    aiStatus: 'queued',
    aiResult: ''
  };

  try {
    const res = await apiUpsertTask(payload);
    const saved = res.task || payload;
    state.tasks.unshift(saved);
    emit('tasks');
    renderAntigravityQueue(notify);
    if (notify) notify('Đã chuyển vào Bảng chờ Antigravity.');
    return saved;
  } catch (err) {
    if (notify) notify(`Không thêm được vào bảng chờ: ${formatErrorVi(err)}`, 'error');
    return null;
  }
}

export function switchAssistantTab(tab = 'chat') {
  ragState.activeTab = tab === 'queue' ? 'queue' : 'chat';
  const isQueue = ragState.activeTab === 'queue';
  document.getElementById('assistant-tab-chat')?.classList.toggle('is-active', !isQueue);
  document.getElementById('assistant-tab-queue')?.classList.toggle('is-active', isQueue);
  document.getElementById('assistant-tab-chat')?.setAttribute('aria-selected', String(!isQueue));
  document.getElementById('assistant-tab-queue')?.setAttribute('aria-selected', String(isQueue));
  document.getElementById('assistant-pane-chat')?.classList.toggle('hidden', isQueue);
  document.getElementById('assistant-pane-queue')?.classList.toggle('hidden', !isQueue);
  if (isQueue) {
    renderAntigravityQueue();
    document.getElementById('ag-queue-input')?.focus();
  }
  refreshIcons();
}

function renderChatLog(notify = null) {
  const logEl = document.getElementById('chat-log');
  if (!logEl) return;

  if (ragState.messages.length === 0) {
    logEl.innerHTML = `<div class="chat-empty-state">Hỏi Gemini Pro hoặc giao việc sang Bảng chờ Antigravity.</div>`;
    return;
  }

  logEl.innerHTML = ragState.messages.map((m, idx) => `
    <div class="chat-msg ${m.role === 'user' ? 'is-user' : 'is-ai'}">
      <div class="chat-msg-head">
        <span class="chat-msg-meta">${escapeHtml(m.meta || (m.role === 'user' ? 'Đốc công' : 'Gemini Pro'))}</span>
        <button type="button" class="chat-to-ag-btn js-msg-to-ag" data-msg-idx="${idx}" title="Chuyển nội dung này sang Bảng chờ Antigravity">
          <i data-lucide="bot"></i>
          <span>Chuyển Antigravity</span>
        </button>
      </div>
      <div class="chat-msg-text">${escapeHtml(m.text)}</div>
    </div>
  `).join('');

  logEl.querySelectorAll('.js-msg-to-ag').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.getAttribute('data-msg-idx'));
      const msg = ragState.messages[idx];
      if (!msg) return;
      btn.disabled = true;
      const saved = await enqueueAntigravityTask(msg.text, null, notify);
      btn.disabled = false;
      if (saved) switchAssistantTab('queue');
    });
  });

  logEl.scrollTop = logEl.scrollHeight;
  refreshIcons();
}

async function sendPrompt(prompt, taskType, notify) {
  const text = String(prompt || '').trim();
  if (!text) return;

  if (!ragState.activeSessionId) ragState.activeSessionId = createSessionId();

  const sendBtn = document.getElementById('chat-send-btn');
  if (sendBtn) sendBtn.disabled = true;

  const historySnapshot = ragState.messages.slice(-8).map((m) => ({ role: m.role, text: m.text }));
  ragState.messages.push({ role: 'user', text, meta: 'Đốc công' });
  renderChatLog(notify);

  try {
    const contextText = await assembleContext();
    const chosenModel = state.geminiModel || getModelList()[0].id;
    const res = await apiAskGemini({
      mode: 'compact',
      taskType,
      prompt: text,
      context: contextText,
      model: chosenModel,
      history: historySnapshot
    });

    const answer = res.answer || 'Chưa nhận được nội dung phản hồi từ Gemini.';
    if (taskType === 'shift3_mail') ragState.lastDraftText = answer;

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
    renderChatLog(notify);
    syncActiveSessionToStore();
  } catch (err) {
    const msgVi = formatErrorVi(err);
    ragState.messages.push({
      role: 'ai',
      text: `Không thể kết nối Gemini: ${msgVi}`,
      meta: 'Thông báo lỗi'
    });
    renderChatLog(notify);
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

function renderSkillPrompt(template, vars) {
  return String(template || '')
    .replace(/\{\{SHIFT\}\}/g, vars.shift)
    .replace(/\{\{DATE\}\}/g, vars.date)
    .replace(/\{\{TASK_TITLE\}\}/g, vars.taskTitle)
    .replace(/\{\{TASK_DESC\}\}/g, vars.taskDesc)
    .replace(/\{\{OPEN_TASKS\}\}/g, String(vars.openTasks));
}

export async function runAiTaskWorkflow(task, { notify, openAssistant, openShift3Confirm } = {}) {
  const skill = getSkillById(task.aiAction) || {
    id: task.aiAction || 'custom_ai',
    name: 'Thực hiện tác vụ AI',
    defaultAgent: task.aiAgent || 'Antigravity',
    requireMailConfirm: task.aiAction === 'shift_report_mail',
    prompt: 'Thực hiện nhiệm vụ "{{TASK_TITLE}}": {{TASK_DESC}}'
  };

  const agent = task.aiAgent || skill.defaultAgent || 'Antigravity';
  const shift = getCurrentShiftInfo(new Date(), state.shifts);
  const dateVn = formatDateVn(new Date());
  const openTasks = state.tasks.filter((t) => t.status !== 'done').length;

  const prompt = renderSkillPrompt(skill.prompt, {
    shift: `${shift.name} (${shift.range})`,
    date: dateVn,
    taskTitle: task.title,
    taskDesc: task.description || 'Không có ghi chú thêm',
    openTasks
  });

  const taskType = skill.requireMailConfirm ? 'shift3_mail' : skill.id;

  try {
    const contextText = await assembleContext();
    const res = await apiAskGemini({
      mode: 'compact',
      taskType,
      prompt,
      context: contextText,
      model: state.geminiModel || getModelList()[0].id,
      history: []
    });

    const output = res.answer || 'Trợ lý AI đã xử lý xong nhưng chưa trả về nội dung.';
    if (skill.requireMailConfirm) ragState.lastDraftText = output;

    if (!ragState.activeSessionId) ragState.activeSessionId = createSessionId();
    appendAssistantLog('user', `[Tự động từ Kanban] ${task.title}`, `Giao cho ${agent}`);
    appendAssistantLog('ai', output, `${agent} • ${skill.name}`);

    if (skill.requireMailConfirm && typeof openShift3Confirm === 'function') {
      if (openAssistant) await openAssistant();
      openShift3Confirm();
    } else if (notify) {
      notify(`${agent} đã hoàn tất "${task.title}".`);
    }

    return { ok: true, output };
  } catch (err) {
    const msgVi = formatErrorVi(err);
    appendAssistantLog('ai', `Lỗi xử lý (${agent}): ${msgVi}`, 'Cảnh báo');
    return { ok: false, output: msgVi };
  }
}

export async function openAssistantDrawer() {
  await ensureRagLoaded();
  syncGeminiModelsUi();

  // Nếu chưa có danh sách model sống từ máy chủ thì nạp nền 1 lần
  if (!state.meta?.geminiModels?.length && !state.demoMode && state.token) {
    apiListGeminiModels(false)
      .then((res) => {
        if (res && Array.isArray(res.models) && res.models.length > 0) {
          state.meta = { ...(state.meta || {}), geminiModels: res.models };
          syncGeminiModelsUi(res.models);
        }
      })
      .catch(() => {});
  }

  if (!ragState.activeSessionId) {
    if (state.chatSessions.length > 0) loadConversation(state.chatSessions[0].id);
    else startNewConversation();
  } else {
    renderHistoryList();
    renderChatLog();
  }
  renderAntigravityQueue();
  switchAssistantTab(ragState.activeTab);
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

export function initAssistantBindings({ notify, openBackdrop, closeModal, onOpenSkills, onRequestDelete, onEditTask }) {
  deleteTaskHandler = onRequestDelete || null;
  editTaskHandler = onEditTask || null;

  syncGeminiModelsUi();
  updateAgQueueBadge();

  document.getElementById('assistant-model-select')?.addEventListener('change', (e) => {
    saveGeminiModel(e.target.value);
    const lbl = (getModelList().find((m) => m.id === e.target.value) || {}).label || e.target.value;
    if (notify) notify(`Đã chuyển sang ${lbl}`);
  });

  document.getElementById('chat-history-toggle-btn')?.addEventListener('click', () => {
    document.getElementById('chat-history-sidebar')?.classList.toggle('is-collapsed');
  });

  document.getElementById('chat-new-btn')?.addEventListener('click', () => {
    switchAssistantTab('chat');
    startNewConversation();
  });

  document.getElementById('open-skills-btn')?.addEventListener('click', () => {
    if (typeof onOpenSkills === 'function') onOpenSkills();
  });

  document.getElementById('assistant-tab-chat')?.addEventListener('click', () => switchAssistantTab('chat'));
  document.getElementById('assistant-tab-queue')?.addEventListener('click', () => switchAssistantTab('queue'));

  document.getElementById('chat-queue-ag-btn')?.addEventListener('click', async () => {
    const input = document.getElementById('chat-input');
    const txt = (input?.value || '').trim();
    if (!txt) {
      switchAssistantTab('queue');
      return;
    }
    const btn = document.getElementById('chat-queue-ag-btn');
    if (btn) btn.disabled = true;
    const saved = await enqueueAntigravityTask(txt, null, notify);
    if (btn) btn.disabled = false;
    if (saved) {
      input.value = '';
      switchAssistantTab('queue');
    }
  });

  document.getElementById('ag-queue-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = document.getElementById('ag-queue-input');
    const nodeSel = document.getElementById('ag-queue-node');
    const txt = (input?.value || '').trim();
    if (!txt) return;
    const saved = await enqueueAntigravityTask(txt, nodeSel?.value || null, notify);
    if (saved && input) input.value = '';
  });

  document.getElementById('chat-send-btn')?.addEventListener('click', async () => {
    const input = document.getElementById('chat-input');
    const txt = input.value.trim();
    if (!txt) return;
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

export function initVoiceAssistant({ notify, onVoiceCommand }) {
  const widget = document.getElementById('elon-floating-widget');
  const bubble = document.getElementById('elon-voice-bubble');
  const textEl = document.getElementById('elon-voice-text');
  const fabBtn = document.getElementById('elon-voice-btn');
  const chatMicBtn = document.getElementById('chat-voice-btn');

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

  const setListeningUi = (active, previewText = '') => {
    isListening = active;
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
