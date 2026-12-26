/**
 * XXM 3D OPERATION — Safe Markdown, Chart.js, SVG & File Export Renderer for Gemini Chat
 * - Chuyển Markdown sang HTML sạch (escape HTML trước khi format inline để chống XSS).
 * - Hỗ trợ khối đặc biệt: ```chart (Chart.js + tải PNG), ```svg (vector đã lọc an toàn + tải SVG/PNG),
 *   ```file:ten_file.ext (tải .xlsx/.csv/.doc/.txt/.md/.json/.html), bảng Markdown (tải Excel).
 */

import { escapeHtml } from './config.js?v=20261226c';

const CHART_PALETTE = [
  '#38bdf8', '#22c55e', '#f59e0b', '#a855f7',
  '#ef4444', '#06b6d4', '#f97316', '#eab308',
  '#ec4899', '#14b8a6'
];

const artifactStore = {
  charts: new Map(),
  svgs: new Map(),
  files: new Map(),
  tables: new Map(),
  codes: new Map()
};

const activeChartInstances = [];

function resetStores() {
  artifactStore.charts.clear();
  artifactStore.svgs.clear();
  artifactStore.files.clear();
  artifactStore.tables.clear();
  artifactStore.codes.clear();
}

export function destroyChatCharts() {
  while (activeChartInstances.length > 0) {
    const ch = activeChartInstances.pop();
    try { ch.destroy(); } catch {}
  }
}

function isDarkTheme() {
  return document.documentElement.getAttribute('data-theme') !== 'light';
}

function sanitizeFileName(name, fallback = 'gemini-output.txt') {
  const clean = String(name || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .slice(0, 96);
  return clean || fallback;
}

function formatBytes(len) {
  if (len < 1024) return `${len} B`;
  if (len < 1024 * 1024) return `${(len / 1024).toFixed(1)} KB`;
  return `${(len / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeSvg(rawSvg) {
  const str = String(rawSvg || '').trim();
  const start = str.indexOf('<svg');
  const end = str.lastIndexOf('</svg>');
  if (start < 0 || end < 0) return '';
  const slice = str.slice(start, end + 6);

  try {
    const doc = new DOMParser().parseFromString(slice, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return '';
    const svg = doc.documentElement;
    if (!svg || svg.tagName.toLowerCase() !== 'svg') return '';

    const blockedTags = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video'];
    blockedTags.forEach((tag) => {
      svg.querySelectorAll(tag).forEach((n) => n.remove());
    });

    svg.querySelectorAll('*').forEach((el) => {
      Array.from(el.attributes).forEach((attr) => {
        const an = attr.name.toLowerCase();
        const av = String(attr.value || '').trim();
        if (an.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if ((an === 'href' || an === 'xlink:href' || an === 'src') && av && !av.startsWith('#')) {
          el.removeAttribute(attr.name);
        } else if (/javascript:/i.test(av)) {
          el.removeAttribute(attr.name);
        }
      });
    });

    if (!svg.getAttribute('xmlns')) {
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }
    if (!svg.getAttribute('viewBox')) {
      const w = parseFloat(svg.getAttribute('width')) || 800;
      const h = parseFloat(svg.getAttribute('height')) || 500;
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    svg.setAttribute('role', 'img');
    return new XMLSerializer().serializeToString(svg);
  } catch {
    return '';
  }
}

function renderInlineMarkdown(text) {
  const codeTokens = [];
  let s = String(text || '')
    .replace(/\$([^$\n]{1,36})\$/g, (_, expr) => expr.replace(/[_^{}\\]/g, '').trim())
    .replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code class="chat-inline-code">${escapeHtml(code)}</code>`);
    return `\uE000CODE${idx}\uE001`;
  });

  s = escapeHtml(s);

  // Links [label](https://...)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => (
    `<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-md-link">${label}</a>`
  ));

  // Bold + italic, bold, italic, strike
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // Restore inline code
  s = s.replace(/\uE000CODE(\d+)\uE001/g, (_, idx) => codeTokens[Number(idx)] || '');
  return s;
}

function splitTableRow(line) {
  const trimmed = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line) {
  const t = String(line || '').trim();
  if (!t.includes('|') && !t.includes('-')) return false;
  const cells = splitTableRow(t);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function renderProseBlock(raw, msgIdx, stateObj) {
  const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^([-*_]){3,}$/.test(trimmed)) {
      out.push('<hr class="chat-md-hr" />');
      i++;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = Math.min(4, hMatch[1].length + 1);
      out.push(`<h${level} class="chat-md-h">${renderInlineMarkdown(hMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      out.push(`<blockquote class="chat-md-quote">${qLines.map(renderInlineMarkdown).join('<br />')}</blockquote>`);
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && !/^```/.test(lines[i].trim())) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const key = `t_${msgIdx}_${stateObj.seq++}`;
      artifactStore.tables.set(key, { headers, rows });
      const headHtml = headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join('');
      const bodyHtml = rows
        .map((r) => `<tr>${headers.map((_, ci) => `<td>${renderInlineMarkdown(r[ci] ?? '')}</td>`).join('')}</tr>`)
        .join('');
      out.push(`
        <div class="chat-table-card">
          <div class="chat-table-head">
            <span>Bảng dữ liệu (${rows.length} dòng)</span>
            <button type="button" class="chat-chip-btn js-export-table" data-table-key="${key}">Tải Excel</button>
          </div>
          <div class="chat-table-scroll">
            <table class="chat-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>
          </div>
        </div>
      `);
      continue;
    }

    // Unordered list
    if (/^([*\-•])\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^([*\-•])\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInlineMarkdown(lines[i].trim().replace(/^([*\-•])\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ul class="chat-md-list">${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInlineMarkdown(lines[i].trim().replace(/^\d+[.)]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ol class="chat-md-list is-ordered">${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^([-*_]){3,}$/.test(lines[i].trim()) &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('>') &&
      !/^([*\-•])\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    if (pLines.length > 0) {
      out.push(`<p class="chat-md-p">${pLines.map(renderInlineMarkdown).join('<br />')}</p>`);
    }
  }

  return out.join('');
}

function buildFenceHtml(langRaw, body, msgIdx, stateObj) {
  const lang = String(langRaw || '').trim();
  const lowLang = lang.toLowerCase();

  // Chart.js artifact
  if (lowLang === 'chart' || lowLang === 'chartjs') {
    const key = `c_${msgIdx}_${stateObj.seq++}`;
    let parsed = null;
    try {
      parsed = JSON.parse(String(body || '').trim());
    } catch {
      parsed = null;
    }
    artifactStore.charts.set(key, parsed);
    const title = (parsed && parsed.title) ? parsed.title : 'Biểu đồ';
    return `
      <div class="chat-artifact-card is-chart">
        <div class="chat-artifact-head">
          <span class="chat-artifact-title">${escapeHtml(title)}</span>
          <button type="button" class="chat-chip-btn js-dl-chart" data-chart-key="${key}">Tải PNG</button>
        </div>
        <div class="chat-chart-wrap">
          <canvas data-chart-key="${key}"></canvas>
        </div>
      </div>
    `;
  }

  // Sanitized SVG diagram / vector art
  if (lowLang === 'svg') {
    const cleanSvg = sanitizeSvg(body);
    if (!cleanSvg) {
      const codeKey = `cd_${msgIdx}_${stateObj.seq++}`;
      artifactStore.codes.set(codeKey, body);
      return `<div class="chat-code-card"><div class="chat-artifact-head"><span>SVG</span><button type="button" class="chat-chip-btn js-copy-code" data-code-key="${codeKey}">Sao chép</button></div><pre><code>${escapeHtml(body)}</code></pre></div>`;
    }
    const key = `s_${msgIdx}_${stateObj.seq++}`;
    artifactStore.svgs.set(key, cleanSvg);
    return `
      <div class="chat-artifact-card is-svg">
        <div class="chat-artifact-head">
          <span class="chat-artifact-title">Hình minh họa / Sơ đồ</span>
          <div class="chat-artifact-btns">
            <button type="button" class="chat-chip-btn js-dl-svg-png" data-svg-key="${key}">Tải PNG</button>
            <button type="button" class="chat-chip-btn js-dl-svg" data-svg-key="${key}">Tải SVG</button>
          </div>
        </div>
        <div class="chat-svg-wrap">${cleanSvg}</div>
      </div>
    `;
  }

  // Exportable file card: ```file:ten_file.xlsx
  if (lowLang.startsWith('file:')) {
    const filename = sanitizeFileName(lang.slice(5).trim(), 'gemini-export.txt');
    const content = String(body || '').replace(/\r\n/g, '\n');
    const key = `f_${msgIdx}_${stateObj.seq++}`;
    artifactStore.files.set(key, { filename, content });
    const ext = filename.includes('.') ? filename.split('.').pop().toUpperCase() : 'FILE';
    return `
      <div class="chat-file-card">
        <div class="chat-file-badge">${escapeHtml(ext)}</div>
        <div class="chat-file-info">
          <div class="chat-file-name">${escapeHtml(filename)}</div>
          <div class="chat-file-size">${formatBytes(new Blob([content]).size)}</div>
        </div>
        <button type="button" class="chat-chip-btn is-primary js-dl-file" data-file-key="${key}">Tải xuống</button>
      </div>
    `;
  }

  // Standard code block
  const codeKey = `cd_${msgIdx}_${stateObj.seq++}`;
  artifactStore.codes.set(codeKey, body);
  return `
    <div class="chat-code-card">
      <div class="chat-artifact-head">
        <span>${escapeHtml(lang || 'code')}</span>
        <button type="button" class="chat-chip-btn js-copy-code" data-code-key="${codeKey}">Sao chép</button>
      </div>
      <pre><code>${escapeHtml(body)}</code></pre>
    </div>
  `;
}

export function renderChatMarkdown(rawText, msgIdx = 0) {
  if (msgIdx === 0) resetStores();
  const src = String(rawText || '').replace(/\r\n/g, '\n');
  const stateObj = { seq: 0 };
  const fenceRx = /```([^\n`]*)\n([\s\S]*?)```/g;

  const html = [];
  let last = 0;
  let match;

  while ((match = fenceRx.exec(src)) !== null) {
    if (match.index > last) {
      html.push(renderProseBlock(src.slice(last, match.index), msgIdx, stateObj));
    }
    html.push(buildFenceHtml(match[1], match[2], msgIdx, stateObj));
    last = fenceRx.lastIndex;
  }
  if (last < src.length) {
    html.push(renderProseBlock(src.slice(last), msgIdx, stateObj));
  }

  return html.join('');
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeFileName(filename);
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}

function parseCsvRows(csvText) {
  const rows = [];
  const text = String(csvText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let row = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === '\t') {
      row.push(cur.trim());
      cur = '';
    } else if (ch === '\n') {
      row.push(cur.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cur = '';
    } else {
      cur += ch;
    }
  }
  row.push(cur.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  // Convert numeric strings neatly for Excel
  return rows.map((r) => r.map((cell) => {
    if (/^-?\d+(?:\.\d+)?$/.test(cell)) {
      const n = Number(cell);
      if (Number.isFinite(n) && cell.length < 15) return n;
    }
    return cell;
  }));
}

function rowsToXlsx(rows, filename, notify) {
  const safeName = sanitizeFileName(filename.endsWith('.xlsx') ? filename : `${filename.replace(/\.[^.]+$/, '')}.xlsx`);
  if (window.XLSX) {
    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.aoa_to_sheet(rows);
    const colWidths = [];
    rows.forEach((r) => {
      r.forEach((cell, idx) => {
        const len = String(cell ?? '').length;
        colWidths[idx] = Math.min(48, Math.max(colWidths[idx] || 10, len + 3));
      });
    });
    ws['!cols'] = colWidths.map((wch) => ({ wch }));
    window.XLSX.utils.book_append_sheet(wb, ws, 'DuLieu');
    window.XLSX.writeFile(wb, safeName);
    if (notify) notify(`Đã xuất file Excel: ${safeName}`);
    return;
  }
  // Fallback CSV UTF-8 BOM
  const csv = '\uFEFF' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  triggerBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), safeName.replace(/\.xlsx$/i, '.csv'));
  if (notify) notify('Đã xuất file CSV (trình duyệt chưa nạp thư viện XLSX).', 'warn');
}

function exportWordDoc(markdownText, filename, notify) {
  const safeName = sanitizeFileName(filename.endsWith('.doc') ? filename : `${filename.replace(/\.[^.]+$/, '')}.doc`);
  const bodyHtml = renderChatMarkdown(markdownText, 999);
  const docHtml = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="vi">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(safeName)}</title>
<style>
  body { font-family: "Be Vietnam Pro", Arial, sans-serif; font-size: 11pt; line-height: 1.5; color: #111827; }
  h2, h3, h4 { color: #0f172a; margin-top: 12pt; margin-bottom: 6pt; }
  table { border-collapse: collapse; width: 100%; margin: 10pt 0; }
  th, td { border: 1px solid #94a3b8; padding: 5pt 8pt; text-align: left; }
  th { background: #e2e8f0; }
  pre, code { background: #f1f5f9; font-family: Consolas, monospace; font-size: 9.5pt; }
  .chat-artifact-head, .chat-table-head, .chat-chip-btn { display: none; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
  triggerBlobDownload(new Blob(['\uFEFF', docHtml], { type: 'application/msword;charset=utf-8' }), safeName);
  if (notify) notify(`Đã xuất file Word: ${safeName}`);
}

function downloadFileArtifact(fileObj, notify) {
  const { filename, content } = fileObj;
  const ext = (filename.split('.').pop() || '').toLowerCase();

  if (ext === 'xlsx') {
    let rows = [];
    const trimmed = content.trim();
    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed);
        if (Array.isArray(arr) && arr.length > 0 && typeof arr[0] === 'object') {
          const keys = Object.keys(arr[0]);
          rows = [keys, ...arr.map((o) => keys.map((k) => o[k] ?? ''))];
        }
      } catch {}
    }
    if (rows.length === 0 && trimmed.includes('|')) {
      const mdLines = trimmed.split('\n').map((l) => l.trim()).filter((l) => l.includes('|') && !isTableSeparator(l));
      if (mdLines.length >= 2) rows = mdLines.map(splitTableRow);
    }
    if (rows.length === 0) rows = parseCsvRows(trimmed);
    rowsToXlsx(rows, filename, notify);
    return;
  }

  if (ext === 'doc' || ext === 'docx') {
    exportWordDoc(content, filename.replace(/\.docx$/i, '.doc'), notify);
    return;
  }

  if (ext === 'csv') {
    triggerBlobDownload(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }), filename);
    if (notify) notify(`Đã tải file: ${filename}`);
    return;
  }

  const mimeMap = {
    json: 'application/json;charset=utf-8',
    html: 'text/html;charset=utf-8',
    md: 'text/markdown;charset=utf-8',
    svg: 'image/svg+xml;charset=utf-8'
  };
  triggerBlobDownload(new Blob([content], { type: mimeMap[ext] || 'text/plain;charset=utf-8' }), filename);
  if (notify) notify(`Đã tải file: ${filename}`);
}

function downloadChartPng(canvas, title, notify) {
  const bg = isDarkTheme() ? '#0b1220' : '#ffffff';
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0);
  out.toBlob((blob) => {
    if (!blob) return;
    triggerBlobDownload(blob, `${sanitizeFileName(title || 'bieu-do', 'bieu-do')}.png`);
    if (notify) notify('Đã tải ảnh biểu đồ PNG.');
  }, 'image/png');
}

function downloadSvgPng(svgMarkup, notify) {
  const img = new Image();
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  img.onload = () => {
    const w = 1600;
    const h = 1000;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = isDarkTheme() ? '#0f172a' : '#ffffff';
    ctx.fillRect(0, 0, w, h);
    const scale = Math.min(w / (img.width || 800), h / (img.height || 500));
    const dw = (img.width || 800) * scale;
    const dh = (img.height || 500) * scale;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => {
      if (!blob) return;
      triggerBlobDownload(blob, 'hinh-minh-hoa.png');
      if (notify) notify('Đã tải ảnh PNG (2x).');
    }, 'image/png');
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    if (notify) notify('Không thể chuyển SVG sang PNG.', 'error');
  };
  img.src = url;
}

export function hydrateChatArtifacts(logEl, messages, notify, getDocTitle = null) {
  destroyChatCharts();
  if (!logEl) return;

  const dark = isDarkTheme();
  const textColor = dark ? '#e2e8f0' : '#0f172a';
  const gridColor = dark ? 'rgba(148, 163, 184, 0.2)' : 'rgba(15, 23, 42, 0.12)';

  // Render Chart.js canvases
  logEl.querySelectorAll('canvas[data-chart-key]').forEach((canvas) => {
    const key = canvas.getAttribute('data-chart-key');
    const cfg = artifactStore.charts.get(key);
    const wrap = canvas.parentElement;
    if (!cfg || !cfg.data || !window.Chart) {
      if (wrap) {
        wrap.innerHTML = `<div class="chat-artifact-err">${!window.Chart ? 'Chưa nạp xong thư viện biểu đồ Chart.js.' : 'Dữ liệu biểu đồ JSON chưa hợp lệ.'}</div>`;
      }
      return;
    }

    const type = ['bar', 'line', 'pie', 'doughnut', 'radar', 'polarArea'].includes(cfg.type) ? cfg.type : 'bar';
    const datasets = Array.isArray(cfg.data.datasets)
      ? cfg.data.datasets.map((ds, idx) => {
          const isPie = type === 'pie' || type === 'doughnut' || type === 'polarArea';
          const color = CHART_PALETTE[idx % CHART_PALETTE.length];
          return {
            ...ds,
            backgroundColor: ds.backgroundColor || (isPie ? CHART_PALETTE.slice(0, Math.max(3, (cfg.data.labels || []).length)) : `${color}aa`),
            borderColor: ds.borderColor || (isPie ? (dark ? '#0f172a' : '#ffffff') : color),
            borderWidth: ds.borderWidth ?? 2,
            tension: ds.tension ?? 0.3
          };
        })
      : [];

    try {
      const chart = new window.Chart(canvas, {
        type,
        data: { labels: cfg.data.labels || [], datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { labels: { color: textColor, font: { family: 'Be Vietnam Pro', size: 11 } } }
          },
          scales: (type === 'pie' || type === 'doughnut' || type === 'polarArea' || type === 'radar')
            ? undefined
            : {
                x: { ticks: { color: textColor, font: { size: 11 } }, grid: { color: gridColor } },
                y: { ticks: { color: textColor, font: { size: 11 } }, grid: { color: gridColor } }
              }
        }
      });
      activeChartInstances.push(chart);
    } catch {
      if (wrap) wrap.innerHTML = `<div class="chat-artifact-err">Không thể vẽ biểu đồ từ dữ liệu trả về.</div>`;
    }
  });

  // Download chart PNG
  logEl.querySelectorAll('.js-dl-chart').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-chart-key');
      const canvas = logEl.querySelector(`canvas[data-chart-key="${key}"]`);
      const cfg = artifactStore.charts.get(key);
      if (canvas) downloadChartPng(canvas, cfg && cfg.title, notify);
    });
  });

  // Download SVG & PNG
  logEl.querySelectorAll('.js-dl-svg').forEach((btn) => {
    btn.addEventListener('click', () => {
      const svg = artifactStore.svgs.get(btn.getAttribute('data-svg-key'));
      if (!svg) return;
      triggerBlobDownload(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), 'so-do.svg');
      if (notify) notify('Đã tải file vector SVG.');
    });
  });
  logEl.querySelectorAll('.js-dl-svg-png').forEach((btn) => {
    btn.addEventListener('click', () => {
      const svg = artifactStore.svgs.get(btn.getAttribute('data-svg-key'));
      if (svg) downloadSvgPng(svg, notify);
    });
  });

  // Download file cards
  logEl.querySelectorAll('.js-dl-file').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fileObj = artifactStore.files.get(btn.getAttribute('data-file-key'));
      if (fileObj) downloadFileArtifact(fileObj, notify);
    });
  });

  // Export Markdown table to Excel
  logEl.querySelectorAll('.js-export-table').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tbl = artifactStore.tables.get(btn.getAttribute('data-table-key'));
      if (!tbl) return;
      rowsToXlsx([tbl.headers, ...tbl.rows], 'bang-du-lieu.xlsx', notify);
    });
  });

  // Copy code block
  logEl.querySelectorAll('.js-copy-code').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = artifactStore.codes.get(btn.getAttribute('data-code-key'));
      if (code === undefined) return;
      try {
        await navigator.clipboard.writeText(code);
        if (notify) notify('Đã sao chép đoạn mã.');
      } catch {
        if (notify) notify('Không sao chép tự động được.', 'warn');
      }
    });
  });

  // Message-level Copy & Export Word
  logEl.querySelectorAll('.js-copy-msg').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const m = messages[Number(btn.getAttribute('data-msg-idx'))];
      if (!m) return;
      try {
        await navigator.clipboard.writeText(m.text || '');
        if (notify) notify('Đã sao chép nội dung.');
      } catch {
        if (notify) notify('Không sao chép tự động được.', 'warn');
      }
    });
  });
  logEl.querySelectorAll('.js-word-msg').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = messages[Number(btn.getAttribute('data-msg-idx'))];
      if (!m) return;
      const rawTitle = typeof getDocTitle === 'function' ? String(getDocTitle() || '').trim() : '';
      const baseName = sanitizeFileName(rawTitle.replace(/\.docx?$/i, ''), 'tra-loi-elon-musk');
      exportWordDoc(m.text || '', `${baseName}.doc`, notify);
    });
  });
}
