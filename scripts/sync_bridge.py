#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
VICEM 3D Operational Hub — Local Sync Bridge (Outlook Desktop + ổ Z:)
=====================================================================
Chạy trên máy trạm Windows nội bộ công ty (có cài Outlook Desktop & map ổ Z:).

Chức năng:
1. Quét 2 thư mục Outlook của 2 anh quản lý (chạy ngay khi khởi động và định kỳ
   mỗi vài giờ theo `interval_hours`), chống trùng bằng `EntryID` (cả local state
   `.bridge_state.json` lẫn kiểm tra phía Apps Script), đẩy mail mới vào cột
   [Cần thực hiện] (`todo`) trên Google Sheets.
2. Đọc trạng thái 4 file Excel trên ổ Z: (chỉ đọc an toàn, không khóa file mạng):
   - Cửa rút silo xi măng
   - Báo cáo clinker - xi măng
   - Báo cáo nhanh
   - Báo cáo tình hình giao hàng xi măng LCR
   rồi đẩy về backend Apps Script (`doPost`).

LƯU Ý VỀ GOOGLE SHEETS:
- Mọi công thức phía Google Sheets (trong Code.gs / CAU_HINH_KHU) dùng dấu chấm
  phẩy `;` để ngăn cách đối số theo locale Việt Nam.
  Ví dụ: =COUNTIFS(CONG_VIEC!$B$2:$B; A2; CONG_VIEC!$E$2:$E; "done")

Cách dùng:
    Copy bridge_config.example.json -> bridge_config.json (KHÔNG commit file này).
    python scripts/sync_bridge.py --once
    python scripts/sync_bridge.py --daemon
    python scripts/sync_bridge.py --once --dry-run
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import re
import subprocess
import urllib.request
try:
    import requests
except ImportError:
    requests = None

try:
    import openpyxl
except ImportError:
    openpyxl = None


SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_CONFIG_PATH = SCRIPT_DIR / "bridge_config.json"
DEFAULT_STATE_PATH = SCRIPT_DIR / ".bridge_state.json"
MAX_SEEN_ENTRY_IDS = 5000


def log(msg: str) -> None:
    ts = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def load_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
    tmp.replace(path)


def infer_node_id(
    subject: str,
    snippet: str,
    default_node_id: str,
    rules: List[Dict[str, Any]],
) -> str:
    text = f"{subject} {snippet}".lower()
    for rule in rules or []:
        node_id = str(rule.get("node_id", "")).strip()
        keywords = rule.get("keywords", [])
        if node_id and any(str(k).lower() in text for k in keywords):
            return node_id
    return default_node_id or "ban-quan-doc"


def resolve_outlook_folder(namespace: Any, folder_path: List[str]) -> Optional[Any]:
    """Dò thư mục Outlook theo đường dẫn cấp bậc (vd: ['Inbox', 'TenThuMuc'])."""
    if not folder_path:
        return None

    # Khởi điểm từ Inbox (6) nếu phần tử đầu là Inbox/Hộp thư đến
    head = folder_path[0].strip().lower()
    if head in ("inbox", "hộp thư đến"):
        try:
            current = namespace.GetDefaultFolder(6)  # olFolderInbox
            segments = folder_path[1:]
        except Exception:
            return None
    else:
        current = None
        segments = folder_path
        for store in namespace.Folders:
            if store.Name.strip().lower() == head:
                current = store
                segments = folder_path[1:]
                break
        if current is None:
            # Fallback: tìm trực tiếp dưới Inbox
            try:
                inbox = namespace.GetDefaultFolder(6)
                for sub in inbox.Folders:
                    if sub.Name.strip().lower() == head:
                        current = sub
                        segments = folder_path[1:]
                        break
            except Exception:
                return None

    if current is None:
        return None

    for seg in segments:
        target = seg.strip().lower()
        matched = None
        try:
            for sub in current.Folders:
                if sub.Name.strip().lower() == target:
                    matched = sub
                    break
        except Exception:
            return None
        if matched is None:
            return None
        current = matched

    return current


def clean_mail_subject(subject: str) -> str:
    s = re.sub(r"^(?:\s*(?:re|fw|fwd)\s*:\s*)+", "", subject or "", flags=re.I)
    return re.sub(r"\s+", " ", s).strip()[:120]


def summarize_mail_body(body: str, max_len: int = 240) -> str:
    """Loại bỏ chữ ký, lời chào, tiêu đề chuyển tiếp và gom thành 1–2 câu ngắn gọn."""
    if not body:
        return ""
    text = body.replace("\r\n", "\n").replace("\r", "\n")
    # Cắt bỏ đoạn header chuyển tiếp / reply phía dưới nếu phía trên đã có lời dặn chính
    split_markers = (
        "bắt đầu thư được chuyển tiếp",
        "from:",
        "được gửi từ iphone",
        "sent from my",
        "trân trọng",
        "brs.",
    )
    lines = []
    for raw in text.split("\n"):
        ln = raw.strip()
        if not ln:
            continue
        low = ln.lower()
        if any(m in low for m in split_markers) and lines:
            break
        if low.startswith(("kính gửi", "thưa ", "gửi các anh", "fyi", "đến:", "cc:", "từ:", "chủ đề:", "ngày:")):
            continue
        if ln.startswith("---") or ln.startswith("___"):
            break
        lines.append(ln)
    summary = " ".join(lines)
    summary = re.sub(r"\s+", " ", summary).strip()
    if not summary:
        summary = re.sub(r"\s+", " ", text).strip()
    return summary[:max_len] + ("..." if len(summary) > max_len else "")


def scan_outlook_via_powershell(
    config: Dict[str, Any],
    seen_ids: Set[str],
) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Fallback quét Outlook Desktop bằng PowerShell COM (không cần cài pywin32)."""
    folders_cfg = config.get("outlook_folders", [])
    rules = config.get("node_keyword_rules", [])
    lookback_days = int(config.get("lookback_days", 7))
    cutoff_str = (dt.datetime.now() - dt.timedelta(days=lookback_days)).strftime("%Y-%m-%d")

    collected: List[Dict[str, Any]] = []
    new_entry_ids: List[str] = []

    for fcfg in folders_cfg:
        label = fcfg.get("name", "Quan ly")
        fpath = fcfg.get("folder_path", [])
        default_node = fcfg.get("default_node_id", "ban-quan-doc")
        if not fpath:
            continue
        store_name = str(fpath[0]).replace("'", "''")
        folder_name = str(fpath[-1]).replace("'", "''")

        ps = f"""
$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$o = New-Object -ComObject Outlook.Application
$ns = $o.GetNamespace('MAPI')
$store = $ns.Stores | Where-Object {{ $_.DisplayName -eq '{store_name}' }} | Select-Object -First 1
if (-not $store) {{ '[]'; exit 0 }}
$f = $store.GetRootFolder().Folders.Item('{folder_name}')
$items = $f.Items
$items.Sort('[ReceivedTime]', $true)
$cutoff = [datetime]'{cutoff_str}'
$res = @()
$cnt = 0
foreach ($m in $items) {{
  if ($cnt -ge 60) {{ break }}
  $cnt++
  if ($m.Class -ne 43) {{ continue }}
  if ($m.ReceivedTime -lt $cutoff) {{ break }}
  $b = ([string]($m.Body)) -replace "`r`n", "`n"
  $take = [Math]::Min($b.Length, 1200)
  $res += [pscustomobject]@{{
    entryId = [string]$m.EntryID
    subject = [string]$m.Subject
    sender = [string]$m.SenderName
    receivedAt = $m.ReceivedTime.ToString('yyyy-MM-ddTHH:mm:ss+07:00')
    body = $b.Substring(0, $take)
  }}
}}
$res | ConvertTo-Json -Compress -Depth 3
"""
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-Command", ps],
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=45,
            )
            raw = (proc.stdout or "").strip()
            if not raw:
                continue
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                parsed = [parsed]
            for it in parsed:
                eid = str(it.get("entryId", "")).strip()
                if not eid or eid in seen_ids:
                    continue
                subj = clean_mail_subject(str(it.get("subject", "")))
                if not subj:
                    continue
                snippet = summarize_mail_body(str(it.get("body", "")))
                node_id = infer_node_id(subj, snippet, default_node, rules)
                priority = "high" if any(k in subj.lower() for k in ("khẩn", "gấp", "sự cố", "dừng máy", "mất an toàn", "2027")) else "medium"
                collected.append({
                    "entryId": eid,
                    "subject": subj,
                    "sender": str(it.get("sender", "")).strip(),
                    "snippet": snippet,
                    "receivedAt": str(it.get("receivedAt", dt.datetime.now().isoformat())),
                    "folderName": label,
                    "nodeId": node_id,
                    "priority": priority,
                    "dueDate": "",
                })
                new_entry_ids.append(eid)
        except Exception as exc:
            log(f"Lỗi quét PowerShell Outlook '{label}': {exc}")

    log(f"Phát hiện {len(collected)} mail mới qua PowerShell Outlook COM.")
    return collected, new_entry_ids


def scan_outlook_folders(
    config: Dict[str, Any],
    seen_ids: Set[str],
) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Quét 2 thư mục Outlook Desktop của 2 anh quản lý qua COM (tự fallback PowerShell nếu thiếu pywin32)."""
    folders_cfg = config.get("outlook_folders", [])
    rules = config.get("node_keyword_rules", [])
    lookback_days = int(config.get("lookback_days", 7))
    cutoff = dt.datetime.now() - dt.timedelta(days=lookback_days)

    try:
        import win32com.client  # type: ignore
    except ImportError:
        log("Chưa cài pywin32 — dùng PowerShell Outlook COM fallback...")
        return scan_outlook_via_powershell(config, seen_ids)

    try:
        outlook = win32com.client.Dispatch("Outlook.Application")
        namespace = outlook.GetNamespace("MAPI")
    except Exception as exc:
        log(f"Lỗi kết nối Outlook Desktop COM: {exc}")
        return [], []

    collected: List[Dict[str, Any]] = []
    new_entry_ids: List[str] = []

    for fcfg in folders_cfg:
        label = fcfg.get("name", "Quan ly")
        fpath = fcfg.get("folder_path", [])
        default_node = fcfg.get("default_node_id", "ban-quan-doc")

        folder = resolve_outlook_folder(namespace, fpath)
        if folder is None:
            log(f"Không tìm thấy thư mục Outlook '{label}' ({' / '.join(fpath)}).")
            continue

        log(f"Đang quét thư mục Outlook '{label}' ({folder.Name})...")
        try:
            items = folder.Items
            items.Sort("[ReceivedTime]", True)
        except Exception as exc:
            log(f"Lỗi đọc danh sách mail trong '{label}': {exc}")
            continue

        count = 0
        for item in items:
            if count >= 60:
                break
            count += 1
            try:
                # Chỉ lấy MailItem (Class == 43)
                if getattr(item, "Class", None) != 43:
                    continue
                recv_raw = getattr(item, "ReceivedTime", None)
                if recv_raw is not None:
                    recv_dt = dt.datetime(
                        recv_raw.year,
                        recv_raw.month,
                        recv_raw.day,
                        recv_raw.hour,
                        recv_raw.minute,
                        recv_raw.second,
                    )
                    if recv_dt < cutoff:
                        break
                    recv_iso = recv_dt.isoformat()
                else:
                    recv_iso = dt.datetime.now().isoformat()

                entry_id = str(getattr(item, "EntryID", "")).strip()
                if not entry_id or entry_id in seen_ids:
                    continue

                subject = str(getattr(item, "Subject", "")).strip()
                if not subject:
                    continue
                sender = str(getattr(item, "SenderName", "")).strip()
                body = str(getattr(item, "Body", "") or "")
                snippet = " ".join(body.split())[:600]

                node_id = infer_node_id(subject, snippet, default_node, rules)
                priority = "high" if any(k in subject.lower() for k in ("khẩn", "gấp", "urgent", "sự cố", "dừng máy")) else "medium"

                collected.append(
                    {
                        "entryId": entry_id,
                        "subject": subject,
                        "sender": sender,
                        "snippet": snippet,
                        "receivedAt": recv_iso,
                        "folderName": label,
                        "nodeId": node_id,
                        "priority": priority,
                        "dueDate": "",
                    }
                )
                new_entry_ids.append(entry_id)
            except Exception as exc:
                log(f"Bỏ qua 1 mail lỗi đọc trong '{label}': {exc}")

    log(f"Phát hiện {len(collected)} mail mới chưa đồng bộ từ Outlook.")
    return collected, new_entry_ids


def safe_xlsx_summary(path: Path) -> str:
    """Đọc tóm tắt nhẹ tên sheet & số dòng (chế độ read_only, không khóa file mạng)."""
    if path.suffix.lower() != ".xlsx" or openpyxl is None:
        return "Đã kiểm tra metadata file."
    wb = None
    try:
        wb = openpyxl.load_workbook(filename=str(path), read_only=True, data_only=True)
        names = wb.sheetnames[:3]
        return f"Sheets: {', '.join(names)}" if names else "File xlsx hợp lệ."
    except PermissionError:
        return "File đang được mở bởi người dùng khác (chỉ lấy metadata)."
    except Exception as exc:
        return f"Chỉ lấy metadata ({type(exc).__name__})."
    finally:
        if wb is not None:
            try:
                wb.close()
            except Exception:
                pass


def scan_z_drive_files(config: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Kiểm tra trạng thái 4 file Excel báo cáo trên ổ mạng Z:."""
    now = dt.datetime.now()
    results: List[Dict[str, Any]] = []

    for fcfg in config.get("z_drive_files", []):
        fid = str(fcfg.get("id", "")).strip()
        name = str(fcfg.get("name", fid)).strip()
        raw_path = str(fcfg.get("path", "")).strip()
        stale_hours = float(fcfg.get("stale_hours", 10))
        path = Path(raw_path)

        if not raw_path or not path.exists():
            results.append(
                {
                    "id": fid,
                    "name": name,
                    "path": raw_path,
                    "exists": False,
                    "status": "missing",
                    "modifiedAt": "",
                    "sizeKb": 0,
                    "staleHours": stale_hours,
                    "summaryNote": "Không tìm thấy file (kiểm tra kết nối ổ Z: hoặc đường dẫn).",
                }
            )
            continue

        try:
            stat = path.stat()
            mod_dt = dt.datetime.fromtimestamp(stat.st_mtime)
            age_hours = (now - mod_dt).total_seconds() / 3600.0
            size_kb = round(stat.st_size / 1024.0, 1)
            status = "fresh" if age_hours <= stale_hours else "stale"
            note = f"Cập nhật cách đây {age_hours:.1f}h • {safe_xlsx_summary(path)}"

            results.append(
                {
                    "id": fid,
                    "name": name,
                    "path": raw_path,
                    "exists": True,
                    "status": status,
                    "modifiedAt": mod_dt.isoformat(),
                    "sizeKb": size_kb,
                    "staleHours": stale_hours,
                    "summaryNote": note,
                }
            )
        except Exception as exc:
            results.append(
                {
                    "id": fid,
                    "name": name,
                    "path": raw_path,
                    "exists": False,
                    "status": "error",
                    "modifiedAt": "",
                    "sizeKb": 0,
                    "staleHours": stale_hours,
                    "summaryNote": f"Lỗi truy cập file: {exc}",
                }
            )

    log(f"Đã quét {len(results)} file Excel trên ổ Z:.")
    return results


def post_to_apps_script(url: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Gửi POST bằng text/plain;charset=utf-8 khớp với backend Google Apps Script."""
    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if requests is not None:
        resp = requests.post(
            url,
            data=body_bytes,
            headers={"Content-Type": "text/plain;charset=utf-8"},
            timeout=45,
            allow_redirects=True,
        )
        resp.raise_for_status()
        return resp.json()

    req = urllib.request.Request(
        url,
        data=body_bytes,
        headers={"Content-Type": "text/plain;charset=utf-8"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_sync_cycle(config: Dict[str, Any], state_path: Path, dry_run: bool = False) -> None:
    url = str(config.get("apps_script_url", "")).strip()
    bridge_key = str(config.get("bridge_api_key", "")).strip()

    state = load_json(state_path, {"seen_entry_ids": []})
    seen_list: List[str] = list(state.get("seen_entry_ids", []))
    seen_set: Set[str] = set(seen_list)

    # 1. Quét Outlook Desktop
    new_mails, new_ids = scan_outlook_folders(config, seen_set)

    # 2. Quét 4 file Excel ổ Z:
    z_files = scan_z_drive_files(config)

    if dry_run:
        log("[DRY-RUN] Không gửi dữ liệu lên Apps Script.")
        print(json.dumps({"outlook_new_count": len(new_mails), "z_files": z_files}, ensure_ascii=False, indent=2))
        return

    if not url or "YOUR_DEPLOYMENT_ID" in url or not bridge_key or "REPLACE_WITH" in bridge_key:
        log("Chưa cấu hình apps_script_url hoặc bridge_api_key thật trong bridge_config.json. Dừng gửi.")
        return

    # Đẩy mail mới (nếu có)
    if new_mails:
        res_mail = post_to_apps_script(
            url,
            {
                "action": "bridge_sync_outlook",
                "bridgeKey": bridge_key,
                "items": new_mails,
            },
        )
        log(f"Đồng bộ Outlook -> Apps Script: {res_mail}")
        if res_mail.get("ok"):
            seen_list.extend(new_ids)
            # Giữ giới hạn kích thước file state
            seen_list = list(dict.fromkeys(seen_list))[-MAX_SEEN_ENTRY_IDS:]
            state["seen_entry_ids"] = seen_list
            state["last_outlook_sync"] = dt.datetime.now().isoformat()

    # Đẩy trạng thái 4 file ổ Z:
    if z_files:
        res_z = post_to_apps_script(
            url,
            {
                "action": "bridge_sync_zfiles",
                "bridgeKey": bridge_key,
                "files": z_files,
            },
        )
        log(f"Đồng bộ ổ Z: -> Apps Script: {res_z}")
        if res_z.get("ok"):
            state["last_zdrive_sync"] = dt.datetime.now().isoformat()

    save_json(state_path, state)


def main() -> int:
    parser = argparse.ArgumentParser(description="VICEM 3D Operational Hub — Local Sync Bridge")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG_PATH, help="Đường dẫn bridge_config.json")
    parser.add_argument("--state", type=Path, default=DEFAULT_STATE_PATH, help="Đường dẫn file lưu EntryID đã quét")
    parser.add_argument("--once", action="store_true", help="Chạy 1 lượt rồi thoát")
    parser.add_argument("--daemon", action="store_true", help="Chạy ngay và lặp định kỳ theo interval_hours")
    parser.add_argument("--dry-run", action="store_true", help="Chỉ quét & in ra console, không gọi API")
    args = parser.parse_args()

    if not args.config.exists():
        log(f"Chưa tìm thấy file cấu hình: {args.config}")
        log("Hãy copy scripts/bridge_config.example.json thành scripts/bridge_config.json và điền thông số thật.")
        return 1

    config = load_json(args.config)
    interval_hours = max(0.5, float(config.get("interval_hours", 2)))

    if args.daemon and not args.once:
        log(f"Khởi động cầu nối chế độ định kỳ (mỗi {interval_hours} giờ). Nhấn Ctrl+C để dừng.")
        while True:
            try:
                run_sync_cycle(config, args.state, dry_run=args.dry_run)
            except Exception as exc:
                log(f"Lỗi vòng đồng bộ: {exc}")
            time.sleep(interval_hours * 3600)
    else:
        run_sync_cycle(config, args.state, dry_run=args.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
