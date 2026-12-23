/**
 * XXM 3D OPERATION — Plan Mate (Tính tồn kiểm kê Silo & Dầu ADO)
 * Khớp chính xác 100% công thức Google Sheet Plan Mate (sai số < 1e-9):
 * - SILO CLINKER: 7 điểm đo + lệch cao độ + cục nặng, AVERAGE không làm tròn trung gian, Math.PI.
 * - SILO XI MĂNG: 2 chuẩn QT108-02 (CTY) & QT108-02 (NMBP), giữ đúng hằng số 3.14,
 *   Silo E dùng ROUNDDOWN(3), Silo A-D dùng ROUND(AVG, 3), giữ đúng quy tắc H5 & làm tròn từng ngăn.
 * - SILO TRO BAY: V trụ ROUNDDOWN(3), V nón cụt ROUND(3), tổng V & khối lượng ROUND(3).
 * - DẦU ADO: công thức cung tròn ACOS((a-R)/R) & SIN(2θ) full precision -> V 15°C -> Lệch tồn báo cáo.
 *
 * HOẠT ĐỘNG ĐỘC LẬP TỪNG MÁY:
 * - Không lưu bất kỳ số liệu nào vào Google Sheets.
 * - Chỉ nhớ số đo nháp trên localStorage của chính thiết bị đang mở (vicem_hub_plan_mate_v1).
 */

import { escapeHtml, refreshIcons } from './config.js?v=20261223j';

const STORAGE_KEY = 'vicem_hub_plan_mate_v1';

export const DEFAULT_PLAN_MATE_INPUTS = {
  clinker: {
    points: [2.1, 2.1, 2.1, 2.1, 2.1, 2.1, 2.1],
    weight: 0,
    density: 1.5
  },
  cement: {
    mode: 'cty',
    e1: 4.0,
    a1: 2.1, a2: 2.1,
    b1: 2.1, b2: 2.1,
    c1: 2.1, c2: 2.1,
    d1: 2.1, d2: 2.1,
    weight: 0.6,
    densityPcb40: 1.22,
    densityXcn: 1.32,
    densityC150: 1.36
  },
  flyAsh: {
    emptyM: 2.0,
    density: 1.017,
    moisturePct: 0.16
  },
  ado: {
    a: 1.067,
    r: 1.15,
    l: 5.88,
    temp: 28.5,
    dtt: 0.838,
    d15: 0.847,
    vcf: 0.9865,
    wcf: 0.8452,
    reportStock: 3472.4320000000007,
    importL: 0,
    exportL: 0
  }
};

const CLINKER_POINTS_META = [
  { key: 'A',  offset: 2.63, note: 'Bên hông silo sát tâm' },
  { key: 'A1', offset: 4.1,  note: 'Bên hông silo giữa' },
  { key: 'A2', offset: 7.3,  note: 'Bên hông silo sát mép' },
  { key: 'B',  offset: 0,    note: 'Điểm giữa lệch tâm 2m' },
  { key: 'B1', offset: 0,    note: 'Điểm giữa lệch tâm 5,25m' },
  { key: 'B2', offset: 0,    note: 'Điểm giữa lệch tâm 5,25m' },
  { key: 'C',  offset: 2.63, note: 'Bên hông silo' }
];

const num = (v, fb = 0) => {
  if (v === '' || v === null || v === undefined) return fb;
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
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
  const weight = num(raw.weight, def.weight);
  const density = num(raw.density, def.density);
  const ptsIn = Array.isArray(raw.points) ? raw.points : def.points;

  const points = CLINKER_POINTS_META.map((m, idx) => {
    const measured = num(ptsIn[idx], def.points[idx]);
    const calcEmpty = measured + m.offset + weight;
    return { key: m.key, note: m.note, measured, offset: m.offset, weight, calcEmpty };
  });

  const htb = points.reduce((s, p) => s + p.calcEmpty, 0) / points.length;

  const h1 = 1.4;
  const d1 = 49.6;
  const v1f = (Math.PI * d1 * d1 / 4) * h1;

  const h2 = 28.5 - 1.4; // 27.1
  const d2 = 50;
  const v2f = (Math.PI * d2 * d2 / 4) * h2;

  const h3 = 44.698 - h2 - h1; // 16.198
  const angleRad = 40 * Math.PI / 180;
  const tanA = Math.tan(angleRad);
  const dBot = (d2 / 2 - h3 / tanA) * 2;
  const v3f = Math.PI * h3 * (d2 * d2 + dBot * dBot + d2 * dBot) / 12;

  const hTotal = h1 + h2 + h3; // 44.698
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
  const fullVolume = v1f + v2f + v3f;
  const fillPct = fullVolume > 0 ? Math.max(0, Math.min(100, (volume / fullVolume) * 100)) : 0;

  return {
    points, htb, hTotal,
    v1f, v2f, v3f, dBot, fullVolume,
    volume, mass, density, fillPct, emptyFlag
  };
}

export function calcCement(raw = {}) {
  const def = DEFAULT_PLAN_MATE_INPUTS.cement;
  const w = num(raw.weight, def.weight);
  const dPcb = num(raw.densityPcb40, def.densityPcb40);
  const dXcn = num(raw.densityXcn, def.densityXcn);
  const dC150 = num(raw.densityC150, def.densityC150);

  const adj = (v) => {
    const x = num(v, 0);
    return x > 0 ? x + w : 0;
  };

  const e1a = adj(raw.e1 ?? def.e1);
  const a1a = adj(raw.a1 ?? def.a1);
  const a2a = adj(raw.a2 ?? def.a2);
  const b1a = adj(raw.b1 ?? def.b1);
  const b2a = adj(raw.b2 ?? def.b2);
  const c1a = adj(raw.c1 ?? def.c1);
  const c2a = adj(raw.c2 ?? def.c2);
  const d1a = adj(raw.d1 ?? def.d1);
  const d2a = adj(raw.d2 ?? def.d2);

  // Silo E dùng ROUNDDOWN(3); các silo A, B, C, D dùng ROUND(AVERAGE, 3) đúng như Sheet
  const hE = sheetRoundDown(e1a, 3);
  const hA = sheetRound((a1a + a2a) / 2, 3);
  const hB = sheetRound((b1a + b2a) / 2, 3);
  const hC = sheetRound((c1a + c2a) / 2, 3);
  const hD = sheetRound((d1a + d2a) / 2, 3);

  // GIỮ ĐÚNG HẰNG SỐ 3.14 theo công thức gốc Plan Mate
  const PI_SHEET = 3.14;

  // 1) QT108-02 (CTY) — không làm tròn thể tích/khối lượng từng ngăn
  const cty = (() => {
    const D1 = 27.9, D2 = 17, H = 49.6, H1 = 0.73, H2 = 3.7, H5 = 1.5, H6 = 13.542;
    const V1 = 0.5 * ((PI_SHEET * D1 * D1 - PI_SHEET * D2 * D2) / 4 / 4) * (H2 + H1);
    const V2 = (PI_SHEET * D1 * D1 - PI_SHEET * D2 * D2) / 4 / 4;
    const V3 = ((PI_SHEET * D2 * D2) / 4) * 13.5 - (1 / 3) * ((PI_SHEET * D2 * D2) / 4) * 13.5; // Sheet dùng 13.5 ở ô E25
    const V4 = (PI_SHEET * D2 * D2) / 4;

    const vE = V3 + V4 * (H - H1 - H2 - H6 - H5 - hE);
    const vA = V1 + V2 * (H - H1 - H2 - H5 - hA);
    const vB = V1 + V2 * (H - H1 - H2 - H5 - hB);
    const vC = V1 + V2 * (H - H1 - H2 - H5 - hC);
    const vD = V1 + V2 * (H - H1 - H2 - H5 - hD);

    const mE = vE * dPcb;
    const mA = vA * dPcb;
    const mB = vB * dXcn;
    const mC = vC * dXcn;
    const mD = vD * dC150;

    const pcb40 = mE + mA;
    const xcn = mB + mC;
    const c150 = mD;
    return {
      key: 'cty',
      label: 'QT108-02 (CTY)',
      silos: {
        E: { hEmpty: hE, vol: vE, density: dPcb, mass: mE, grade: 'PCB40' },
        A: { hEmpty: hA, vol: vA, density: dPcb, mass: mA, grade: 'PCB40' },
        B: { hEmpty: hB, vol: vB, density: dXcn, mass: mB, grade: 'XCN' },
        C: { hEmpty: hC, vol: vC, density: dXcn, mass: mC, grade: 'XCN' },
        D: { hEmpty: hD, vol: vD, density: dC150, mass: mD, grade: 'C150' }
      },
      pcb40, xcn, c150,
      total: pcb40 + xcn + c150
    };
  })();

  // 2) QT108-02 (NMBP) — có ROUND(..., 3) ở thể tích & khối lượng từng ngăn; ô I17 không trừ H5
  const nmbp = (() => {
    const D1 = 28, D2 = 17, H = 49.6, wall = 0.4;
    const H2 = 28.333 - 22.886;
    const H6 = 43.748 - 28.333;
    const H1 = H - (71 - 43.748) - H6 - H2;
    const H5 = 1.86;
    const D2eff = D2 + wall * 2; // D6 + 0.8 = 17.8

    const V1 = 0.5 * ((PI_SHEET * D1 * D1 - PI_SHEET * D2eff * D2eff) / 4 / 4) * (H2 + H1);
    const V2 = (PI_SHEET * D1 * D1 - PI_SHEET * D2eff * D2eff) / 4 / 4;
    const V3 = ((PI_SHEET * D2 * D2) / 4) * H6 - (1 / 3) * ((PI_SHEET * D2 * D2) / 4) * H6;
    const V4 = (PI_SHEET * D2 * D2) / 4;

    const vE = sheetRound(V3 + V4 * (H - H1 - H2 - H6 - hE), 3);
    const vA = sheetRound(V1 + V2 * (H - H1 - H2 - H5 - hA), 3);
    const vB = sheetRound(V1 + V2 * (H - H1 - H2 - H5 - hB), 3);
    const vC = sheetRound(V1 + V2 * (H - H1 - H2 - H5 - hC), 3);
    const vD = sheetRound(V1 + V2 * (H - H1 - H2 - H5 - hD), 3);

    const mE = sheetRound(vE * dPcb, 3);
    const mA = sheetRound(vA * dPcb, 3);
    const mB = sheetRound(vB * dXcn, 3);
    const mC = sheetRound(vC * dXcn, 3);
    const mD = sheetRound(vD * dC150, 3);

    const pcb40 = mE + mA;
    const xcn = mB + mC;
    const c150 = mD;
    return {
      key: 'nmbp',
      label: 'QT108-02 (NMBP)',
      silos: {
        E: { hEmpty: hE, vol: vE, density: dPcb, mass: mE, grade: 'PCB40' },
        A: { hEmpty: hA, vol: vA, density: dPcb, mass: mA, grade: 'PCB40' },
        B: { hEmpty: hB, vol: vB, density: dXcn, mass: mB, grade: 'XCN' },
        C: { hEmpty: hC, vol: vC, density: dXcn, mass: mC, grade: 'XCN' },
        D: { hEmpty: hD, vol: vD, density: dC150, mass: mD, grade: 'C150' }
      },
      pcb40, xcn, c150,
      total: pcb40 + xcn + c150
    };
  })();

  return {
    weight: w,
    adjusted: { e1a, a1a, a2a, b1a, b2a, c1a, c2a, d1a, d2a },
    hEmpty: { E: hE, A: hA, B: hB, C: hC, D: hD },
    cty,
    nmbp
  };
}

export function calcFlyAsh(raw = {}) {
  const def = DEFAULT_PLAN_MATE_INPUTS.flyAsh;
  const hopperH = 12 + 3.5; // 15.5m
  const emptyM = num(raw.emptyM, def.emptyM);
  const density = num(raw.density, def.density);
  const moisturePct = num(raw.moisturePct, def.moisturePct);

  const matH = hopperH - emptyM;
  const bc = matH < 3.5 ? 3.5 - matH : 0;
  const tan60 = Math.tan((60 * Math.PI) / 180);
  const ac = bc / tan60;
  const bd = 4.6 - ac * 2;
  const d2 = 0.31;

  const hCone = matH < 3.5 ? Math.max(0, matH) : 3.5;
  const vConeRaw = Math.PI * hCone * (d2 * d2 + bd * bd + d2 * bd) / 12;
  const vCone = sheetRound(vConeRaw, 3);
  const vConeFull = Math.PI * 3.5 * (d2 * d2 + 4.6 * 4.6 + d2 * 4.6) / 12;

  const hCyl = matH > 3.5 ? matH - 3.5 : 0;
  const vCylRaw = (Math.PI * 4.6 * 4.6 / 4) * hCyl;
  const vCyl = sheetRoundDown(vCylRaw, 3);
  const vCylFull = (Math.PI * 4.6 * 4.6 / 4) * 12;

  const totalV = sheetRound(vCyl + vCone, 3);
  const fullV = vCylFull + vConeFull;
  const mass = sheetRound((totalV * density * (100 - moisturePct)) / 100, 3);
  const fillPct = fullV > 0 ? Math.max(0, Math.min(100, (totalV / fullV) * 100)) : 0;

  return {
    hopperH, emptyM, matH,
    hCyl, vCyl, vCylFull,
    hCone, vCone, vConeFull, dTopCone: bd,
    totalV, fullV, density, moisturePct, mass, fillPct
  };
}

export function calcAdo(raw = {}) {
  const def = DEFAULT_PLAN_MATE_INPUTS.ado;
  const a = num(raw.a, def.a);
  const r = num(raw.r, def.r);
  const l = num(raw.l, def.l);
  const temp = num(raw.temp, def.temp);
  const dtt = num(raw.dtt, def.dtt);
  const d15 = num(raw.d15, def.d15);
  const vcf = num(raw.vcf, def.vcf);
  const wcf = num(raw.wcf, def.wcf);
  const reportStock = num(raw.reportStock, def.reportStock);
  const importL = num(raw.importL, def.importL);
  const exportL = num(raw.exportL, def.exportL);

  const maxH = r * 2;
  const ratio = r > 0 ? Math.max(-1, Math.min(1, (a - r) / r)) : -1;
  const theta = Math.acos(ratio);
  const vAmbient = -(r * r) * ((theta - Math.PI) - 0.5 * Math.sin(2 * theta)) * l * 1000;
  const vFull = Math.PI * r * r * l * 1000;
  const v15 = vAmbient * vcf;
  const bookStock = reportStock + importL - exportL;
  const diff = v15 - bookStock;
  const fillPct = vFull > 0 ? Math.max(0, Math.min(100, (vAmbient / vFull) * 100)) : 0;

  return {
    a, r, l, maxH, temp, dtt, d15, vcf, wcf,
    theta, vAmbient, vFull, v15,
    reportStock, importL, exportL, bookStock,
    diff, diffLabel: diff > 0 ? 'Dương' : (diff < 0 ? 'Âm' : 'Cân bằng'),
    fillPct
  };
}

/* ============================================================================
 * LOCAL-ONLY STATE & UI (KHÔNG GHI GOOGLE SHEET)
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

function renderClinkerTab() {
  const res = calcClinker(pmState.inputs.clinker);
  const rowsHtml = res.points.map((p, idx) => `
    <label class="pm-point-row">
      <div class="pm-point-meta">
        <span class="pm-point-key">Điểm ${p.key}</span>
        <span class="pm-point-note">${escapeHtml(p.note)} (+${fmt(p.offset, 2)}m)</span>
      </div>
      <div class="pm-point-input-wrap">
        <input type="number" step="0.01" inputmode="decimal" class="input pm-num-input" data-pm="clinker.points.${idx}" value="${p.measured}" />
        <span class="pm-point-calc">= ${fmt(p.calcEmpty, 2)} m</span>
      </div>
    </label>
  `).join('');

  return `
    <div class="pm-hero-card is-amber">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Tổng khối lượng Clinker</span>
        <span class="pm-fill-badge">${fmt(res.fillPct, 1)}% đầy</span>
      </div>
      <div class="pm-hero-val">${res.emptyFlag ? 'HẾT CLINKER' : `${fmt(res.mass, 3)} <small>tấn</small>`}</div>
      <div class="pm-hero-bar"><i style="width:${res.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div><span>Htb trống</span><strong>${fmt(res.htb, 2)} m</strong></div>
        <div><span>Thể tích</span><strong>${fmt(res.volume, 3)} m³</strong></div>
        <div><span>Dung trọng</span><strong>${fmt(res.density, 2)} t/m³</strong></div>
      </div>
    </div>

    <div class="pm-section-title">Số đo 7 điểm thước đo (m)</div>
    <div class="pm-points-list">${rowsHtml}</div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Cục nặng &amp; Dung trọng)</summary>
      <div class="pm-input-grid">
        <div class="field">
          <label>Cục nặng (m)</label>
          <input type="number" step="0.01" inputmode="decimal" class="input" data-pm="clinker.weight" value="${pmState.inputs.clinker.weight}" />
        </div>
        <div class="field">
          <label>Dung trọng (tấn/m³)</label>
          <input type="number" step="0.01" inputmode="decimal" class="input" data-pm="clinker.density" value="${pmState.inputs.clinker.density}" />
        </div>
      </div>
    </details>
  `;
}

function renderCementTab() {
  const inp = pmState.inputs.cement;
  const res = calcCement(inp);
  const mode = inp.mode === 'nmbp' ? 'nmbp' : 'cty';
  const cur = mode === 'nmbp' ? res.nmbp : res.cty;
  const other = mode === 'nmbp' ? res.cty : res.nmbp;

  const siloCards = [
    { id: 'E', title: 'Silo E', grade: 'PCB40', cls: 'is-green', inputs: [{ k: 'e1', lbl: 'E1', val: inp.e1 }], h: cur.silos.E.hEmpty, vol: cur.silos.E.vol, mass: cur.silos.E.mass },
    { id: 'A', title: 'Silo A', grade: 'PCB40', cls: 'is-green', inputs: [{ k: 'a1', lbl: 'A1', val: inp.a1 }, { k: 'a2', lbl: 'A2', val: inp.a2 }], h: cur.silos.A.hEmpty, vol: cur.silos.A.vol, mass: cur.silos.A.mass },
    { id: 'B', title: 'Silo B', grade: 'XCN',   cls: 'is-blue',  inputs: [{ k: 'b1', lbl: 'B1', val: inp.b1 }, { k: 'b2', lbl: 'B2', val: inp.b2 }], h: cur.silos.B.hEmpty, vol: cur.silos.B.vol, mass: cur.silos.B.mass },
    { id: 'C', title: 'Silo C', grade: 'XCN',   cls: 'is-blue',  inputs: [{ k: 'c1', lbl: 'C1', val: inp.c1 }, { k: 'c2', lbl: 'C2', val: inp.c2 }], h: cur.silos.C.hEmpty, vol: cur.silos.C.vol, mass: cur.silos.C.mass },
    { id: 'D', title: 'Silo D', grade: 'C150',  cls: 'is-purple',inputs: [{ k: 'd1', lbl: 'D1', val: inp.d1 }, { k: 'd2', lbl: 'D2', val: inp.d2 }], h: cur.silos.D.hEmpty, vol: cur.silos.D.vol, mass: cur.silos.D.mass }
  ].map((s) => `
    <div class="pm-silo-card ${s.cls}">
      <div class="pm-silo-head">
        <strong>${s.title}</strong>
        <span class="pm-grade-pill">${s.grade}</span>
        <span class="pm-silo-mass">${fmt(s.mass, 3)} t</span>
      </div>
      <div class="pm-silo-inputs">
        ${s.inputs.map((pt) => `
          <label class="pm-mini-field">
            <span>${pt.lbl} (m)</span>
            <input type="number" step="0.01" inputmode="decimal" class="input" data-pm="cement.${pt.k}" value="${pt.val}" />
          </label>
        `).join('')}
        <div class="pm-silo-meta">
          <span>Trống: <strong>${fmt(s.h, 3)} m</strong></span>
          <span>V: <strong>${fmt(s.vol, 3)} m³</strong></span>
        </div>
      </div>
    </div>
  `).join('');

  return `
    <div class="pm-mode-switch" role="group" aria-label="Chọn chuẩn tính QT108-02">
      <button type="button" class="pm-mode-btn ${mode === 'cty' ? 'is-active' : ''}" data-pm-cem-mode="cty">QT108-02 (CTY)</button>
      <button type="button" class="pm-mode-btn ${mode === 'nmbp' ? 'is-active' : ''}" data-pm-cem-mode="nmbp">QT108-02 (NMBP)</button>
    </div>

    <div class="pm-hero-card is-cyan">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Tổng tồn XM • ${cur.label}</span>
        <span class="pm-compare-tag">${other.label}: <strong>${fmt(other.total, 3)} t</strong></span>
      </div>
      <div class="pm-hero-val">${fmt(cur.total, 3)} <small>tấn</small></div>
      <div class="pm-mini-stats">
        <div><span>PCB40 (E+A)</span><strong>${fmt(cur.pcb40, 3)} t</strong></div>
        <div><span>XCN (B+C)</span><strong>${fmt(cur.xcn, 3)} t</strong></div>
        <div><span>C150 (D)</span><strong>${fmt(cur.c150, 3)} t</strong></div>
      </div>
    </div>

    <div class="pm-silo-list">${siloCards}</div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Cục nặng &amp; Dung trọng)</summary>
      <div class="pm-input-grid">
        <div class="field"><label>Cục nặng (m)</label><input type="number" step="0.01" inputmode="decimal" class="input" data-pm="cement.weight" value="${inp.weight}" /></div>
        <div class="field"><label>PCB40 (t/m³)</label><input type="number" step="0.01" inputmode="decimal" class="input" data-pm="cement.densityPcb40" value="${inp.densityPcb40}" /></div>
        <div class="field"><label>XCN (t/m³)</label><input type="number" step="0.01" inputmode="decimal" class="input" data-pm="cement.densityXcn" value="${inp.densityXcn}" /></div>
        <div class="field"><label>C150 (t/m³)</label><input type="number" step="0.01" inputmode="decimal" class="input" data-pm="cement.densityC150" value="${inp.densityC150}" /></div>
      </div>
    </details>
  `;
}

function renderFlyAshTab() {
  const inp = pmState.inputs.flyAsh;
  const res = calcFlyAsh(inp);
  return `
    <div class="pm-hero-card is-green">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Khối lượng kiểm kê Tro bay</span>
        <span class="pm-fill-badge">${fmt(res.fillPct, 1)}% đầy</span>
      </div>
      <div class="pm-hero-val">${fmt(res.mass, 3)} <small>tấn</small></div>
      <div class="pm-hero-bar"><i style="width:${res.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div><span>Cao đống liệu</span><strong>${fmt(res.matH, 2)} m</strong></div>
        <div><span>Tổng thể tích</span><strong>${fmt(res.totalV, 3)} m³</strong></div>
        <div><span>Thể tích full</span><strong>${fmt(res.fullV, 3)} m³</strong></div>
      </div>
    </div>

    <div class="pm-input-grid" style="grid-template-columns:1fr">
      <div class="field">
        <label>Số mét trống đo được (m) — Hopper cao ${fmt(res.hopperH, 1)} m</label>
        <input type="number" step="0.01" inputmode="decimal" class="input" data-pm="flyAsh.emptyM" value="${inp.emptyM}" />
      </div>
    </div>

    <div class="pm-breakdown-box">
      <div class="pm-b-row"><span>Hình trụ (H = ${fmt(res.hCyl, 2)} m, D = 4.60 m)</span><strong>${fmt(res.vCyl, 3)} m³</strong></div>
      <div class="pm-b-row"><span>Hình nón cụt (H = ${fmt(res.hCone, 2)} m, D1 = ${fmt(res.dTopCone, 2)} m)</span><strong>${fmt(res.vCone, 3)} m³</strong></div>
      <div class="pm-b-row is-total"><span>Tổng thể tích (làm tròn 3 số lẻ)</span><strong>${fmt(res.totalV, 3)} m³</strong></div>
    </div>

    <details class="pm-params-details">
      <summary>Thông số phụ (Dung trọng &amp; Độ ẩm)</summary>
      <div class="pm-input-grid">
        <div class="field"><label>Dung trọng (t/m³)</label><input type="number" step="0.001" inputmode="decimal" class="input" data-pm="flyAsh.density" value="${inp.density}" /></div>
        <div class="field"><label>Độ ẩm (%)</label><input type="number" step="0.01" inputmode="decimal" class="input" data-pm="flyAsh.moisturePct" value="${inp.moisturePct}" /></div>
      </div>
    </details>
  `;
}

function renderAdoTab() {
  const inp = pmState.inputs.ado;
  const res = calcAdo(inp);
  const diffCls = res.diff > 0 ? 'is-pos' : (res.diff < 0 ? 'is-neg' : '');
  return `
    <div class="pm-hero-card is-blue">
      <div class="pm-hero-top">
        <span class="pm-hero-label">Thể tích kiểm kê ở 15°C</span>
        <span class="pm-fill-badge">${fmt(res.fillPct, 1)}% đầy</span>
      </div>
      <div class="pm-hero-val">${fmt(res.v15, 0)} <small>lít</small></div>
      <div class="pm-hero-bar"><i style="width:${res.fillPct}%"></i></div>
      <div class="pm-mini-stats">
        <div><span>V nhiệt độ thường</span><strong>${fmt(res.vAmbient, 0)} lít</strong></div>
        <div><span>Tồn báo cáo</span><strong>${fmt(res.bookStock, 0)} lít</strong></div>
        <div><span>Lệch (${res.diffLabel})</span><strong class="pm-diff-val ${diffCls}">${res.diff > 0 ? '+' : ''}${fmt(res.diff, 0)} lít</strong></div>
      </div>
    </div>

    <div class="pm-input-grid">
      <div class="field"><label>Mức dầu a (m) — tối đa ${fmt(res.maxH, 2)} m</label><input type="number" step="0.001" inputmode="decimal" class="input" data-pm="ado.a" value="${inp.a}" /></div>
      <div class="field"><label>Tồn báo cáo 15°C (lít)</label><input type="number" step="0.01" inputmode="decimal" class="input" data-pm="ado.reportStock" value="${inp.reportStock}" /></div>
      <div class="field"><label>Nhập trong kỳ (lít)</label><input type="number" step="1" inputmode="decimal" class="input" data-pm="ado.importL" value="${inp.importL}" /></div>
      <div class="field"><label>Xuất trong kỳ (lít)</label><input type="number" step="1" inputmode="decimal" class="input" data-pm="ado.exportL" value="${inp.exportL}" /></div>
    </div>

    <div class="pm-breakdown-box">
      <div class="pm-b-row"><span>V thường (full: ${fmt(res.vFull, 0)} lít)</span><strong>${fmt(res.vAmbient, 3)} lít</strong></div>
      <div class="pm-b-row"><span>Hệ số Vcf</span><strong>${fmt(res.vcf, 4)}</strong></div>
      <div class="pm-b-row"><span>Tồn tại thời điểm kiểm kê (15°C)</span><strong>${fmt(res.bookStock, 3)} lít</strong></div>
      <div class="pm-b-row is-total"><span>Chênh lệch (${res.diffLabel})</span><strong class="pm-diff-val ${diffCls}">${res.diff > 0 ? '+' : ''}${fmt(res.diff, 3)} lít</strong></div>
    </div>

    <details class="pm-params-details">
      <summary>Thông số bồn &amp; hiệu chuẩn (R, L, Vcf, D15°C)</summary>
      <div class="pm-input-grid">
        <div class="field"><label>Bán kính R (m)</label><input type="number" step="0.01" inputmode="decimal" class="input" data-pm="ado.r" value="${inp.r}" /></div>
        <div class="field"><label>Chiều dài L (m)</label><input type="number" step="0.01" inputmode="decimal" class="input" data-pm="ado.l" value="${inp.l}" /></div>
        <div class="field"><label>Nhiệt độ (°C)</label><input type="number" step="0.1" inputmode="decimal" class="input" data-pm="ado.temp" value="${inp.temp}" /></div>
        <div class="field"><label>Vcf</label><input type="number" step="0.0001" inputmode="decimal" class="input" data-pm="ado.vcf" value="${inp.vcf}" /></div>
        <div class="field"><label>Dtt (g/ml)</label><input type="number" step="0.001" inputmode="decimal" class="input" data-pm="ado.dtt" value="${inp.dtt}" /></div>
        <div class="field"><label>D15°C (g/ml)</label><input type="number" step="0.001" inputmode="decimal" class="input" data-pm="ado.d15" value="${inp.d15}" /></div>
      </div>
    </details>
  `;
}

function buildCopySummary() {
  const tab = pmState.activeTab;
  if (tab === 'clinker') {
    const r = calcClinker(pmState.inputs.clinker);
    return [
      `KIỂM KÊ SILO CLINKER`,
      `- Htb trống: ${fmt(r.htb, 2)} m`,
      `- Thể tích: ${fmt(r.volume, 3)} m³ (${fmt(r.fillPct, 1)}%)`,
      `- Dung trọng: ${fmt(r.density, 2)} tấn/m³`,
      `- Khối lượng tổng: ${r.emptyFlag ? 'HẾT CLINKER' : `${fmt(r.mass, 3)} tấn`}`
    ].join('\n');
  }
  if (tab === 'cement') {
    const r = calcCement(pmState.inputs.cement);
    return [
      `KIỂM KÊ SILO XI MĂNG`,
      `[QT108-02 CTY] Tổng: ${fmt(r.cty.total, 3)} tấn | PCB40: ${fmt(r.cty.pcb40, 3)} t | XCN: ${fmt(r.cty.xcn, 3)} t | C150: ${fmt(r.cty.c150, 3)} t`,
      `[QT108-02 NMBP] Tổng: ${fmt(r.nmbp.total, 3)} tấn | PCB40: ${fmt(r.nmbp.pcb40, 3)} t | XCN: ${fmt(r.nmbp.xcn, 3)} t | C150: ${fmt(r.nmbp.c150, 3)} t`
    ].join('\n');
  }
  if (tab === 'flyAsh') {
    const r = calcFlyAsh(pmState.inputs.flyAsh);
    return [
      `KIỂM KÊ SILO TRO BAY`,
      `- Số mét trống: ${fmt(r.emptyM, 2)} m (đống liệu: ${fmt(r.matH, 2)} m)`,
      `- V trụ: ${fmt(r.vCyl, 3)} m³ | V nón cụt: ${fmt(r.vCone, 3)} m³`,
      `- Tổng V: ${fmt(r.totalV, 3)} m³ | Độ ẩm: ${fmt(r.moisturePct, 2)}%`,
      `- Khối lượng kiểm kê: ${fmt(r.mass, 3)} tấn`
    ].join('\n');
  }
  const r = calcAdo(pmState.inputs.ado);
  return [
    `KIỂM KÊ BỒN DẦU ADO`,
    `- Mức dầu a: ${fmt(r.a, 3)} m | V thường: ${fmt(r.vAmbient, 3)} lít`,
    `- Vcf: ${fmt(r.vcf, 4)} | V ở 15°C: ${fmt(r.v15, 3)} lít`,
    `- Tồn báo cáo (15°C): ${fmt(r.bookStock, 3)} lít`,
    `- Lệch (${r.diffLabel}): ${r.diff > 0 ? '+' : ''}${fmt(r.diff, 3)} lít`
  ].join('\n');
}

function updateInputByPath(path, rawValue) {
  const parts = String(path || '').split('.');
  const v = rawValue === '' ? 0 : Number(rawValue);
  if (!Number.isFinite(v)) return;
  if (parts[0] === 'clinker' && parts[1] === 'points') {
    pmState.inputs.clinker.points[Number(parts[2])] = v;
  } else if (parts.length === 2 && pmState.inputs[parts[0]]) {
    pmState.inputs[parts[0]][parts[1]] = v;
  }
  saveLocalInputs();
}

export function renderPlanMateContent() {
  const body = document.getElementById('plan-mate-body');
  if (!body) return;

  // Keep active tab pill synced
  document.querySelectorAll('.pm-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-pm-tab') === pmState.activeTab);
  });

  if (pmState.activeTab === 'clinker') body.innerHTML = renderClinkerTab();
  else if (pmState.activeTab === 'cement') body.innerHTML = renderCementTab();
  else if (pmState.activeTab === 'flyAsh') body.innerHTML = renderFlyAshTab();
  else body.innerHTML = renderAdoTab();

  // Bind input changes with live recalculation (preserving focus & cursor!)
  body.querySelectorAll('[data-pm]').forEach((input) => {
    input.addEventListener('change', (ev) => {
      updateInputByPath(ev.target.getAttribute('data-pm'), ev.target.value);
      renderPlanMateContent();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        updateInputByPath(ev.target.getAttribute('data-pm'), ev.target.value);
        renderPlanMateContent();
      }
    });
  });

  // Live recalc preview on input (updates summary cards cleanly without losing focus)
  body.querySelectorAll('[data-pm]').forEach((input) => {
    input.addEventListener('input', (ev) => {
      const path = ev.target.getAttribute('data-pm');
      const raw = ev.target.value;
      if (raw === '' || raw === '-' || raw.endsWith('.')) return;
      updateInputByPath(path, raw);
      const selStart = ev.target.selectionStart;
      const focusedPath = path;
      const openDetails = body.querySelector('.pm-params-details')?.open || false;
      renderPlanMateContent();
      const det = body.querySelector('.pm-params-details');
      if (det) det.open = openDetails;
      const next = body.querySelector(`[data-pm="${focusedPath}"]`);
      if (next) {
        next.focus();
        try { next.setSelectionRange(selStart, selStart); } catch {}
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
    if (notify) notify('Đã khôi phục số đo mặc định của tab hiện tại.');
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
