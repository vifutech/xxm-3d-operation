/**
 * VICEM 3D Operational Hub — Token-Optimized Gemini Assistant (3-Tier RAG)
 *
 * - Chế độ Gọn: mill_snapshot.md (Tầng 1) + 3–5 dòng gần nhất từ incidents_compact.jsonl (Tầng 2).
 * - Chế độ Sâu: cộng thêm tối đa 2 biên bản / mô tả ảnh trend được tick chọn (Tầng 3).
 * - Bản nháp mail chốt Ca 3 luôn có bước xác nhận của anh trước khi lưu Gmail draft.
 */

import { apiAskGemini, apiConfirmShift3Draft } from './api.js';
import { escapeHtml, estimateTokens, formatDateVn, getCurrentShiftInfo, getTodayIso } from './config.js';
import { state } from './state.js';

const ragState = {
  loaded: false,
  mode: 'compact', // 'compact' | 'deep'
  incidentCount: 5,
  snapshotText: '',
  incidents: [],
  deepManifest: [],
  selectedDeepIds: new Set(),
  deepContentCache: new Map(),
  lastDraftText: '',
  messages: []
};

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
  if (ragState.snapshotText) {
    parts.push(ragState.snapshotText.trim());
  }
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
      if (content) {
        parts.push(`### TÀI LIỆU SÂU: ${item.title}\n${content.trim()}`);
      }
    }
  }

  const contextText = parts.join('\n\n');
  return { contextText, tokens: estimateTokens(contextText) };
}

async function refreshTokenMeter() {
  const { tokens } = await assembleContext();
  const el = document.getElementById('rag-token-meter');
  if (el) el.textContent = `~${tokens} token ngữ cảnh`;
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
        <div class="chat-msg-meta">Elon Musk • Trợ lý ảo công nghệ số</div>
        Xin chào anh. Mặc định em chỉ nạp <strong>mill_snapshot.md</strong> + 3–5 sự cố gần nhất. Anh có thể hỏi nhanh về Loesche LM35.3, dự thảo báo cáo ca, hoặc bấm <strong>Nháp mail chốt Ca 3</strong>.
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

  const sendBtn = document.getElementById('chat-send-btn');
  const noteEl = document.getElementById('rag-status-note');
  if (sendBtn) sendBtn.disabled = true;
  if (noteEl) noteEl.textContent = 'Đang tạo phản hồi...';

  ragState.messages.push({ role: 'user', text, meta: `Đốc công • ${ragState.mode === 'deep' ? 'Sâu' : 'Gọn'}` });
  renderChatLog();

  try {
    const { contextText, tokens } = await assembleContext();
    const res = await apiAskGemini({
      mode: ragState.mode,
      taskType,
      prompt: text,
      context: contextText
    });

    const answer = res.answer || 'Chưa nhận được nội dung phản hồi.';
    if (taskType === 'shift3_mail') ragState.lastDraftText = answer;

    const usageText = res.usage && res.usage.totalTokenCount
      ? ` • ${res.usage.totalTokenCount} tok thực tế`
      : ` • ~${tokens} tok ngữ cảnh`;
    ragState.messages.push({
      role: 'ai',
      text: answer,
      meta: `Elon Musk${usageText}`
    });
    renderChatLog();
    speakIfEnabled(answer);
    if (noteEl) noteEl.textContent = 'Đã phản hồi';
  } catch (err) {
    ragState.messages.push({
      role: 'ai',
      text: `Không thể gọi trợ lý Elon Musk: ${err.message}`,
      meta: 'Thông báo lỗi'
    });
    renderChatLog();
    if (noteEl) noteEl.textContent = 'Lỗi kết nối trợ lý';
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
  ragState.messages.push({ role, text, meta });
  renderChatLog();
}

export function submitVoiceQuery(text, notify) {
  return sendPrompt(text, 'qa', notify);
}

/**
 * Tự động thực thi công việc có gán AI (Antigravity / Elon Musk)
 * khi người dùng kéo thẻ sang cột "Đang thực hiện".
 */
export async function runAiTaskWorkflow(task, { notify, openAssistant, openShift3Confirm } = {}) {
  const agent = task.aiAgent || 'Antigravity';
  const action = task.aiAction || 'custom_ai';
  const shift = getCurrentShiftInfo(new Date(), state.shifts);
  const dateVn = formatDateVn(new Date());
  const openTasks = state.tasks.filter((t) => t.status !== 'done').length;

  let taskType = 'qa';
  let prompt = '';
  if (action === 'shift_report_mail') {
    taskType = 'shift3_mail';
    prompt = `Tác vụ tự động từ Kanban "${task.title}": Hãy lập báo cáo ${shift.name} (${shift.range}) ngày ${dateVn} và soạn email gửi chốt ca. Ghi chú thêm: ${task.description || 'Không có'}. Hiện còn ${openTasks} việc mở trên Kanban.`;
  } else if (action === 'shift_report_build') {
    taskType = 'shift_report';
    prompt = `Tác vụ tự động từ Kanban "${task.title}": Hãy dự thảo báo cáo ${shift.name} (${shift.range}) ngày ${dateVn}. Ghi chú: ${task.description || 'Không có'}.`;
  } else if (action === 'mill_analysis') {
    taskType = 'qa';
    prompt = `Tác vụ tự động từ Kanban "${task.title}": Phân tích kỹ thuật máy nghiền Loesche LM35.3 và đề xuất checklist hành động. Mô tả: ${task.description || ''}`;
  } else {
    taskType = 'qa';
    prompt = `Tác vụ tự động từ Kanban "${task.title}": Thực hiện yêu cầu sau và trả về các bước/kết quả rõ ràng: ${task.description || task.title}`;
  }

  try {
    const { contextText } = await assembleContext();
    const res = await apiAskGemini({
      mode: ragState.mode,
      taskType,
      prompt,
      context: contextText
    });

    const output = res.answer || 'AI đã hoàn tất xử lý nhưng chưa trả về nội dung.';
    ragState.lastDraftText = action === 'shift_report_mail' ? output : ragState.lastDraftText;

    appendAssistantLog('user', `[Tự động từ Kanban] ${task.title} (gán cho ${agent})`, `Kích hoạt: Đang thực hiện`);
    appendAssistantLog('ai', output, `${agent} • Hoàn tất tự động`);
    speakIfEnabled(`${agent} đã hoàn tất tác vụ ${task.title}`);

    if (action === 'shift_report_mail' && typeof openShift3Confirm === 'function') {
      if (openAssistant) await openAssistant();
      openShift3Confirm();
    } else if (notify) {
      notify(`${agent} đã hoàn tất "${task.title}". Bấm "Xem kết quả" hoặc mở Elon Musk để xem.`);
    }

    return { ok: true, output };
  } catch (err) {
    appendAssistantLog('ai', `[Lỗi AI ${agent}]: ${err.message}`, 'Cảnh báo');
    return { ok: false, output: err.message };
  }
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

export async function openAssistantDrawer() {
  await ensureRagLoaded();
  renderDeepList();
  renderChatLog();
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
  document.getElementById('mail-subject').value = `Báo cáo chốt Ca 3 — Ngày ${dateVn}`;
  document.getElementById('mail-body').value = ragState.lastDraftText || [
    `Kính gửi Ban Quản đốc,`,
    ``,
    `Báo cáo chốt ${shift.name} (${shift.range}) ngày ${dateVn}:`,
    `1. Khu Nghiền (Loesche LM35.3 & 53.3 — PC40 / PCB40): [CẦN BỔ SUNG]`,
    `2. 4 file Excel ổ Z:: đã đối chiếu trạng thái trên hệ thống.`,
    `3. Tồn đọng bàn giao ca sáng: ${state.tasks.filter((t) => t.status !== 'done').length} mục đang mở trên Kanban.`,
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

export function initAssistantBindings({ notify, openBackdrop, closeModal }) {
  const compactBtn = document.getElementById('rag-mode-compact');
  const deepBtn = document.getElementById('rag-mode-deep');
  const deepPanel = document.getElementById('rag-deep-panel');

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
          `Soạn bản nháp email chốt Ca 3 ngày ${formatDateVn()} gồm: tóm tắt Khu Nghiền (Loesche LM35.3 — PC40/PCB40), trạng thái đối chiếu 4 file Excel ổ Z:, và tồn đọng bàn giao (${openTasks} việc mở). Không tự bịa số liệu.`,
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
      notify(res.message || 'Đã tạo bản nháp mail chốt Ca 3.');
      closeModal('mail-confirm-modal');
    } catch (err) {
      notify(`Lỗi tạo nháp mail: ${err.message}`, 'error');
      btn.disabled = false;
    }
  });
}
