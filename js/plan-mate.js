/**
 * XXM 3D OPERATION — Kiểm kê Silo & Dầu ADO
 * - Tính toán chính xác nội bộ (full precision đúng công thức gốc).
 * - Hiển thị lít, m³ và tấn không có số thập phân.
 * - Xi măng tính theo bộ thông số chuẩn của nhà máy (không ghi tên chuẩn).
 * - Dầu ADO chỉ nhập Mức dầu (m).
 * - Không điền sẵn số mẫu; nhập số không có nút tăng/giảm.
 * - Lưu nháp cục bộ trên localStorage của từng máy (vicem_hub_plan_mate_v3).
 */

import { escapeHtml, refreshIcons } from './config.js?v=20261226a';

const STORAGE_KEY = 'vicem_hub_plan_mate_v3';

export const DEFAULT_PLAN_MATE_INPUTS = {
  clinker: {
    points: ['', '', '', '', '', '', ''],
    weight: 0,
    density: 1.5
  },
  cement: {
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
  { key: 'A',  offset: 2.63 },
  { key: 'A1', offset: 4.1  },
  { key: 'A2', offset: 7.3  },
  { key: 'B',  offset: 0    },
  { key: 'B1', offset: 0    },
  { key: 'B2', offset: 0    },
  { key: 'C',  offset: 2.63 }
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

export function sheetRound(val, digits = 0) {
  const f = Math.pow(10, digits);
  const n = val * f;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.floor(Math.abs(n) + 0.5 + 1e-12)) / f;
}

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
    return { key: m.key, measured, offset: m.offset, calcEmpty };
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

  // Giữ chính xác hằng số & quy tắc làm tròn theo bảng tính chuẩn
  const PI_S = 3.14;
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

  return {
    hasAnyInput,
    weight: w,
    silos: { E, A, B, C, D },
    pcb40,
    xcn,
    c150,
    total: pcb40 + xcn + c150
  };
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

  const maxH = r * 2;
  const vFull = Math.PI * r * r * l * 1000;

  if (a === null) {
    return {
      hasInput: false,
      a: null, r, l, maxH, temp, dtt, d15, vcf, wcf,
      theta: null, vAmbient: null, vFull, v15: null, fillPct: 0
    };
  }

  const ratio = r > 0 ? Math.max(-1, Math.min(1, (a - r) / r)) : -1;
  const theta = Math.acos(ratio);
  const vAmbient = -(r * r) * ((theta - Math.PI) - 0.5 * Math.sin(2 * theta)) * l * 1000;
  const v15 = vAmbient * vcf;
  const fillPct = vFull > 0 ? Math.max(0, Math.min(100, (vAmbient / vFull) * 100)) : 0;

  return {
    hasInput: true,
    a, r, l, maxH, temp, dtt, d15, vcf, wcf,
    theta, vAmbient, vFull, v15, fillPct
  };
}

/* ============================================================================
 * LOCAL-ONLY STATE & COMPACT COLORFUL TABLES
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

function fmt(val, dec = 0) {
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

function setOut(root, key, text) {
  const el = root.querySelector(`[data-pm-out="${key}"]`);
  if (el) el.textContent = text;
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
    setOut(body, 'clk-mass', !r.hasInput ? '--' : (r.emptyFlag ? 'HẾT CLINKER' : fmt(r.mass, 0)));
    setOut(body, 'clk-fill', r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : '0/7 điểm');
    setOut(body, 'clk-htb', r.hasInput ? `${fmt(r.htb, 2)} m` : '--');
    setOut(body, 'clk-vol', r.hasInput ? `${fmt(r.volume, 0)} m³` : '--');
    setOut(body, 'clk-den', `${fmt(r.density, 2)} t/m³`);
    setBar(body, 'clk', r.fillPct);
    return;
  }

  if (pmState.activeTab === 'cement') {
    const r = calcCement(pmState.inputs.cement);
    setOut(body, 'cem-total', r.hasAnyInput ? fmt(r.total, 0) : '--');
    setOut(body, 'cem-pcb40', r.hasAnyInput ? `${fmt(r.pcb40, 0)} t` : '--');
    setOut(body, 'cem-xcn', r.hasAnyInput ? `${fmt(r.xcn, 0)} t` : '--');
    setOut(body, 'cem-c150', r.hasAnyInput ? `${fmt(r.c150, 0)} t` : '--');
    ['E', 'A', 'B', 'C', 'D'].forEach((id) => {
      const s = r.silos[id];
      setOut(body, `cem-m-${id}`, s.hasInput ? fmt(s.mass, 0) : '--');
    });
    return;
  }

  if (pmState.activeTab === 'flyAsh') {
    const r = calcFlyAsh(pmState.inputs.flyAsh);
    setOut(body, 'fa-mass', r.hasInput ? fmt(r.mass, 0) : '--');
    setOut(body, 'fa-fill', r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : 'Chờ nhập');
    setOut(body, 'fa-math', r.hasInput ? `${fmt(r.matH, 2)} m` : '--');
    setOut(body, 'fa-vol', r.hasInput ? `${fmt(r.totalV, 0)} m³` : '--');
    setOut(body, 'fa-cyl-h', r.hasInput ? `${fmt(r.hCyl, 2)} m` : '--');
    setOut(body, 'fa-cyl-v', r.hasInput ? `${fmt(r.vCyl, 0)} m³` : '--');
    setOut(body, 'fa-cone-h', r.hasInput ? `${fmt(r.hCone, 2)} m` : '--');
    setOut(body, 'fa-cone-v', r.hasInput ? `${fmt(r.vCone, 0)} m³` : '--');
    setOut(body, 'fa-total-v', r.hasInput ? `${fmt(r.totalV, 0)} m³` : '--');
    setBar(body, 'fa', r.fillPct);
    return;
  }

  const r = calcAdo(pmState.inputs.ado);
  setOut(body, 'ado-v15', r.hasInput ? fmt(r.v15, 0) : '--');
  setOut(body, 'ado-fill', r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : 'Chờ nhập');
  setOut(body, 'ado-vamb', r.hasInput ? `${fmt(r.vAmbient, 0)} lít` : '--');
  setOut(body, 'ado-vamb-ex', r.hasInput ? `${fmt(r.vAmbient, 0)} lít` : '--');
  setOut(body, 'ado-v15-ex', r.hasInput ? `${fmt(r.v15, 0)} lít` : '--');
  setOut(body, 'ado-vcf', fmt(r.vcf, 4));
  setBar(body, 'ado', r.fillPct);
}

function renderLegend(showCalc = true) {
  return `
    <div class="pm-legend" aria-hidden="true">
      <span class="pm-legend-item"><i class="pm-swatch is-input"></i>Ô nhập số</span>
      ${showCalc ? '<span class="pm-legend-item"><i class="pm-swatch is-calc"></i>Kết quả tự tính</span>' : ''}
    </div>
  `;
}

function renderClinkerTab() {
  const inp = pmState.inputs.clinker;
  const r = calcClinker(inp);
  const pairs = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, -1]
  ];
  const rows = pairs.map(([i1, i2]) => {
    const p1 = r.points[i1];
    const p2 = i2 >= 0 ? r.points[i2] : null;
    return `
      <tr>
        <td class="pm-c-key is-center"><strong>${p1.key}</strong></td>
        <td class="pm-c-in"><input ${inputAttrs(`clinker.points.${i1}`, inp.points[i1])} /></td>
        <td class="pm-c-key is-center">${p2 ? `<strong>${p2.key}</strong>` : '<span class="pm-na">—</span>'}</td>
        <td class="pm-c-in">${p2 ? `<input ${inputAttrs(`clinker.points.${i2}`, inp.points[i2])} />` : '<span class="pm-na">—</span>'}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="pm-hero-card is-amber">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Khối lượng Clinker</span>
        <span class="pm-fill-badge" data-pm-out="clk-fill">${r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : '0/7 điểm'}</span>
      </div>
      <div class="pm-hero-val"><span data-pm-out="clk-mass">${!r.hasInput ? '--' : (r.emptyFlag ? 'HẾT CLINKER' : fmt(r.mass, 0))}</span> <small>tấn</small></div>
      <div class="pm-hero-bar"><i data-pm-bar="clk" style="width:${r.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div class="pm-stat-chip"><span>Htb trống</span><strong data-pm-out="clk-htb">${r.hasInput ? `${fmt(r.htb, 2)} m` : '--'}</strong></div>
        <div class="pm-stat-chip"><span>Thể tích</span><strong data-pm-out="clk-vol">${r.hasInput ? `${fmt(r.volume, 0)} m³` : '--'}</strong></div>
        <div class="pm-stat-chip"><span>Dung trọng</span><strong data-pm-out="clk-den">${fmt(r.density, 2)} t/m³</strong></div>
      </div>
    </div>

    ${renderLegend(false)}
    <div class="pm-tbl-wrap is-amber">
      <table class="pm-tbl is-clinker">
        <colgroup><col style="width:15%"><col style="width:35%"><col style="width:15%"><col style="width:35%"></colgroup>
        <thead>
          <tr>
            <th class="is-center">Điểm</th>
            <th class="is-num">Đo (m)</th>
            <th class="is-center">Điểm</th>
            <th class="is-num">Đo (m)</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Cục nặng &amp; Dung trọng)</summary>
      <table class="pm-tbl is-params">
        <colgroup><col style="width:28%"><col style="width:22%"><col style="width:28%"><col style="width:22%"></colgroup>
        <tbody>
          <tr>
            <td>Cục nặng (m)</td>
            <td class="pm-c-in"><input ${inputAttrs('clinker.weight', inp.weight)} /></td>
            <td>Dung trọng</td>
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

  const silos = [
    { id: 'E', grade: 'PCB40', k1: 'e1', k2: null, cls: 'is-g' },
    { id: 'A', grade: 'PCB40', k1: 'a1', k2: 'a2', cls: 'is-g' },
    { id: 'B', grade: 'XCN',   k1: 'b1', k2: 'b2', cls: 'is-b' },
    { id: 'C', grade: 'XCN',   k1: 'c1', k2: 'c2', cls: 'is-b' },
    { id: 'D', grade: 'C150',  k1: 'd1', k2: 'd2', cls: 'is-p' }
  ];

  const rows = silos.map((s) => {
    const d = r.silos[s.id];
    return `
      <tr class="pm-silo-row ${s.cls}">
        <td class="pm-c-key is-center"><strong>${s.id}</strong></td>
        <td class="is-center"><span class="pm-grade-dot ${s.cls}">${s.grade}</span></td>
        <td class="pm-c-in"><input ${inputAttrs(`cement.${s.k1}`, inp[s.k1])} /></td>
        <td class="pm-c-in">${s.k2 ? `<input ${inputAttrs(`cement.${s.k2}`, inp[s.k2])} />` : '<span class="pm-na">—</span>'}</td>
        <td class="pm-c-out is-strong" data-pm-out="cem-m-${s.id}">${d.hasInput ? fmt(d.mass, 0) : '--'}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="pm-hero-card is-cyan">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Tổng tồn Xi măng</span>
      </div>
      <div class="pm-hero-val"><span data-pm-out="cem-total">${r.hasAnyInput ? fmt(r.total, 0) : '--'}</span> <small>tấn</small></div>
      <div class="pm-mini-stats">
        <div class="pm-stat-chip is-g"><span>PCB40 (E+A)</span><strong data-pm-out="cem-pcb40">${r.hasAnyInput ? `${fmt(r.pcb40, 0)} t` : '--'}</strong></div>
        <div class="pm-stat-chip is-b"><span>XCN (B+C)</span><strong data-pm-out="cem-xcn">${r.hasAnyInput ? `${fmt(r.xcn, 0)} t` : '--'}</strong></div>
        <div class="pm-stat-chip is-p"><span>C150 (D)</span><strong data-pm-out="cem-c150">${r.hasAnyInput ? `${fmt(r.c150, 0)} t` : '--'}</strong></div>
      </div>
    </div>

    ${renderLegend(true)}
    <div class="pm-tbl-wrap is-cyan">
      <table class="pm-tbl is-cement">
        <colgroup><col style="width:44px"><col style="width:62px"><col style="width:24%"><col style="width:24%"><col></colgroup>
        <thead>
          <tr>
            <th class="is-center">Silo</th>
            <th class="is-center">Loại</th>
            <th class="is-num">Ngăn 1</th>
            <th class="is-num">Ngăn 2</th>
            <th class="is-num">Tấn</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Cục nặng &amp; Dung trọng)</summary>
      <table class="pm-tbl is-params">
        <colgroup><col style="width:28%"><col style="width:22%"><col style="width:28%"><col style="width:22%"></colgroup>
        <tbody>
          <tr>
            <td>Cục nặng (m)</td>
            <td class="pm-c-in"><input ${inputAttrs('cement.weight', inp.weight)} /></td>
            <td>PCB40</td>
            <td class="pm-c-in"><input ${inputAttrs('cement.densityPcb40', inp.densityPcb40)} /></td>
          </tr>
          <tr>
            <td>XCN</td>
            <td class="pm-c-in"><input ${inputAttrs('cement.densityXcn', inp.densityXcn)} /></td>
            <td>C150</td>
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
      <div class="pm-hero-val"><span data-pm-out="fa-mass">${r.hasInput ? fmt(r.mass, 0) : '--'}</span> <small>tấn</small></div>
      <div class="pm-hero-bar"><i data-pm-bar="fa" style="width:${r.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div class="pm-stat-chip"><span>Cao đống liệu</span><strong data-pm-out="fa-math">${r.hasInput ? `${fmt(r.matH, 2)} m` : '--'}</strong></div>
        <div class="pm-stat-chip"><span>Tổng V</span><strong data-pm-out="fa-vol">${r.hasInput ? `${fmt(r.totalV, 0)} m³` : '--'}</strong></div>
        <div class="pm-stat-chip"><span>Full</span><strong>${fmt(r.fullV, 0)} m³</strong></div>
      </div>
    </div>

    ${renderLegend(true)}
    <div class="pm-tbl-wrap is-green">
      <table class="pm-tbl is-kv">
        <colgroup><col><col style="width:124px"></colgroup>
        <thead>
          <tr><th>Hạng mục</th><th class="is-num">Giá trị</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Số mét trống (m) <span class="pm-off">• H=${fmt(r.hopperH, 1)}m</span></td>
            <td class="pm-c-in"><input ${inputAttrs('flyAsh.emptyM', inp.emptyM)} /></td>
          </tr>
          <tr>
            <td>Hình trụ (H = <span data-pm-out="fa-cyl-h">${r.hasInput ? `${fmt(r.hCyl, 2)} m` : '--'}</span>)</td>
            <td class="pm-c-out" data-pm-out="fa-cyl-v">${r.hasInput ? `${fmt(r.vCyl, 0)} m³` : '--'}</td>
          </tr>
          <tr>
            <td>Nón cụt (H = <span data-pm-out="fa-cone-h">${r.hasInput ? `${fmt(r.hCone, 2)} m` : '--'}</span>)</td>
            <td class="pm-c-out" data-pm-out="fa-cone-v">${r.hasInput ? `${fmt(r.vCone, 0)} m³` : '--'}</td>
          </tr>
          <tr class="is-total-row">
            <td><strong>Tổng thể tích</strong></td>
            <td class="pm-c-out is-strong" data-pm-out="fa-total-v">${r.hasInput ? `${fmt(r.totalV, 0)} m³` : '--'}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Dung trọng &amp; Độ ẩm)</summary>
      <table class="pm-tbl is-params">
        <colgroup><col style="width:28%"><col style="width:22%"><col style="width:28%"><col style="width:22%"></colgroup>
        <tbody>
          <tr>
            <td>Dung trọng</td>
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
  return `
    <div class="pm-hero-card is-blue">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Thể tích dầu ADO (15°C)</span>
        <span class="pm-fill-badge" data-pm-out="ado-fill">${r.hasInput ? `${fmt(r.fillPct, 1)}% đầy` : 'Chờ nhập'}</span>
      </div>
      <div class="pm-hero-val"><span data-pm-out="ado-v15">${r.hasInput ? fmt(r.v15, 0) : '--'}</span> <small>lít</small></div>
      <div class="pm-hero-bar"><i data-pm-bar="ado" style="width:${r.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div class="pm-stat-chip"><span>V thường</span><strong data-pm-out="ado-vamb">${r.hasInput ? `${fmt(r.vAmbient, 0)} lít` : '--'}</strong></div>
        <div class="pm-stat-chip"><span>Dung tích full</span><strong>${fmt(r.vFull, 0)} lít</strong></div>
        <div class="pm-stat-chip"><span>Hệ số Vcf</span><strong data-pm-out="ado-vcf">${fmt(r.vcf, 4)}</strong></div>
      </div>
    </div>

    ${renderLegend(true)}
    <div class="pm-tbl-wrap is-blue">
      <table class="pm-tbl is-kv">
        <colgroup><col><col style="width:124px"></colgroup>
        <thead>
          <tr><th>Hạng mục</th><th class="is-num">Giá trị</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Mức dầu (m) <span class="pm-off">• tối đa ${fmt(r.maxH, 2)}m</span></td>
            <td class="pm-c-in"><input ${inputAttrs('ado.a', inp.a)} /></td>
          </tr>
          <tr>
            <td>Thể tích nhiệt độ thường</td>
            <td class="pm-c-out" data-pm-out="ado-vamb-ex">${r.hasInput ? `${fmt(r.vAmbient, 0)} lít` : '--'}</td>
          </tr>
          <tr class="is-total-row">
            <td><strong>Thể tích ở 15°C</strong></td>
            <td class="pm-c-out is-strong" data-pm-out="ado-v15-ex">${r.hasInput ? `${fmt(r.v15, 0)} lít` : '--'}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <details class="pm-params-details">
      <summary>Thông số bồn &amp; hiệu chuẩn (R, L, Vcf, D15°C)</summary>
      <table class="pm-tbl is-params">
        <colgroup><col style="width:28%"><col style="width:22%"><col style="width:28%"><col style="width:22%"></colgroup>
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
      `- Thể tích: ${fmt(r.volume, 0)} m³ (${fmt(r.fillPct, 1)}%)`,
      `- Khối lượng: ${r.emptyFlag ? 'HẾT CLINKER' : `${fmt(r.mass, 0)} tấn`}`
    ].join('\n');
  }
  if (tab === 'cement') {
    const r = calcCement(pmState.inputs.cement);
    if (!r.hasAnyInput) return 'KIỂM KÊ SILO XI MĂNG: Chưa nhập số đo.';
    return [
      'KIỂM KÊ SILO XI MĂNG',
      `- PCB40 (E+A): ${fmt(r.pcb40, 0)} tấn`,
      `- XCN (B+C): ${fmt(r.xcn, 0)} tấn`,
      `- C150 (D): ${fmt(r.c150, 0)} tấn`,
      `- Tổng tồn: ${fmt(r.total, 0)} tấn`
    ].join('\n');
  }
  if (tab === 'flyAsh') {
    const r = calcFlyAsh(pmState.inputs.flyAsh);
    if (!r.hasInput) return 'KIỂM KÊ SILO TRO BAY: Chưa nhập số đo.';
    return [
      'KIỂM KÊ SILO TRO BAY',
      `- Số mét trống: ${fmt(r.emptyM, 2)} m (đống liệu: ${fmt(r.matH, 2)} m)`,
      `- Tổng V: ${fmt(r.totalV, 0)} m³`,
      `- Khối lượng: ${fmt(r.mass, 0)} tấn`
    ].join('\n');
  }
  const r = calcAdo(pmState.inputs.ado);
  if (!r.hasInput) return 'KIỂM KÊ DẦU ADO: Chưa nhập mức dầu.';
  return [
    'KIỂM KÊ DẦU ADO',
    `- Mức dầu: ${fmt(r.a, 3)} m`,
    `- Thể tích thường: ${fmt(r.vAmbient, 0)} lít`,
    `- Thể tích ở 15°C: ${fmt(r.v15, 0)} lít`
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

/**
 * Xây dựng ngữ cảnh thông số & công thức chuẩn của App (Kiểm kê Silo & Dầu ADO)
 * để trợ lý ảo ở MỌI hội thoại luôn ưu tiên dùng sẵn trước khi suy luận chung.
 * Nếu câu hỏi có chứa số đo bồn dầu / tro bay, tự động tính sẵn khớp 100% công thức App.
 */
export function buildPlanMateContext(promptText = '') {
  const inp = pmState.inputs;
  const ado = calcAdo(inp.ado);
  const clk = calcClinker(inp.clinker);
  const cem = calcCement(inp.cement);
  const fa = calcFlyAsh(inp.flyAsh);

  const lines = [
    '### THÔNG SỐ & CÔNG THỨC CHUẨN CỦA APP (KIỂM KÊ SILO & DẦU ADO)',
    `- Bồn dầu ADO (trụ nằm ngang): bán kính R = ${ado.r} m, chiều dài L = ${ado.l} m, mức tối đa = ${fmt(ado.maxH, 2)} m, dung tích full = ${fmt(ado.vFull, 0)} lít, Vcf = ${ado.vcf}, nhiệt độ chuẩn = ${ado.temp}°C, Dtt = ${ado.dtt} g/ml, D15°C = ${ado.d15} g/ml. Công thức: theta = acos((a - R)/R), V_thuong = -(R^2)*((theta - pi) - 0.5*sin(2*theta))*L*1000, V_15C = V_thuong * Vcf.`,
    `- Silo Clinker: đo 7 điểm (A lệch +2.63m, A1 +4.10m, A2 +7.30m, B/B1/B2 0m, C +2.63m), cục nặng = ${constNum(inp.clinker.weight, 0)} m, dung trọng = ${clk.density} t/m³, tổng chiều cao = 44.698 m (trụ trên H=1.4m/D=49.6m, trụ chính H=27.1m/D=50m, nón cụt H=16.198m/góc 40°).`,
    `- Silo Xi măng (5 silo): E (PCB40, 1 ngăn), A (PCB40, 2 ngăn), B (XCN, 2 ngăn), C (XCN, 2 ngăn), D (C150, 2 ngăn); cục nặng = ${cem.weight} m, D1=28m, D2=17m, vách 0.4m, H=49.6m, pi=3.14; dung trọng PCB40=${constNum(inp.cement.densityPcb40, 1.22)}, XCN=${constNum(inp.cement.densityXcn, 1.32)}, C150=${constNum(inp.cement.densityC150, 1.36)} t/m³.`,
    `- Silo Tro bay: hopper cao 15.5 m (trụ 12 m + nón cụt 3.5 m, D1=4.6 m, D2=0.31 m), dung trọng = ${fa.density} t/m³, độ ẩm = ${fa.moisturePct}%, dung tích full = ${fmt(fa.fullV, 0)} m³.`
  ];

  // Ghi nhận số đo đang mở trong tab Kiểm kê (nếu người dùng đã nhập)
  if (ado.hasInput) lines.push(`- [Đang nhập trên tab Dầu ADO]: mức a = ${ado.a} m -> V thường = ${fmt(ado.vAmbient, 0)} lít | V ở 15°C = ${fmt(ado.v15, 0)} lít (${fmt(ado.fillPct, 1)}% đầy).`);
  if (clk.hasInput) lines.push(`- [Đang nhập trên tab Clinker]: Htb trống = ${fmt(clk.htb, 2)} m (${clk.filledCount}/7 điểm) -> V = ${fmt(clk.volume, 0)} m³ | KL = ${clk.emptyFlag ? 'HẾT CLINKER' : `${fmt(clk.mass, 0)} tấn`}.`);
  if (cem.hasAnyInput) lines.push(`- [Đang nhập trên tab Xi măng]: Tổng = ${fmt(cem.total, 0)} tấn (PCB40: ${fmt(cem.pcb40, 0)} t | XCN: ${fmt(cem.xcn, 0)} t | C150: ${fmt(cem.c150, 0)} t).`);
  if (fa.hasInput) lines.push(`- [Đang nhập trên tab Tro bay]: trống = ${fa.emptyM} m -> V = ${fmt(fa.totalV, 0)} m³ | KL = ${fmt(fa.mass, 0)} tấn.`);

  // Tự động tính sẵn chính xác tuyệt đối nếu câu hỏi nhắc bồn dầu / tro bay kèm con số
  const q = String(promptText || '').toLowerCase();
  if (/(dầu|ado|bồn\s*dầu)/.test(q)) {
    const mMatch = q.match(/(\d+(?:[.,]\d+)?)\s*(cm|mm|m)?/g) || [];
    let levelM = null;
    for (const token of mMatch) {
      const mm = token.match(/(\d+(?:[.,]\d+)?)\s*(cm|mm|m)?/);
      if (!mm) continue;
      let val = Number(mm[1].replace(',', '.'));
      if (!Number.isFinite(val)) continue;
      const unit = mm[2] || '';
      if (unit === 'cm') val /= 100;
      else if (unit === 'mm') val /= 1000;
      if (val >= 0 && val <= ado.maxH && val !== 15) {
        levelM = val;
        break;
      }
    }
    if (levelM !== null) {
      const pre = calcAdo({ ...inp.ado, a: levelM });
      lines.push(`- [KẾT QUẢ TÍNH CHUẨN TỪ CÔNG THỨC APP CHO BỒN DẦU ADO (mức a = ${levelM} m)]: V thường = ${fmt(pre.vAmbient, 0)} lít | V ở 15°C = ${fmt(pre.v15, 0)} lít | Tỷ lệ đầy = ${fmt(pre.fillPct, 1)}%`);
    }
  }

  if (/tro\s*bay/.test(q)) {
    const mm = q.match(/(\d+(?:[.,]\d+)?)\s*(cm|m)?/);
    if (mm) {
      let val = Number(mm[1].replace(',', '.'));
      if (mm[2] === 'cm') val /= 100;
      if (Number.isFinite(val) && val >= 0 && val <= 15.5) {
        const pre = calcFlyAsh({ ...inp.flyAsh, emptyM: val });
        lines.push(`- [KẾT QUẢ TÍNH CHUẨN TỪ CÔNG THỨC APP CHO SILO TRO BAY (trống ${val} m)]: Cao đống liệu = ${fmt(pre.matH, 2)} m | V trụ = ${fmt(pre.vCyl, 0)} m³ | V nón cụt = ${fmt(pre.vCone, 0)} m³ | Tổng V = ${fmt(pre.totalV, 0)} m³ | Khối lượng = ${fmt(pre.mass, 0)} tấn`);
      }
    }
  }

  if (/(xi\s*măng|silo\s*[abcde])/.test(q)) {
    const mm = q.match(/(\d+(?:[.,]\d+)?)\s*(cm|m)?/);
    if (mm && /(đều|tất cả|mọi|các ngăn)/.test(q)) {
      let val = Number(mm[1].replace(',', '.'));
      if (mm[2] === 'cm') val /= 100;
      if (Number.isFinite(val) && val >= 0 && val <= 45) {
        const pre = calcCement({
          ...inp.cement,
          e1: val, a1: val, a2: val, b1: val, b2: val, c1: val, c2: val, d1: val, d2: val
        });
        lines.push(`- [KẾT QUẢ TÍNH CHUẨN TỪ CÔNG THỨC APP CHO SILO XI MĂNG (tất cả ngăn = ${val} m)]: Silo E (PCB40) = ${fmt(pre.silos.E.mass, 0)} tấn | Silo A (PCB40) = ${fmt(pre.silos.A.mass, 0)} tấn | Silo B (XCN) = ${fmt(pre.silos.B.mass, 0)} tấn | Silo C (XCN) = ${fmt(pre.silos.C.mass, 0)} tấn | Silo D (C150) = ${fmt(pre.silos.D.mass, 0)} tấn | PCB40 = ${fmt(pre.pcb40, 0)} tấn | XCN = ${fmt(pre.xcn, 0)} tấn | C150 = ${fmt(pre.c150, 0)} tấn | Tổng tồn = ${fmt(pre.total, 0)} tấn`);
      }
    }
  }

  if (/clinker/.test(q)) {
    const mm = q.match(/(\d+(?:[.,]\d+)?)\s*(cm|m)?/);
    if (mm && /(đều|tất cả|7 điểm|mọi)/.test(q)) {
      let val = Number(mm[1].replace(',', '.'));
      if (mm[2] === 'cm') val /= 100;
      if (Number.isFinite(val) && val >= 0 && val <= 45) {
        const pre = calcClinker({ ...inp.clinker, points: [val, val, val, val, val, val, val] });
        lines.push(`- [KẾT QUẢ TÍNH CHUẨN TỪ CÔNG THỨC APP CHO SILO CLINKER (7 điểm đều = ${val} m)]: Htb trống = ${fmt(pre.htb, 2)} m | Thể tích = ${fmt(pre.volume, 0)} m³ | Khối lượng = ${pre.emptyFlag ? 'HẾT CLINKER' : `${fmt(pre.mass, 0)} tấn`} | Tỷ lệ đầy = ${fmt(pre.fillPct, 1)}%`);
      }
    }
  }

  return lines.join('\n');
}
