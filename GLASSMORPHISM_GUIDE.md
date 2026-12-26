# Hướng Dẫn Thông Số Glassmorphism 3 Biến (Dùng Lại Cho Các App Sau)

Tài liệu tổng hợp toàn bộ công thức **kính trong suốt pha lê (Crystal Glassmorphism)** đang chạy trên **XXM 3D OPERATION**.
Điểm mạnh: gom cả **5 yếu tố quang học** (độ mờ `blur`, độ đục `alpha`, độ bão hòa `saturate`, gradient phản quang chéo, viền cắt vát 3D) về đúng **3 biến điều khiển**:

| Biến | Giá trị | Tác dụng |
| :--- | :--- | :--- |
| `--glass-frost` | `0 → 1` (mặc định **`0.24`**) | Độ mờ kính: `0` = trong vắt pha lê (`blur 5px`, `alpha 0.06`), `1` = kính mờ dày dễ đọc (`blur 23px`, `alpha 0.54`). |
| `--glass-shine` | `0 → 1` (mặc định **`0.80`**) | Độ bóng & sắc mép: điều khiển gradient phản quang chéo, viền vát trên/trái (`inset highlight`), `saturate()` và `brightness()`. |
| `data-glass-tint` | `auto` · `crystal` · `ice` · `smoke` · `navy` | Tông màu phim kính xuyên sáng (tự đồng bộ cho cả **Dark** & **Light** mode). |

---

## 1. CSS Tokens (`tokens.css`)

Dán nguyên khối dưới đây vào đầu file CSS gốc của dự án mới:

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
  --glass-sheen-top: calc(0.06 + var(--glass-shine) * 0.26);
  --glass-sheen-mid: calc(0.01 + var(--glass-shine) * 0.03);
  --glass-sheen-bot: calc(0.03 + var(--glass-shine) * 0.11);
  --glass-rim-hi: calc(0.20 + var(--glass-shine) * 0.56);
  --glass-rim-lo: calc(0.08 + var(--glass-shine) * 0.22);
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
    0 18px 46px rgba(0, 0, 0, 0.46),
    inset 0 1px 1px rgba(255, 255, 255, calc(var(--glass-shine) * 0.56)),
    inset 1px 0 1px rgba(255, 255, 255, calc(var(--glass-shine) * 0.24)),
    inset 0 -1px 2px rgba(0, 229, 255, calc(var(--glass-shine) * 0.20));
  --glass-text-shadow: 0 1px 5px rgba(0, 0, 0, 0.55);
}

/* Chế độ Sáng (Light) — nền hơi xanh xám dịu để mép kính trắng bật rõ */
[data-theme='light'] {
  --bg-gradient: linear-gradient(180deg, #6ab3ee 0%, #a5d0f2 52%, #d8e9f8 100%);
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
    rgba(191, 224, 255, calc(var(--glass-sheen-bot) + 0.04)) 100%
  );
  --glass-border: rgba(255, 255, 255, calc(var(--glass-rim-lo) + 0.34));
  --glass-border-hi: rgba(255, 255, 255, calc(0.45 + var(--glass-shine) * 0.5));
  --glass-shadow:
    0 14px 36px rgba(15, 45, 82, 0.16),
    inset 0 1px 1px rgba(255, 255, 255, calc(0.35 + var(--glass-shine) * 0.60)),
    inset 1px 0 1px rgba(255, 255, 255, calc(0.20 + var(--glass-shine) * 0.42)),
    inset 0 -1px 2px rgba(2, 132, 199, calc(var(--glass-shine) * 0.14));
  --glass-text-shadow: 0 1px 2px rgba(255, 255, 255, 0.72);
}

/* 5 Preset tông màu kính (data-glass-tint) */
[data-theme='dark'][data-glass-tint='crystal'] {
  --glass-tint-rgb: 255, 255, 255;
  --glass-tint-strong-rgb: 14, 22, 36;
  --glass-alpha: calc(0.04 + var(--glass-frost) * 0.26);
}
[data-theme='dark'][data-glass-tint='ice'] {
  --glass-tint-rgb: 14, 74, 130;
  --glass-tint-strong-rgb: 7, 28, 54;
}
[data-theme='dark'][data-glass-tint='smoke'] {
  --glass-tint-rgb: 18, 22, 30;
  --glass-tint-strong-rgb: 10, 12, 18;
}
[data-theme='dark'][data-glass-tint='navy'] {
  --glass-tint-rgb: 12, 26, 72;
  --glass-tint-strong-rgb: 6, 14, 40;
}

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

- **`.glass-panel`**: dùng cho Header, Sidebar nổi, Nhãn 3D, nút nổi → trong suốt cao, xuyên nền đẹp.
- **`.glass-strong`**: dùng cho Modal, Drawer chat, Bảng Kanban/nhiều chữ → giữ độ đục cao hơn để đọc lâu không mỏi mắt.

```css
.glass-panel {
  background-color: var(--glass-bg);
  background-image: var(--glass-sheen-grad);
  backdrop-filter: blur(var(--glass-blur-px)) saturate(var(--glass-sat)) brightness(var(--glass-bright));
  -webkit-backdrop-filter: blur(var(--glass-blur-px)) saturate(var(--glass-sat)) brightness(var(--glass-bright));
  border: 1px solid var(--glass-border);
  border-top-color: var(--glass-border-hi);
  border-left-color: var(--glass-border-hi);
  box-shadow: var(--glass-shadow);
  text-shadow: var(--glass-text-shadow);
}

.glass-strong {
  background-color: var(--glass-bg-strong);
  background-image: var(--glass-sheen-grad);
  backdrop-filter: blur(var(--glass-blur-strong-px)) saturate(var(--glass-sat));
  -webkit-backdrop-filter: blur(var(--glass-blur-strong-px)) saturate(var(--glass-sat));
  border: 1px solid var(--glass-border);
  border-top-color: var(--glass-border-hi);
  border-left-color: var(--glass-border-hi);
  box-shadow: var(--glass-shadow);
}
```

---

## 3. Hàm JS cập nhật trực tiếp + lưu `localStorage`

```js
export function applyGlassSettings({ frost = 0.24, shine = 0.80, tint = 'auto' } = {}) {
  const root = document.documentElement;
  const f = Math.max(0, Math.min(1, Number(frost)));
  const s = Math.max(0, Math.min(1, Number(shine)));
  const allowed = ['auto', 'crystal', 'ice', 'smoke', 'navy'];
  root.style.setProperty('--glass-frost', f.toFixed(2));
  root.style.setProperty('--glass-shine', s.toFixed(2));
  root.setAttribute('data-glass-tint', allowed.includes(tint) ? tint : 'auto');
}
```

---

## 4. Các mức gợi ý nhanh

| Phong cách | `--glass-frost` | `--glass-shine` | `data-glass-tint` |
| :--- | :---: | :---: | :---: |
| **Trong vắt pha lê (kiểu Apple Liquid Glass)** | `0.10` | `0.92` | `crystal` |
| **Mặc định cân bằng (đẹp + dễ đọc)** | `0.24` | `0.80` | `auto` |
| **Kính băng công nghệ** | `0.28` | `0.85` | `ice` |
| **Kính khói trầm dịu mắt** | `0.45` | `0.60` | `smoke` |

---

## 5. Lưu ý để kính luôn "trong" và chữ luôn sắc nét
1. **Nền phía sau phải có độ tương phản/chiều sâu** (galaxy, gradient, ảnh 3D, ánh sáng chéo). Trên nền trắng phẳng thì kính trong màu trắng sẽ bị chìm.
2. **Không lồng nhiều lớp `rgba` đục lên nhau** — thẻ con bên trong `.glass-panel` chỉ nên dùng nền `rgba(255,255,255,0.05)` (dark) hoặc `0.24` (light).
3. **Luôn giữ `text-shadow` nhẹ** khi `--glass-frost < 0.30` để chữ không bị hòa vào chi tiết 3D phía sau.
4. **Dùng `--glass-blur-px` thấp (`5–10px`)** cho kính trong veo; `blur` càng cao thì càng giống kính mờ nhà tắm.
