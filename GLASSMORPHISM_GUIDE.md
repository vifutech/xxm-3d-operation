# Hướng Dẫn Thông Số Liquid Glassmorphism 3 Biến (Dùng Lại Cho Các App Sau)

Tài liệu tổng hợp toàn bộ công thức **Liquid Glass / Crystal Glassmorphism** đang chạy thực tế trên **XXM 3D OPERATION**.
Điểm mạnh: gom toàn bộ các yếu tố quang học (độ mờ `blur`, độ đục `alpha`, độ bão hòa `saturate`, độ sáng `brightness`, gradient phản quang chéo, viền gradient cắt góc mượt bằng `mask-composite`, quầng sáng lòng kính `inner glow`, bóng đổ 2 tầng và nhiễu hạt thủy tinh siêu mịn) về đúng **3 biến điều khiển**:

| Biến | Giá trị | Tác dụng |
| :--- | :--- | :--- |
| `--glass-frost` | `0 → 1` (mặc định **`0.24`**) | Độ mờ kính: `0` = trong vắt pha lê (`blur 5px`, `alpha 0.06`), `1` = kính mờ dày dễ đọc (`blur 23px`, `alpha 0.54`). |
| `--glass-shine` | `0 → 1` (mặc định **`0.80`**) | Độ bóng & sắc mép: điều khiển gradient phản quang chéo, viền gradient vát sáng, `inner glow`, `saturate()` và `brightness()`. |
| `data-glass-tint` | `auto` · `crystal` · `ice` · `smoke` · `navy` | Tông màu phim kính xuyên sáng (hoạt động cả khi gắn ở `<html>` lẫn gắn cục bộ trên 1 thẻ con). |

---

## 1. CSS Tokens (`tokens.css`)

```css
:root {
  /* 3 biến điều khiển chính */
  --glass-frost: 0.24; /* 0 = trong vắt pha lê, 1 = kính mờ dày */
  --glass-shine: 0.80; /* 0 = phẳng, 1 = bóng & mép vát 3D sắc */

  /* Các thông số quang học tự suy ra */
  --glass-blur-px: calc(5px + var(--glass-frost) * 18px);
  --glass-blur-strong-px: calc(12px + var(--glass-frost) * 14px);
  --glass-sat: calc(115% + var(--glass-shine) * 90%);
  --glass-bright: calc(1.0 + var(--glass-shine) * 0.08);
  --glass-alpha: calc(0.06 + var(--glass-frost) * 0.48);
  --glass-alpha-strong: calc(0.46 + var(--glass-frost) * 0.42);
  --glass-sheen-top: calc(0.04 + var(--glass-shine) * 0.19);
  --glass-sheen-mid: calc(0.01 + var(--glass-shine) * 0.025);
  --glass-sheen-bot: calc(0.025 + var(--glass-shine) * 0.09);
  --glass-rim-hi: calc(0.18 + var(--glass-shine) * 0.52);
  --glass-rim-lo: calc(0.06 + var(--glass-shine) * 0.18);
  --glass-inner-glow: calc(0.03 + var(--glass-shine) * 0.09);
}

/* Chế độ Tối (Dark) */
:root,
[data-theme='dark'] {
  --glass-tint-rgb: 10, 26, 52;
  --glass-tint-strong-rgb: 6, 16, 32;
  --glass-bg: rgba(var(--glass-tint-rgb), var(--glass-alpha));
  --glass-bg-strong: rgba(var(--glass-tint-strong-rgb), var(--glass-alpha-strong));
  --glass-sheen-grad: linear-gradient(
    135deg,
    rgba(255, 255, 255, var(--glass-sheen-top)) 0%,
    rgba(255, 255, 255, var(--glass-sheen-mid)) 46%,
    rgba(125, 211, 252, var(--glass-sheen-bot)) 100%
  );
  --glass-border: rgba(226, 244, 255, calc(var(--glass-rim-lo) + 0.08));
  --glass-border-hi: rgba(255, 255, 255, var(--glass-rim-hi));
  --glass-shadow:
    0 4px 14px rgba(0, 0, 0, 0.32),
    0 20px 48px rgba(0, 0, 0, 0.44),
    inset 0 1px 2px rgba(255, 255, 255, calc(var(--glass-shine) * 0.56)),
    inset 1px 0 2px rgba(255, 255, 255, calc(var(--glass-shine) * 0.28)),
    inset 0 -2px 5px rgba(0, 229, 255, calc(var(--glass-shine) * 0.20)),
    inset 0 0 20px rgba(255, 255, 255, var(--glass-inner-glow));
  --glass-text-shadow: 0 1px 5px rgba(0, 0, 0, 0.55);
}

/* Chế độ Sáng (Light — nền xám-xanh lạnh trung tính kiểu Liquid Glass) */
[data-theme='light'] {
  --bg-gradient: linear-gradient(135deg, #c2ccd6 0%, #98a9ba 55%, #8496aa 100%);
  --glass-tint-rgb: 255, 255, 255;
  --glass-tint-strong-rgb: 244, 249, 255;
  --glass-alpha: calc(0.14 + var(--glass-frost) * 0.44);
  --glass-alpha-strong: calc(0.62 + var(--glass-frost) * 0.30);
  --glass-bg: rgba(var(--glass-tint-rgb), var(--glass-alpha));
  --glass-bg-strong: rgba(var(--glass-tint-strong-rgb), var(--glass-alpha-strong));
  --glass-sheen-grad: linear-gradient(
    135deg,
    rgba(255, 255, 255, calc(var(--glass-sheen-top) + 0.12)) 0%,
    rgba(255, 255, 255, var(--glass-sheen-mid)) 48%,
    rgba(220, 234, 248, calc(var(--glass-sheen-bot) + 0.04)) 100%
  );
  --glass-border: rgba(255, 255, 255, calc(var(--glass-rim-lo) + 0.34));
  --glass-border-hi: rgba(255, 255, 255, calc(0.45 + var(--glass-shine) * 0.5));
  --glass-shadow:
    0 4px 12px rgba(28, 43, 64, 0.10),
    0 20px 44px rgba(22, 36, 56, 0.18),
    inset 0 2px 3px rgba(255, 255, 255, calc(0.45 + var(--glass-shine) * 0.5)),
    inset 2px 0 3px rgba(255, 255, 255, calc(0.30 + var(--glass-shine) * 0.4)),
    inset 0 -3px 6px rgba(255, 255, 255, calc(0.25 + var(--glass-shine) * 0.35)),
    inset 0 0 18px rgba(255, 255, 255, var(--glass-inner-glow));
  --glass-text-shadow: 0 1px 2px rgba(255, 255, 255, 0.72);
}

/* 4 Preset tối (hỗ trợ cả :root mặc định không gắn data-theme lẫn data-theme='dark') */
:root[data-glass-tint='crystal'],
[data-theme='dark'][data-glass-tint='crystal'] {
  --glass-tint-rgb: 255, 255, 255;
  --glass-tint-strong-rgb: 14, 22, 36;
  --glass-alpha: calc(0.04 + var(--glass-frost) * 0.26);
}
:root[data-glass-tint='ice'],
[data-theme='dark'][data-glass-tint='ice'] {
  --glass-tint-rgb: 14, 74, 130;
  --glass-tint-strong-rgb: 7, 28, 54;
}
:root[data-glass-tint='smoke'],
[data-theme='dark'][data-glass-tint='smoke'] {
  --glass-tint-rgb: 18, 22, 30;
  --glass-tint-strong-rgb: 10, 12, 18;
}
:root[data-glass-tint='navy'],
[data-theme='dark'][data-glass-tint='navy'] {
  --glass-tint-rgb: 12, 26, 72;
  --glass-tint-strong-rgb: 6, 14, 40;
}

/* 4 Preset sáng */
[data-theme='light'][data-glass-tint='crystal'] {
  --glass-tint-rgb: 255, 255, 255;
  --glass-tint-strong-rgb: 252, 254, 255;
}
[data-theme='light'][data-glass-tint='ice'] {
  --glass-tint-rgb: 196, 230, 255;
  --glass-tint-strong-rgb: 228, 244, 255;
}
[data-theme='light'][data-glass-tint='smoke'] {
  --glass-tint-rgb: 195, 206, 220;
  --glass-tint-strong-rgb: 228, 235, 242;
}
[data-theme='light'][data-glass-tint='navy'] {
  --glass-tint-rgb: 170, 202, 240;
  --glass-tint-strong-rgb: 214, 230, 248;
}
```

---

## 2. Hai class tái sử dụng (`app.css`)

- **`.glass-panel`**: dùng cho Header, Sidebar nổi, Nhãn 3D, nút nổi → trong suốt cao, xuyên nền đẹp, có sẵn lớp hạt nhám mịn `.glass-panel::after`.
- **`.glass-strong`**: dùng cho Modal, Drawer chat, Bảng Kanban/nhiều chữ → giữ độ đục cao hơn để đọc lâu không mỏi mắt, đồng bộ `brightness(var(--glass-bright))` (và không chiếm `::after` để tránh xung đột mũi tên lời thoại).

```css
/* Dùng :where (specificity = 0) để không ghi đè position: fixed / absolute / sticky */
:where(.glass-panel, .glass-strong) {
  position: relative;
}

.glass-panel {
  background-color: rgba(var(--glass-tint-rgb), var(--glass-alpha));
  background-image: var(--glass-sheen-grad);
  backdrop-filter: blur(var(--glass-blur-px)) saturate(var(--glass-sat)) brightness(var(--glass-bright));
  -webkit-backdrop-filter: blur(var(--glass-blur-px)) saturate(var(--glass-sat)) brightness(var(--glass-bright));
  border: none;
  box-shadow:
    var(--glass-shadow),
    inset 0 0 20px rgba(255, 255, 255, var(--glass-inner-glow));
  text-shadow: var(--glass-text-shadow);
}

.glass-strong {
  background-color: rgba(var(--glass-tint-strong-rgb), var(--glass-alpha-strong));
  background-image: var(--glass-sheen-grad);
  backdrop-filter: blur(var(--glass-blur-strong-px)) saturate(var(--glass-sat)) brightness(var(--glass-bright));
  -webkit-backdrop-filter: blur(var(--glass-blur-strong-px)) saturate(var(--glass-sat)) brightness(var(--glass-bright));
  border: none;
  box-shadow:
    var(--glass-shadow),
    inset 0 0 16px rgba(255, 255, 255, calc(var(--glass-inner-glow) * 0.75));
}

/* Viền gradient quang học mượt quanh góc bo */
.glass-panel::before,
.glass-strong::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1.5px;
  background: linear-gradient(
    135deg,
    rgba(255, 255, 255, var(--glass-rim-hi)) 0%,
    rgba(255, 255, 255, 0.12) 38%,
    rgba(255, 255, 255, 0.04) 62%,
    rgba(255, 255, 255, calc(var(--glass-rim-hi) * 0.55)) 100%
  );
  -webkit-mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
}

/* Lớp hạt nhám thủy tinh siêu mịn (nhẹ GPU) */
.glass-panel::after,
.glass-noise::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  opacity: 0.035;
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
  pointer-events: none;
}
```

---

## 3. Hàm JS lưu & khôi phục `localStorage` (`state.js`)

```js
const GLASS_STORAGE_KEY = 'app_glass_settings_v1';

export function applyGlassSettings({ frost = 0.24, shine = 0.80, tint = 'auto', persist = true } = {}) {
  const root = document.documentElement;
  const f = Math.max(0, Math.min(1, Number(frost)));
  const s = Math.max(0, Math.min(1, Number(shine)));
  const allowed = ['auto', 'crystal', 'ice', 'smoke', 'navy'];
  const validTint = allowed.includes(tint) ? tint : 'auto';

  root.style.setProperty('--glass-frost', f.toFixed(2));
  root.style.setProperty('--glass-shine', s.toFixed(2));
  root.setAttribute('data-glass-tint', validTint);

  if (persist) {
    try {
      localStorage.setItem(GLASS_STORAGE_KEY, JSON.stringify({ frost: f, shine: s, tint: validTint }));
    } catch {}
  }
}

export function restoreGlassSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(GLASS_STORAGE_KEY) || '{}');
    applyGlassSettings({ ...saved, persist: false });
  } catch {
    applyGlassSettings({ persist: false });
  }
}
```

---

## 4. Bảng preset gợi ý nhanh (4 phong cách)

| Phong cách | `--glass-frost` | `--glass-shine` | `data-glass-tint` | Chế độ gợi ý |
| :--- | :---: | :---: | :---: | :---: |
| **Trong vắt pha lê** | `0.10` | `0.92` | `crystal` | Tối / Sáng |
| **Kính phát sáng mềm** | `0.24` | `0.85` | `ice` | Tối |
| **Dashboard sáng Liquid Glass** | `0.22` | `0.88` | `crystal` | Sáng |
| **Kính tối 3D** | `0.36` | `0.78` | `navy` | Tối |

---

## 5. Lưu ý bắt buộc khi tái sử dụng
1. Dùng `:where(.glass-panel, .glass-strong) { position: relative; }` để không bao giờ ghi đè `position: fixed / absolute / sticky` của Header, Sidebar, Modal.
2. Luôn giữ `pointer-events: none` trên `::before` và `::after` để không chắn thao tác click, cuộn hoặc kéo thả.
3. Tính trực tiếp `rgba(var(--glass-tint-rgb), var(--glass-alpha))` trong `.glass-panel` / `.glass-strong` để có thể gắn `data-glass-tint` cục bộ lên riêng 1 thẻ con.
4. Nếu một thẻ `.glass-strong` đã dùng `::after` (như mũi tên bong bóng lời thoại), **không** gắn thêm `.glass-noise` vào thẻ đó.
5. Nếu nền 2 bên rìa màn hình tối phẳng, thêm **quầng sáng loang cực dịu** phía sau kính (`.app-shell::before`, `z-index: 2; pointer-events: none;`) để nửa dưới sidebar vẫn giữ độ trong suốt xuyên sáng.
6. Giữ `--glass-sheen-top` và `--glass-inner-glow` ở mức dịu (tránh chói trắng bệt góc trên-trái) và nâng độ tương phản chữ phụ (`--text-muted`: `#a4bed9` dark / `#2d4a68` light).
