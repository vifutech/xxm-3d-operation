/**
 * XXM 3D OPERATION — Gemini-Style Virtual Assistant (Elon Musk)
 * - Cho phép chọn phiên bản Gemini (Flash, Pro/Neon, Flash Lite/Hydro, 2.0 Flash).
 * - Lưu & xem lại toàn bộ các hội thoại trước đó như Gemini (localStorage + Google Sheets).
 * - Tối ưu token RAG 3 tầng: Gọn (mill_snapshot.md + 3–5 sự cố) và Sâu (tối đa 2 biên bản).
 * - Thực thi tác vụ AI trên Kanban bằng Prompt Skill người dùng tự thêm/sửa được.
 */

import {
  apiAskGemini,
  apiConfirmShift3Draft,
  apiDeleteChatSession,
  apiSaveChatSession
} from './api.js?v=20261223c';
import { escapeHtml, estimateTokens, formatDateVn, getCurrentShiftInfo, getTodayIso, refreshIcons } from './config.js?v=20261223c';
import { getSkillById, saveChatSessions, saveGeminiModel, state } from './state.js';

const ragState = {
  loaded: false,
  mode: 'compact',
  incidentCount: 5,
  snapshotText: '',
  incidents: [],
  deepManifest: [],
  selectedDeepIds: new Set(),
  deepContentCache: new Map(),
  lastDraftText: '',
  activeSessionId: null,
  messages: []
};

function createSessionId() {
  return `CHT-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
}

function formatSessionTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function syncActiveSessionToStore() {
  if (!ragState.activeSessionId || ragState.messages.length === 0) return null;
  const firstUser = ragState.messages.find((m) => m.role === 'user');
  const title = firstUser ? firstUser.text.replace(/^\[Tự động từ Kanban\]\s*/i, '').slice(0, 48) : 'Hội thoại mới';
  const sessionObj = {
    id: ragState.activeSessionId,
    title,
    model: state.geminiModel || 'gemini-2.5-flash',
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

  // Đồng bộ nền lên Google Sheets (không chặn UI)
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
    saveGeminiModel(s.model);
    const sel = document.getElementById('assistant-model-select');
    if (sel) sel.value = s.model;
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
      if (ragState.activeSessionId === id) {
        startNewConversation();
      } else {
        renderHistoryList(notify);
      }
      if (notify) notify('Đã xóa hội thoại.');
    });
  });

  refreshIcons();
}

async function ensureRagLoaded() {
  if (ragState.loaded) return;
  try {
    const [snapRes, incRes, manRes] = await Promise.all([
      fetch('./knowledge-rag/tier1-snapshot/mill_snapshot.md'),
      fetch('./knowledge-rag/tier2-incidents/incidents_compact.jsonl'),
      fetch('./knowledge-rag/tier3-deep-archive/manifest.json')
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
    if (manRes.ok) {
      const man = await manRes.json();
      ragState.deepManifest = Array.isArray(man.items) ? man.items : [];
    }
    ragState.loaded = true;
  } catch (err) {
    console.warn('Không tải đủ knowledge-rag:', err);
  }
}

async function fetchDeepContent(item) {
  if (!item) return '';
  if (ragState.deepContentCache.has(item.id)) return ragState.deepContentCache.get(item.id);
  let text = '';
  if (item.path && item.type === 'markdown') {
    try {
      const res = await fetch(item.path);
      if (res.ok) text = await res.text();
    } catch {
      text = '';
    }
  } else {
    text = `[Ghi chú đính kèm: ${item.title}] ${item.summary || ''}`;
  }
  ragState.deepContentCache.set(item.id, text);
  return text;
}

async function assembleContext() {
  await ensureRagLoaded();
  const parts = [];
  if (ragState.snapshotText) parts.push(ragState.snapshotText.trim());
  const recent = ragState.incidents.slice(-ragState.incidentCount);
  if (recent.length > 0) {
    parts.push(
      '### SỰ CỐ GẦN NHẤT (' + recent.length + ' dòng)\n' +
      recent.map((r) => `- ${r.date} | ${r.shift} | ${r.unit} (${r.grade}): ${r.symptom} -> ${r.action} [${r.status}]`).join('\n')
    );
  }
  if (ragState.mode === 'deep' && ragState.selectedDeepIds.size > 0) {
    const selectedItems = ragState.deepManifest.filter((it) => ragState.selectedDeepIds.has(it.id)).slice(0, 2);
    for (const item of selectedItems) {
      const content = await fetchDeepContent(item);
      if (content) parts.push(`### TÀI LIỆU SÂU: ${item.title}\n${content.trim()}`);
    }
  }
  const contextText = parts.join('\n\n');
  return { contextText, tokens: estimateTokens(contextText) };
}

async function refreshTokenMeter() {
  const { tokens } = await assembleContext();
  const el = document.getElementById('rag-token-meter');
  if (el) el.textContent = `~${tokens} tok`;
}

function renderDeepList(notify) {
  const listEl = document.getElementById('rag-deep-list');
  if (!listEl) return;

  listEl.innerHTML = ragState.deepManifest.map((item) => {
    const checked = ragState.selectedDeepIds.has(item.id) ? 'checked' : '';
    return `
      <label class="deep-item">
        <input type="checkbox" data-deep-id="${escapeHtml(item.id)}" ${checked} />
        <div>
          <div style="font-weight:600">${escapeHtml(item.title)}</div>
          <div style="font-size:0.7rem;color:var(--text-muted)">${escapeHtml(item.unit || '')} • ${escapeHtml(item.date || '')} • ~${item.estTokens || 150} tok</div>
        </div>
      </label>
    `;
  }).join('');

  listEl.querySelectorAll('input[data-deep-id]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const id = cb.getAttribute('data-deep-id');
      if (cb.checked) {
        if (ragState.selectedDeepIds.size >= 2) {
          cb.checked = false;
          if (notify) notify('Chế độ Sâu giới hạn tối đa 2 file để tiết kiệm token.', 'warn');
          return;
        }
        ragState.selectedDeepIds.add(id);
      } else {
        ragState.selectedDeepIds.delete(id);
      }
      await refreshTokenMeter();
    });
  });
}

function renderChatLog() {
  const logEl = document.getElementById('chat-log');
  if (!logEl) return;
  if (ragState.messages.length === 0) {
    logEl.innerHTML = `
      <div class="chat-msg is-ai">
        <div class="chat-msg-meta">Elon Musk • ${escapeHtml(state.geminiModel || 'gemini-2.5-flash')}</div>
        Xin chào anh. Mặc định em dùng API <strong>Gemini</strong> (có thể chọn phiên bản ở góc trên). Em luôn nạp gọn <strong>mill_snapshot.md</strong> + 3–5 sự cố LM35.3 gần nhất để tiết kiệm token.
      </div>
    `;
    return;
  }

  logEl.innerHTML = ragState.messages.map((m) => `
    <div class="chat-msg ${m.role === 'user' ? 'is-user' : 'is-ai'}">
      <div class="chat-msg-meta">${escapeHtml(m.meta || (m.role === 'user' ? 'Đốc công' : 'Elon Musk'))}</div>
      ${escapeHtml(m.text)}
    </div>
  `).join('');
  logEl.scrollTop = logEl.scrollHeight;
}

async function sendPrompt(prompt, taskType, notify) {
  const text = String(prompt || '').trim();
  if (!text) return;

  if (!ragState.activeSessionId) ragState.activeSessionId = createSessionId();

  const sendBtn = document.getElementById('chat-send-btn');
  const noteEl = document.getElementById('rag-status-note');
  if (sendBtn) sendBtn.disabled = true;
  if (noteEl) noteEl.textContent = 'Đang tạo phản hồi...';

  const historySnapshot = ragState.messages.slice(-8).map((m) => ({ role: m.role, text: m.text }));
  ragState.messages.push({ role: 'user', text, meta: `Đốc công • ${ragState.mode === 'deep' ? 'Sâu' : 'Gọn'}` });
  renderChatLog();

  try {
    const { contextText, tokens } = await assembleContext();
    const res = await apiAskGemini({
      mode: ragState.mode,
      taskType,
      prompt: text,
      context: contextText,
      model: state.geminiModel || 'gemini-2.5-flash',
      history: historySnapshot
    });

    const answer = res.answer || 'Chưa nhận được nội dung phản hồi.';
    if (taskType === 'shift3_mail') ragState.lastDraftText = answer;

    const usageText = res.usage && res.usage.totalTokenCount
      ? ` • ${res.usage.totalTokenCount} tok`
      : ` • ~${tokens} tok`;
    ragState.messages.push({
      role: 'ai',
      text: answer,
      meta: `${res.model || state.geminiModel}${usageText}`
    });
    renderChatLog();
    syncActiveSessionToStore();
    speakIfEnabled(answer);
    if (noteEl) noteEl.textContent = 'Đã lưu hội thoại';
  } catch (err) {
    ragState.messages.push({
      role: 'ai',
      text: `Không thể gọi trợ lý Elon Musk: ${err.message}`,
      meta: 'Thông báo lỗi'
    });
    renderChatLog();
    syncActiveSessionToStore();
    if (noteEl) noteEl.textContent = 'Lỗi kết nối Gemini';
    if (notify) notify(err.message, 'error');
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}

export function speakIfEnabled(text) {
  const ttsToggle = document.getElementById('chat-tts-toggle');
  if (!ttsToggle || !ttsToggle.checked) return;
  if (!('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const clean = String(text || '').replace(/[\[\]*#•`]/g, '').slice(0, 320);
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'vi-VN';
    u.rate = 1.02;
    window.speechSynthesis.speak(u);
  } catch {
    // Bỏ qua nếu trình duyệt chặn TTS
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

/**
 * Thay thế các biến {{...}} trong Prompt Skill người dùng định nghĩa
 */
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
    const { contextText } = await assembleContext();
    const res = await apiAskGemini({
      mode: ragState.mode,
      taskType,
      prompt,
      context: contextText,
      model: state.geminiModel || 'gemini-2.5-flash',
      history: []
    });

    const output = res.answer || 'AI đã hoàn tất xử lý nhưng chưa trả về nội dung.';
    if (skill.requireMailConfirm) ragState.lastDraftText = output;

    if (!ragState.activeSessionId) ragState.activeSessionId = createSessionId();
    appendAssistantLog('user', `[Tự động từ Kanban] ${task.title} • Skill: ${skill.name}`, `Gán cho ${agent}`);
    appendAssistantLog('ai', output, `${agent} • ${skill.name}`);
    speakIfEnabled(`${agent} đã hoàn tất tác vụ ${task.title}`);

    if (skill.requireMailConfirm && typeof openShift3Confirm === 'function') {
      if (openAssistant) await openAssistant();
      openShift3Confirm();
    } else if (notify) {
      notify(`${agent} đã hoàn tất "${task.title}". Bấm icon ✨ hoặc mở Elon Musk để xem.`);
    }

    return { ok: true, output };
  } catch (err) {
    appendAssistantLog('ai', `[Lỗi AI ${agent}]: ${err.message}`, 'Cảnh báo');
    return { ok: false, output: err.message };
  }
}

export async function openAssistantDrawer() {
  await ensureRagLoaded();
  const sel = document.getElementById('assistant-model-select');
  if (sel) sel.value = state.geminiModel || 'gemini-2.5-flash';
  if (!ragState.activeSessionId) {
    if (state.chatSessions.length > 0) loadConversation(state.chatSessions[0].id);
    else startNewConversation();
  } else {
    renderHistoryList();
    renderChatLog();
  }
  renderDeepList();
  await refreshTokenMeter();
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
    `1. Khu Nghiền (Loesche LM35.3 — PC40 / PCB40): [CẦN BỔ SUNG]`,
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

export function initAssistantBindings({ notify, openBackdrop, closeModal, onOpenSkills }) {
  const compactBtn = document.getElementById('rag-mode-compact');
  const deepBtn = document.getElementById('rag-mode-deep');
  const deepPanel = document.getElementById('rag-deep-panel');

  document.getElementById('assistant-model-select')?.addEventListener('change', (e) => {
    saveGeminiModel(e.target.value);
    if (notify) notify(`Đã chuyển mô hình sang ${e.target.value}`);
  });

  document.getElementById('chat-history-toggle-btn')?.addEventListener('click', () => {
    document.getElementById('chat-history-sidebar')?.classList.toggle('is-collapsed');
  });

  document.getElementById('chat-new-btn')?.addEventListener('click', () => {
    startNewConversation();
  });

  document.getElementById('open-skills-btn')?.addEventListener('click', () => {
    if (typeof onOpenSkills === 'function') onOpenSkills();
  });

  compactBtn?.addEventListener('click', async () => {
    ragState.mode = 'compact';
    compactBtn.classList.add('is-active');
    deepBtn?.classList.remove('is-active');
    deepPanel?.classList.add('hidden');
    await refreshTokenMeter();
  });

  deepBtn?.addEventListener('click', async () => {
    ragState.mode = 'deep';
    deepBtn.classList.add('is-active');
    compactBtn?.classList.remove('is-active');
    deepPanel?.classList.remove('hidden');
    await ensureRagLoaded();
    renderDeepList(notify);
    await refreshTokenMeter();
  });

  document.getElementById('rag-incident-count')?.addEventListener('change', async (e) => {
    ragState.incidentCount = Math.min(5, Math.max(3, Number(e.target.value) || 5));
    await refreshTokenMeter();
  });

  document.querySelectorAll('[data-quick-prompt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const kind = btn.getAttribute('data-quick-prompt');
      const shift = getCurrentShiftInfo(new Date(), state.shifts);
      const openTasks = state.tasks.filter((t) => t.status !== 'done').length;
      if (kind === 'qa') {
        document.getElementById('chat-input').value = 'Cho tôi checklist kiểm tra nhanh khi Loesche LM35.3 tăng độ rung và dao động DP.';
        document.getElementById('chat-input').focus();
      } else if (kind === 'shift_report') {
        await sendPrompt(
          `Hãy lập dự thảo ngắn gọn báo cáo ${shift.name} (${shift.range}) ngày ${formatDateVn()}. Hiện có ${openTasks} công việc chưa hoàn thành trên Kanban. Đánh dấu [CẦN BỔ SUNG] ở các số liệu chưa có.`,
          'shift_report',
          notify
        );
      } else if (kind === 'shift3_mail') {
        await sendPrompt(
          `Soạn bản nháp email gửi báo cáo cuối ${shift.name} ngày ${formatDateVn()} gồm: tóm tắt Khu Nghiền (Loesche LM35.3 — PC40/PCB40), xác nhận 3 file báo cáo ca (BCSX ca XXM, Cân trọng lượng bao, Cửa rút silo xi măng), và tồn đọng bàn giao (${openTasks} việc mở). Không tự bịa số liệu.`,
          'shift3_mail',
          notify
        );
      }
    });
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

  document.getElementById('open-shift3-confirm-btn')?.addEventListener('click', () => {
    openShift3ConfirmModal(openBackdrop);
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
      notify(`Lỗi tạo nháp mail: ${err.message}`, 'error');
      btn.disabled = false;
    }
  });
}

/* ============================================================================
 * NHẬN DIỆN GIỌNG NÓI TIẾNG VIỆT (Web Speech API)
 * ============================================================================ */
let recognition = null;
let isListening = false;
let wakeEnabled = false;

export function initVoiceAssistant({ notify, onVoiceCommand }) {
  const widget = document.getElementById('elon-floating-widget');
  const bubble = document.getElementById('elon-voice-bubble');
  const textEl = document.getElementById('elon-voice-text');
  const fabBtn = document.getElementById('elon-voice-btn');
  const chatMicBtn = document.getElementById('chat-voice-btn');
  const wakeToggle = document.getElementById('chat-wake-toggle');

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
      if (notify) notify('Trình duyệt này chưa hỗ trợ nhận diện giọng nói. Vui lòng dùng Chrome/Edge.', 'warn');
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
    recognition.continuous = wakeEnabled;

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
        }, 2600);
        if (typeof onVoiceCommand === 'function') onVoiceCommand(cmd);
        if (wakeEnabled) {
          setTimeout(() => { if (!isListening) startListening(); }, 900);
        }
      }
    };

    recognition.onerror = (ev) => {
      if (ev.error === 'not-allowed') {
        if (notify) notify('Anh vui lòng cấp quyền Micro trên trình duyệt để gọi Elon Musk.', 'warn');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        if (notify) notify(`Lỗi micro: ${ev.error}`, 'error');
      }
      setListeningUi(false, '');
    };

    recognition.onend = () => {
      if (!wakeEnabled) setListeningUi(false, bubble && !bubble.classList.contains('hidden') ? (textEl?.textContent || '') : '');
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

  wakeToggle?.addEventListener('change', (e) => {
    wakeEnabled = Boolean(e.target.checked);
    if (wakeEnabled) {
      if (notify) notify('Đã bật nghe rảnh tay. Hãy nói "Elon Musk ..." kèm yêu cầu.', 'info');
      startListening();
    } else {
      stopListening();
    }
  });
}
