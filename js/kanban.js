/**
 * XXM 3D OPERATION — 3-Column Drag & Drop Kanban + Visual Date Picker
 */

import { apiDeleteSkill, apiDeleteTask, apiMoveTask, apiUpsertSkill, apiUpsertTask } from './api.js?v=20261223d';
import { KANBAN_COLUMNS, escapeHtml, formatDueDisplay, formatErrorVi, formatMailTag, getTodayIso, isTaskOverdue, refreshIcons } from './config.js?v=20261223d';
import { emit, getNodeById, getSkillById, saveAiSkills, state } from './state.js';

let draggedTaskId = null;
let aiTriggerHandler = null;
let aiViewResultHandler = null;
let deleteRequestHandler = null;

function aiActionLabel(action) {
  const skill = getSkillById(action);
  if (skill && skill.id === action) return skill.name;
  return action || 'Tự động AI';
}

export function populateTaskSkillSelect() {
  const select = document.getElementById('task-ai-action');
  if (!select) return;
  const prev = select.value;
  select.innerHTML = state.aiSkills
    .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`)
    .join('');
  if (prev && state.aiSkills.some((s) => s.id === prev)) select.value = prev;
}

export function openSkillModal(selectedSkillId = null, notify = null) {
  const modal = document.getElementById('skill-modal');
  if (!modal) return;
  renderSkillList(selectedSkillId, notify);
  const first = (selectedSkillId && state.aiSkills.find((s) => s.id === selectedSkillId)) || state.aiSkills[0] || null;
  fillSkillForm(first);
  modal.classList.remove('hidden');
  refreshIcons();
}

function renderSkillList(activeId = null, notify = null) {
  const listEl = document.getElementById('skill-list');
  if (!listEl) return;
  listEl.innerHTML = state.aiSkills.map((s) => `
    <button type="button" class="chat-history-item ${s.id === activeId ? 'is-active' : ''}" data-pick-skill="${escapeHtml(s.id)}">
      <div class="chat-history-meta">
        <div class="chat-history-title">${escapeHtml(s.name)}</div>
        <div class="chat-history-time">${escapeHtml(s.defaultAgent || 'Antigravity')}${s.requireMailConfirm ? ' • Xác nhận mail' : ''}</div>
      </div>
    </button>
  `).join('');

  listEl.querySelectorAll('[data-pick-skill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-pick-skill');
      const sk = state.aiSkills.find((s) => s.id === id);
      if (sk) {
        fillSkillForm(sk);
        renderSkillList(id, notify);
      }
    });
  });
}

function fillSkillForm(skill = null) {
  document.getElementById('skill-id').value = skill ? skill.id : '';
  document.getElementById('skill-name').value = skill ? skill.name : '';
  document.getElementById('skill-agent').value = (skill && skill.defaultAgent) || 'Antigravity';
  document.getElementById('skill-confirm-mail').checked = Boolean(skill && skill.requireMailConfirm);
  document.getElementById('skill-prompt').value = skill ? skill.prompt : '';
  document.getElementById('skill-delete-btn')?.classList.toggle('hidden', !skill || state.aiSkills.length <= 1);
}

// Trạng thái bộ chọn ngày + giờ + phút trực quan
let dpViewYear = new Date().getFullYear();
let dpViewMonth = new Date().getMonth();
let dpSelectedDate = '';
let dpSelectedHour = '08';
let dpSelectedMinute = '00';
let dpHasTime = false;

function sourceLabel(source) {
  if (source === 'outlook' || source === 'mail') return 'Mail';
  if (source === 'zalo') return 'Zalo';
  return 'Nhập tay';
}

function isMailSource(source) {
  return source === 'outlook' || source === 'mail';
}

function priorityLabel(p) {
  if (p === 'high') return 'Gấp';
  if (p === 'low') return 'Thấp';
  return 'TB';
}

function formatDisplayDate(iso) {
  if (!iso) return 'Chọn ngày...';
  const parts = String(iso).slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function addDaysIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDueParts(val) {
  if (!val) return { date: '', hour: '08', minute: '00', hasTime: false };
  const m = String(val).trim().match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return { date: '', hour: '08', minute: '00', hasTime: false };
  return { date: m[1], hour: m[2] || '08', minute: m[3] || '00', hasTime: Boolean(m[2]) };
}

function setDueDateValue(val) {
  const hidden = document.getElementById('task-due');
  const display = document.getElementById('task-due-display');
  const clean = String(val || '').trim();
  if (hidden) hidden.value = clean;
  if (display) display.textContent = formatDueDisplay(clean, false);
}

function syncDueFromParts() {
  if (!dpSelectedDate) {
    setDueDateValue('');
    return;
  }
  const hh = String(dpSelectedHour || '08').padStart(2, '0');
  const mm = String(dpSelectedMinute || '00').padStart(2, '0');
  setDueDateValue(dpHasTime ? `${dpSelectedDate} ${hh}:${mm}` : dpSelectedDate);
}

function positionDatePickerPopover() {
  const pop = document.getElementById('task-calendar-pop');
  const trigger = document.getElementById('task-due-trigger');
  if (!pop || !trigger) return;

  const rect = trigger.getBoundingClientRect();
  const popW = 268;
  const estH = pop.offsetHeight || 318;
  const pad = 10;

  let left = rect.left;
  if (left + popW > window.innerWidth - pad) {
    left = window.innerWidth - popW - pad;
  }
  if (left < pad) left = pad;

  let top = rect.bottom + 6;
  if (top + estH > window.innerHeight - pad) {
    const above = rect.top - estH - 6;
    top = above >= pad ? above : Math.max(pad, window.innerHeight - estH - pad);
  }

  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function renderDatePicker() {
  const pop = document.getElementById('task-calendar-pop');
  if (!pop) return;

  const todayIso = getTodayIso();
  const firstDay = new Date(dpViewYear, dpViewMonth, 1);
  // Thứ 2 là cột 0, CN là cột 6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(dpViewYear, dpViewMonth + 1, 0).getDate();

  const monthLabel = `T${dpViewMonth + 1} / ${dpViewYear}`;
  const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

  let cells = weekdays.map((w) => `<div class="dp-weekday">${w}</div>`).join('');
  for (let i = 0; i < startOffset; i++) {
    cells += `<div class="dp-day is-empty"></div>`;
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${dpViewYear}-${String(dpViewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const cls = ['dp-day'];
    if (iso === todayIso) cls.push('is-today');
    if (iso === dpSelectedDate) cls.push('is-selected');
    cells += `<button type="button" class="${cls.join(' ')}" data-dp-iso="${iso}">${d}</button>`;
  }

  const hourOpts = Array.from({ length: 24 }, (_, i) => {
    const v = String(i).padStart(2, '0');
    return `<option value="${v}" ${v === dpSelectedHour ? 'selected' : ''}>${v}</option>`;
  }).join('');
  const minOpts = Array.from({ length: 60 }, (_, i) => {
    const v = String(i).padStart(2, '0');
    return `<option value="${v}" ${v === dpSelectedMinute ? 'selected' : ''}>${v}</option>`;
  }).join('');

  pop.innerHTML = `
    <div class="dp-head">
      <button type="button" class="btn btn-sm btn-ghost" id="dp-prev-month" style="padding:2px 7px">&lsaquo;</button>
      <span>${monthLabel}</span>
      <div style="display:flex;gap:2px;align-items:center">
        <button type="button" class="btn btn-sm btn-ghost" id="dp-clear-date" title="Bỏ chọn hạn xử lý" style="padding:2px 6px;font-size:0.78rem">&times;</button>
        <button type="button" class="btn btn-sm btn-ghost" id="dp-next-month" style="padding:2px 7px">&rsaquo;</button>
      </div>
    </div>
    <div class="dp-grid">${cells}</div>
    <div class="dp-time-row">
      <span class="dp-time-label">Giờ / Phút:</span>
      <div class="dp-time-controls">
        <select id="dp-hour" class="dp-time-select" aria-label="Giờ">${hourOpts}</select>
        <span class="dp-time-sep">:</span>
        <select id="dp-minute" class="dp-time-select" aria-label="Phút">${minOpts}</select>
      </div>
      <button type="button" id="dp-done-btn" class="btn btn-sm btn-primary" style="padding:4px 10px;font-size:0.74rem">Xong</button>
    </div>
  `;

  pop.querySelector('#dp-prev-month')?.addEventListener('click', () => {
    dpViewMonth--;
    if (dpViewMonth < 0) { dpViewMonth = 11; dpViewYear--; }
    renderDatePicker();
  });
  pop.querySelector('#dp-next-month')?.addEventListener('click', () => {
    dpViewMonth++;
    if (dpViewMonth > 11) { dpViewMonth = 0; dpViewYear++; }
    renderDatePicker();
  });
  pop.querySelector('#dp-clear-date')?.addEventListener('click', () => {
    dpSelectedDate = '';
    dpHasTime = false;
    setDueDateValue('');
    pop.classList.add('hidden');
  });
  pop.querySelectorAll('[data-dp-iso]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dpSelectedDate = btn.getAttribute('data-dp-iso') || '';
      dpHasTime = true;
      syncDueFromParts();
      renderDatePicker();
    });
  });
  pop.querySelector('#dp-hour')?.addEventListener('change', (e) => {
    dpSelectedHour = e.target.value;
    if (!dpSelectedDate) dpSelectedDate = getTodayIso();
    dpHasTime = true;
    syncDueFromParts();
  });
  pop.querySelector('#dp-minute')?.addEventListener('change', (e) => {
    dpSelectedMinute = e.target.value;
    if (!dpSelectedDate) dpSelectedDate = getTodayIso();
    dpHasTime = true;
    syncDueFromParts();
  });
  pop.querySelector('#dp-done-btn')?.addEventListener('click', () => {
    if (dpSelectedDate) syncDueFromParts();
    pop.classList.add('hidden');
  });
}

function matchesFilters(task) {
  if (state.kanbanFilterNode !== 'all' && task.nodeId !== state.kanbanFilterNode) return false;
  if (state.kanbanFilterStatus === 'overdue') {
    if (!isTaskOverdue(task)) return false;
  } else if (state.kanbanFilterStatus !== 'all' && task.status !== state.kanbanFilterStatus) {
    return false;
  }
  if (state.kanbanFilterSource !== 'all') {
    if (state.kanbanFilterSource === 'outlook') {
      if (!isMailSource(task.source)) return false;
    } else if (task.source !== state.kanbanFilterSource) {
      return false;
    }
  }
  const q = state.kanbanSearch.trim().toLowerCase();
  if (q) {
    const hay = `${task.title} ${task.description} ${task.assignee}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export function renderKanbanFilters() {
  const select = document.getElementById('kanban-node-filter');
  if (select) {
    const opts = [`<option value="all">Tất cả cụm (${state.tasks.length})</option>`];
    state.nodes.forEach((n) => {
      const count = state.tasks.filter((t) => t.nodeId === n.id).length;
      opts.push(`<option value="${escapeHtml(n.id)}">${escapeHtml(n.name)} (${count})</option>`);
    });
    select.innerHTML = opts.join('');
    select.value = state.kanbanFilterNode || 'all';
  }
  const stSelect = document.getElementById('kanban-status-filter');
  if (stSelect) stSelect.value = state.kanbanFilterStatus || 'all';
  const srcSelect = document.getElementById('kanban-source-filter');
  if (srcSelect) srcSelect.value = state.kanbanFilterSource || 'all';
}

export function renderKanbanBoard(onMoveToast) {
  const board = document.getElementById('kanban-board');
  if (!board) return;

  const filtered = state.tasks.filter(matchesFilters);

  board.innerHTML = KANBAN_COLUMNS.map((col, colIdx) => {
    const colTasks = filtered.filter((t) => t.status === col.id);
    const cardsHtml = colTasks.map((t) => {
      const node = getNodeById(t.nodeId);
      const overdue = isTaskOverdue(t);
      const prevCol = colIdx > 0 ? KANBAN_COLUMNS[colIdx - 1].id : null;
      const nextCol = colIdx < KANBAN_COLUMNS.length - 1 ? KANBAN_COLUMNS[colIdx + 1].id : null;
      const statusClass = `is-status-${t.status || 'todo'}`;

      const showNodeTag = state.kanbanFilterNode === 'all' && node;
      const showPriorityTag = t.priority === 'high' || t.priority === 'low';
      const showSourceTag = isMailSource(t.source) || t.source === 'zalo';

      return `
        <article class="task-card ${statusClass} ${overdue ? 'is-overdue' : ''}" draggable="true" data-task-id="${escapeHtml(t.id)}">
          <div class="task-card-title">${escapeHtml(t.title)}</div>
          ${t.description ? `<div class="task-card-desc">${escapeHtml(t.description)}</div>` : ''}
          <div class="task-card-foot">
            <div class="task-card-tags">
              ${showNodeTag ? `<span class="tag">${escapeHtml(node.shortName || node.name)}</span>` : ''}
              ${showPriorityTag ? `<span class="tag tag-${escapeHtml(t.priority)}">${priorityLabel(t.priority)}</span>` : ''}
              ${showSourceTag ? (isMailSource(t.source) ? `<span class="tag tag-outlook">${escapeHtml(formatMailTag(t))}</span>` : `<span class="tag">Zalo</span>`) : ''}
              ${t.aiAgent ? `<span class="tag tag-ai ${t.aiStatus === 'running' ? 'is-running' : (t.aiStatus === 'completed' ? 'is-done' : '')}" title="${escapeHtml(aiActionLabel(t.aiAction))}">${t.aiStatus === 'running' ? '⚡ ' : ''}${escapeHtml(t.aiAgent)}</span>` : ''}
              ${overdue ? `<span class="tag tag-overdue">Trễ ${escapeHtml(formatDueDisplay(t.dueDate, true))}</span>` : (t.dueDate ? `<span class="tag">${escapeHtml(formatDueDisplay(t.dueDate, true))}</span>` : '')}
            </div>
            <div class="task-card-actions" style="gap:4px">
              <button type="button" class="task-icon-btn js-edit-task" data-task-id="${escapeHtml(t.id)}" title="Sửa công việc">
                <i data-lucide="pencil" class="ic-blue"></i>
              </button>
              <button type="button" class="task-icon-btn js-delete-task" data-task-id="${escapeHtml(t.id)}" title="Xóa công việc">
                <i data-lucide="trash-2" class="ic-red"></i>
              </button>
              ${t.aiResult ? `<button type="button" class="task-icon-btn js-view-ai-result" data-task-id="${escapeHtml(t.id)}" title="Xem kết quả AI">
                <i data-lucide="sparkles" class="ic-purple"></i>
              </button>` : ''}
              ${prevCol ? `<button type="button" class="task-icon-btn js-move-task" data-task-id="${escapeHtml(t.id)}" data-target-status="${prevCol}" title="Chuyển về cột trước">
                <i data-lucide="arrow-left"></i>
              </button>` : ''}
              ${nextCol ? `<button type="button" class="task-icon-btn js-move-task" data-task-id="${escapeHtml(t.id)}" data-target-status="${nextCol}" title="Chuyển sang cột tiếp">
                <i data-lucide="arrow-right"></i>
              </button>` : ''}
            </div>
          </div>
        </article>
      `;
    }).join('');

    return `
      <div class="kanban-col" data-col-status="${col.id}">
        <div class="kanban-col-head">
          <span style="display:flex;align-items:center;gap:7px">
            <span style="width:9px;height:9px;border-radius:99px;background:${col.accent};box-shadow:0 0 8px ${col.accent}"></span>
            <span>${escapeHtml(col.title)}</span>
          </span>
          <span class="tag">${colTasks.length}</span>
        </div>
        <div class="kanban-col-body">
          ${cardsHtml || `<div style="font-size:0.76rem;color:var(--text-muted);text-align:center;padding:24px 8px">Chưa có công việc</div>`}
        </div>
      </div>
    `;
  }).join('');

  board.querySelectorAll('.task-card').forEach((card) => {
    card.addEventListener('dragstart', (ev) => {
      draggedTaskId = card.getAttribute('data-task-id');
      card.classList.add('is-dragging');
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', draggedTaskId || '');
      }
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      draggedTaskId = null;
      board.querySelectorAll('.kanban-col').forEach((c) => c.classList.remove('is-dragover'));
    });
  });

  board.querySelectorAll('.kanban-col').forEach((colEl) => {
    const targetStatus = colEl.getAttribute('data-col-status');
    colEl.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      colEl.classList.add('is-dragover');
    });
    colEl.addEventListener('dragleave', () => {
      colEl.classList.remove('is-dragover');
    });
    colEl.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      colEl.classList.remove('is-dragover');
      const taskId = draggedTaskId || (ev.dataTransfer ? ev.dataTransfer.getData('text/plain') : '');
      if (taskId && targetStatus) {
        await moveTaskWithSync(taskId, targetStatus, onMoveToast);
      }
    });
  });

  board.querySelectorAll('.js-move-task').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const taskId = btn.getAttribute('data-task-id');
      const targetStatus = btn.getAttribute('data-target-status');
      if (taskId && targetStatus) {
        await moveTaskWithSync(taskId, targetStatus, onMoveToast);
      }
    });
  });

  board.querySelectorAll('.js-edit-task').forEach((btn) => {
    btn.addEventListener('click', () => {
      const taskId = btn.getAttribute('data-task-id');
      const task = state.tasks.find((t) => t.id === taskId);
      if (task) openTaskModal(task);
    });
  });

  board.querySelectorAll('.js-delete-task').forEach((btn) => {
    btn.addEventListener('click', () => {
      const taskId = btn.getAttribute('data-task-id');
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) return;
      if (typeof deleteRequestHandler === 'function') {
        deleteRequestHandler(task);
        return;
      }
      apiDeleteTask(taskId).then(() => {
        state.tasks = state.tasks.filter((t) => t.id !== taskId);
        emit('tasks');
        if (onMoveToast) onMoveToast('Đã xóa công việc.');
      }).catch((err) => {
        if (onMoveToast) onMoveToast(`Lỗi xóa việc: ${err.message}`, 'error');
      });
    });
  });

  board.querySelectorAll('.js-view-ai-result').forEach((btn) => {
    btn.addEventListener('click', () => {
      const taskId = btn.getAttribute('data-task-id');
      const task = state.tasks.find((t) => t.id === taskId);
      if (task && typeof aiViewResultHandler === 'function') {
        aiViewResultHandler(task);
      }
    });
  });

  refreshIcons();
}

export async function moveTaskWithSync(taskId, newStatus, notify) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task || task.status === newStatus) return;

  const oldStatus = task.status;
  task.status = newStatus;
  task.updatedAt = new Date().toISOString();
  emit('tasks');

  try {
    await apiMoveTask(taskId, newStatus);
    if (notify) notify(`Đã chuyển trạng thái "${task.title}"`);
  } catch (err) {
    task.status = oldStatus;
    emit('tasks');
    if (notify) notify(`Lỗi đồng bộ: ${err.message}`, 'error');
    return;
  }

  // Khi kéo thẻ có gán AI sang cột "Đang thực hiện" -> AI tự động thực thi
  if (newStatus === 'in_progress' && task.aiAgent && task.aiStatus !== 'running' && typeof aiTriggerHandler === 'function') {
    task.aiStatus = 'running';
    emit('tasks');
    if (notify) notify(`${task.aiAgent} đang tự thực hiện "${task.title}"...`, 'info');
    try {
      const res = await aiTriggerHandler(task);
      task.aiStatus = res && res.ok ? 'completed' : 'error';
      task.aiResult = (res && res.output) || '';
      task.updatedAt = new Date().toISOString();
      await apiUpsertTask(task);
    } catch (err) {
      task.aiStatus = 'error';
      task.aiResult = err.message;
    } finally {
      emit('tasks');
    }
  }
}

export function populateTaskNodeSelect() {
  const select = document.getElementById('task-node');
  if (!select) return;
  select.innerHTML = state.nodes
    .map((n) => `<option value="${escapeHtml(n.id)}">${escapeHtml(n.name)}</option>`)
    .join('');
}

export function openTaskModal(task = null, defaultNodeId = null, lockNode = false) {
  populateTaskNodeSelect();
  populateTaskSkillSelect();
  const modal = document.getElementById('task-modal');
  const titleEl = document.getElementById('task-modal-title');
  const delBtn = document.getElementById('task-delete-btn');
  const calPop = document.getElementById('task-calendar-pop');
  const nodeField = document.getElementById('task-node-field');
  const nodeStatusRow = document.getElementById('task-node-status-row');
  const lockedBadge = document.getElementById('task-node-locked-badge');
  if (!modal) return;

  const targetNodeId = task ? task.nodeId : (defaultNodeId || (state.nodes[0]?.id || 'ban-quan-doc'));
  const shouldLock = !task && Boolean(defaultNodeId) && lockNode;

  document.getElementById('task-id').value = task ? task.id : '';
  document.getElementById('task-title').value = task ? task.title : '';
  document.getElementById('task-node').value = targetNodeId;
  document.getElementById('task-status').value = task ? task.status : 'todo';
  document.getElementById('task-priority').value = task ? task.priority : 'medium';

  // Khi thêm việc ngay trong 1 cụm cụ thể -> ẩn ô chọn cụm và hiểu mặc định cụm đó
  if (nodeField) nodeField.classList.toggle('hidden', shouldLock);
  if (nodeStatusRow) nodeStatusRow.style.gridTemplateColumns = shouldLock ? '1fr' : '';
  if (lockedBadge) {
    if (shouldLock) {
      const node = getNodeById(targetNodeId);
      lockedBadge.textContent = node ? node.name : targetNodeId;
      lockedBadge.classList.remove('hidden');
      if (node && node.color) {
        lockedBadge.style.borderColor = node.color;
        lockedBadge.style.color = node.color;
      }
    } else {
      lockedBadge.classList.add('hidden');
    }
  }

  const dueRaw = task ? (task.dueDate || '') : '';
  const dueParts = parseDueParts(dueRaw);
  dpSelectedDate = dueParts.date;
  dpSelectedHour = dueParts.hour;
  dpSelectedMinute = dueParts.minute;
  dpHasTime = dueParts.hasTime;
  setDueDateValue(dueRaw);
  const initDate = dpSelectedDate ? new Date(dpSelectedDate + 'T00:00:00') : new Date();
  if (!isNaN(initDate.getTime())) {
    dpViewYear = initDate.getFullYear();
    dpViewMonth = initDate.getMonth();
  }
  calPop?.classList.add('hidden');

  const srcVal = task ? (isMailSource(task.source) ? 'mail' : (task.source || 'manual')) : 'zalo';
  document.getElementById('task-source').value = srcVal;
  document.getElementById('task-assignee').value = task ? (task.assignee || '') : '';
  document.getElementById('task-desc').value = task ? (task.description || '') : '';

  const aiEnabledEl = document.getElementById('task-ai-enabled');
  const aiOptsEl = document.getElementById('task-ai-options');
  const hasAi = Boolean(task && task.aiAgent);
  if (aiEnabledEl) aiEnabledEl.checked = hasAi;
  if (aiOptsEl) aiOptsEl.classList.toggle('hidden', !hasAi);
  document.getElementById('task-ai-agent').value = (task && task.aiAgent) || 'Antigravity';
  document.getElementById('task-ai-action').value = (task && task.aiAction) || (state.aiSkills[0]?.id || 'shift_report_mail');

  if (titleEl) titleEl.textContent = task ? 'Chỉnh sửa công việc' : 'Thêm công việc mới';
  if (delBtn) delBtn.classList.toggle('hidden', !task);

  modal.classList.remove('hidden');
  refreshIcons();
  setTimeout(() => document.getElementById('task-title')?.focus(), 40);
}

export function initKanbanBindings({ notify, openModalBackdrop, closeModal, onAiTaskTrigger, onViewAiResult, onRequestDelete }) {
  aiTriggerHandler = onAiTaskTrigger || null;
  aiViewResultHandler = onViewAiResult || null;
  deleteRequestHandler = onRequestDelete || null;

  document.getElementById('task-ai-enabled')?.addEventListener('change', (e) => {
    document.getElementById('task-ai-options')?.classList.toggle('hidden', !e.target.checked);
  });

  document.getElementById('kanban-node-filter')?.addEventListener('change', (e) => {
    state.kanbanFilterNode = e.target.value || 'all';
    renderKanbanBoard(notify);
  });

  document.getElementById('kanban-status-filter')?.addEventListener('change', (e) => {
    state.kanbanFilterStatus = e.target.value || 'all';
    renderKanbanBoard(notify);
  });

  document.getElementById('kanban-source-filter')?.addEventListener('change', (e) => {
    state.kanbanFilterSource = e.target.value || 'all';
    renderKanbanBoard(notify);
  });

  document.getElementById('kanban-search')?.addEventListener('input', (e) => {
    state.kanbanSearch = e.target.value || '';
    renderKanbanBoard(notify);
  });

  document.getElementById('task-due-trigger')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const pop = document.getElementById('task-calendar-pop');
    if (!pop) return;
    const isHidden = pop.classList.contains('hidden');
    if (isHidden) {
      renderDatePicker();
      pop.classList.remove('hidden');
      positionDatePickerPopover();
      requestAnimationFrame(positionDatePickerPopover);
    } else {
      pop.classList.add('hidden');
    }
  });

  window.addEventListener('resize', () => {
    document.getElementById('task-calendar-pop')?.classList.add('hidden');
  });
  document.getElementById('task-form')?.addEventListener('scroll', () => {
    document.getElementById('task-calendar-pop')?.classList.add('hidden');
  }, { passive: true });

  document.addEventListener('click', (ev) => {
    const pop = document.getElementById('task-calendar-pop');
    if (!pop || pop.classList.contains('hidden')) return;
    if (!ev.target.closest('.datepicker-wrap') && !ev.target.closest('#task-calendar-pop')) {
      pop.classList.add('hidden');
    }
  });

  document.getElementById('kanban-add-task-btn')?.addEventListener('click', () => {
    const defNode = state.kanbanFilterNode !== 'all' ? state.kanbanFilterNode : null;
    openModalBackdrop();
    openTaskModal(null, defNode, Boolean(defNode));
  });

  document.getElementById('task-edit-skill-btn')?.addEventListener('click', () => {
    const selectedId = document.getElementById('task-ai-action')?.value || null;
    openSkillModal(selectedId, notify);
  });

  document.getElementById('skill-new-btn')?.addEventListener('click', () => {
    fillSkillForm(null);
    renderSkillList(null, notify);
    document.getElementById('skill-name')?.focus();
  });

  document.getElementById('skill-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const id = document.getElementById('skill-id').value.trim() || `skill_${Date.now().toString(36)}`;
    const skill = {
      id,
      name: document.getElementById('skill-name').value.trim(),
      defaultAgent: document.getElementById('skill-agent').value,
      requireMailConfirm: Boolean(document.getElementById('skill-confirm-mail').checked),
      prompt: document.getElementById('skill-prompt').value.trim(),
      updatedAt: new Date().toISOString()
    };
    if (!skill.name || !skill.prompt) return;

    const btn = document.getElementById('skill-save-btn');
    if (btn) btn.disabled = true;
    try {
      const res = await apiUpsertSkill(skill);
      const saved = res.skill || skill;
      const next = [...state.aiSkills];
      const idx = next.findIndex((s) => s.id === saved.id);
      if (idx >= 0) next[idx] = saved;
      else next.push(saved);
      saveAiSkills(next);
      populateTaskSkillSelect();
      document.getElementById('task-ai-action').value = saved.id;
      renderSkillList(saved.id, notify);
      fillSkillForm(saved);
      notify(`Đã lưu Skill "${saved.name}".`);
    } catch (err) {
      notify(`Lỗi lưu Skill: ${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('skill-delete-btn')?.addEventListener('click', async () => {
    const id = document.getElementById('skill-id').value.trim();
    if (!id || state.aiSkills.length <= 1) return;
    try {
      await apiDeleteSkill(id);
      saveAiSkills(state.aiSkills.filter((s) => s.id !== id));
      populateTaskSkillSelect();
      renderSkillList(state.aiSkills[0]?.id || null, notify);
      fillSkillForm(state.aiSkills[0] || null);
      notify('Đã xóa Skill.');
    } catch (err) {
      notify(`Lỗi xóa Skill: ${err.message}`, 'error');
    }
  });

  document.getElementById('task-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const saveBtn = document.getElementById('task-save-btn');
    const id = document.getElementById('task-id').value.trim();
    const existing = id ? state.tasks.find((t) => t.id === id) : null;
    const aiEnabled = Boolean(document.getElementById('task-ai-enabled')?.checked);
    const payload = {
      id: id || undefined,
      title: document.getElementById('task-title').value.trim(),
      nodeId: document.getElementById('task-node').value,
      status: document.getElementById('task-status').value,
      priority: document.getElementById('task-priority').value,
      dueDate: document.getElementById('task-due').value,
      source: document.getElementById('task-source').value,
      assignee: document.getElementById('task-assignee').value.trim(),
      description: document.getElementById('task-desc').value.trim(),
      aiAgent: aiEnabled ? document.getElementById('task-ai-agent').value : '',
      aiAction: aiEnabled ? document.getElementById('task-ai-action').value : '',
      aiStatus: aiEnabled ? ((existing && existing.aiStatus) || 'idle') : '',
      aiResult: aiEnabled ? ((existing && existing.aiResult) || '') : ''
    };

    if (!payload.title) return;
    if (saveBtn) saveBtn.disabled = true;
    try {
      const res = await apiUpsertTask(payload);
      const saved = res.task;
      const idx = state.tasks.findIndex((t) => t.id === saved.id);
      if (idx >= 0) state.tasks[idx] = saved;
      else state.tasks.unshift(saved);

      emit('tasks');
      closeModal('task-modal');
      notify(id ? 'Đã cập nhật công việc.' : 'Đã thêm công việc mới.');
    } catch (err) {
      notify(`Không lưu được: ${err.message}`, 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  document.getElementById('task-delete-btn')?.addEventListener('click', () => {
    const id = document.getElementById('task-id').value.trim();
    const task = state.tasks.find((t) => t.id === id);
    if (!task) return;
    if (typeof deleteRequestHandler === 'function') {
      deleteRequestHandler(task, () => closeModal('task-modal'));
      return;
    }
    apiDeleteTask(id).then(() => {
      state.tasks = state.tasks.filter((t) => t.id !== id);
      emit('tasks');
      closeModal('task-modal');
      notify('Đã xóa công việc.');
    }).catch((err) => {
      notify(`Lỗi xóa việc: ${err.message}`, 'error');
    });
  });
}
