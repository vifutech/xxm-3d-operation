/**
 * XXM 3D OPERATION — Galaxy Circular 3D Operational Engine (Three.js)
 *
 * Tính năng nổi bật:
 * - Nền Galaxy 2 chế độ Sáng / Tối rõ rệt:
 *   + Tối: dải ngân hà vũ trụ tím/xanh dương/cyan + mây sao xoắn ốc + Mặt trăng.
 *   + Sáng: bầu trời ngân hà ban ngày xanh trời sáng rực + dải cực quang pastel vàng-cyan + Mặt trời.
 * - Lõi trung tâm màu BLUE: đế đĩa tròn sạch (không chữ) + trụ đứng rỗng dạng kính
 *   trong suốt, quanh vách chỉ có chữ "TRUNG TÂM ĐIỀU HÀNH" và logo VICEM chính thức.
 * - Đường kết nối dạng cung vòm (QuadraticBezierCurve3) kèm sao băng 2 chiều
 *   truyền nhận tín hiệu giữa trung tâm và từng trụ cột.
 * - 4 khối trụ cột 3D màu sắc riêng biệt:
 *   + Ban Quản đốc (ĐỎ #ef4444): người mặc vest thắt caravat đỏ giống thật hơn.
 *   + Khu Nghiền (GREEN #22c55e): máy nghiền đứng Loesche (3 con lăn tay đòn thủy lực + phân ly).
 *   + Vận hành CCR (YELLOW #facc15): 3 màn hình SCADA + bàn điều khiển + ghế xoay.
 *   + Khu Vô Bao (ORANGE #f97316): silo + máy đóng bao + băng tải bao chạy.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { escapeHtml } from './config.js';

function createGlowTexture(innerRgba, midRgba, outerRgba) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, innerRgba);
  grad.addColorStop(0.36, midRgba);
  grad.addColorStop(1, outerRgba);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Texture hình cầu mịn cho toàn bộ hạt sao/vật thể background (không bao giờ render thành hình vuông)
 */
function createSphereStarTexture() {
  const size = 64;
  const c = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(c * 0.88, c * 0.88, 2, c, c, c * 0.96);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.42, 'rgba(235,246,255,0.92)');
  grad.addColorStop(0.76, 'rgba(180,220,255,0.35)');
  grad.addColorStop(1, 'rgba(180,220,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.96, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Sky Dome dạng Galaxy với 2 chế độ Sáng / Tối khác biệt rõ rệt
 */
function createGalaxySkyTexture(theme) {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const isLight = theme === 'light';

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  if (isLight) {
    bg.addColorStop(0, '#38bdf8');
    bg.addColorStop(0.35, '#93d5ff');
    bg.addColorStop(0.68, '#dff3ff');
    bg.addColorStop(1, '#f8fcff');
  } else {
    bg.addColorStop(0, '#020410');
    bg.addColorStop(0.38, '#090d2a');
    bg.addColorStop(0.7, '#06122c');
    bg.addColorStop(1, '#02040d');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Dải ngân hà nghiêng + nebula mây vũ trụ
  ctx.save();
  ctx.translate(w / 2, h * 0.44);
  ctx.rotate(-0.26);

  const bandGrad = ctx.createLinearGradient(0, -140, 0, 140);
  if (isLight) {
    bandGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    bandGrad.addColorStop(0.28, 'rgba(253, 224, 71, 0.24)');
    bandGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.45)');
    bandGrad.addColorStop(0.72, 'rgba(56, 189, 248, 0.28)');
    bandGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  } else {
    bandGrad.addColorStop(0, 'rgba(59, 130, 246, 0)');
    bandGrad.addColorStop(0.28, 'rgba(124, 58, 237, 0.34)');
    bandGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.42)');
    bandGrad.addColorStop(0.72, 'rgba(29, 78, 216, 0.30)');
    bandGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  }
  ctx.fillStyle = bandGrad;
  ctx.fillRect(-w, -140, w * 2, 280);

  // Các cụm tinh vân mềm
  const blobs = isLight
    ? [
        [-280, -10, 170, 'rgba(255, 245, 200, 0.42)'],
        [140, 20, 200, 'rgba(165, 243, 252, 0.45)'],
        [360, -25, 160, 'rgba(196, 181, 253, 0.32)'],
        [-60, 15, 190, 'rgba(255, 255, 255, 0.38)']
      ]
    : [
        [-300, -15, 180, 'rgba(139, 92, 246, 0.32)'],
        [120, 20, 210, 'rgba(34, 211, 238, 0.28)'],
        [340, -30, 165, 'rgba(236, 72, 153, 0.18)'],
        [-60, 10, 180, 'rgba(59, 130, 246, 0.32)']
      ];

  blobs.forEach(([bx, by, br, col]) => {
    const g = ctx.createRadialGradient(bx, by, 8, bx, by, br);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();

  // Bụi sao nền trực tiếp trên sky dome
  for (let i = 0; i < (isLight ? 160 : 420); i++) {
    const sx = Math.random() * w;
    const sy = Math.random() * h * 0.85;
    const sr = Math.random() * 1.6 + 0.4;
    ctx.fillStyle = isLight
      ? `rgba(255, 255, 255, ${0.45 + Math.random() * 0.5})`
      : `rgba(${200 + Math.floor(Math.random() * 55)}, ${220 + Math.floor(Math.random() * 35)}, 255, ${0.35 + Math.random() * 0.65})`;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Đĩa mặt bằng tròn đồng tâm màu blue công nghệ
 */
function createCircularFloorTexture(theme) {
  const size = 1024;
  const c = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const isLight = theme === 'light';

  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(c, c, 24, c, c, c * 0.96);
  if (isLight) {
    grad.addColorStop(0, 'rgba(37, 99, 235, 0.25)');
    grad.addColorStop(0.36, 'rgba(56, 189, 248, 0.16)');
    grad.addColorStop(0.7, 'rgba(219, 234, 254, 0.12)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  } else {
    grad.addColorStop(0, 'rgba(37, 99, 235, 0.30)');
    grad.addColorStop(0.36, 'rgba(30, 58, 138, 0.28)');
    grad.addColorStop(0.7, 'rgba(15, 23, 62, 0.18)');
    grad.addColorStop(1, 'rgba(2, 6, 20, 0)');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.98, 0, Math.PI * 2);
  ctx.fill();

  const ringRadii = [0.22, 0.36, 0.50, 0.64, 0.78, 0.90];
  ringRadii.forEach((rf, idx) => {
    ctx.beginPath();
    ctx.arc(c, c, c * rf, 0, Math.PI * 2);
    ctx.strokeStyle = isLight
      ? `rgba(29, 78, 216, ${idx % 2 === 0 ? 0.28 : 0.14})`
      : `rgba(96, 165, 250, ${idx % 2 === 0 ? 0.34 : 0.14})`;
    ctx.lineWidth = idx === 2 ? 2.5 : 1.5;
    ctx.setLineDash(idx === 4 ? [14, 12] : []);
    ctx.stroke();
  });
  ctx.setLineDash([]);

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * c * 0.24, c + Math.sin(a) * c * 0.24);
    ctx.lineTo(c + Math.cos(a) * c * 0.88, c + Math.sin(a) * c * 0.88);
    ctx.strokeStyle = isLight
      ? `rgba(37, 99, 235, ${i % 4 === 0 ? 0.16 : 0.06})`
      : `rgba(96, 165, 250, ${i % 4 === 0 ? 0.18 : 0.07})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Vòng ray quỹ đạo tròn kèm mũi tên xoay neon blue
 */
function createTrackTexture(theme) {
  const size = 1024;
  const c = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const isLight = theme === 'light';

  const outerR = c * 0.96;
  const innerR = c * 0.62;
  const midR = (outerR + innerR) / 2;

  const grad = ctx.createRadialGradient(c, c, innerR, c, c, outerR);
  if (isLight) {
    grad.addColorStop(0, 'rgba(37, 99, 235, 0.08)');
    grad.addColorStop(0.5, 'rgba(59, 130, 246, 0.22)');
    grad.addColorStop(1, 'rgba(37, 99, 235, 0.08)');
  } else {
    grad.addColorStop(0, 'rgba(37, 99, 235, 0.14)');
    grad.addColorStop(0.5, 'rgba(59, 130, 246, 0.28)');
    grad.addColorStop(1, 'rgba(37, 99, 235, 0.12)');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, outerR, 0, Math.PI * 2);
  ctx.arc(c, c, innerR, 0, Math.PI * 2, true);
  ctx.fill();

  [innerR + 4, outerR - 4].forEach((r) => {
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.strokeStyle = isLight ? 'rgba(29, 78, 216, 0.62)' : 'rgba(96, 165, 250, 0.72)';
    ctx.lineWidth = 4;
    ctx.stroke();
  });

  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
    ctx.save();
    ctx.translate(c + Math.cos(angle) * midR, c + Math.sin(angle) * midR);
    ctx.rotate(angle + Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(-24, -26);
    ctx.lineTo(16, 0);
    ctx.lineTo(-24, 26);
    ctx.lineTo(-7, 0);
    ctx.closePath();
    ctx.fillStyle = isLight ? 'rgba(29, 78, 216, 0.62)' : 'rgba(147, 197, 253, 0.78)';
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Mặt nền tròn dưới chân trụ trung tâm: CHỈ hiển thị logo VICEM chính thức
 * (nằm rõ dưới sàn để nhìn xuyên qua vách kính trong suốt và từ trên xuống).
 */
function createCoreBaseLogoTexture(logoImg) {
  const size = 1024;
  const c = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Nền xanh blue sâu phát sáng tâm
  const bg = ctx.createRadialGradient(c, c, 30, c, c, c);
  bg.addColorStop(0, '#1d4ed8');
  bg.addColorStop(0.56, '#1e3a8a');
  bg.addColorStop(0.84, '#0f2557');
  bg.addColorStop(1, '#081736');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.fill();

  // Vòng sáng đồng tâm trên mặt nền
  [0.92, 0.78, 0.62].forEach((rf, idx) => {
    ctx.beginPath();
    ctx.arc(c, c, c * rf, 0, Math.PI * 2);
    ctx.strokeStyle = idx === 0 ? 'rgba(96, 165, 250, 0.92)' : (idx === 1 ? 'rgba(56, 189, 248, 0.45)' : 'rgba(147, 197, 253, 0.55)');
    ctx.lineWidth = idx === 0 ? 12 : 4;
    if (idx === 1) ctx.setLineDash([22, 18]);
    else ctx.setLineDash([]);
    ctx.stroke();
  });
  ctx.setLineDash([]);

  // Đĩa trắng pha lê ở tâm nền chứa logo VICEM rõ nét
  const rMedallion = c * 0.54;
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, rMedallion, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.shadowColor = 'rgba(56, 189, 248, 0.95)';
  ctx.shadowBlur = 42;
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.98)';
  ctx.stroke();
  ctx.restore();

  if (logoImg && logoImg.complete && logoImg.naturalWidth > 0) {
    const aspect = logoImg.naturalWidth / logoImg.naturalHeight;
    const maxDim = rMedallion * 1.44;
    const dw = aspect >= 1 ? maxDim : maxDim * aspect;
    const dh = aspect >= 1 ? maxDim / aspect : maxDim;
    ctx.drawImage(logoImg, c - dw / 2, c - dh / 2, dw, dh);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Vách kính trụ đứng rỗng trung tâm (CAO GẤP ĐÔI):
 * CHỈ có chữ "TRUNG TÂM ĐIỀU HÀNH" (logo VICEM đã chuyển xuống nền bên dưới).
 */
function createCoreCylinderWallTexture() {
  const w = 2048;
  const h = 768;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, w, h);

  // Kính pha lê xanh blue trong suốt + dải sáng ngang tinh tế
  const glassGrad = ctx.createLinearGradient(0, 0, 0, h);
  glassGrad.addColorStop(0, 'rgba(96, 165, 250, 0.42)');
  glassGrad.addColorStop(0.14, 'rgba(37, 99, 235, 0.14)');
  glassGrad.addColorStop(0.5, 'rgba(59, 130, 246, 0.06)');
  glassGrad.addColorStop(0.86, 'rgba(37, 99, 235, 0.16)');
  glassGrad.addColorStop(1, 'rgba(96, 165, 250, 0.45)');
  ctx.fillStyle = glassGrad;
  ctx.fillRect(0, 0, w, h);

  // Đường viền neon trên/dưới & 2 đường ngang trang trí nhẹ
  ctx.fillStyle = 'rgba(147, 197, 253, 0.92)';
  ctx.fillRect(0, 0, w, 12);
  ctx.fillRect(0, h - 12, w, 12);

  ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.fillRect(0, h * 0.24, w, 3);
  ctx.fillRect(0, h * 0.76, w, 3);

  // Chữ "TRUNG TÂM ĐIỀU HÀNH" lặp đối xứng 2 mặt trước/sau
  const drawTextPanel = (cx) => {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 76px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.shadowColor = 'rgba(37, 99, 235, 1)';
    ctx.shadowBlur = 28;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('TRUNG TÂM', cx, h * 0.42);
    ctx.fillText('ĐIỀU HÀNH', cx, h * 0.56);
    ctx.restore();
  };

  drawTextPanel(w * 0.25);
  drawTextPanel(w * 0.75);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Tạo đường cong 3D chu vi hình vuông bo góc để làm ống đèn neon thật
 */
function createRoundedSquareCurve(size, radius, y = 0) {
  const s = createRoundedSquareShape(size, radius);
  const pts2d = s.getPoints(64);
  const pts3d = pts2d.map((p) => new THREE.Vector3(p.x, y, -p.y));
  return new THREE.CatmullRomCurve3(pts3d, true, 'catmullrom', 0.08);
}

/**
 * Màn hình SCADA tông Vàng cho cụm Vận hành CCR
 */
function createScadaScreenTexture(variant = 0) {
  const w = 256;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#1f1804';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
  ctx.fillRect(8, 8, w - 16, 18);
  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText(variant === 0 ? 'LM 53.3+3 TREND' : (variant === 1 ? 'CCR OVERVIEW' : 'LM 53.3+3 DATA'), 14, 21);

  if (variant === 1) {
    for (let i = 0; i < 6; i++) {
      const bh = 28 + ((i * 23) % 58);
      ctx.fillStyle = i % 2 === 0 ? '#facc15' : '#fbbf24';
      ctx.fillRect(22 + i * 36, 128 - bh, 22, bh);
    }
    ctx.fillStyle = 'rgba(254, 240, 138, 0.5)';
    ctx.fillRect(16, 134, w - 32, 2);
  } else {
    ctx.strokeStyle = variant === 0 ? '#fde047' : '#f59e0b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 16; x <= w - 16; x += 12) {
      const y = 90 + Math.sin(x * 0.06 + variant * 1.4) * 26 + Math.cos(x * 0.03) * 8;
      if (x === 16) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = '#fef9c3';
    ctx.font = '10px monospace';
    ctx.fillText(variant === 0 ? 'DP: 52mbar  T: 101C' : 'R0.09: 2.5%  VIB: 3.4', 18, 144);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoundedSquareShape(size, radius) {
  const s = new THREE.Shape();
  const hs = size / 2;
  const r = Math.min(radius, hs - 0.05);
  s.moveTo(-hs + r, -hs);
  s.lineTo(hs - r, -hs);
  s.quadraticCurveTo(hs, -hs, hs, -hs + r);
  s.lineTo(hs, hs - r);
  s.quadraticCurveTo(hs, hs, hs - r, hs);
  s.lineTo(-hs + r, hs);
  s.quadraticCurveTo(-hs, hs, -hs, hs - r);
  s.lineTo(-hs, -hs + r);
  s.quadraticCurveTo(-hs, -hs, -hs + r, -hs);
  return s;
}

export class VicemScene3D {
  constructor(containerEl, labelsLayerEl, callbacks = {}) {
    this.container = containerEl;
    this.labelsLayer = labelsLayerEl;
    this.callbacks = callbacks;

    this.nodes = [];
    this.nodeGroups = [];
    this.connectorGroup = new THREE.Group();
    this.meteors = [];
    this.pickables = [];
    this.labelElements = new Map();
    this.nodeStatsMap = new Map();
    this.animatedBags = [];
    this.vicemLogoImg = null;

    this.theme = 'dark';
    this.autoRotate = false;
    this.rotateSpeed = 0.3;
    this.cameraPitchDeg = 24;
    this.particleDensity = 'medium';

    this.ringYaw = Math.PI * 0.25;
    this.targetRingYaw = this.ringYaw;
    this.cameraDistance = 35;
    this.targetCameraDistance = 35;
    this.cameraPitchRad = THREE.MathUtils.degToRad(this.cameraPitchDeg);
    this.targetPitchRad = this.cameraPitchRad;
    this.leftInset = 0;
    this.targetLeftInset = 0;
    this.rightInset = 0;
    this.targetRightInset = 0;
    this.bottomInset = 0;
    this.targetBottomInset = 0;
    this.topInset = 82;
    this.userZoomed = false;

    this.isDragging = false;
    this.dragMoved = false;
    this.lastPointer = { x: 0, y: 0 };
    this.activePointers = new Map();
    this.lastPinchDist = 0;
    this.pointerNdc = new THREE.Vector2(-99, -99);
    this.pointerDirty = false;
    this.pointerIsTouch = false;
    this.hoveredNodeId = null;
    this.selectedNodeId = null;
    this.hoveredCore = false;

    this.clock = new THREE.Clock();
    this.raycaster = new THREE.Raycaster();
    this.gltfLoader = new GLTFLoader();
    this.sphereStarTex = createSphereStarTexture();
    this.disposed = false;
    this.rafId = 0;
    this.projVec = new THREE.Vector3();
    this._tmpWorldPos = new THREE.Vector3();
    this._tmpPt = new THREE.Vector3();

    this._initRenderer();
    this._initScene();
    this._initLighting();
    this._initSkyAndGalaxy();
    this._initCore();
    this._initFloorCircular();
    this._loadCoreLogo();
    this._bindEvents();
    this.setTheme('dark');
    this._animate();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.container.appendChild(this.renderer.domElement);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x060a22, 0.014);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    this._handleResize();

    this.carouselGroup = new THREE.Group();
    this.carouselGroup.add(this.connectorGroup);
    this.scene.add(this.carouselGroup);
  }

  _initLighting() {
    this.hemiLight = new THREE.HemisphereLight(0xc7d2fe, 0x090f28, 1.35);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xf8fbff, 1.45);
    this.keyLight.position.set(14, 22, 16);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x3b82f6, 0.95);
    this.rimLight.position.set(-16, 8, -14);
    this.scene.add(this.rimLight);

    this.corePointLight = new THREE.PointLight(0x3b82f6, 2.2, 26, 1.5);
    this.corePointLight.position.set(0, 2.2, 0);
    this.scene.add(this.corePointLight);
  }

  _initSkyAndGalaxy() {
    const skyGeo = new THREE.SphereGeometry(105, 28, 20);
    this.skyMat = new THREE.MeshBasicMaterial({
      map: createGalaxySkyTexture('dark'),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });
    this.skyDome = new THREE.Mesh(skyGeo, this.skyMat);
    this.scene.add(this.skyDome);

    // Mặt trời rực rỡ (Chế độ Sáng)
    this.sunGroup = new THREE.Group();
    this.sunGroup.position.set(-26, 26, -52);
    const sunCore = new THREE.Mesh(
      new THREE.SphereGeometry(3.6, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0xfffbeb, fog: false })
    );
    const sunHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createGlowTexture('rgba(255,252,220,0.95)', 'rgba(250,204,21,0.45)', 'rgba(250,204,21,0)'),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      })
    );
    sunHalo.scale.set(26, 26, 1);
    this.sunGroup.add(sunCore, sunHalo);
    this.scene.add(this.sunGroup);

    // Mặt trăng sáng dịu (Chế độ Tối)
    this.moonGroup = new THREE.Group();
    this.moonGroup.position.set(26, 24, -54);
    const moonCore = new THREE.Mesh(
      new THREE.SphereGeometry(2.4, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0xe0e7ff, fog: false })
    );
    const moonHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createGlowTexture('rgba(224,231,255,0.72)', 'rgba(99,102,241,0.28)', 'rgba(30,27,75,0)'),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      })
    );
    moonHalo.scale.set(16, 16, 1);
    this.moonGroup.add(moonCore, moonHalo);
    this.scene.add(this.moonGroup);

    // Mây sao xoắn ốc 3D (Spiral Galaxy Cloud)
    this._buildGalaxyCloud();
  }

  _buildGalaxyCloud() {
    if (this.galaxyCloud) {
      this.scene.remove(this.galaxyCloud);
      this.galaxyCloud.geometry.dispose();
      this.galaxyCloud.material.dispose();
    }

    const isLight = this.theme === 'light';
    const countMap = { low: 120, medium: 220, high: 340 };
    const count = countMap[this.particleDensity] || 220;
    const pos = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const arms = 3;

    const paletteDark = [
      new THREE.Color('#60a5fa'),
      new THREE.Color('#a78bfa'),
      new THREE.Color('#38bdf8'),
      new THREE.Color('#f8fafc')
    ];
    const paletteLight = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#fde047'),
      new THREE.Color('#38bdf8'),
      new THREE.Color('#e0f2fe')
    ];
    const palette = isLight ? paletteLight : paletteDark;

    for (let i = 0; i < count; i++) {
      // Đặt xa ở nền trời phía sau để sao tròn mịn, không to thô
      const r = 58 + Math.random() * 36;
      const armAngle = ((i % arms) / arms) * Math.PI * 2;
      const spin = r * 0.065;
      const scatter = (Math.random() - 0.5) * 0.75;
      const a = armAngle + spin + scatter;

      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 10 + Math.random() * 38;
      pos[i * 3 + 2] = Math.sin(a) * r - 12;

      const c = palette[i % palette.length];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      map: this.sphereStarTex,
      alphaTest: 0.02,
      size: isLight ? 0.62 : 0.55,
      vertexColors: true,
      transparent: true,
      opacity: isLight ? 0.55 : 0.72,
      depthWrite: false,
      fog: false
    });

    this.galaxyCloud = new THREE.Points(geo, mat);
    this.galaxyCloud.rotation.z = 0.2;
    this.scene.add(this.galaxyCloud);
  }

  _loadCoreLogo() {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.vicemLogoImg = img;
      if (this.coreBaseLogoMat) {
        if (this.coreBaseLogoMat.map) this.coreBaseLogoMat.map.dispose();
        this.coreBaseLogoMat.map = createCoreBaseLogoTexture(img);
        this.coreBaseLogoMat.needsUpdate = true;
      }
    };
    img.src = './assets/vicem-logo.png';
  }

  /**
   * Khối 3D trung tâm MÀU BLUE nổi bật, CAO GẤP ĐÔI (h = 3.76):
   * - Logo VICEM nằm trên mặt nền tròn bên dưới (nhìn xuyên kính & từ trên xuống).
   * - Quanh vách kính rỗng trong suốt CHỈ có chữ "TRUNG TÂM ĐIỀU HÀNH".
   * - Thêm 6 sườn pha lê dọc phát sáng, nhiều vòng torus neon & vương miện halo xoay trên đỉnh.
   */
  _initCore() {
    this.coreGroup = new THREE.Group();
    this.coreGroup.userData = { isCore: true };

    const blueMain = 0x2563eb;
    const blueGlow = 0x60a5fa;
    const cyanGlow = 0x38bdf8;

    // Bệ đế bậc 1 (rộng dưới cùng)
    const lowerStep = new THREE.Mesh(
      new THREE.CylinderGeometry(3.25, 3.55, 0.28, 64),
      new THREE.MeshPhysicalMaterial({
        color: 0x091d4a,
        emissive: blueMain,
        emissiveIntensity: 0.55,
        metalness: 0.4,
        roughness: 0.22
      })
    );
    lowerStep.position.y = -0.22;
    lowerStep.userData = { isCore: true };
    this.coreGroup.add(lowerStep);

    // Bệ đế bậc 2
    const daisBase = new THREE.Mesh(
      new THREE.CylinderGeometry(2.82, 3.12, 0.26, 64),
      new THREE.MeshPhysicalMaterial({
        color: 0x102e70,
        emissive: blueMain,
        emissiveIntensity: 0.52,
        metalness: 0.35,
        roughness: 0.2,
        clearcoat: 0.8
      })
    );
    daisBase.position.y = 0.02;
    daisBase.userData = { isCore: true };
    this.coreGroup.add(daisBase);

    // Mặt nền tròn bên dưới hiển thị LOGO VICEM chính thức
    this.coreBaseLogoMat = new THREE.MeshBasicMaterial({
      map: createCoreBaseLogoTexture(this.vicemLogoImg)
    });
    const daisTop = new THREE.Mesh(new THREE.CircleGeometry(2.78, 64), this.coreBaseLogoMat);
    daisTop.rotation.x = -Math.PI / 2;
    daisTop.position.y = 0.16;
    daisTop.userData = { isCore: true };
    this.coreGroup.add(daisTop);

    // Trụ đứng rỗng dạng kính trong suốt — CAO GẤP 2 (h = 3.76)
    const towerH = 3.76;
    const towerR = 2.42;
    this.coreWallMat = new THREE.MeshBasicMaterial({
      map: createCoreCylinderWallTexture(),
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.coreCylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(towerR, towerR, towerH, 64, 1, true),
      this.coreWallMat
    );
    this.coreCylinder.position.y = 0.16 + towerH / 2;
    this.coreCylinder.userData = { isCore: true };
    this.coreGroup.add(this.coreCylinder);

    // 6 cột gân kính neon đứng bao quanh trụ trung tâm tạo chiều sâu kiến trúc
    const ribMat = new THREE.MeshBasicMaterial({
      color: cyanGlow,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending
    });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, towerH + 0.08, 8), ribMat);
      rib.position.set(Math.sin(a) * (towerR + 0.03), 0.16 + towerH / 2, Math.cos(a) * (towerR + 0.03));
      this.coreGroup.add(rib);
    }

    // Hệ thống vòng đèn neon đa tầng quanh trụ
    this.coreRimMat = new THREE.MeshBasicMaterial({
      color: blueGlow,
      transparent: true,
      opacity: 0.96
    });
    const addRim = (r, tube, y, color = null, opacity = 0.92) => {
      const mat = color
        ? new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending })
        : this.coreRimMat;
      const torus = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 12, 72), mat);
      torus.rotation.x = Math.PI / 2;
      torus.position.y = y;
      this.coreGroup.add(torus);
      return torus;
    };

    addRim(towerR + 0.02, 0.068, 0.18); // chân trụ
    addRim(towerR + 0.04, 0.028, 1.12, cyanGlow, 0.55); // tầng giữa dưới
    addRim(towerR + 0.04, 0.028, 2.98, cyanGlow, 0.55); // tầng giữa trên
    addRim(towerR + 0.02, 0.072, 0.16 + towerH); // đỉnh trụ
    addRim(2.92, 0.048, 0.08, blueGlow, 0.78);
    addRim(3.42, 0.056, -0.33, blueMain, 0.85);

    // Vương miện năng lượng xoay phía trên đỉnh trụ trung tâm
    this.coreCrownRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.72, 0.035, 10, 72),
      new THREE.MeshBasicMaterial({
        color: 0x93c5fd,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending
      })
    );
    this.coreCrownRing.rotation.x = Math.PI * 0.46;
    this.coreCrownRing.position.y = 0.16 + towerH + 0.36;
    this.coreGroup.add(this.coreCrownRing);

    // Hào quang xanh blue mạnh dưới đĩa nền
    this.coreGlowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(10.8, 10.8),
      new THREE.MeshBasicMaterial({
        map: createGlowTexture('rgba(59,130,246,0.68)', 'rgba(37,99,235,0.28)', 'rgba(0,0,0,0)'),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })
    );
    this.coreGlowPlane.rotation.x = -Math.PI / 2;
    this.coreGlowPlane.position.y = -0.35;
    this.coreGroup.add(this.coreGlowPlane);

    this.scene.add(this.coreGroup);
    this.pickables.push(lowerStep, daisBase, daisTop, this.coreCylinder);
  }

  /**
   * Giữ hàm tương thích với main.js (lõi trung tâm KHÔNG hiển thị thêm chữ ngoài TRUNG TÂM ĐIỀU HÀNH + logo VICEM)
   */
  updateCoreShift() {
    // Chủ đích để trống: theo yêu cầu không vẽ thêm chữ ca trực lên trụ trung tâm 3D
  }

  _initFloorCircular() {
    this.floorGroup = new THREE.Group();

    this.floorDiscMat = new THREE.MeshBasicMaterial({
      map: createCircularFloorTexture(this.theme),
      transparent: true,
      depthWrite: false
    });
    this.floorDisc = new THREE.Mesh(new THREE.CircleGeometry(18.5, 72), this.floorDiscMat);
    this.floorDisc.rotation.x = -Math.PI / 2;
    this.floorDisc.position.y = -0.38;
    this.floorGroup.add(this.floorDisc);

    this.trackMat = new THREE.MeshBasicMaterial({
      map: createTrackTexture(this.theme),
      transparent: true,
      depthWrite: false
    });
    this.orbitTrack = new THREE.Mesh(new THREE.RingGeometry(4.2, 6.4, 72), this.trackMat);
    this.orbitTrack.rotation.x = -Math.PI / 2;
    this.orbitTrack.position.y = -0.35;
    this.floorGroup.add(this.orbitTrack);

    this.outerHaloRing = new THREE.Mesh(
      new THREE.RingGeometry(8.5, 8.64, 80),
      new THREE.MeshBasicMaterial({
        color: 0x3b82f6,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.38
      })
    );
    this.outerHaloRing.rotation.x = -Math.PI / 2;
    this.outerHaloRing.position.y = -0.36;
    this.floorGroup.add(this.outerHaloRing);

    this.scene.add(this.floorGroup);
  }

  _initParticles() {
    // Đã bỏ hoàn toàn hiệu ứng hạt hình vuông bay cắt ngang màn hình.
    // Mật độ sao cầu nền được điều khiển qua _buildGalaxyCloud().
  }

  setTheme(theme) {
    this.theme = theme === 'light' ? 'light' : 'dark';
    const isLight = this.theme === 'light';

    if (this.skyMat.map) this.skyMat.map.dispose();
    this.skyMat.map = createGalaxySkyTexture(this.theme);
    this.skyMat.needsUpdate = true;

    if (this.floorDiscMat) {
      if (this.floorDiscMat.map) this.floorDiscMat.map.dispose();
      this.floorDiscMat.map = createCircularFloorTexture(this.theme);
      this.floorDiscMat.needsUpdate = true;
    }
    if (this.trackMat) {
      if (this.trackMat.map) this.trackMat.map.dispose();
      this.trackMat.map = createTrackTexture(this.theme);
      this.trackMat.needsUpdate = true;
    }

    this._buildGalaxyCloud();

    this.sunGroup.visible = isLight;
    this.moonGroup.visible = !isLight;

    this.scene.fog.color.setHex(isLight ? 0xdcefff : 0x060a22);
    this.scene.fog.density = isLight ? 0.005 : 0.0085;
    this.scene.background = new THREE.Color(isLight ? 0xc6e4ff : 0x040914);

    this.hemiLight.color.setHex(isLight ? 0xffffff : 0xc7d2fe);
    this.hemiLight.groundColor.setHex(isLight ? 0x9ec5e6 : 0x090f28);
    this.hemiLight.intensity = isLight ? 1.7 : 1.35;

    this.keyLight.color.setHex(isLight ? 0xfff8e6 : 0xf8fbff);
    this.keyLight.intensity = isLight ? 1.75 : 1.45;

    this.coreGlowPlane.visible = !isLight;
    this.corePointLight.intensity = isLight ? 1.1 : 2.2;
  }

  setAutoRotate(enabled) { this.autoRotate = Boolean(enabled); }
  setRotateSpeed(val) { this.rotateSpeed = Math.max(0.05, Math.min(2, Number(val) || 0.3)); }
  setCameraPitch(deg) {
    this.cameraPitchDeg = Math.max(8, Math.min(50, Number(deg) || 24));
    this.targetPitchRad = THREE.MathUtils.degToRad(this.cameraPitchDeg);
  }
  setParticleDensity(level) {
    if (this.particleDensity === level) return;
    this.particleDensity = level;
    this._buildGalaxyCloud();
  }

  resetView() {
    this.userZoomed = false;
    this.targetRingYaw = Math.PI * 0.25;
    this.targetCameraDistance = this._computeIdealDistance(this.nodes.length);
    this.targetPitchRad = THREE.MathUtils.degToRad(this.cameraPitchDeg);
    this.selectedNodeId = null;
  }

  _computeRadius(count) {
    // Khoảng cách từ các khối 3D đến khối trung tâm = 1.5x trước đây (6.8 * 1.5 = 10.2)
    if (count <= 2) return 9.0;
    return Math.max(10.2, count * 2.55);
  }

  _computeIdealDistance(count) {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const isMobile = w <= 768;
    const availW = Math.max(260, w - this.targetLeftInset - this.targetRightInset);
    const availH = Math.max(240, h - this.topInset - this.targetBottomInset - (isMobile ? 22 : 44));
    const fill = isMobile ? 0.78 : 0.8; // Chiếm ~80% vùng hiển thị trống ở giữa

    const ringR = this._computeRadius(Math.max(count, 1));
    // Bán kính bao gồm cả bệ đỡ, trụ cao và nhãn 2D
    const sceneHalfW = ringR + 2.9;
    const sceneHalfH = ringR * Math.sin(THREE.MathUtils.degToRad(this.cameraPitchDeg)) + 3.2;

    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * (w / Math.max(1, h)));

    const availRatioW = availW / Math.max(1, w);
    const availRatioH = availH / Math.max(1, h);

    const distForH = sceneHalfH / (Math.tan(vFov / 2) * availRatioH * fill);
    const distForW = sceneHalfW / (Math.tan(hFov / 2) * availRatioW * fill);

    return THREE.MathUtils.clamp(Math.max(distForH, distForW), 28, isMobile ? 74 : 56);
  }

  _fitToViewport(immediate = false) {
    if (this.userZoomed) return;
    const d = this._computeIdealDistance(this.nodes.length);
    this.targetCameraDistance = d;
    if (immediate) this.cameraDistance = d;
  }

  /**
   * Tạo đường cong cung vòm 3D + 2 sao băng truyền/nhận tín hiệu hai chiều
   */
  _createArchSignal(angle, radius, accent, idx) {
    const startR = 2.62;
    const endR = radius - 1.52;
    const midR = (startR + endR) * 0.5;

    const p0 = new THREE.Vector3(Math.sin(angle) * startR, 1.35, Math.cos(angle) * startR);
    const pMid = new THREE.Vector3(Math.sin(angle) * midR, 4.35, Math.cos(angle) * midR);
    const p1 = new THREE.Vector3(Math.sin(angle) * endR, 0.34, Math.cos(angle) * endR);

    const curve = new THREE.QuadraticBezierCurve3(p0, pMid, p1);
    const tubeGeo = new THREE.TubeGeometry(curve, 34, 0.032, 6, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.42
    });
    const archTube = new THREE.Mesh(tubeGeo, tubeMat);
    this.connectorGroup.add(archTube);

    // 2 sao băng (1 phát ra từ trung tâm -> cụm, 1 phản hồi từ cụm -> trung tâm)
    const createMeteor = (direction, phaseOffset, colorObj) => {
      const rgb = `${Math.round(colorObj.r * 255)},${Math.round(colorObj.g * 255)},${Math.round(colorObj.b * 255)}`;
      const head = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: createGlowTexture('rgba(255,255,255,1)', `rgba(${rgb},0.85)`, `rgba(${rgb},0)`),
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      head.scale.set(0.62, 0.62, 1);
      this.connectorGroup.add(head);

      const trailCount = 7;
      const trail = [];
      for (let k = 1; k <= trailCount; k++) {
        const dot = new THREE.Mesh(
          new THREE.SphereGeometry(0.055 * (1 - k / (trailCount + 1.5)), 6, 6),
          new THREE.MeshBasicMaterial({
            color: k < 3 ? 0xffffff : colorObj,
            transparent: true,
            opacity: Math.max(0.12, 0.85 * (1 - k / trailCount)),
            blending: THREE.AdditiveBlending,
            depthWrite: false
          })
        );
        this.connectorGroup.add(dot);
        trail.push(dot);
      }

      this.meteors.push({
        curve,
        head,
        trail,
        direction,
        speed: 0.34 + (idx % 3) * 0.05,
        phase: phaseOffset
      });
    };

    createMeteor(1, (idx * 0.23) % 1, accent);
    createMeteor(-1, (idx * 0.23 + 0.52) % 1, new THREE.Color('#60a5fa'));

    return tubeMat;
  }

  setNodes(nodes) {
    this.nodes = Array.isArray(nodes) ? nodes.filter((n) => n.enabled !== false) : [];
    this._clearCarouselNodes();

    const count = this.nodes.length;
    if (count === 0) return;

    const radius = this._computeRadius(count);
    this.targetCameraDistance = this._computeIdealDistance(count);
    this.cameraDistance = this.targetCameraDistance;

    this.orbitTrack.geometry.dispose();
    this.orbitTrack.geometry = new THREE.RingGeometry(radius - 1.75, radius + 1.75, 84);

    this.outerHaloRing.geometry.dispose();
    this.outerHaloRing.geometry = new THREE.RingGeometry(radius + 2.35, radius + 2.52, 90);

    const discRadius = radius + 5.8;
    this.floorDisc.geometry.dispose();
    this.floorDisc.geometry = new THREE.CircleGeometry(discRadius, 90);

    this.nodes.forEach((node, idx) => {
      const angle = (idx / count) * Math.PI * 2;
      const colorHex = node.color || '#3b82f6';
      const accent = new THREE.Color(colorHex);

      // Kết nối cung vòm + sao băng 2 chiều
      const archMat = this._createArchSignal(angle, radius, accent, idx);

      const group = new THREE.Group();
      group.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
      group.rotation.y = angle;
      group.userData = {
        nodeId: node.id,
        angle,
        baseY: 0,
        lift: 0,
        accentColor: accent,
        archMat
      };

      // Bệ kính vuông bo góc có ĐÈN NEON SÁNG đồng màu với khối
      const platShape = createRoundedSquareShape(2.72, 0.38);
      const platGeo = new THREE.ExtrudeGeometry(platShape, {
        depth: 0.28,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.06,
        bevelSegments: 2
      });
      platGeo.rotateX(Math.PI / 2);

      const pedMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0x0c192d).lerp(accent, 0.3),
        emissive: accent,
        emissiveIntensity: 0.42,
        metalness: 0.3,
        roughness: 0.2,
        transparent: true,
        opacity: 0.9,
        clearcoat: 0.72
      });
      const platform = new THREE.Mesh(platGeo, pedMat);
      platform.position.y = 0.08;
      platform.userData = { nodeId: node.id };
      group.add(platform);

      // Ống đèn neon thật chạy quanh chu vi bệ (lõi trắng sáng + lớp vỏ phát quang màu khối)
      const topNeonCurve = createRoundedSquareCurve(2.86, 0.42, 0.1);
      const botNeonCurve = createRoundedSquareCurve(2.92, 0.44, -0.22);

      const neonCoreMat = new THREE.MeshBasicMaterial({
        color: accent.clone().lerp(new THREE.Color(0xffffff), 0.52),
        transparent: true,
        opacity: 0.98
      });
      const neonGlowMat = new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });

      const topNeonCore = new THREE.Mesh(new THREE.TubeGeometry(topNeonCurve, 64, 0.036, 8, true), neonCoreMat);
      const topNeonHalo = new THREE.Mesh(new THREE.TubeGeometry(topNeonCurve, 64, 0.095, 8, true), neonGlowMat);
      const botNeonCore = new THREE.Mesh(new THREE.TubeGeometry(botNeonCurve, 64, 0.03, 8, true), neonCoreMat);
      const botNeonHalo = new THREE.Mesh(new THREE.TubeGeometry(botNeonCurve, 64, 0.082, 8, true), neonGlowMat);
      group.add(topNeonCore, topNeonHalo, botNeonCore, botNeonHalo);

      // Đèn nền neon hắt rộng xuống mặt sàn dưới bệ đỡ
      const baseGlowMat = new THREE.MeshBasicMaterial({
        map: createGlowTexture(
          `rgba(${Math.round(accent.r * 255)},${Math.round(accent.g * 255)},${Math.round(accent.b * 255)},0.72)`,
          `rgba(${Math.round(accent.r * 255)},${Math.round(accent.g * 255)},${Math.round(accent.b * 255)},0.28)`,
          'rgba(0,0,0,0)'
        ),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const baseGlow = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 4.8), baseGlowMat);
      baseGlow.rotation.x = -Math.PI / 2;
      baseGlow.position.y = -0.26;
      group.add(baseGlow);

      const modelHolder = new THREE.Group();
      modelHolder.position.y = 0.14;
      group.add(modelHolder);

      const fallbackMesh = this._buildPillarModel(node.fallbackShape, colorHex, node.id);
      modelHolder.add(fallbackMesh);

      if (node.modelFile) {
        this._tryLoadGlb(node.modelFile, modelHolder, fallbackMesh, node.id);
      }

      const hitMesh = new THREE.Mesh(
        new THREE.BoxGeometry(3.0, 2.95, 3.0),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.position.y = 1.25;
      hitMesh.userData = { nodeId: node.id };
      group.add(hitMesh);

      group.userData.glowRingMat = neonCoreMat;
      group.userData.neonGlowMat = neonGlowMat;
      group.userData.baseGlowMat = baseGlowMat;
      group.userData.pedMat = pedMat;
      group.userData.modelHolder = modelHolder;

      this.carouselGroup.add(group);
      this.nodeGroups.push(group);
      this.pickables.push(hitMesh, platform);

      this._createLabelElement(node);
    });

    this.updateNodeStats(this.nodeStatsMap);
  }

  /**
   * 4 khối 3D trụ cột thiết kế mới:
   * - mill-twin (GREEN): Máy nghiền đứng Loesche LM 53.3+3 (3 con lăn tay đòn thủy lực + bộ phân ly)
   * - office-hq (RED): Nhân vật mặc vest thắt caravat đỏ giống thật hơn + bàn lãnh đạo
   * - ccr-console (YELLOW): 3 màn hình SCADA vàng + bàn U + ghế xoay
   * - silo-pack (ORANGE): Silo + cổng đóng bao + băng tải bao xi măng
   */
  _buildPillarModel(shape, colorHex, nodeId) {
    const group = new THREE.Group();
    const accent = new THREE.Color(colorHex);
    const bodyTint = new THREE.Color(0x94a3b8).lerp(accent, 0.42);
    const darkTint = new THREE.Color(0x182230).lerp(accent, 0.22);

    const solidMat = new THREE.MeshStandardMaterial({
      color: bodyTint,
      emissive: accent,
      emissiveIntensity: 0.16,
      roughness: 0.36,
      metalness: 0.28
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: darkTint,
      emissive: accent,
      emissiveIntensity: 0.12,
      roughness: 0.42,
      metalness: 0.38
    });
    const edgeMat = new THREE.LineBasicMaterial({
      color: accent.clone().lerp(new THREE.Color(0xffffff), 0.32),
      transparent: true,
      opacity: 0.65
    });

    const addBox = (w, h, d, x, y, z, mat = solidMat, rx = 0, ry = 0, rz = 0, showEdge = true) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.userData = { nodeId };
      if (showEdge) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
      group.add(m);
      return m;
    };

    const addCyl = (rt, rb, h, x, y, z, seg = 18, mat = solidMat, showEdge = true) => {
      const geo = new THREE.CylinderGeometry(rt, rb, h, seg);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.userData = { nodeId };
      if (showEdge) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
      group.add(m);
      return m;
    };

    if (shape === 'mill-twin') {
      // KHU NGHIỀN (GREEN) — Máy nghiền đứng Loesche đặc trưng với tay đòn con lăn & xi lanh thủy lực
      const buildLoescheVRM = (mx, mz, sc) => {
        // Bệ móng bát giác + chân thép
        addCyl(0.56 * sc, 0.62 * sc, 0.22 * sc, mx, 0.11 * sc, mz, 8, darkMat);
        // Thân bàn nghiền hình trụ thấp
        addCyl(0.46 * sc, 0.48 * sc, 0.34 * sc, mx, 0.38 * sc, mz, 20, solidMat);
        // Vành gân lớn quanh bàn nghiền
        addCyl(0.52 * sc, 0.52 * sc, 0.08 * sc, mx, 0.56 * sc, mz, 20, darkMat);
        // Buồng nghiền hình trụ giữa
        addCyl(0.44 * sc, 0.46 * sc, 0.54 * sc, mx, 0.86 * sc, mz, 20, solidMat);
        // Phễu côn chuyển tiếp lên bộ phân ly
        addCyl(0.38 * sc, 0.48 * sc, 0.28 * sc, mx, 1.26 * sc, mz, 20, solidMat);
        // Bộ phân ly động (dynamic separator)
        addCyl(0.36 * sc, 0.38 * sc, 0.44 * sc, mx, 1.62 * sc, mz, 20, darkMat);
        // Nắp chóp đỉnh & hộp động cơ đứng
        addCyl(0.18 * sc, 0.36 * sc, 0.22 * sc, mx, 1.94 * sc, mz, 16, solidMat);
        addCyl(0.14 * sc, 0.14 * sc, 0.22 * sc, mx, 2.15 * sc, mz, 14, darkMat);

        // 3 cụm tay đòn con lăn + xi lanh thủy lực hướng tâm (đặc trưng máy nghiền đứng Loesche)
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2 + 0.35;
          const armPivot = new THREE.Group();
          armPivot.position.set(mx, 0, mz);
          armPivot.rotation.y = a;

          // Trục nắp con lăn nhô ra ngoài vách
          const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * sc, 0.16 * sc, 0.24 * sc, 12), darkMat);
          hub.rotation.z = Math.PI / 2;
          hub.position.set(0.48 * sc, 0.78 * sc, 0);
          hub.userData = { nodeId };
          armPivot.add(hub);

          // Tay đòn chữ L ngoài thân nghiền
          const rocker = new THREE.Mesh(new THREE.BoxGeometry(0.16 * sc, 0.52 * sc, 0.14 * sc), solidMat);
          rocker.position.set(0.62 * sc, 0.68 * sc, 0);
          rocker.rotation.z = -0.18;
          rocker.userData = { nodeId };
          rocker.add(new THREE.LineSegments(new THREE.EdgesGeometry(rocker.geometry), edgeMat));
          armPivot.add(rocker);

          // Xi lanh thủy lực kéo tension xuống bệ
          const hydro = new THREE.Mesh(new THREE.CylinderGeometry(0.055 * sc, 0.055 * sc, 0.42 * sc, 10), new THREE.MeshStandardMaterial({ color: 0x4ade80, emissive: 0x22c55e, emissiveIntensity: 0.45, metalness: 0.5, roughness: 0.2 }));
          hydro.position.set(0.64 * sc, 0.31 * sc, 0);
          hydro.userData = { nodeId };
          armPivot.add(hydro);

          group.add(armPivot);
        }
      };

      // Máy nghiền đứng chính (LM 53.3+3) ở trung tâm lệch trái
      buildLoescheVRM(-0.34, 0.06, 0.98);
      // Máy nghiền đứng phụ hỗ trợ bên phải
      buildLoescheVRM(0.64, -0.18, 0.68);

      // Ống gió nóng cấp đáy & ống xả nối cyclone phía sau
      const ductTop = addCyl(0.09, 0.09, 0.92, 0.12, 1.92, -0.34, 12, solidMat);
      ductTop.rotation.z = Math.PI / 2.15;
      addCyl(0.11, 0.11, 1.55, 0.58, 0.85, -0.68, 12, darkMat);
      return group;
    }

    if (shape === 'office-hq') {
      // BAN QUẢN ĐỐC (RED) — Hình người mặc vest thắt caravat đỏ giống thật hơn + bàn điều hành
      const suitMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.58,
        metalness: 0.15
      });
      const lapelMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.5,
        metalness: 0.2
      });
      const shirtMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
      const tieMat = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0x991b1b,
        emissiveIntensity: 0.3,
        roughness: 0.35
      });
      const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c29b, roughness: 0.55 });
      const hairMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.72 });
      const shoeMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.32, metalness: 0.35 });

      // Vách kính đỏ hậu cảnh phía sau
      addBox(2.05, 1.52, 0.08, 0, 0.76, -0.78, darkMat, 0, 0, 0, true);
      // Bàn điều hành phía bên phải
      addBox(0.92, 0.68, 0.48, 0.58, 0.34, 0.28, solidMat, 0, -0.12, 0, true);
      addBox(0.32, 0.03, 0.22, 0.56, 0.7, 0.26, new THREE.MeshBasicMaterial({ color: 0xfca5a5 }), 0, -0.1, 0, false);

      // === HÌNH NGƯỜI MẶC VEST THẮT CARAVAT ===
      const person = new THREE.Group();
      person.position.set(-0.22, 0, 0.18);

      // Giày tây
      const shoeGeo = new THREE.BoxGeometry(0.16, 0.09, 0.28);
      [-0.14, 0.14].forEach((lx) => {
        const sh = new THREE.Mesh(shoeGeo, shoeMat);
        sh.position.set(lx, 0.045, 0.05);
        sh.userData = { nodeId };
        person.add(sh);
      });

      // Hai chân quần âu thẳng dáng
      [-0.14, 0.14].forEach((lx) => {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.082, 0.88, 14), suitMat);
        leg.position.set(lx, 0.52, 0);
        leg.userData = { nodeId };
        person.add(leg);
      });

      // Phần hông & vạt áo vest
      const hips = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.25, 0.26, 16), suitMat);
      hips.scale.set(1.08, 1, 0.72);
      hips.position.set(0, 1.0, 0);
      hips.userData = { nodeId };
      person.add(hips);

      // Thân áo vest dáng chữ V nam tính
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.25, 0.64, 18), suitMat);
      torso.scale.set(1.12, 1, 0.7);
      torso.position.set(0, 1.4, 0);
      torso.userData = { nodeId };
      person.add(torso);

      // Áo sơ mi trắng lộ hình chữ V trước ngực
      const shirtShape = new THREE.Shape();
      shirtShape.moveTo(-0.12, 0.3);
      shirtShape.lineTo(0.12, 0.3);
      shirtShape.lineTo(0, -0.14);
      shirtShape.closePath();
      const shirtFront = new THREE.Mesh(
        new THREE.ShapeGeometry(shirtShape),
        shirtMat
      );
      shirtFront.position.set(0, 1.43, 0.215);
      shirtFront.userData = { nodeId };
      person.add(shirtFront);

      // Ve áo vest 2 bên (lapels)
      [-1, 1].forEach((side) => {
        const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.42, 0.04), lapelMat);
        lapel.position.set(side * 0.115, 1.5, 0.212);
        lapel.rotation.z = side * -0.26;
        lapel.userData = { nodeId };
        person.add(lapel);
      });

      // Cà vạt ĐỎ (nút thắt + lưỡi cà vạt + mũi nhọn)
      const tieKnot = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.025, 0.055, 8), tieMat);
      tieKnot.position.set(0, 1.66, 0.232);
      person.add(tieKnot);

      const tieBodyShape = new THREE.Shape();
      tieBodyShape.moveTo(-0.024, 0);
      tieBodyShape.lineTo(0.024, 0);
      tieBodyShape.lineTo(0.042, -0.34);
      tieBodyShape.lineTo(0, -0.42);
      tieBodyShape.lineTo(-0.042, -0.34);
      tieBodyShape.closePath();
      const tieBlade = new THREE.Mesh(
        new THREE.ExtrudeGeometry(tieBodyShape, { depth: 0.014, bevelEnabled: false }),
        tieMat
      );
      tieBlade.position.set(0, 1.635, 0.222);
      tieBlade.userData = { nodeId };
      person.add(tieBlade);

      // Vai & 2 tay áo vest + cổ tay áo sơ mi trắng + bàn tay
      [-1, 1].forEach((side) => {
        const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 12), suitMat);
        shoulder.position.set(side * 0.34, 1.64, 0);
        person.add(shoulder);

        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.072, 0.66, 12), suitMat);
        arm.position.set(side * 0.38, 1.32, side === 1 ? 0.06 : 0.02);
        arm.rotation.z = side * 0.14;
        arm.rotation.x = side === 1 ? -0.32 : -0.06;
        arm.userData = { nodeId };
        person.add(arm);

        const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.045, 10), shirtMat);
        cuff.position.set(side * 0.42, 1.0, side === 1 ? 0.17 : 0.04);
        cuff.rotation.x = side === 1 ? -0.32 : -0.06;
        person.add(cuff);

        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.066, 10, 10), skinMat);
        hand.position.set(side * 0.43, 0.94, side === 1 ? 0.19 : 0.05);
        person.add(hand);
      });

      // Cổ & đầu tỉ lệ thật hơn
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.088, 0.14, 12), skinMat);
      neck.position.set(0, 1.76, 0);
      person.add(neck);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.185, 20, 18), skinMat);
      head.scale.set(0.92, 1.08, 0.96);
      head.position.set(0, 1.98, 0.01);
      head.userData = { nodeId };
      person.add(head);

      // Mái tóc gọn gàng
      const hair = new THREE.Mesh(
        new THREE.SphereGeometry(0.192, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.54),
        hairMat
      );
      hair.scale.set(0.94, 1.05, 0.98);
      hair.position.set(0, 2.01, -0.01);
      person.add(hair);

      // Mắt & lông mày tối giản tạo thần thái
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
      [-0.065, 0.065].forEach((ex) => {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), eyeMat);
        eye.position.set(ex, 1.99, 0.17);
        person.add(eye);
      });

      group.add(person);
      return group;
    }

    if (shape === 'ccr-console') {
      // VẬN HÀNH CCR (YELLOW) — 3 màn hình SCADA cong + bàn chữ U + ghế xoay
      const centerTex = createScadaScreenTexture(1);
      const leftTex = createScadaScreenTexture(0);
      const rightTex = createScadaScreenTexture(2);

      const addMonitor = (x, z, ry, tex, w) => {
        const frame = addBox(w, 0.72, 0.09, x, 1.24, z, darkMat, 0, ry, 0, true);
        const screen = new THREE.Mesh(
          new THREE.PlaneGeometry(w - 0.1, 0.6),
          new THREE.MeshBasicMaterial({ map: tex })
        );
        screen.position.set(0, 0, 0.05);
        frame.add(screen);
      };

      addMonitor(0, -0.58, 0, centerTex, 0.94);
      addMonitor(-0.74, -0.34, 0.52, leftTex, 0.68);
      addMonitor(0.74, -0.34, -0.52, rightTex, 0.68);

      addBox(0.96, 0.66, 0.42, 0, 0.33, -0.32, solidMat, 0, 0, 0, true);
      addBox(0.72, 0.66, 0.38, -0.7, 0.33, -0.05, solidMat, 0, 0.55, 0, true);
      addBox(0.72, 0.66, 0.38, 0.7, 0.33, -0.05, solidMat, 0, -0.55, 0, true);

      addBox(0.55, 0.06, 0.24, 0, 0.69, -0.28, darkMat, 0.24, 0, 0, false);
      addBox(0.42, 0.06, 0.22, -0.66, 0.69, -0.04, darkMat, 0.24, 0.55, 0, false);
      addBox(0.42, 0.06, 0.22, 0.66, 0.69, -0.04, darkMat, 0.24, -0.55, 0, false);

      addCyl(0.05, 0.05, 0.32, 0, 0.18, 0.42, 8, darkMat);
      addCyl(0.28, 0.28, 0.05, 0, 0.04, 0.42, 5, darkMat);
      addBox(0.42, 0.08, 0.42, 0, 0.36, 0.42, darkMat, 0, 0, 0, true);
      addBox(0.4, 0.48, 0.09, 0, 0.62, 0.61, solidMat, -0.1, 0, 0, true);
      return group;
    }

    // KHU VÔ BAO (ORANGE) — Silo + cổng đóng bao + băng tải bao xi măng
    addCyl(0.44, 0.44, 1.32, 0.46, 0.98, -0.42, 20, solidMat);
    addCyl(0.44, 0.16, 0.34, 0.46, 0.17, -0.42, 16, darkMat);
    const topPipe = addCyl(0.07, 0.07, 0.68, 0.22, 1.66, -0.22, 10, solidMat);
    topPipe.rotation.set(0.4, 0, Math.PI / 2.2);

    addBox(0.11, 1.12, 0.11, -0.78, 0.56, -0.24, solidMat);
    addBox(0.11, 1.12, 0.11, -0.78, 0.56, 0.44, solidMat);
    addBox(0.11, 1.12, 0.11, -0.02, 0.56, -0.24, solidMat);
    addBox(0.11, 1.12, 0.11, -0.02, 0.56, 0.44, solidMat);
    addBox(0.92, 0.16, 0.82, -0.4, 1.16, 0.1, solidMat);
    addBox(0.46, 0.44, 0.42, -0.4, 0.86, 0.1, darkMat);

    addBox(1.92, 0.14, 0.48, -0.04, 0.28, 0.46, darkMat);
    addBox(0.1, 0.26, 0.44, -0.75, 0.13, 0.46, solidMat);
    addBox(0.1, 0.26, 0.44, 0.66, 0.13, 0.46, solidMat);

    const bagMat = new THREE.MeshStandardMaterial({
      color: 0xfdba74,
      emissive: 0xea580c,
      emissiveIntensity: 0.18,
      roughness: 0.6
    });
    for (let i = 0; i < 3; i++) {
      const bag = addBox(0.32, 0.16, 0.26, -0.6 + i * 0.52, 0.43, 0.46, bagMat);
      bag.userData.bagBaseX = -0.78;
      bag.userData.bagSpan = 1.48;
      bag.userData.bagPhase = i / 3;
      this.animatedBags.push(bag);
    }

    addBox(0.28, 0.48, 0.28, 0.68, 0.24, 0.08, bagMat);
    addBox(0.28, 0.48, 0.28, 0.36, 0.24, 0.08, bagMat);
    return group;
  }

  _tryLoadGlb(modelFile, holder, fallbackMesh, nodeId) {
    const safeName = String(modelFile).replace(/^\/+/, '');
    const url = `./assets/models-glb/${safeName}`;
    this.gltfLoader.load(
      url,
      (gltf) => {
        if (this.disposed || !gltf || !gltf.scene) return;
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 0.01);
        const scale = 2.05 / maxDim;
        root.scale.setScalar(scale);

        const centeredBox = new THREE.Box3().setFromObject(root);
        const center = new THREE.Vector3();
        centeredBox.getCenter(center);
        root.position.sub(new THREE.Vector3(center.x, centeredBox.min.y, center.z));

        root.traverse((obj) => {
          if (obj.isMesh) obj.userData = { nodeId };
        });

        holder.remove(fallbackMesh);
        holder.add(root);
      },
      undefined,
      () => {}
    );
  }

  _createLabelElement(node) {
    const el = document.createElement('div');
    el.className = 'node-label';
    el.style.setProperty('--node-color', node.color || '#3b82f6');
    el.dataset.nodeId = node.id;
    el.innerHTML = `
      <div class="node-label-top">
        <span class="node-label-name">
          <span class="node-swatch"></span>
          <span>${escapeHtml(node.name)}</span>
        </span>
        <span class="overdue-dot hidden" title="Có công việc trễ hạn"></span>
      </div>
      <div class="node-label-meta">
        <span>Tác vụ hoàn thành</span>
        <strong class="js-ratio">0/0</strong>
      </div>
      <div class="node-progress-bar">
        <div class="node-progress-fill" style="width:0%"></div>
      </div>
    `;

    el.addEventListener('mouseenter', () => {
      this.hoveredNodeId = node.id;
      el.classList.add('is-hovered');
    });
    el.addEventListener('mouseleave', () => {
      if (this.hoveredNodeId === node.id) this.hoveredNodeId = null;
      el.classList.remove('is-hovered');
    });
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.focusNode(node.id);
      if (this.callbacks.onSelectNode) this.callbacks.onSelectNode(node.id);
    });

    this.labelsLayer.appendChild(el);
    this.labelElements.set(node.id, el);
  }

  updateNodeStats(statsMap) {
    this.nodeStatsMap = statsMap instanceof Map ? statsMap : new Map();
    this.labelElements.forEach((el, nodeId) => {
      const st = this.nodeStatsMap.get(nodeId) || { done: 0, total: 0, overdue: 0, percent: 0 };
      const ratioEl = el.querySelector('.js-ratio');
      const fillEl = el.querySelector('.node-progress-fill');
      const dotEl = el.querySelector('.overdue-dot');
      if (ratioEl) ratioEl.textContent = `${st.done}/${st.total}`;
      if (fillEl) fillEl.style.width = `${st.percent}%`;
      if (dotEl) dotEl.classList.toggle('hidden', st.overdue <= 0);
    });
  }

  focusNode(nodeId) {
    const grp = this.nodeGroups.find((g) => g.userData.nodeId === nodeId);
    if (!grp) return;
    this.selectedNodeId = nodeId;
    const target = -grp.userData.angle;
    let delta = target - this.targetRingYaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.targetRingYaw += delta;
  }

  _disposeSubtree(root) {
    root.traverse((obj) => {
      if (obj.geometry && typeof obj.geometry.dispose === 'function') {
        obj.geometry.dispose();
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((mat) => {
          if (obj.isSprite && mat.map && mat.map !== this.sphereStarTex) {
            mat.map.dispose();
          }
          if (typeof mat.dispose === 'function') mat.dispose();
        });
      }
    });
  }

  _clearCarouselNodes() {
    this.nodeGroups.forEach((g) => {
      this._disposeSubtree(g);
      this.carouselGroup.remove(g);
    });
    while (this.connectorGroup.children.length > 0) {
      const child = this.connectorGroup.children[0];
      this._disposeSubtree(child);
      this.connectorGroup.remove(child);
    }
    this.nodeGroups = [];
    this.meteors = [];
    this.animatedBags = [];
    this.pickables = this.pickables.filter((m) => m.userData && m.userData.isCore);
    this.labelElements.forEach((el) => el.remove());
    this.labelElements.clear();
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    this._onResize = () => this._handleResize();
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this._onResize);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this._handleResize());
      this._resizeObserver.observe(this.container);
    }

    this._onVisibilityChange = () => {
      if (!document.hidden && !this.disposed && !this.rafId) {
        this.clock.getDelta();
        this._animate();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    this._onPointerDown = (e) => {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.pointerIsTouch = e.pointerType === 'touch';
      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.isDragging = false;
        this.dragMoved = true;
        return;
      }
      this.isDragging = true;
      this.dragMoved = false;
      this.lastPointer.x = e.clientX;
      this.lastPointer.y = e.clientY;
    };

    this._onPointerMove = (e) => {
      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      this.pointerIsTouch = e.pointerType === 'touch';

      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this.lastPinchDist > 0) {
          this.userZoomed = true;
          this.targetCameraDistance = THREE.MathUtils.clamp(
            this.targetCameraDistance + (this.lastPinchDist - dist) * 0.08,
            14,
            74
          );
        }
        this.lastPinchDist = dist;
        return;
      }

      const rect = dom.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.pointerDirty = !this.pointerIsTouch;

      if (this.isDragging) {
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this.dragMoved = true;

        this.targetRingYaw += dx * 0.0068;
        this.targetPitchRad = THREE.MathUtils.clamp(
          this.targetPitchRad + dy * 0.0042,
          THREE.MathUtils.degToRad(10),
          THREE.MathUtils.degToRad(58)
        );
        this.lastPointer.x = e.clientX;
        this.lastPointer.y = e.clientY;
      }
    };

    this._onPointerUp = (e) => {
      if (e && this.activePointers.has(e.pointerId)) {
        this.activePointers.delete(e.pointerId);
      }
      if (this.activePointers.size < 2) {
        this.lastPinchDist = 0;
      }
      if (!this.isDragging) return;
      this.isDragging = false;
      if (!this.dragMoved) this._handleClickPick();
    };

    this._onWheel = (e) => {
      e.preventDefault();
      this.userZoomed = true;
      this.targetCameraDistance = THREE.MathUtils.clamp(
        this.targetCameraDistance + e.deltaY * 0.018,
        14,
        74
      );
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
  }

  _handleClickPick() {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (!hits.length) return;
    const hitData = hits[0].object.userData || {};
    if (hitData.isCore) {
      if (this.callbacks.onSelectCore) this.callbacks.onSelectCore();
      return;
    }
    if (hitData.nodeId) {
      this.focusNode(hitData.nodeId);
      if (this.callbacks.onSelectNode) this.callbacks.onSelectNode(hitData.nodeId);
    }
  }

  _updateHoverRaycast() {
    if (this.isDragging || this.pointerIsTouch || !this.pointerDirty) return;
    this.pointerDirty = false;
    const backdrop = document.getElementById('overlay-backdrop');
    if (backdrop && !backdrop.classList.contains('hidden')) return;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    const hitData = hits.length ? hits[0].object.userData || {} : {};
    this.hoveredCore = Boolean(hitData.isCore);
    if (hitData.nodeId) {
      this.hoveredNodeId = hitData.nodeId;
      this.renderer.domElement.style.cursor = 'pointer';
    } else if (this.hoveredCore) {
      this.hoveredNodeId = null;
      this.renderer.domElement.style.cursor = 'pointer';
    } else {
      this.hoveredNodeId = null;
      this.renderer.domElement.style.cursor = this.isDragging ? 'grabbing' : 'grab';
    }
  }

  setLeftInset(px) {
    this.setViewportInsets(px, this.targetRightInset, this.targetBottomInset);
  }

  setViewportInsets(leftPx, rightPx, bottomPx = 0) {
    this.targetLeftInset = Math.max(0, Number(leftPx) || 0);
    this.targetRightInset = Math.max(0, Number(rightPx) || 0);
    this.targetBottomInset = Math.max(0, Number(bottomPx) || 0);
    const firstSnap =
      (this.leftInset === 0 && this.targetLeftInset > 0) ||
      (this.rightInset === 0 && this.targetRightInset > 0) ||
      (this.bottomInset === 0 && this.targetBottomInset > 0);
    if (firstSnap) {
      this.leftInset = this.targetLeftInset;
      this.rightInset = this.targetRightInset;
      this.bottomInset = this.targetBottomInset;
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this._applyCameraFrustum(w, h);
    }
    this._fitToViewport(firstSnap);
  }

  _applyCameraFrustum(w, h) {
    if (!w || !h) return;
    // Căn chính giữa ngang (giữa sidebar trái và bảng Quản lý tồn phải)
    // và nâng mô hình 3D lên cao (offsetY dương đẩy vật thể LÊN trong setViewOffset của Three.js)
    const offsetX = (this.rightInset - this.leftInset) * 0.5;
    const desktopLift = this.bottomInset === 0 ? Math.min(82, Math.max(52, h * 0.088)) : 0;
    const offsetY = this.bottomInset > 0
      ? (this.bottomInset - this.topInset) * 0.5
      : desktopLift;
    this.camera.setViewOffset(w, h, offsetX, offsetY, w, h);
    this.camera.updateProjectionMatrix();
  }

  _handleResize() {
    const rect = this.container.getBoundingClientRect ? this.container.getBoundingClientRect() : null;
    const w = Math.max(1, Math.round((rect && rect.width) || this.container.clientWidth || window.innerWidth));
    const h = Math.max(1, Math.round((rect && rect.height) || this.container.clientHeight || window.innerHeight));
    if (w < 2 || h < 2) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.camera.aspect = w / h;
    this._applyCameraFrustum(w, h);
    this._fitToViewport(false);
    this.renderer.setSize(w, h, false);
  }

  _projectLabels() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    this.nodeGroups.forEach((grp) => {
      const nodeId = grp.userData.nodeId;
      const el = this.labelElements.get(nodeId);
      if (!el) return;

      this.projVec.set(0, 2.5 + grp.userData.lift, 0);
      grp.localToWorld(this.projVec);
      this.projVec.project(this.camera);

      const visible = this.projVec.z < 1 && this.projVec.z > -1;
      if (!visible) {
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
        return;
      }

      const x = (this.projVec.x * 0.5 + 0.5) * w;
      const y = (-this.projVec.y * 0.5 + 0.5) * h;
      grp.getWorldPosition(this._tmpWorldPos);
      const isFront = this._tmpWorldPos.z >= -1.0;

      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
      el.style.opacity = isFront ? '1' : '0.78';
      el.style.zIndex = isFront ? '14' : '9';
      el.style.pointerEvents = 'auto';
      el.classList.toggle('is-hovered', this.hoveredNodeId === nodeId);
      el.classList.toggle('is-selected', this.selectedNodeId === nodeId);
    });
  }

  _animate() {
    if (this.disposed) return;
    if (document.hidden) {
      this.rafId = 0;
      return;
    }
    this.rafId = requestAnimationFrame(() => this._animate());

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    if (this.autoRotate && !this.isDragging) {
      this.targetRingYaw += dt * this.rotateSpeed * 0.4;
    }

    this.ringYaw += (this.targetRingYaw - this.ringYaw) * 0.1;
    this.cameraDistance += (this.targetCameraDistance - this.cameraDistance) * 0.1;
    this.cameraPitchRad += (this.targetPitchRad - this.cameraPitchRad) * 0.1;
    if (
      Math.abs(this.targetLeftInset - this.leftInset) > 0.25 ||
      Math.abs(this.targetRightInset - this.rightInset) > 0.25 ||
      Math.abs(this.targetBottomInset - this.bottomInset) > 0.25
    ) {
      this.leftInset += (this.targetLeftInset - this.leftInset) * 0.16;
      this.rightInset += (this.targetRightInset - this.rightInset) * 0.16;
      this.bottomInset += (this.targetBottomInset - this.bottomInset) * 0.16;
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this._applyCameraFrustum(w, h);
    }

    this.carouselGroup.rotation.y = this.ringYaw;
    this.camera.position.set(
      0,
      Math.sin(this.cameraPitchRad) * this.cameraDistance + 0.55,
      Math.cos(this.cameraPitchRad) * this.cameraDistance
    );
    this.camera.lookAt(0, 0.55, 0);

    // Xoay nhẹ trụ kính trung tâm & vương miện năng lượng
    if (this.coreCylinder) {
      this.coreCylinder.rotation.y = elapsed * 0.16;
    }
    if (this.coreCrownRing) {
      this.coreCrownRing.rotation.z = -elapsed * 0.35;
    }
    this.coreRimMat.color.setHex(this.hoveredCore ? 0xbfdbfe : 0x60a5fa);

    // Băng tải bao ở Khu Vô Bao
    this.animatedBags.forEach((bag) => {
      const t = (bag.userData.bagPhase + elapsed * 0.18) % 1;
      bag.position.x = bag.userData.bagBaseX + t * bag.userData.bagSpan;
    });

    // Sao băng truyền nhận tín hiệu 2 chiều trên các cung vòm
    this.meteors.forEach((m) => {
      const rawT = (m.phase + elapsed * m.speed) % 1;
      const headT = m.direction === 1 ? rawT : 1 - rawT;
      m.curve.getPoint(headT, this._tmpPt);
      m.head.position.copy(this._tmpPt);

      const edgeFade = Math.sin(rawT * Math.PI);
      m.head.material.opacity = Math.max(0.15, edgeFade);

      m.trail.forEach((dot, idx) => {
        const step = (idx + 1) * 0.026;
        const tr = rawT - step;
        if (tr < 0 || tr > 1) {
          dot.visible = false;
        } else {
          dot.visible = true;
          const pt = m.direction === 1 ? tr : 1 - tr;
          m.curve.getPoint(pt, this._tmpPt);
          dot.position.copy(this._tmpPt);
          dot.material.opacity = Math.max(0.06, (1 - idx / m.trail.length) * 0.72 * edgeFade);
        }
      });
    });

    this.orbitTrack.rotation.z = -elapsed * 0.035;
    if (this.galaxyCloud) this.galaxyCloud.rotation.y = elapsed * 0.008;

    this._updateHoverRaycast();
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.6);
    this.nodeGroups.forEach((grp) => {
      const id = grp.userData.nodeId;
      const active = this.hoveredNodeId === id || this.selectedNodeId === id;
      const targetLift = active ? 0.38 : 0;
      grp.userData.lift += (targetLift - grp.userData.lift) * 0.14;
      grp.position.y = grp.userData.lift;
      grp.userData.pedMat.emissiveIntensity = active ? 0.92 : (0.38 + pulse * 0.14);
      grp.userData.glowRingMat.opacity = active ? 1 : 0.9;
      if (grp.userData.neonGlowMat) {
        grp.userData.neonGlowMat.opacity = active ? 0.88 : (0.42 + pulse * 0.2);
      }
      if (grp.userData.baseGlowMat) {
        grp.userData.baseGlowMat.opacity = active ? 0.95 : (0.68 + pulse * 0.16);
      }
      grp.userData.archMat.opacity = active ? 0.88 : 0.44;
    });

    this.renderer.render(this.scene, this.camera);
    this._projectLabels();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this._clearCarouselNodes();
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onResize);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', this._onResize);
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
