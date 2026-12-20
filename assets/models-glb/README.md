# Mô hình 3D nhẹ (`.glb` / `.gltf`)

Thư mục này dùng để nạp các mô hình 3D tùy chọn cho từng cụm trên vòng xoay 3D.

## Quy ước đặt tên
Tên file khớp với trường `modelFile` trong `config_nodes.json` (hoặc cột `model_file` trong sheet `CAU_HINH_KHU`):

- `ban-quan-doc.glb` — Ban Quản đốc
- `khu-nghien.glb` — Khu Nghiền (Loesche LM35.3 & 53.3)
- `van-hanh-ccr.glb` — Vận hành CCR
- `khu-vo-bao.glb` — Khu Vô Bao

Nếu chưa đặt file `.glb` (hoặc file tải lỗi), ứng dụng sẽ **tự động fallback sang khối kính neon 3D** tương ứng và vẫn hoạt động mượt mà.

## Khuyến nghị tối ưu FPS máy trạm
- Dung lượng mỗi file: `< 1.5 MB` (ưu tiên nén Draco/Meshopt trước khi xuất).
- Số tam giác (triangles): `< 15,000` mỗi cụm.
- Chiều cao tự động chuẩn hóa về `~2.0` đơn vị trong `js/scene3d.js`.
- Tránh texture > `1024×1024` để giữ FPS ổn định trên máy trạm cấu hình vừa.
