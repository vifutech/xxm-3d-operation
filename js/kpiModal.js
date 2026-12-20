/**
 * VICEM 3D Operational Hub — Monthly KPI 13 Employees Reminder Modal
 * Tách khỏi vòng xoay 3D; chỉ hiển thị cảnh báo/nút nhắc nhở định kỳ cuối tháng.
 */

import { apiUpdateKpiItem } from './api.js';
import { escapeHtml, isEndOfMonthWindow } from './config.js';
import { state } from './state.js';

export function renderKpiReminderBadge() {
  const win = isEndOfMonthWindow();
  const dot = document.getElementById('kpi-reminder-dot');
  const incomplete = state.kpiItems.filter((it) => !it.excelFilled || !it.zaloSent).length;
  if (dot) {
    dot.classList.toggle('hidden', !(win.active && incomplete > 0));
  }
}

export function renderKpiModal(notify) {
  const tbody = document.getElementById('kpi-table-body');
  const summaryEl = document.getElementById('kpi-summary-text');
  const banner = document.getElementById('kpi-month-banner');
  const bannerText = document.getElementById('kpi-month-banner-text');
  if (!tbody) return;

  const win = isEndOfMonthWindow();
  const filledCount = state.kpiItems.filter((i) => i.excelFilled).length;
  const sentCount = state.kpiItems.filter((i) => i.zaloSent).length;

  if (summaryEl) {
    summaryEl.textContent = `${filledCount}/${state.kpiItems.length} đã điền Excel • ${sentCount}/${state.kpiItems.length} đã gửi Zalo`;
  }

  if (banner && bannerText) {
    if (win.active) {
      banner.classList.remove('hidden');
      bannerText.textContent = `Sắp chốt tháng ${win.monthKey} (còn ${win.remainingDays} ngày). Vui lòng hoàn tất điền 13 file KPI cá nhân trước khi gửi Zalo.`;
    } else {
      banner.classList.add('hidden');
    }
  }

  tbody.innerHTML = state.kpiItems.map((item) => `
    <tr>
      <td><strong>${escapeHtml(item.slotId)}</strong></td>
      <td>${escapeHtml(item.label)}</td>
      <td style="font-size:0.74rem;color:var(--text-secondary)">${escapeHtml(item.fileHint || '')}</td>
      <td style="text-align:center">
        <input type="checkbox" class="js-kpi-excel" data-slot="${escapeHtml(item.slotId)}" ${item.excelFilled ? 'checked' : ''} />
      </td>
      <td style="text-align:center">
        <input type="checkbox" class="js-kpi-zalo" data-slot="${escapeHtml(item.slotId)}" ${item.zaloSent ? 'checked' : ''} />
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('.js-kpi-excel').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const slotId = cb.getAttribute('data-slot');
      const item = state.kpiItems.find((i) => i.slotId === slotId);
      if (!item) return;
      item.excelFilled = cb.checked;
      renderKpiModal(notify);
      renderKpiReminderBadge();
      try {
        await apiUpdateKpiItem({ slotId, excelFilled: cb.checked });
      } catch (err) {
        item.excelFilled = !cb.checked;
        renderKpiModal(notify);
        if (notify) notify(`Lỗi lưu KPI: ${err.message}`, 'error');
      }
    });
  });

  tbody.querySelectorAll('.js-kpi-zalo').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const slotId = cb.getAttribute('data-slot');
      const item = state.kpiItems.find((i) => i.slotId === slotId);
      if (!item) return;
      item.zaloSent = cb.checked;
      renderKpiModal(notify);
      renderKpiReminderBadge();
      try {
        await apiUpdateKpiItem({ slotId, zaloSent: cb.checked });
      } catch (err) {
        item.zaloSent = !cb.checked;
        renderKpiModal(notify);
        if (notify) notify(`Lỗi lưu KPI: ${err.message}`, 'error');
      }
    });
  });
}

export function initKpiBindings({ notify }) {
  document.getElementById('kpi-copy-zalo-btn')?.addEventListener('click', async () => {
    const win = isEndOfMonthWindow();
    const lines = [
      `[Nhắc rà soát KPI cá nhân tháng ${win.monthKey}]`,
      ...state.kpiItems.map((i) => {
        const s1 = i.excelFilled ? '✅ Excel' : '⏳ Chưa điền';
        const s2 = i.zaloSent ? '✅ Zalo' : '⏳ Chưa gửi';
        return `- ${i.slotId}: ${s1} | ${s2}`;
      })
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notify('Đã chép danh sách nhắc nhở KPI để gửi Zalo.');
    } catch {
      notify('Không thể tự chép. Vui lòng thử lại.', 'warn');
    }
  });
}
