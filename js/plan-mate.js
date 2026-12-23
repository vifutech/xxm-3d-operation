/**
 * XXM 3D OPERATION — Plan Mate (Tính tồn kiểm kê Silo & Dầu ADO)
 * - Khớp chính xác 100% công thức Google Sheet Plan Mate (sai số < 1e-9).
 * - Không điền sẵn số mẫu; nhập số dạng text/decimal gọn (không nút tăng giảm).
 * - Chấp nhận cả dấu chấm (.) và dấu phẩy (,) cho số thập phân.
 * - Cập nhật kết quả tại chỗ (data-pm-out) để không mất focus / không tắt bàn phím điện thoại.
 * - Hoạt động độc lập từng máy (localStorage vicem_hub_plan_mate_v2, không ghi Google Sheet).
 */

import { escapeHtml, refreshIcons } from './config.js?v=20261223k';

const STORAGE_KEY = 'vicem_hub_plan_mate_v2';

export const DEFAULT_PLAN_MATE_INPUTS = {
  clinker: {
    points: ['', '', '', '', '', '', ''],
    weight: 0,
    density: 1.5
  },
  cement: {
    mode: 'cty',
    e1: '',
    a1: '', a2: '',
    b1: '', b2: '',
    c1: '', c2: '',
    d1: '', d2: '',
    weight: 0.6,
    densityPcb40: 1.22,
    densityXcn: 1.32,
    densityC150: 1.36
  },
  flyAsh: {
    emptyM: '',
    density: 1.017,
    moisturePct: 0.16
  },
  ado: {
    a: '',
    reportStock: '',
    importL: '',
    exportL: '',
    r: 1.15,
    l: 5.88,
    temp: 28.5,
    dtt: 0.838,
    d15: 0.847,
    vcf: 0.9865,
    wcf: 0.8452
  }
};

const CLINKER_POINTS_META = [
  { key: 'A',  offset: 2.63, note: 'Hông sát tâm' },
  { key: 'A1', offset: 4.1,  note: 'Hông giữa' },
  { key: 'A2', offset: 7.3,  note: 'Hông sát mép' },
  { key: 'B',  offset: 0,    note: 'Giữa lệch 2m' },
  { key: 'B1', offset: 0,    note: 'Giữa lệch 5,25m' },
  { key: 'B2', offset: 0,    note: 'Giữa lệch 5,25m' },
  { key: 'C',  offset: 2.63, note: 'Bên hông silo' }
];

export function parseOptNum(v) {
  if (v === '' || v === null || v === undefined) return null;
  const s = String(v).trim().replace(',', '.');
  if (!s || s === '-' || s === '.') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const constNum = (v, fb) => {
  const n = parseOptNum(v);
  return n === null ? fb : n;
};

/**
 * Mô phỏng chính xác ROUND(x, d) của Google Sheets (half away from zero).
 */
export function sheetRound(val, digits = 0) {
  const f = Math.pow(10, digits);
  const n = val * f;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.floor(Math.abs(n) + 0.5 + 1e-12)) / f;
}

/**
 * Mô phỏng chính xác ROUNDDOWN(x, d) của Google Sheets (truncate toward zero).
 */
export function sheetRoundDown(val, digits = 0) {
  const f = Math.pow(10, digits);
  const n = val * f;
  return (n < 0 ? Math.ceil(n - 1e-12) : Math.floor(n + 1e-12)) / f;
}

export function calcClinker(raw = {}) {
  const def = DEFAULT_PLAN_MATE_INPUTS.clinker;
  const weight = constNum(raw.weight, def.weight);
  const density = constNum(raw.density, def.density);
  const ptsIn = Array.isArray(raw.points) ? raw.points : def.points;

  let sum = 0;
  let filledCount = 0;
  const points = CLINKER_POINTS_META.map((m, idx) => {
    const measured = parseOptNum(ptsIn[idx]);
    const calcEmpty = measured === null ? null : measured + m.offset + weight;
    if (calcEmpty !== null) {
      sum += calcEmpty;
      filledCount++;
    }
    return { key: m.key, note: m.note, measured, rawText: ptsIn[idx] ?? '', offset: m.offset, weight, calcEmpty };
  });

  const h1 = 1.4, d1 = 49.6;
  const v1f = (Math.PI * d1 * d1 / 4) * h1;
  const h2 = 28.5 - 1.4, d2 = 50;
  const v2f = (Math.PI * d2 * d2 / 4) * h2;
  const h3 = 44.698 - h2 - h1;
  const tanA = Math.tan(40 * Math.PI / 180);
  const dBot = (d2 / 2 - h3 / tanA) * 2;
  const v3f = Math.PI * h3 * (d2 * d2 + dBot * dBot + d2 * dBot) / 12;
  const hTotal = h1 + h2 + h3;
  const fullVolume = v1f + v2f + v3f;

  if (filledCount === 0) {
    return {
      hasInput: false,
      filledCount: 0,
      points, htb: null, hTotal,
      v1f, v2f, v3f, dBot, fullVolume,
      volume: null, mass: null, density, fillPct: 0, emptyFlag: false
    };
  }

  const htb = sum / filledCount;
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

  const mass = emptyFlag ? 0 : volume * density;
  const fillPct = fullVolume > 0 ? Math.max(0, Math.min(100, (volume / fullVolume) * 100)) : 0;

  return {
    hasInput: true,
    filledCount,
    points, htb, hTotal,
    v1f, v2f, v3f, dBot, fullVolume,
    volume, mass, density, fillPct, emptyFlag
  };
}

export function calcCement(raw = {}) {
  const def = DEFAULT_PLAN_MATE_INPUTS.cement;
  const w = constNum(raw.weight, def.weight);
  const dPcb = constNum(raw.densityPcb40, def.densityPcb40);
  const dXcn = constNum(raw.densityXcn, def.densityXcn);
  const dC150 = constNum(raw.densityC150, def.densityC150);

  const adj = (v) => {
    const x = parseOptNum(v);
    if (x === null) return null;
    return x > 0 ? x + w : 0;
  };

  const e1a = adj(raw.e1);
  const hE = e1a === null ? null : sheetRoundDown(e1a, 3);

  const avg2 = (v1, v2) => {
    const a = adj(v1);
    const b = adj(v2);
    if (a !== null && b !== null) return sheetRound((a + b) / 2, 3);
    if (a !== null) return sheetRound(a, 3);
    if (b !== null) return sheetRound(b, 3);
    return null;
  };

  const hA = avg2(raw.a1, raw.a2);
  const hB = avg2(raw.b1, raw.b2);
  const hC = avg2(raw.c1, raw.c2);
  const hD = avg2(raw.d1, raw.d2);

  const hasAnyInput = [hE, hA, hB, hC, hD].some((v) => v !== null);
  const PI_S = 3.14;

  // 1) QT108-02 (CTY)
  const cty = (() => {
    const D1 = 27.9, D2 = 17, H = 49.6, H1 = 0.73, H2 = 3.7, H5 = 1.5, H6 = 13.542;
    const V1 = 0.5 * ((PI_S * D1 * D1 - PI_S * D2 * D2) / 4 / 4) * (H2 + H1);
    const V2 = (PI_S * D1 * D1 - PI_S * D2 * D2) / 4 / 4;
    const V3 = ((PI_S * D2 * D2) / 4) * 13.5 - (1 / 3) * ((PI_S * D2 * D2) / 4) * 13.5;
    const V4 = (PI_S * D2 * D2) / 4;

    const mk = (h, isE, den, grade) => {
      if (h === null) return { hasInput: false, hEmpty: null, vol: 0, density: den, mass: 0, grade };
      const vol = isE ? V3 + V4 * (H - H1 - H2 - H6 - H5 - h) : V1 + V2 * (H - H1 - H2 - H5 - h);
      return { hasInput: true, hEmpty: h, vol, density: den, mass: vol * den, grade };
    };
    const E = mk(hE, true, dPcb, 'PCB40');
    const A = mk(hA, false, dPcb, 'PCB40');
    const B = mk(hB, false, dXcn, 'XCN');
    const C = mk(hC, false, dXcn, 'XCN');
    const D = mk(hD, false, dC150, 'C150');
    const pcb40 = E.mass + A.mass;
    const xcn = B.mass + C.mass;
    const c150 = D.mass;
    return { key: 'cty', label: 'QT108-02 (CTY)', silos: { E, A, B, C, D }, pcb40, xcn, c150, total: pcb40 + xcn + c150 };
  })();

  // 2) QT108-02 (NMBP)
  const nmbp = (() => {
    const D1 = 28, D2 = 17, H = 49.6, H2 = 28.333 - 22.886, H6 = 43.748 - 28.333;
    const H1 = H - (71 - 43.748) - H6 - H2, H5 = 1.86, D2eff = D2 + 0.8;
    const V1 = 0.5 * ((PI_S * D1 * D1 - PI_S * D2eff * D2eff) / 4 / 4) * (H2 + H1);
    const V2 = (PI_S * D1 * D1 - PI_S * D2eff * D2eff) / 4 / 4;
    const V3 = ((PI_S * D2 * D2) / 4) * H6 - (1 / 3) * ((PI_S * D2 * D2) / 4) * H6;
    const V4 = (PI_S * D2 * D2) / 4;

    const mk = (h, isE, den, grade) => {
      if (h === null) return { hasInput: false, hEmpty: null, vol: 0, density: den, mass: 0, grade };
      const volRaw = isE ? V3 + V4 * (H - H1 - H2 - H6 - h) : V1 + V2 * (H - H1 - H2 - H5 - h);
      const vol = sheetRound(volRaw, 3);
      return { hasInput: true, hEmpty: h, vol, density: den, mass: sheetRound(vol * den, 3), grade };
    };
    const E = mk(hE, true, dPcb, 'PCB40');
    const A = mk(hA, false, dPcb, 'PCB40');
    const B = mk(hB, false, dXcn, 'XCN');
    const C = mk(hC, false, dXcn, 'XCN');
    const D = mk(hD, false, dC150, 'C150');
    const pcb40 = E.mass + A.mass;
    const xcn = B.mass + C.mass;
    const c150 = D.mass;
    return { key: 'nmbp', label: 'QT108-02 (NMBP)', silos: { E, A, B, C, D }, pcb40, xcn, c150, total: pcb40 + xcn + c150 };
  })();

  return { hasAnyInput, weight: w, hEmpty: { E: hE, A: hA, B: hB, C: hC, D: hD }, cty, nmbp };
}

export function calcFlyAsh(raw = {}) {
  const def = DEFAULT_PLAN_MATE_INPUTS.flyAsh;
  const hopperH = 12 + 3.5;
  const emptyM = parseOptNum(raw.emptyM);
  const density = constNum(raw.density, def.density);
  const moisturePct = constNum(raw.moisturePct, def.moisturePct);

  const d2 = 0.31;
  const vConeFull = Math.PI * 3.5 * (d2 * d2 + 4.6 * 4.6 + d2 * 4.6) / 12;
  const vCylFull = (Math.PI * 4.6 * 4.6 / 4) * 12;
  const fullV = vCylFull + vConeFull;

  if (emptyM === null) {
    return {
      hasInput: false,
      hopperH, emptyM: null, matH: null,
      hCyl: null, vCyl: null, vCylFull,
      hCone: null, vCone: null, vConeFull, dTopCone: null,
      totalV: null, fullV, density, moisturePct, mass: null, fillPct: 0
    };
  }

  const matH = hopperH - emptyM;
  const bc = matH < 3.5 ? 3.5 - matH : 0;
  const ac = bc / Math.tan((60 * Math.PI) / 180);
  const bd = 4.6 - ac * 2;
  const hCone = matH < 3.5 ? Math.max(0, matH) : 3.5;
  const vCone = sheetRound(Math.PI * hCone * (d2 * d2 + bd * bd + d2 * bd) / 12, 3);
  const hCyl = matH > 3.5 ? matH - 3.5 : 0;
  const vCyl = sheetRoundDown((Math.PI * 4.6 * 4.6 / 4) * hCyl, 3);
  const totalV = sheetRound(vCyl + vCone, 3);
  const mass = sheetRound((totalV * density * (100 - moisturePct)) / 100, 3);
  const fillPct = fullV > 0 ? Math.max(0, Math.min(100, (totalV / fullV) * 100)) : 0;

  return {
    hasInput: true,
    hopperH, emptyM, matH,
    hCyl, vCyl, vCylFull,
    hCone, vCone, vConeFull, dTopCone: bd,
    totalV, fullV, density, moisturePct, mass, fillPct
  };
}

export function calcAdo(raw = {}) {
  const def = DEFAULT_PLAN_MATE_INPUTS.ado;
  const a = parseOptNum(raw.a);
  const r = constNum(raw.r, def.r);
  const l = constNum(raw.l, def.l);
  const temp = constNum(raw.temp, def.temp);
  const dtt = constNum(raw.dtt, def.dtt);
  const d15 = constNum(raw.d15, def.d15);
  const vcf = constNum(raw.vcf, def.vcf);
  const wcf = constNum(raw.wcf, def.wcf);
  const reportStock = parseOptNum(raw.reportStock);
  const importL = parseOptNum(raw.importL) ?? 0;
  const exportL = parseOptNum(raw.exportL) ?? 0;

  const maxH = r * 2;
  const vFull = Math.PI * r * r * l * 1000;
  const hasReport = reportStock !== null;
  const bookStock = hasReport ? reportStock + importL - exportL : null;

  if (a === null) {
    return {
      hasInput: false, hasReport,
      a: null, r, l, maxH, temp, dtt, d15, vcf, wcf,
      theta: null, vAmbient: null, vFull, v15: null,
      reportStock, importL, exportL, bookStock,
      diff: null, diffLabel: '--', fillPct: 0
    };
  }

  const ratio = r > 0 ? Math.max(-1, Math.min(1, (a - r) / r)) : -1;
  const theta = Math.acos(ratio);
  const vAmbient = -(r * r) * ((theta - Math.PI) - 0.5 * Math.sin(2 * theta)) * l * 1000;
  const v15 = vAmbient * vcf;
  const diff = bookStock !== null ? v15 - bookStock : null;
  const fillPct = vFull > 0 ? Math.max(0, Math.min(100, (vAmbient / vFull) * 100)) : 0;

  return {
    hasInput: true, hasReport,
    a, r, l, maxH, temp, dtt, d15, vcf, wcf,
    theta, vAmbient, vFull, v15,
    reportStock, importL, exportL, bookStock,
    diff,
    diffLabel: diff === null ? '--' : (diff > 0 ? 'Dương' : (diff < 0 ? 'Âm' : 'Cân bằng')),
    fillPct
  };
}

/* ============================================================================
 * LOCAL-ONLY STATE & COMPACT TABLE UI (KHÔNG GHI GOOGLE SHEET)
 * ============================================================================ */

function cloneDefaults() {
  return JSON.parse(JSON.stringify(DEFAULT_PLAN_MATE_INPUTS));
}

function loadLocalInputs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return cloneDefaults();
    const parsed = JSON.parse(raw);
    const base = cloneDefaults();
    if (parsed.clinker) {
      base.clinker = { ...base.clinker, ...parsed.clinker };
      if (!Array.isArray(base.clinker.points) || base.clinker.points.length !== 7) {
        base.clinker.points = [...DEFAULT_PLAN_MATE_INPUTS.clinker.points];
      }
    }
    if (parsed.cement) base.cement = { ...base.cement, ...parsed.cement };
    if (parsed.flyAsh) base.flyAsh = { ...base.flyAsh, ...parsed.flyAsh };
    if (parsed.ado) base.ado = { ...base.ado, ...parsed.ado };
    return base;
  } catch {
    return cloneDefaults();
  }
}

const pmState = {
  activeTab: 'clinker',
  inputs: loadLocalInputs(),
  notify: null
};

function saveLocalInputs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pmState.inputs));
  } catch {}
}

function fmt(val, dec = 2) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '--';
  return Number(val).toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec
  });
}

function inputAttrs(path, val) {
  const safeVal = val === null || val === undefined ? '' : String(val);
  return `type="text" inputmode="decimal" autocomplete="off" spellcheck="false" class="pm-cell-input" data-pm="${path}" value="${escapeHtml(safeVal)}"`;
}

function setOut(root, key, text, clsToggle = null) {
  const el = root.querySelector(`[data-pm-out="${key}"]`);
  if (!el) return;
  el.textContent = text;
  if (clsToggle) {
    el.classList.remove('is-pos', 'is-neg');
    if (clsToggle === 'pos') el.classList.add('is-pos');
    if (clsToggle === 'neg') el.classList.add('is-neg');
  }
}

function setBar(root, key, pct) {
  const el = root.querySelector(`[data-pm-bar="${key}"]`);
  if (el) el.style.width = `${Math.max(0, Math.min(100, pct || 0))}%`;
}

function updatePlanMateOutputs() {
  const body = document.getElementById('plan-mate-body');
  if (!body) return;

  if (pmState.activeTab === 'clinker') {
    const r = calcClinker(pmState.inputs.clinker);
    setOut(body, 'clk-mass', !r.hasInput ? '--' : (r.emptyFlag ? 'HẾT CLINKER' : `${fmt(r.mass, 3)}`));
    setOut(body, 'clk-fill', r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : '0/7 điểm');
    setOut(body, 'clk-htb', r.hasInput ? `${fmt(r.htb, 2)} m` : '--');
    setOut(body, 'clk-vol', r.hasInput ? `${fmt(r.volume, 3)} m³` : '--');
    setOut(body, 'clk-den', `${fmt(r.density, 2)} t/m³`);
    setBar(body, 'clk', r.fillPct);
    r.points.forEach((p, idx) => {
      setOut(body, `clk-p-${idx}`, p.calcEmpty === null ? '--' : fmt(p.calcEmpty, 2));
    });
    return;
  }

  if (pmState.activeTab === 'cement') {
    const inp = pmState.inputs.cement;
    const r = calcCement(inp);
    const mode = inp.mode === 'nmbp' ? 'nmbp' : 'cty';
    const cur = mode === 'nmbp' ? r.nmbp : r.cty;
    const other = mode === 'nmbp' ? r.cty : r.nmbp;
    setOut(body, 'cem-label', `Tổng tồn XM • ${cur.label}`);
    setOut(body, 'cem-other', `${other.label}: ${r.hasAnyInput ? fmt(other.total, 3) + ' t' : '--'}`);
    setOut(body, 'cem-total', r.hasAnyInput ? fmt(cur.total, 3) : '--');
    setOut(body, 'cem-pcb40', r.hasAnyInput ? `${fmt(cur.pcb40, 3)} t` : '--');
    setOut(body, 'cem-xcn', r.hasAnyInput ? `${fmt(cur.xcn, 3)} t` : '--');
    setOut(body, 'cem-c150', r.hasAnyInput ? `${fmt(cur.c150, 3)} t` : '--');
    ['E', 'A', 'B', 'C', 'D'].forEach((id) => {
      const s = cur.silos[id];
      setOut(body, `cem-h-${id}`, s.hasInput ? fmt(s.hEmpty, 3) : '--');
      setOut(body, `cem-m-${id}`, s.hasInput ? fmt(s.mass, 3) : '--');
    });
    return;
  }

  if (pmState.activeTab === 'flyAsh') {
    const r = calcFlyAsh(pmState.inputs.flyAsh);
    setOut(body, 'fa-mass', r.hasInput ? fmt(r.mass, 3) : '--');
    setOut(body, 'fa-fill', r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : 'Chờ nhập');
    setOut(body, 'fa-math', r.hasInput ? `${fmt(r.matH, 2)} m` : '--');
    setOut(body, 'fa-vol', r.hasInput ? `${fmt(r.totalV, 3)} m³` : '--');
    setOut(body, 'fa-cyl-h', r.hasInput ? `${fmt(r.hCyl, 2)} m` : '--');
    setOut(body, 'fa-cyl-v', r.hasInput ? `${fmt(r.vCyl, 3)} m³` : '--');
    setOut(body, 'fa-cone-h', r.hasInput ? `${fmt(r.hCone, 2)} m` : '--');
    setOut(body, 'fa-cone-v', r.hasInput ? `${fmt(r.vCone, 3)} m³` : '--');
    setOut(body, 'fa-total-v', r.hasInput ? `${fmt(r.totalV, 3)} m³` : '--');
    setBar(body, 'fa', r.fillPct);
    return;
  }

  const r = calcAdo(pmState.inputs.ado);
  const diffCls = r.diff === null ? '' : (r.diff > 0 ? 'pos' : (r.diff < 0 ? 'neg' : ''));
  const diffStr = r.diff === null ? '--' : `${r.diff > 0 ? '+' : ''}${fmt(r.diff, 0)} lít`;
  const diffStrExact = r.diff === null ? '--' : `${r.diff > 0 ? '+' : ''}${fmt(r.diff, 3)} lít`;
  setOut(body, 'ado-v15', r.hasInput ? fmt(r.v15, 0) : '--');
  setOut(body, 'ado-fill', r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : 'Chờ nhập');
  setOut(body, 'ado-vamb', r.hasInput ? `${fmt(r.vAmbient, 0)} lít` : '--');
  setOut(body, 'ado-book', r.hasReport ? `${fmt(r.bookStock, 0)} lít` : '--');
  setOut(body, 'ado-diff-lbl', `Lệch (${r.diffLabel})`);
  setOut(body, 'ado-diff', diffStr, diffCls);
  setOut(body, 'ado-vamb-ex', r.hasInput ? `${fmt(r.vAmbient, 3)} lít` : '--');
  setOut(body, 'ado-vcf', fmt(r.vcf, 4));
  setOut(body, 'ado-book-ex', r.hasReport ? `${fmt(r.bookStock, 3)} lít` : '--');
  setOut(body, 'ado-diff-ex', diffStrExact, diffCls);
  setBar(body, 'ado', r.fillPct);
}

function renderClinkerTab() {
  const inp = pmState.inputs.clinker;
  const r = calcClinker(inp);
  const rows = r.points.map((p, idx) => `
    <tr>
      <td class="pm-c-key"><strong>${p.key}</strong></td>
      <td class="pm-c-note">${escapeHtml(p.note)} <span class="pm-off">(+${fmt(p.offset, 2)})</span></td>
      <td class="pm-c-in"><input ${inputAttrs(`clinker.points.${idx}`, inp.points[idx])} /></td>
      <td class="pm-c-out" data-pm-out="clk-p-${idx}">${p.calcEmpty === null ? '--' : fmt(p.calcEmpty, 2)}</td>
    </tr>
  `).join('');

  return `
    <div class="pm-hero-card is-amber">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Khối lượng Clinker</span>
        <span class="pm-fill-badge" data-pm-out="clk-fill">${r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : '0/7 điểm'}</span>
      </div>
      <div class="pm-hero-val"><span data-pm-out="clk-mass">${!r.hasInput ? '--' : (r.emptyFlag ? 'HẾT CLINKER' : fmt(r.mass, 3))}</span> <small>tấn</small></div>
      <div class="pm-hero-bar"><i data-pm-bar="clk" style="width:${r.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div><span>Htb trống</span><strong data-pm-out="clk-htb">${r.hasInput ? `${fmt(r.htb, 2)} m` : '--'}</strong></div>
        <div><span>Thể tích</span><strong data-pm-out="clk-vol">${r.hasInput ? `${fmt(r.volume, 3)} m³` : '--'}</strong></div>
        <div><span>Dung trọng</span><strong data-pm-out="clk-den">${fmt(r.density, 2)} t/m³</strong></div>
      </div>
    </div>

    <div class="pm-tbl-wrap">
      <table class="pm-tbl">
        <thead>
          <tr>
            <th>Điểm</th>
            <th>Vị trí đo</th>
            <th class="is-num">Đo (m)</th>
            <th class="is-num">Trống (m)</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Cục nặng &amp; Dung trọng)</summary>
      <table class="pm-tbl is-params">
        <tbody>
          <tr>
            <td>Cục nặng (m)</td>
            <td class="pm-c-in"><input ${inputAttrs('clinker.weight', inp.weight)} /></td>
            <td>Dung trọng (t/m³)</td>
            <td class="pm-c-in"><input ${inputAttrs('clinker.density', inp.density)} /></td>
          </tr>
        </tbody>
      </table>
    </details>
  `;
}

function renderCementTab() {
  const inp = pmState.inputs.cement;
  const r = calcCement(inp);
  const mode = inp.mode === 'nmbp' ? 'nmbp' : 'cty';
  const cur = mode === 'nmbp' ? r.nmbp : r.cty;
  const other = mode === 'nmbp' ? r.cty : r.nmbp;

  const silos = [
    { id: 'E', grade: 'PCB40', k1: 'e1', k2: null, cls: 'is-g' },
    { id: 'A', grade: 'PCB40', k1: 'a1', k2: 'a2', cls: 'is-g' },
    { id: 'B', grade: 'XCN',   k1: 'b1', k2: 'b2', cls: 'is-b' },
    { id: 'C', grade: 'XCN',   k1: 'c1', k2: 'c2', cls: 'is-b' },
    { id: 'D', grade: 'C150',  k1: 'd1', k2: 'd2', cls: 'is-p' }
  ];

  const rows = silos.map((s) => {
    const d = cur.silos[s.id];
    return `
      <tr>
        <td class="pm-c-key"><strong>${s.id}</strong></td>
        <td><span class="pm-grade-dot ${s.cls}">${s.grade}</span></td>
        <td class="pm-c-in"><input ${inputAttrs(`cement.${s.k1}`, inp[s.k1])} /></td>
        <td class="pm-c-in">${s.k2 ? `<input ${inputAttrs(`cement.${s.k2}`, inp[s.k2])} />` : '<span class="pm-na">—</span>'}</td>
        <td class="pm-c-out" data-pm-out="cem-h-${s.id}">${d.hasInput ? fmt(d.hEmpty, 3) : '--'}</td>
        <td class="pm-c-out is-strong" data-pm-out="cem-m-${s.id}">${d.hasInput ? fmt(d.mass, 3) : '--'}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="pm-mode-switch" role="group" aria-label="Chọn chuẩn tính QT108-02">
      <button type="button" class="pm-mode-btn ${mode === 'cty' ? 'is-active' : ''}" data-pm-cem-mode="cty">QT108-02 (CTY)</button>
      <button type="button" class="pm-mode-btn ${mode === 'nmbp' ? 'is-active' : ''}" data-pm-cem-mode="nmbp">QT108-02 (NMBP)</button>
    </div>

    <div class="pm-hero-card is-cyan">
      <div class="pm-hero-top">
        <span class="pm-hero-label" data-pm-out="cem-label">Tổng tồn XM • ${cur.label}</span>
        <span class="pm-compare-tag" data-pm-out="cem-other">${other.label}: ${r.hasAnyInput ? fmt(other.total, 3) + ' t' : '--'}</span>
      </div>
      <div class="pm-hero-val"><span data-pm-out="cem-total">${r.hasAnyInput ? fmt(cur.total, 3) : '--'}</span> <small>tấn</small></div>
      <div class="pm-mini-stats">
        <div><span>PCB40 (E+A)</span><strong data-pm-out="cem-pcb40">${r.hasAnyInput ? `${fmt(cur.pcb40, 3)} t` : '--'}</strong></div>
        <div><span>XCN (B+C)</span><strong data-pm-out="cem-xcn">${r.hasAnyInput ? `${fmt(cur.xcn, 3)} t` : '--'}</strong></div>
        <div><span>C150 (D)</span><strong data-pm-out="cem-c150">${r.hasAnyInput ? `${fmt(cur.c150, 3)} t` : '--'}</strong></div>
      </div>
    </div>

    <div class="pm-tbl-wrap">
      <table class="pm-tbl is-cement">
        <thead>
          <tr>
            <th>Silo</th>
            <th>Loại</th>
            <th class="is-num">Đo 1 (m)</th>
            <th class="is-num">Đo 2 (m)</th>
            <th class="is-num">Trống</th>
            <th class="is-num">Tấn</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Cục nặng &amp; Dung trọng)</summary>
      <table class="pm-tbl is-params">
        <tbody>
          <tr>
            <td>Cục nặng (m)</td>
            <td class="pm-c-in"><input ${inputAttrs('cement.weight', inp.weight)} /></td>
            <td>PCB40 (t/m³)</td>
            <td class="pm-c-in"><input ${inputAttrs('cement.densityPcb40', inp.densityPcb40)} /></td>
          </tr>
          <tr>
            <td>XCN (t/m³)</td>
            <td class="pm-c-in"><input ${inputAttrs('cement.densityXcn', inp.densityXcn)} /></td>
            <td>C150 (t/m³)</td>
            <td class="pm-c-in"><input ${inputAttrs('cement.densityC150', inp.densityC150)} /></td>
          </tr>
        </tbody>
      </table>
    </details>
  `;
}

function renderFlyAshTab() {
  const inp = pmState.inputs.flyAsh;
  const r = calcFlyAsh(inp);
  return `
    <div class="pm-hero-card is-green">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Khối lượng Tro bay</span>
        <span class="pm-fill-badge" data-pm-out="fa-fill">${r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : 'Chờ nhập'}</span>
      </div>
      <div class="pm-hero-val"><span data-pm-out="fa-mass">${r.hasInput ? fmt(r.mass, 3) : '--'}</span> <small>tấn</small></div>
      <div class="pm-hero-bar"><i data-pm-bar="fa" style="width:${r.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div><span>Cao đống liệu</span><strong data-pm-out="fa-math">${r.hasInput ? `${fmt(r.matH, 2)} m` : '--'}</strong></div>
        <div><span>Tổng V</span><strong data-pm-out="fa-vol">${r.hasInput ? `${fmt(r.totalV, 3)} m³` : '--'}</strong></div>
        <div><span>Full</span><strong>${fmt(r.fullV, 3)} m³</strong></div>
      </div>
    </div>

    <div class="pm-tbl-wrap">
      <table class="pm-tbl">
        <thead>
          <tr><th>Hạng mục</th><th class="is-num">Giá trị</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Số mét trống đo được (m) <span class="pm-off">• H=${fmt(r.hopperH, 1)}m</span></td>
            <td class="pm-c-in" style="width:104px"><input ${inputAttrs('flyAsh.emptyM', inp.emptyM)} /></td>
          </tr>
          <tr>
            <td>Hình trụ (H = <span data-pm-out="fa-cyl-h">${r.hasInput ? `${fmt(r.hCyl, 2)} m` : '--'}</span>)</td>
            <td class="pm-c-out" data-pm-out="fa-cyl-v">${r.hasInput ? `${fmt(r.vCyl, 3)} m³` : '--'}</td>
          </tr>
          <tr>
            <td>Nón cụt (H = <span data-pm-out="fa-cone-h">${r.hasInput ? `${fmt(r.hCone, 2)} m` : '--'}</span>)</td>
            <td class="pm-c-out" data-pm-out="fa-cone-v">${r.hasInput ? `${fmt(r.vCone, 3)} m³` : '--'}</td>
          </tr>
          <tr class="is-total-row">
            <td><strong>Tổng thể tích</strong></td>
            <td class="pm-c-out is-strong" data-pm-out="fa-total-v">${r.hasInput ? `${fmt(r.totalV, 3)} m³` : '--'}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Dung trọng &amp; Độ ẩm)</summary>
      <table class="pm-tbl is-params">
        <tbody>
          <tr>
            <td>Dung trọng (t/m³)</td>
            <td class="pm-c-in"><input ${inputAttrs('flyAsh.density', inp.density)} /></td>
            <td>Độ ẩm (%)</td>
            <td class="pm-c-in"><input ${inputAttrs('flyAsh.moisturePct', inp.moisturePct)} /></td>
          </tr>
        </tbody>
      </table>
    </details>
  `;
}

function renderAdoTab() {
  const inp = pmState.inputs.ado;
  const r = calcAdo(inp);
  const diffCls = r.diff === null ? '' : (r.diff > 0 ? ' is-pos' : (r.diff < 0 ? ' is-neg' : ''));
  return `
    <div class="pm-hero-card is-blue">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Thể tích kiểm kê ở 15°C</span>
        <span class="pm-fill-badge" data-pm-out="ado-fill">${r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : 'Chờ nhập'}</span>
      </div>
      <div class="pm-hero-val"><span data-pm-out="ado-v15">${r.hasInput ? fmt(r.v15, 0) : '--'}</span> <small>lít</small></div>
      <div class="pm-hero-bar"><i data-pm-bar="ado" style="width:${r.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div><span>V thường</span><strong data-pm-out="ado-vamb">${r.hasInput ? `${fmt(r.vAmbient, 0)} lít` : '--'}</strong></div>
        <div><span>Tồn báo cáo</span><strong data-pm-out="ado-book">${r.hasReport ? `${fmt(r.bookStock, 0)} lít` : '--'}</strong></div>
        <div><span data-pm-out="ado-diff-lbl">Lệch (${r.diffLabel})</span><strong class="pm-diff-val${diffCls}" data-pm-out="ado-diff">${r.diff === null ? '--' : `${r.diff > 0 ? '+' : ''}${fmt(r.diff, 0)} lít`}</strong></div>
      </div>
    </div>

    <div class="pm-tbl-wrap">
      <table class="pm-tbl is-params">
        <thead>
          <tr><th>Chỉ tiêu nhập</th><th class="is-num">Số liệu</th><th>Chỉ tiêu nhập</th><th class="is-num">Số liệu</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Mức dầu a (m)</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.a', inp.a)} /></td>
            <td>Tồn BC 15°C</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.reportStock', inp.reportStock)} /></td>
          </tr>
          <tr>
            <td>Nhập (lít)</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.importL', inp.importL)} /></td>
            <td>Xuất (lít)</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.exportL', inp.exportL)} /></td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="pm-tbl-wrap">
      <table class="pm-tbl">
        <tbody>
          <tr><td>V thường (full ${fmt(r.vFull, 0)} lít)</td><td class="pm-c-out" data-pm-out="ado-vamb-ex">${r.hasInput ? `${fmt(r.vAmbient, 3)} lít` : '--'}</td></tr>
          <tr><td>Hệ số Vcf</td><td class="pm-c-out" data-pm-out="ado-vcf">${fmt(r.vcf, 4)}</td></tr>
          <tr><td>Tồn tại thời điểm kiểm kê</td><td class="pm-c-out" data-pm-out="ado-book-ex">${r.hasReport ? `${fmt(r.bookStock, 3)} lít` : '--'}</td></tr>
          <tr class="is-total-row"><td><strong>Chênh lệch</strong></td><td class="pm-c-out is-strong pm-diff-val${diffCls}" data-pm-out="ado-diff-ex">${r.diff === null ? '--' : `${r.diff > 0 ? '+' : ''}${fmt(r.diff, 3)} lít`}</td></tr>
        </tbody>
      </table>
    </div>

    <details class="pm-params-details">
      <summary>Thông số bồn &amp; hiệu chuẩn (R, L, Vcf, D15°C)</summary>
      <table class="pm-tbl is-params">
        <tbody>
          <tr>
            <td>Bán kính R (m)</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.r', inp.r)} /></td>
            <td>Chiều dài L (m)</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.l', inp.l)} /></td>
          </tr>
          <tr>
            <td>Nhiệt độ (°C)</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.temp', inp.temp)} /></td>
            <td>Vcf</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.vcf', inp.vcf)} /></td>
          </tr>
          <tr>
            <td>Dtt (g/ml)</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.dtt', inp.dtt)} /></td>
            <td>D15°C (g/ml)</td>
            <td class="pm-c-in"><input ${inputAttrs('ado.d15', inp.d15)} /></td>
          </tr>
        </tbody>
      </table>
    </details>
  `;
}

function buildCopySummary() {
  const tab = pmState.activeTab;
  if (tab === 'clinker') {
    const r = calcClinker(pmState.inputs.clinker);
    if (!r.hasInput) return 'KIỂM KÊ SILO CLINKER: Chưa nhập số đo.';
    return [
      'KIỂM KÊ SILO CLINKER',
      `- Htb trống: ${fmt(r.htb, 2)} m (${r.filledCount}/7 điểm)`,
      `- Thể tích: ${fmt(r.volume, 3)} m³ (${fmt(r.fillPct, 1)}%)`,
      `- Dung trọng: ${fmt(r.density, 2)} tấn/m³`,
      `- Khối lượng tổng: ${r.emptyFlag ? 'HẾT CLINKER' : `${fmt(r.mass, 3)} tấn`}`
    ].join('\n');
  }
  if (tab === 'cement') {
    const r = calcCement(pmState.inputs.cement);
    if (!r.hasAnyInput) return 'KIỂM KÊ SILO XI MĂNG: Chưa nhập số đo.';
    return [
      'KIỂM KÊ SILO XI MĂNG',
      `[QT108-02 CTY] Tổng: ${fmt(r.cty.total, 3)} tấn | PCB40: ${fmt(r.cty.pcb40, 3)} t | XCN: ${fmt(r.cty.xcn, 3)} t | C150: ${fmt(r.cty.c150, 3)} t`,
      `[QT108-02 NMBP] Tổng: ${fmt(r.nmbp.total, 3)} tấn | PCB40: ${fmt(r.nmbp.pcb40, 3)} t | XCN: ${fmt(r.nmbp.xcn, 3)} t | C150: ${fmt(r.nmbp.c150, 3)} t`
    ].join('\n');
  }
  if (tab === 'flyAsh') {
    const r = calcFlyAsh(pmState.inputs.flyAsh);
    if (!r.hasInput) return 'KIỂM KÊ SILO TRO BAY: Chưa nhập số đo.';
    return [
      'KIỂM KÊ SILO TRO BAY',
      `- Số mét trống: ${fmt(r.emptyM, 2)} m (đống liệu: ${fmt(r.matH, 2)} m)`,
      `- V trụ: ${fmt(r.vCyl, 3)} m³ | V nón cụt: ${fmt(r.vCone, 3)} m³`,
      `- Tổng V: ${fmt(r.totalV, 3)} m³ | Độ ẩm: ${fmt(r.moisturePct, 2)}%`,
      `- Khối lượng kiểm kê: ${fmt(r.mass, 3)} tấn`
    ].join('\n');
  }
  const r = calcAdo(pmState.inputs.ado);
  if (!r.hasInput) return 'KIỂM KÊ BỒN DẦU ADO: Chưa nhập mức dầu.';
  return [
    'KIỂM KÊ BỒN DẦU ADO',
    `- Mức dầu a: ${fmt(r.a, 3)} m | V thường: ${fmt(r.vAmbient, 3)} lít`,
    `- Vcf: ${fmt(r.vcf, 4)} | V ở 15°C: ${fmt(r.v15, 3)} lít`,
    `- Tồn báo cáo (15°C): ${r.hasReport ? `${fmt(r.bookStock, 3)} lít` : '--'}`,
    `- Lệch (${r.diffLabel}): ${r.diff === null ? '--' : `${r.diff > 0 ? '+' : ''}${fmt(r.diff, 3)} lít`}`
  ].join('\n');
}

function updateInputByPath(path, rawValue) {
  const parts = String(path || '').split('.');
  const clean = String(rawValue ?? '').replace(/[^0-9.,-]/g, '');
  if (parts[0] === 'clinker' && parts[1] === 'points') {
    pmState.inputs.clinker.points[Number(parts[2])] = clean;
  } else if (parts.length === 2 && pmState.inputs[parts[0]]) {
    pmState.inputs[parts[0]][parts[1]] = clean;
  }
  saveLocalInputs();
}

export function renderPlanMateContent() {
  const body = document.getElementById('plan-mate-body');
  if (!body) return;

  document.querySelectorAll('.pm-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-pm-tab') === pmState.activeTab);
  });

  if (pmState.activeTab === 'clinker') body.innerHTML = renderClinkerTab();
  else if (pmState.activeTab === 'cement') body.innerHTML = renderCementTab();
  else if (pmState.activeTab === 'flyAsh') body.innerHTML = renderFlyAshTab();
  else body.innerHTML = renderAdoTab();

  // Cập nhật tại chỗ khi gõ — KHÔNG dựng lại DOM để giữ nguyên con trỏ & bàn phím số điện thoại
  body.querySelectorAll('[data-pm]').forEach((input) => {
    input.addEventListener('input', (ev) => {
      const cleaned = String(ev.target.value || '').replace(/[^0-9.,-]/g, '');
      if (cleaned !== ev.target.value) ev.target.value = cleaned;
      updateInputByPath(ev.target.getAttribute('data-pm'), cleaned);
      updatePlanMateOutputs();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        const all = Array.from(body.querySelectorAll('[data-pm]'));
        const next = all[all.indexOf(ev.target) + 1];
        if (next) next.focus();
      }
    });
  });

  body.querySelectorAll('[data-pm-cem-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pmState.inputs.cement.mode = btn.getAttribute('data-pm-cem-mode');
      saveLocalInputs();
      renderPlanMateContent();
    });
  });

  refreshIcons();
}

export function openPlanMateDrawer(tab = null) {
  if (tab && ['clinker', 'cement', 'flyAsh', 'ado'].includes(tab)) {
    pmState.activeTab = tab;
  }
  renderPlanMateContent();
}

export function initPlanMateBindings({ notify }) {
  pmState.notify = notify;

  document.querySelectorAll('.pm-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      pmState.activeTab = btn.getAttribute('data-pm-tab');
      renderPlanMateContent();
    });
  });

  document.getElementById('pm-reset-btn')?.addEventListener('click', () => {
    const tab = pmState.activeTab;
    pmState.inputs[tab] = JSON.parse(JSON.stringify(DEFAULT_PLAN_MATE_INPUTS[tab]));
    saveLocalInputs();
    renderPlanMateContent();
    if (notify) notify('Đã xóa trắng số đo của tab hiện tại.');
  });

  document.getElementById('pm-copy-btn')?.addEventListener('click', async () => {
    const txt = buildCopySummary();
    try {
      await navigator.clipboard.writeText(txt);
      if (notify) notify('Đã sao chép kết quả kiểm kê.');
    } catch {
      if (notify) notify('Không thể sao chép tự động.', 'warn');
    }
  });
}
