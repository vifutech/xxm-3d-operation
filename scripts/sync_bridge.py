#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
XXM 3D OPERATION — Local Sync Bridge (Outlook Desktop + XHQ / NMBP / QLGH CDP)
==============================================================================
Chạy trên máy trạm Windows nội bộ công ty (có cài Outlook Desktop & Cốc Cốc CDP).

Chức năng:
1. Quét 2 thư mục Outlook của 2 anh quản lý (chống trùng bằng EntryID),
   đẩy mail mới vào cột [Chưa thực hiện] (`todo`) trên Google Sheets.
2. Thu thập thông số sống (read-only) qua Cốc Cốc CDP (cổng 9222):
   - XHQ (`BC_CA_PXXM`): Tồn cuối Clinker & Xi măng (PCB40, XCN, C150, Tổng).
   - NMBP (`/DanhSach/index`): Xe chờ Tro bay, Xe chờ nhận Clinker (HT1 / Bán).
   - QLGH (`bai-xuat-hang-3d`): Xe chờ nhận Xi măng (Bao / Xá / tấn / chờ TB).
   và đẩy lên backend Apps Script (`action: bridge_sync_telemetry`).
3. Chỉ quét file Excel ổ Z: nếu `z_drive_files` trong `bridge_config.json` không rỗng.
4. Chế độ `--serve`: mở API cục bộ an toàn tại `http://127.0.0.1:8788` để giao diện
   web gọi nút "Làm mới ngay" hoặc "Mở trang đăng nhập 1 lần" trên Cốc Cốc.

Cách dùng:
    python scripts/sync_bridge.py --once
    python scripts/sync_bridge.py --once --dry-run
    python scripts/sync_bridge.py --daemon
    python scripts/sync_bridge.py --serve
"""

from __future__ import annotations

import argparse
import base64
import concurrent.futures
import datetime as dt
import http.cookiejar
import http.server
import io
import json
import os
import re
import secrets
import shutil
import socket
import socketserver
import ssl
import struct
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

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

PORTAL_URLS = {
    "xhq": "https://xhq.vicemhatien.vn/indx/sv/#::HaTien1/B%25C3%25ACnh%25C2%25A0Ph%25C6%25B0%25E1%25BB%259Bc/S%25E1%25BA%25A3n%25C2%25A0Xu%25E1%25BA%25A5t/Nghi%25E1%25BB%2581n%25C2%25A0Xi/BC_CA_PXXM/~BC_CA_PXXM_Report",
    "nmbp": "https://nmbp.vicemhatien.vn/DanhSach/index",
    "qlgh": "https://qlgh.vicemhatien.com.vn/ords/r/ereport/ereport/bai-xuat-hang-3d",
}

XHQ_DIRECT_REPORT_URL = (
    "https://xhq.vicemhatien.vn/ReportServer/Pages/ReportViewer.aspx?"
    "%2fNH%C3%80+M%C3%81Y+B%C3%8CNH+PH%C6%AF%E1%BB%9AC%2f"
    "B%C3%A1o+c%C3%A1o+s%E1%BA%A3n+xu%E1%BA%A5t+c%C3%A1c+ph%C3%A2n+x%C6%B0%E1%BB%9Fng%2f"
    "BC_CA_PXXM&rs:Command=Render"
)

ALLOWED_CORS_ORIGINS = {
    "https://vifutech.github.io",
    "http://127.0.0.1:8787",
    "http://localhost:8787",
}

_sync_lock = threading.Lock()
_log_lock = threading.Lock()
_json_lock = threading.Lock()
LOG_PATH = SCRIPT_DIR / "sync_bridge.log"


def log(msg: str) -> None:
    ts = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] {msg}"
    with _log_lock:
        try:
            if LOG_PATH.exists() and LOG_PATH.stat().st_size > 2 * 1024 * 1024:
                LOG_PATH.write_text("", encoding="utf-8")
            with LOG_PATH.open("a", encoding="utf-8") as fh:
                fh.write(line + "\n")
        except Exception:
            pass
    if sys.stdout is not None:
        try:
            print(line, flush=True)
        except Exception:
            pass


def load_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    with path.open("r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def save_json(path: Path, data: Any) -> None:
    with _json_lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
        with tmp.open("w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
        tmp.replace(path)


# ==============================================================================
# 1. MINIMAL CDP CLIENT (STDLIB ONLY — KẾT NỐI CỐC CỐC DEBUG PORT 9222)
# ==============================================================================

class CDPClient:
    def __init__(self, ws_url: str, timeout: int = 20):
        if not ws_url.startswith("ws://"):
            raise ValueError(f"URL WebSocket không hợp lệ: {ws_url}")
        rest = ws_url[5:]
        host_port, path = rest.split("/", 1)
        path = "/" + path
        if ":" in host_port:
            host, port_s = host_port.split(":", 1)
            port = int(port_s)
        else:
            host, port = host_port, 80

        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("CDP WebSocket handshake failed")
            buf += chunk
        self._msg_id = 0

    def _send_frame(self, text: str) -> None:
        data = text.encode("utf-8")
        header = bytearray([0x81])
        length = len(data)
        mask = os.urandom(4)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked = bytearray(b ^ mask[i % 4] for i, b in enumerate(data))
        self.sock.sendall(bytes(header) + bytes(masked))

    def _recv_exact(self, n: int) -> bytes:
        buf = bytearray()
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                raise RuntimeError("CDP WebSocket closed")
            buf.extend(chunk)
        return bytes(buf)

    def _recv_frame(self) -> str:
        while True:
            b1, b2 = self._recv_exact(2)
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if masked else None
            payload = self._recv_exact(length)
            if mask:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x8:
                raise RuntimeError("CDP WebSocket closed by remote")
            if opcode in (0x1, 0x2):
                return payload.decode("utf-8", errors="replace")

    def call(self, method: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        self._msg_id += 1
        mid = self._msg_id
        self._send_frame(json.dumps({"id": mid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self._recv_frame())
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError(msg["error"])
                return msg.get("result", {})

    def eval_js(self, expr: str) -> Any:
        res = self.call("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
        if "exceptionDetails" in res:
            raise RuntimeError(res["exceptionDetails"])
        return res.get("result", {}).get("value")

    def close(self) -> None:
        try:
            self.sock.close()
        except Exception:
            pass


def get_cdp_tabs(port: int = 9222) -> List[Dict[str, Any]]:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=3) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception:
        return []


def get_tab_ws(substr: str, port: int = 9222) -> Optional[str]:
    low = substr.lower()
    for t in get_cdp_tabs(port):
        if t.get("type") == "page" and low in (t.get("url") or "").lower():
            return t.get("webSocketDebuggerUrl")
    return None


def open_cdp_tab(url: str, port: int = 9223) -> bool:
    encoded = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=-._~%")
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?{encoded}", method="PUT")
        with urllib.request.urlopen(req, timeout=5) as r:
            return 200 <= r.status < 300
    except Exception:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/new?{encoded}", timeout=5) as r:
                return 200 <= r.status < 300
        except Exception:
            return False


def close_cdp_tab(tab_id: str, port: int = 9223) -> bool:
    if not tab_id:
        return False
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/close/{tab_id}", timeout=4) as r:
            return 200 <= r.status < 300
    except Exception:
        return False


def dedupe_portal_tabs(host_substr: str, port: int = 9223) -> Optional[Dict[str, Any]]:
    """Giữ lại đúng 1 tab cho mỗi host (ưu tiên tab đã có dữ liệu / không phải lỗi 401), đóng các tab trùng dư."""
    low = host_substr.lower()
    matching = [t for t in get_cdp_tabs(port) if t.get("type") == "page" and low in (t.get("url") or "").lower()]
    if not matching:
        return None
    if len(matching) > 1:
        def _score(tab: Dict[str, Any]) -> int:
            url = (tab.get("url") or "").lower()
            title = (tab.get("title") or "").lower()
            if "401" in title or "unauthorized" in title or url.startswith("chrome-error"):
                return 0
            if "login" in url or "auth/" in url or "sign in" in title:
                return 1
            if "session=" in url or "danhsach" in url or "bc_ca_pxxm" in url:
                return 3
            return 2

        matching.sort(key=_score, reverse=True)
        for extra in matching[1:]:
            close_cdp_tab(str(extra.get("id") or ""), port)
        log(f"Đã dọn {len(matching) - 1} tab trùng cho {host_substr} trên CDP {port}.")
    return matching[0]


def dedupe_all_portals(port: int = 9223) -> None:
    for host in ("xhq.vicemhatien.vn", "nmbp.vicemhatien.vn", "qlgh.vicemhatien.com.vn"):
        dedupe_portal_tabs(host, port)


def navigate_with_http_auth(ws: str, url: str, username: str, password: str, max_wait: float = 14.0) -> str:
    """Điều hướng URL có xác thực HTTP NTLM/Negotiate (vd: XHQ) qua CDP Fetch.authRequired."""
    c = None
    auth_attempts: Dict[str, int] = {}
    try:
        c = CDPClient(ws, timeout=20)
        c.call("Page.enable")
        c.call("Fetch.enable", {
            "patterns": [{"urlPattern": "*xhq.vicemhatien.vn*", "requestStage": "Request"}],
            "handleAuthRequests": True,
        })
        c._msg_id += 1
        nav_id = c._msg_id
        c._send_frame(json.dumps({"id": nav_id, "method": "Page.navigate", "params": {"url": url}}))

        c.sock.settimeout(0.6)
        deadline = time.monotonic() + max_wait
        auth_failed = False

        while time.monotonic() < deadline:
            try:
                raw = c._recv_frame()
            except socket.timeout:
                continue
            except Exception:
                break
            try:
                msg = json.loads(raw)
            except Exception:
                continue
            method = msg.get("method")
            params = msg.get("params") or {}
            if method == "Fetch.requestPaused":
                rid = params.get("requestId")
                if rid:
                    c._msg_id += 1
                    c._send_frame(json.dumps({"id": c._msg_id, "method": "Fetch.continueRequest", "params": {"requestId": rid}}))
            elif method == "Fetch.authRequired":
                rid = params.get("requestId")
                if not rid:
                    continue
                req_url = str((params.get("request") or {}).get("url") or "")
                origin_key = urllib.parse.urlparse(req_url).netloc or "xhq"
                auth_attempts[origin_key] = auth_attempts.get(origin_key, 0) + 1
                if auth_attempts[origin_key] <= 3:
                    resp_obj = {"response": "ProvideCredentials", "username": username, "password": password}
                else:
                    auth_failed = True
                    resp_obj = {"response": "CancelAuth"}
                c._msg_id += 1
                c._send_frame(json.dumps({
                    "id": c._msg_id,
                    "method": "Fetch.continueWithAuth",
                    "params": {"requestId": rid, "authChallengeResponse": resp_obj},
                }))
                if auth_failed:
                    break

        c.sock.settimeout(15)
        try:
            c.call("Fetch.disable")
        except Exception:
            pass
        return "auth_failed" if auth_failed else "ok"
    except Exception as exc:
        log(f"Lỗi navigate_with_http_auth: {exc}")
        return "error"
    finally:
        if c:
            c.close()


def find_chromium_executable() -> Optional[str]:
    candidates = [
        os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "CocCoc", "Browser", "Application", "browser.exe"),
        os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "CocCoc", "Browser", "Application", "browser.exe"),
    ]
    for p in candidates:
        if p and os.path.exists(p):
            return p
    return None


def ensure_headless_browser(port: int = 9223) -> bool:
    """Khởi chạy trình duyệt ẩn (--headless=new) riêng biệt, không hiện trên Taskbar."""
    if get_cdp_tabs(port):
        return True
    exe = find_chromium_executable()
    if not exe:
        log("Không tìm thấy Chrome/Edge/Cốc Cốc để chạy trình duyệt ẩn.")
        return False

    profile_dir = os.path.join(os.environ.get("LOCALAPPDATA", str(SCRIPT_DIR)), "XXM_3D_Bridge_Profile")
    os.makedirs(profile_dir, exist_ok=True)
    args = [
        exe,
        "--headless=new",
        f"--remote-debugging-port={port}",
        f"--user-data-dir={profile_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--auth-server-allowlist=*.vicemhatien.vn,*.vicemhatien.com.vn",
        "--window-size=1440,900",
        "about:blank",
    ]
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        subprocess.Popen(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creationflags,
        )
    except Exception as exc:
        log(f"Không thể khởi động trình duyệt ẩn: {exc}")
        return False

    for _ in range(20):
        time.sleep(0.4)
        if get_cdp_tabs(port):
            log(f"Đã khởi động trình duyệt ẩn riêng tại CDP cổng {port} ({os.path.basename(exe)}).")
            return True
    return False


def ensure_portal_tab_and_login(
    portal_key: str,
    target_url: str,
    host_substr: str,
    config: Dict[str, Any],
    port: int,
) -> Optional[str]:
    """Đảm bảo chỉ có 1 tab portal trong trình duyệt ẩn và tự đăng nhập (hỗ trợ XHQ NTLM, NMBP, QLGH động ?session=)."""
    is_headless = bool(config.get("headless_browser", True))
    if is_headless:
        if not ensure_headless_browser(port):
            return None

    open_url = XHQ_DIRECT_REPORT_URL if (portal_key == "xhq" and is_headless) else target_url

    kept = dedupe_portal_tabs(host_substr, port)
    ws = kept.get("webSocketDebuggerUrl") if kept else None
    if not ws:
        if not open_cdp_tab(open_url, port):
            return None
        for _ in range(20):
            time.sleep(0.45)
            kept = dedupe_portal_tabs(host_substr, port)
            ws = kept.get("webSocketDebuggerUrl") if kept else None
            if ws:
                break
        if not ws:
            return None
        time.sleep(1.5)

    creds = (config.get("portal_credentials") or {}).get(portal_key) or {}
    username = str(creds.get("username") or "").strip()
    password = str(creds.get("password") or "")

    # Trường hợp đặc biệt: XHQ dùng HTTP NTLM/Negotiate (401 Unauthorized)
    # Trên trình duyệt ẩn (headless), mở trực tiếp ReportViewer.aspx để không bị kẹt iframe rỗng trong /indx/sv/
    if portal_key == "xhq":
        direct_url = XHQ_DIRECT_REPORT_URL if is_headless else target_url
        c = None
        need_nav = False
        already_has_report = False
        try:
            c = CDPClient(ws, timeout=15)
            probe_js = r"""(() => {
              const ifr = document.querySelector('iframe');
              let ifrLen = 0;
              try { ifrLen = ifr && ifr.contentDocument && ifr.contentDocument.body ? ifr.contentDocument.body.innerText.length : 0; } catch (e) {}
              const bodyTxt = (document.body && document.body.innerText) || '';
              return {
                href: location.href || '',
                title: document.title || '',
                text: bodyTxt.slice(0, 600),
                hasReport: /NH[ẬA]P\s*-\s*XU[ẤA]T\s*CLINKER/i.test(bodyTxt),
                ifrLen
              };
            })()"""
            state_xhq = c.eval_js(probe_js) or {}
            t_low = (state_xhq.get("title", "") + " " + state_xhq.get("text", "")).lower()
            h_low = state_xhq.get("href", "").lower()

            # Nếu đã ở ReportViewer.aspx nhưng đang render (chưa có 401 và chưa có hasReport), chờ tối đa 6s
            if "reportviewer.aspx" in h_low and "401" not in t_low and "unauthorized" not in t_low and not state_xhq.get("hasReport"):
                for _ in range(12):
                    time.sleep(0.5)
                    state_xhq = c.eval_js(probe_js) or {}
                    t_low = (state_xhq.get("title", "") + " " + state_xhq.get("text", "")).lower()
                    h_low = state_xhq.get("href", "").lower()
                    if state_xhq.get("hasReport") or "401" in t_low or "unauthorized" in t_low or h_low.startswith("chrome-error"):
                        break

            already_has_report = bool(state_xhq.get("hasReport"))
            if "401" in t_low or "unauthorized" in t_low or h_low.startswith("chrome-error"):
                need_nav = True
            elif is_headless and "reportviewer.aspx" not in h_low:
                need_nav = True

            # Nếu đang ở sẵn ReportViewer.aspx với báo cáo đã tải (lần poll 15p tiếp theo), bấm Refresh hoặc reload để lấy số mới
            if is_headless and (not need_nav) and "reportviewer.aspx" in h_low and already_has_report:
                try:
                    clicked_refresh = c.eval_js(
                        r"""(() => {
                          const btn = document.querySelector('input[title*="Refresh" i], a[title*="Refresh" i], input[alt*="Refresh" i]');
                          if (btn) { btn.click(); return true; }
                          return false;
                        })()"""
                    )
                    if not clicked_refresh:
                        c.eval_js("location.reload()")
                except Exception:
                    pass
                time.sleep(2.5)
        except Exception:
            need_nav = True
        finally:
            if c:
                c.close()

        # Chỉ chạy navigate_with_http_auth khi ở chế độ headless (không đụng tab Cốc Cốc fallback 9222)
        if is_headless and need_nav and username and password:
            log("XHQ đang mở & xác thực NTLM trực tiếp ReportViewer...")
            res_auth = navigate_with_http_auth(ws, direct_url, username, password, max_wait=16.0)
            log(f"XHQ navigate_with_http_auth: {res_auth}")
            time.sleep(2.0)
            kept = dedupe_portal_tabs(host_substr, port)
            if kept:
                ws = kept.get("webSocketDebuggerUrl")
        return ws

    # Form-based portals: NMBP & QLGH
    c = None
    try:
        c = CDPClient(ws, timeout=20)
        has_login = c.eval_js(
            """(() => {
              const pw = Array.from(document.querySelectorAll('input[type="password"]'))
                .find(el => el.offsetParent !== null || getComputedStyle(el).display !== 'none');
              return Boolean(pw);
            })()"""
        )
        if has_login and username and password:
            log(f"Phát hiện màn hình đăng nhập {portal_key.upper()} — đang tự động đăng nhập...")
            login_js = (
                """((portal, u, p) => {
                  const setVal = (el, val) => {
                    if (!el) return;
                    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
                    if (desc && desc.set) desc.set.call(el, val);
                    else el.value = val;
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                    el.dispatchEvent(new Event('blur', { bubbles: true }));
                  };
                  let userEl = null, pwEl = null, btn = null;
                  if (portal === 'qlgh') {
                    userEl = document.getElementById('P9999_USERNAME');
                    pwEl = document.getElementById('P9999_PASSWORD');
                    btn = document.getElementById('B1387482843028264') || document.querySelector('button.t-Button--hot, button[type="submit"]');
                  } else if (portal === 'nmbp') {
                    userEl = document.getElementById('UserName');
                    pwEl = document.getElementById('Password');
                    const rem = document.getElementById('RememberMe');
                    if (rem && rem.type === 'checkbox') rem.checked = true;
                  }
                  if (!pwEl) {
                    pwEl = Array.from(document.querySelectorAll('input[type="password"]'))
                      .find(el => el.offsetParent !== null || getComputedStyle(el).display !== 'none');
                  }
                  if (!pwEl) return 'no_pw';
                  const form = pwEl.closest('form') || document;
                  if (!userEl) {
                    userEl = Array.from(form.querySelectorAll('input[type="text"], input[type="email"], input:not([type])'))
                      .find(el => el !== pwEl && el.type !== 'hidden' && (el.offsetParent !== null || getComputedStyle(el).display !== 'none'));
                  }
                  if (!userEl) return 'no_user';
                  setVal(userEl, u);
                  setVal(pwEl, p);
                  if (portal === 'nmbp' && form.tagName === 'FORM') {
                    HTMLFormElement.prototype.submit.call(form);
                    return 'native_submitted';
                  }
                  if (!btn) {
                    btn = Array.from(form.querySelectorAll('button, input[type="submit"], a.btn, .t-Button'))
                      .find(b => b.type === 'submit' || /đăng nhập|login|sign in|log in/i.test((b.innerText || b.value || '').trim()));
                  }
                  if (btn) { btn.click(); return 'clicked'; }
                  if (form.tagName === 'FORM') { HTMLFormElement.prototype.submit.call(form); return 'submitted'; }
                  return 'filled_only';
                })("""
                + json.dumps(portal_key)
                + ", "
                + json.dumps(username)
                + ", "
                + json.dumps(password)
                + ")"
            )
            action_res = c.eval_js(login_js)
            log(f"Kết quả gửi form đăng nhập {portal_key.upper()}: {action_res}")
            logged_in = False
            for _ in range(24):
                time.sleep(0.5)
                try:
                    state_login = c.eval_js(
                        """(() => ({
                          href: location.href || '',
                          hasPw: !!document.querySelector('input[type="password"]')
                        }))()"""
                    ) or {}
                    href_chk = str(state_login.get("href") or "").lower()
                    has_pw_chk = bool(state_login.get("hasPw"))
                    if portal_key == "nmbp":
                        if "auth/login" not in href_chk and not has_pw_chk:
                            logged_in = True
                            break
                    else:
                        if not has_pw_chk:
                            logged_in = True
                            break
                except Exception:
                    # Execution context destroyed khi trình duyệt đang chuyển trang -> tiếp tục chờ
                    continue
            time.sleep(1.0)
            if not logged_in:
                try:
                    still_pw = bool(c.eval_js("!!document.querySelector('input[type=\"password\"]')"))
                except Exception:
                    still_pw = False
                if still_pw:
                    err_txt = ""
                    try:
                        err_txt = str(c.eval_js(
                            """(() => Array.from(document.querySelectorAll('.validation-summary-errors, .text-danger, .alert'))
                              .map(e => (e.innerText || '').trim()).filter(Boolean).join(' | '))()"""
                        ) or "")
                    except Exception:
                        pass
                    if err_txt:
                        log(f"CẢNH BÁO: {portal_key.upper()} vẫn còn ở trang đăng nhập ({err_txt[:180]})")
                    else:
                        log(f"CẢNH BÁO: {portal_key.upper()} vẫn còn ở trang đăng nhập — kiểm tra lại tài khoản/mật khẩu.")

        # Sau khi đăng nhập (hoặc đang giữ session sống), điều hướng đúng trang đích & xử lý ?session= động của QLGH
        href_now = str(c.eval_js("location.href || ''") or "")
        if portal_key == "qlgh" and "login" not in href_now.lower() and "bai-xuat-hang-3d" not in href_now.lower():
            m_sess = re.search(r"[?&]session=(\d+)", href_now)
            dest = f"{PORTAL_URLS['qlgh']}?session={m_sess.group(1)}" if m_sess else PORTAL_URLS["qlgh"]
            log(f"QLGH sau đăng nhập đang ở trang khác — tự chuyển sang {dest}")
            c.eval_js(f"location.href = {json.dumps(dest)}")
            time.sleep(2.5)
        elif portal_key == "nmbp" and "auth/login" not in href_now.lower():
            if "danhsach" not in href_now.lower():
                log("NMBP sau đăng nhập đang ở trang khác — tự chuyển sang /DanhSach/index")
                c.eval_js("location.href = '/DanhSach/index'")
            for _ in range(16):
                try:
                    ready = bool(c.eval_js("!!(window.list_xt && list_xt.$data && Array.isArray(list_xt.$data.data))"))
                    if ready:
                        break
                except Exception:
                    pass
                time.sleep(0.5)

        kept = dedupe_portal_tabs(host_substr, port)
        if kept:
            ws = kept.get("webSocketDebuggerUrl")
    except Exception as exc:
        log(f"Lỗi kiểm tra đăng nhập {portal_key.upper()}: {exc}")
    finally:
        if c:
            c.close()

    return ws


# ==============================================================================
# 2. THU THẬP THÔNG SỐ SỐNG: XHQ, NMBP, QLGH
# ==============================================================================

def _parse_vn_num(raw: Any) -> Optional[float]:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s or s in ("-", "—", "–"):
        return None
    # Loại bỏ ký tự không phải số/dấu
    s = re.sub(r"[^\d.,-]", "", s)
    if not s or s == "-":
        return None
    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            # 1.234,56 -> 1234.56
            s = s.replace(".", "").replace(",", ".")
        else:
            # 48,041.488 -> 48041.488
            s = s.replace(",", "")
    elif "," in s:
        parts = s.split(",")
        if len(parts[-1]) == 3 and all(p.isdigit() for p in parts):
            s = "".join(parts)
        else:
            s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def collect_xhq_telemetry(port: int = 9223, config: Optional[Dict[str, Any]] = None) -> Tuple[Dict[str, Any], Dict[str, Any], str]:
    """Đọc Tồn cuối Clinker & Xi măng từ XHQ BC_CA_PXXM."""
    portal_info: Dict[str, Any] = {"status": "unknown", "note": "", "url": PORTAL_URLS["xhq"]}
    inv: Dict[str, Any] = {
        "clinkerTonCuoi": None,
        "xmPcb40TonCuoi": None,
        "xmXcnTonCuoi": None,
        "xmC150TonCuoi": None,
        "xmTongTonCuoi": None,
    }
    report_date = ""

    ws = ensure_portal_tab_and_login("xhq", PORTAL_URLS["xhq"], "xhq.vicemhatien.vn", config or {}, port)
    if not ws:
        portal_info["status"] = "tab_closed"
        portal_info["note"] = "Không khởi tạo được tab ngầm XHQ"
        return portal_info, inv, report_date

    today_dmy = dt.datetime.now().strftime("%d/%m/%Y")
    js = r"""(async (todayDmy) => {
      const checkAuthFail = () => {
        const href = location.href || '';
        const titleLow = (document.title || '').toLowerCase();
        const bodyLow = ((document.body && document.body.innerText) || '').slice(0, 400).toLowerCase();
        const hasPwd = !!document.querySelector('input[type="password"]');
        return hasPwd || /login|signin/i.test(href) || titleLow.includes('401') || bodyLow.includes('401 - unauthorized') || href.startsWith('chrome-error');
      };

      if (checkAuthFail()) {
        return JSON.stringify({ status: 'login_required', note: 'Cần tài khoản XHQ (NTLM) — nhập ở bảng Quản lý tồn' });
      }

      // Chờ SSRS ReportViewer.aspx render xong (tối đa 12s)
      if (/ReportViewer\.aspx/i.test(location.pathname || '')) {
        const deadline = Date.now() + 12000;
        while (Date.now() < deadline) {
          if (checkAuthFail()) {
            return JSON.stringify({ status: 'login_required', note: 'Cần tài khoản XHQ (NTLM) — nhập ở bảng Quản lý tồn' });
          }
          const t = (document.body && document.body.innerText) || '';
          if (/NH[ẬA]P\s*-\s*XU[ẤA]T\s*CLINKER/i.test(t) && /T[ồo]n\s*cu[ốo]i/i.test(t)) {
            break;
          }
          await new Promise(r => setTimeout(r, 500));
        }
      }

      function parseDoc(doc) {
        const res = { reportDate: '', clinkerTonCuoi: null, xmPcb40TonCuoi: null, xmXcnTonCuoi: null, xmC150TonCuoi: null, xmTongTonCuoi: null };
        const fullTxt = (doc.body && doc.body.innerText) || '';
        const dm = fullTxt.match(/Ng[aà]y:\s*(\d{2}\/\d{2}\/\d{4})/i);
        if (dm) res.reportDate = dm[1];

        const parseNum = (s) => {
          if (!s) return null;
          let t = String(s).trim().replace(/[^\d.,-]/g, '');
          if (!t || t === '-') return null;
          if (t.includes(',') && t.includes('.')) {
            t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
          } else if (t.includes(',')) {
            const p = t.split(',');
            t = (p[p.length - 1].length === 3) ? p.join('') : t.replace(',', '.');
          }
          const n = parseFloat(t);
          return Number.isFinite(n) ? n : null;
        };

        const rows = Array.from(doc.querySelectorAll('table tr'));

        // 1. Clinker Tồn cuối: tìm dòng có Tồn đầu (số > 500) và Tồn cuối ở cuối dòng trong khối I NHẬP - XUẤT CLINKER
        let inClinker = false;
        for (const r of rows) {
          const cells = Array.from(r.children).map(c => (c.innerText || '').trim().replace(/\s+/g, ' '));
          const joined = cells.join(' ');
          if (/NH[ẬA]P\s*-\s*XU[ẤA]T\s*CLINKER/i.test(joined) && joined.length < 120) { inClinker = true; continue; }
          if (/NH[ẬA]P\s*-\s*XU[ẤA]T\s*XI\s*M[ĂA]NG/i.test(joined) && joined.length < 120) { inClinker = false; continue; }
          if (inClinker && cells.length >= 6 && cells.length <= 16) {
            if (/^T[ổo]ng/i.test(cells[0]) || /^T[ổo]ng/i.test(cells[1] || '')) continue;
            const firstNum = parseNum(cells[0]);
            const lastNum = parseNum(cells[cells.length - 1]);
            // Dòng giữa (Ca 2) chứa Tồn đầu (cột đầu rowspan) và Tồn cuối (cột cuối rowspan)
            if (firstNum !== null && firstNum > 500 && lastNum !== null && lastNum > 500) {
              res.clinkerTonCuoi = lastNum;
            }
          }
        }

        // Fallback regex cho Clinker nếu HTML4.0 gộp bảng khác
        if (res.clinkerTonCuoi === null) {
          const idxClk = fullTxt.search(/NH[ẬA]P\s*-\s*XU[ẤA]T\s*CLINKER/i);
          const idxXm = fullTxt.search(/NH[ẬA]P\s*-\s*XU[ẤA]T\s*XI\s*M[ĂA]NG/i);
          if (idxClk >= 0) {
            const slice = fullTxt.slice(idxClk, idxXm > idxClk ? idxXm : idxClk + 2000);
            const nums = (slice.match(/\d{1,3}(?:,\d{3})+\.\d{1,3}/g) || []).map(parseNum).filter(n => n !== null && n > 1000);
            if (nums.length >= 2) res.clinkerTonCuoi = nums[nums.length - 1];
          }
        }

        // 2. Bảng Tồn xi măng (tấn) -> PCB40, XCN, C150, Tổng tồn cuối
        let inStock = false;
        for (const r of rows) {
          const cells = Array.from(r.children).map(c => (c.innerText || '').trim().replace(/\s+/g, ' '));
          const joined = cells.join(' ');
          // Kiểm tra tiêu đề TRƯỚC bộ lọc cells.length > 8 (trong ReportViewer.aspx hàng tiêu đề có 14 cell)
          if (/T[ồo]n\s*xi\s*m[ăa]ng\s*\(t[ấa]n\)/i.test(joined) && joined.length < 160) { inStock = true; continue; }
          if (inStock) {
            if (cells.length > 8) continue;
            if (/^Nh[ậa]p\b/i.test(cells[0]) && cells.length >= 5) {
              const tot = parseNum(cells[cells.length - 1]);
              if (tot !== null && tot > 100) res.xmTongTonCuoi = tot;
            }
            if (/^T[ồo]n\s*cu[ốo]i\b/i.test(cells[0]) && cells.length >= 4) {
              res.xmPcb40TonCuoi = parseNum(cells[1]);
              res.xmXcnTonCuoi = parseNum(cells[2]);
              res.xmC150TonCuoi = parseNum(cells[3]);
              inStock = false;
            }
          }
        }

        if (res.xmTongTonCuoi === null) {
          const parts = [res.xmPcb40TonCuoi, res.xmXcnTonCuoi, res.xmC150TonCuoi].filter(v => v !== null);
          if (parts.length) res.xmTongTonCuoi = Math.round(parts.reduce((a, b) => a + b, 0) * 1000) / 1000;
        }
        return res;
      }

      // 1. Ưu tiên đọc trực tiếp từ document (khi mở thẳng ReportViewer.aspx trên headless 9223)
      const directParsed = parseDoc(document);
      if (directParsed.clinkerTonCuoi !== null || directParsed.xmPcb40TonCuoi !== null) {
        return JSON.stringify({ status: 'ok', method: 'direct_reportviewer', data: directParsed });
      }

      // 2. Đọc trực tiếp từ iframe ReportViewer đang mở (khi dùng /indx/sv/ trên Cốc Cốc 9222)
      // Bỏ qua khi đang ở ReportViewer.aspx để tránh đọc nhầm iframe nội bộ của SSRS (ReportViewerControl_...)
      if (!/ReportViewer\.aspx/i.test(location.pathname || '')) {
        const ifr = document.querySelector('iframe');
        if (ifr && ifr.contentDocument) {
          const parsed = parseDoc(ifr.contentDocument);
          if (parsed.clinkerTonCuoi !== null || parsed.xmPcb40TonCuoi !== null) {
            return JSON.stringify({ status: 'ok', method: 'iframe_dom', data: parsed });
          }
          return JSON.stringify({ status: 'parse_error', note: 'Iframe XHQ chưa tải xong bảng Tồn cuối' });
        }
      }

      // 3. Fallback: fetch HTML4.0 cùng origin báo cáo hôm nay (có timeout 8s để không bao giờ treo)
      try {
        const url = '/ReportServer?%2fNH%C3%80+M%C3%81Y+B%C3%8CNH+PH%C6%AF%E1%BB%9AC%2fB%C3%A1o+c%C3%A1o+s%E1%BA%A3n+xu%E1%BA%A5t+c%C3%A1c+ph%C3%A2n+x%C6%B0%E1%BB%9Fng%2fBC_CA_PXXM&rs:Command=Render&rs:Format=HTML4.0&Date=' + encodeURIComponent(todayDmy);
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 8000);
        try {
          const resp = await fetch(url, { credentials: 'include', signal: ctrl.signal });
          if (resp.ok) {
            const html = await resp.text();
            if (html && html.includes('NHẬP - XUẤT') && !/type=["']password["']/i.test(html)) {
              const doc = new DOMParser().parseFromString(html, 'text/html');
              const parsed = parseDoc(doc);
              if (parsed.clinkerTonCuoi !== null || parsed.xmPcb40TonCuoi !== null) {
                return JSON.stringify({ status: 'ok', method: 'fetch_html4', data: parsed });
              }
            }
          }
        } finally {
          clearTimeout(tid);
        }
      } catch (e) {}

      return JSON.stringify({ status: 'wrong_page', note: 'Mở trang BC_CA_PXXM hoặc kiểm tra tài khoản NTLM XHQ' });
    })(""" + json.dumps(today_dmy) + ")"

    c = None
    try:
        c = CDPClient(ws, timeout=25)
        raw = c.eval_js(js)
        res = json.loads(raw) if raw else {}
        status = res.get("status", "error")
        portal_info["status"] = status
        portal_info["note"] = res.get("note", "")
        if status == "ok" and isinstance(res.get("data"), dict):
            d = res["data"]
            report_date = str(d.get("reportDate") or today_dmy)
            for k in inv:
                if d.get(k) is not None:
                    inv[k] = round(float(d[k]), 3)
            portal_info["note"] = f"Ngày {report_date} ({res.get('method', '')})"
    except Exception as exc:
        portal_info["status"] = "error"
        portal_info["note"] = str(exc)[:180]
    finally:
        if c:
            c.close()

    return portal_info, inv, report_date


_bcsx_cache: Dict[Tuple[str, int, int, str], Dict[str, Optional[float]]] = {}
_bcsx_cache_lock = threading.Lock()


def _bcsx_path_for_date(d: dt.date) -> Path:
    return Path(
        rf"Z:\PHONGBAN\XXM\Z_PUBLIC\BCSX\File báo cáo\Báo cáo ca {d.year}\báo cáo ca tháng {d.month}\BCSX ca XXM T{d.month} mới.xlsx"
    )


def _read_bcsx_sheet_fast(xlsx_path: Path, sheet_name: str) -> Optional[Dict[str, Optional[float]]]:
    """Đọc siêu nhanh ô I17 & hàng 44 (C44:F44) từ file .xlsx bằng zipfile + iterparse (~0.05s)."""
    try:
        st = xlsx_path.stat()
    except OSError:
        return None
    cache_key = (str(xlsx_path), int(st.st_mtime_ns), int(st.st_size), sheet_name)
    with _bcsx_cache_lock:
        if cache_key in _bcsx_cache:
            return dict(_bcsx_cache[cache_key])

    NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    targets = {"I17", "C44", "D44", "E44", "F44"}
    vals: Dict[str, Optional[float]] = {}

    with open(xlsx_path, "rb") as f:
        raw_bytes = f.read()

    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        wb_xml = ET.fromstring(zf.read("xl/workbook.xml"))
        rels_xml = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        rel_map = {el.attrib.get("Id"): el.attrib.get("Target") for el in rels_xml}
        target_file = None
        for sh in wb_xml.findall(f".//{{{NS_MAIN}}}sheet"):
            if (sh.attrib.get("name") or "").strip() == sheet_name:
                rid = sh.attrib.get(f"{{{NS_REL}}}id")
                target_file = rel_map.get(rid)
                break
        if not target_file:
            return None

        ws_path = target_file.lstrip("/")
        if not ws_path.startswith("xl/"):
            ws_path = "xl/" + ws_path

        with zf.open(ws_path) as wf:
            for _, elem in ET.iterparse(wf, events=("end",)):
                if elem.tag == f"{{{NS_MAIN}}}c":
                    ref = elem.attrib.get("r", "")
                    if ref in targets:
                        v_el = elem.find(f"{{{NS_MAIN}}}v")
                        txt = (v_el.text or "").strip() if v_el is not None else ""
                        try:
                            vals[ref] = float(txt) if txt != "" else None
                        except ValueError:
                            vals[ref] = None
                        if len(vals) == len(targets):
                            break
                    elem.clear()

    if vals.get("I17") is None or vals.get("F44") is None:
        try:
            fb = _eval_bcsx_formulas_fallback(xlsx_path, sheet_name, targets)
            for k, v in fb.items():
                if vals.get(k) is None and v is not None:
                    vals[k] = v
        except Exception as exc:
            log(f"Lỗi tính fallback công thức BCSX sheet {sheet_name}: {exc}")

    with _bcsx_cache_lock:
        if len(_bcsx_cache) > 16:
            _bcsx_cache.clear()
        _bcsx_cache[cache_key] = dict(vals)
    return vals


def _col_to_idx(col: str) -> int:
    n = 0
    for ch in col.upper():
        n = n * 26 + (ord(ch) - 64)
    return n


def _idx_to_col(n: int) -> str:
    s = ""
    while n > 0:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def _eval_bcsx_formulas_fallback(xlsx_path: Path, sheet_name: str, targets: Set[str]) -> Dict[str, Optional[float]]:
    """Tự tính lại công thức XML (SUM, +, -, *, /, tham chiếu liên sheet) khi file Excel bị openpyxl lưu mất cache <v>."""
    ns = {
        "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
        "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    }
    sheets: Dict[str, Dict[str, Tuple[Optional[float], Optional[str]]]] = {}
    with zipfile.ZipFile(xlsx_path, "r") as z:
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rmap = {el.attrib["Id"]: el.attrib["Target"] for el in rels}
        names = set(z.namelist())
        for sh in wb.findall(".//m:sheet", ns):
            sname = sh.attrib.get("name", "")
            rid = sh.attrib.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id", "")
            raw_tgt = rmap.get(rid, "")
            tgt = "xl/" + raw_tgt.lstrip("/").replace("xl/", "")
            if tgt not in names:
                continue
            cells: Dict[str, Tuple[Optional[float], Optional[str]]] = {}
            root = ET.fromstring(z.read(tgt))
            for c in root.findall(".//m:c", ns):
                ref = c.attrib.get("r", "").upper()
                t = c.attrib.get("t", "")
                f_el = c.find("m:f", ns)
                v_el = c.find("m:v", ns)
                val: Optional[float] = None
                if t not in ("s", "str") and v_el is not None and v_el.text not in (None, ""):
                    try:
                        val = float(v_el.text)
                    except ValueError:
                        val = None
                formula = f_el.text if (f_el is not None and f_el.text) else None
                if val is not None or formula:
                    cells[ref] = (val, formula)
            sheets[sname] = cells

    memo: Dict[Tuple[str, str], float] = {}

    def _eval_cell(sname: str, ref: str, depth: int = 0) -> float:
        if depth > 40:
            return 0.0
        clean_ref = ref.replace("$", "").upper()
        key = (sname, clean_ref)
        if key in memo:
            return memo[key]
        cell = sheets.get(sname, {}).get(clean_ref)
        if not cell:
            return 0.0
        val, formula = cell
        if val is not None:
            memo[key] = val
            return val
        if not formula:
            return 0.0
        res = _eval_expr(sname, formula, depth + 1)
        memo[key] = res
        return res

    def _eval_expr(sname: str, expr: str, depth: int) -> float:
        expr = expr.strip().lstrip("=")

        def _repl_sum(m: re.Match[str]) -> str:
            total = 0.0
            for part in m.group(1).split(","):
                part = part.strip()
                if ":" in part:
                    a, b = part.split(":", 1)
                    sh = sname
                    if "!" in a:
                        sh, a = a.rsplit("!", 1)
                        sh = sh.strip("'")
                    if "!" in b:
                        _, b = b.rsplit("!", 1)
                    ma = re.match(r"\$?([A-Z]+)\$?(\d+)", a.upper())
                    mb = re.match(r"\$?([A-Z]+)\$?(\d+)", b.upper())
                    if ma and mb:
                        c1, r1 = _col_to_idx(ma.group(1)), int(ma.group(2))
                        c2, r2 = _col_to_idx(mb.group(1)), int(mb.group(2))
                        for cc in range(min(c1, c2), max(c1, c2) + 1):
                            for rr in range(min(r1, r2), max(r1, r2) + 1):
                                total += _eval_cell(sh, f"{_idx_to_col(cc)}{rr}", depth)
                else:
                    total += _eval_expr(sname, part, depth)
            return str(total)

        expr = re.sub(r"SUM\(([^()]*)\)", _repl_sum, expr, flags=re.I)
        expr = re.sub(r"'([^']+)'!\$?([A-Z]+)\$?(\d+)", lambda m: str(_eval_cell(m.group(1), m.group(2) + m.group(3), depth)), expr)
        expr = re.sub(r"([A-Za-z0-9_]+)!\$?([A-Z]+)\$?(\d+)", lambda m: str(_eval_cell(m.group(1), m.group(2) + m.group(3), depth)), expr)
        expr = re.sub(r"\b\$?([A-Z]{1,3})\$?(\d+)\b", lambda m: str(_eval_cell(sname, m.group(1) + m.group(2), depth)), expr)
        if not re.match(r"^[0-9eE+\-*/().\s]+$", expr):
            return 0.0
        try:
            return float(eval(expr, {"__builtins__": {}}, {}))
        except Exception:
            return 0.0

    out: Dict[str, Optional[float]] = {k: None for k in targets}
    if sheet_name not in sheets:
        return out
    for t in targets:
        if t in sheets[sheet_name]:
            out[t] = _eval_cell(sheet_name, t)
    return out


def collect_bcsx_inventory(config: Optional[Dict[str, Any]] = None, force_reload: bool = False) -> Tuple[Dict[str, Any], Dict[str, Any], str]:
    """Đọc Tồn Clinker (I17) & Tồn cuối Xi măng (hàng 44: C44=PCB40, D44=XCN, E44=C150, F44=Tổng) từ BCSX ca XXM."""
    if force_reload:
        with _bcsx_cache_lock:
            _bcsx_cache.clear()
    now = dt.datetime.now()
    # Trước 07:00 sáng (vd: 06:00) -> đang xem Ca 3 của ngày hôm trước
    target_date = (now.date() - dt.timedelta(days=1)) if now.hour < 7 else now.date()
    inv: Dict[str, Any] = {
        "clinkerTonCuoi": None,
        "xmPcb40TonCuoi": None,
        "xmXcnTonCuoi": None,
        "xmC150TonCuoi": None,
        "xmTongTonCuoi": None,
    }
    portal_info: Dict[str, Any] = {"status": "error", "note": "", "url": ""}
    report_date = target_date.strftime("%d/%m/%Y")

    def _has_any(d: Optional[Dict[str, Optional[float]]]) -> bool:
        return bool(d) and (d.get("I17") is not None and float(d["I17"]) > 0)

    try:
        used_date = target_date
        is_fallback = False
        xlsx_path = _bcsx_path_for_date(target_date)
        vals = _read_bcsx_sheet_fast(xlsx_path, f"{target_date.day:02d}")
        if not _has_any(vals):
            prev_date = target_date - dt.timedelta(days=1)
            prev_vals = _read_bcsx_sheet_fast(_bcsx_path_for_date(prev_date), f"{prev_date.day:02d}")
            if _has_any(prev_vals):
                vals = prev_vals
                used_date = prev_date
                is_fallback = True

        if not _has_any(vals):
            portal_info["status"] = "error"
            portal_info["note"] = f"Không đọc được sheet {target_date.day:02d} trong BCSX ca XXM T{target_date.month}"
            return portal_info, inv, report_date

        assert vals is not None
        report_date = used_date.strftime("%d/%m/%Y")
        inv["clinkerTonCuoi"] = round(vals["I17"], 3) if vals.get("I17") is not None else None
        inv["xmPcb40TonCuoi"] = round(vals["C44"], 3) if vals.get("C44") is not None else None
        inv["xmXcnTonCuoi"] = round(vals["D44"], 3) if vals.get("D44") is not None else None
        inv["xmC150TonCuoi"] = round(vals["E44"], 3) if vals.get("E44") is not None else None
        if vals.get("F44") is not None:
            inv["xmTongTonCuoi"] = round(vals["F44"], 3)
        else:
            parts = [inv["xmPcb40TonCuoi"], inv["xmXcnTonCuoi"], inv["xmC150TonCuoi"]]
            non_null = [v for v in parts if v is not None]
            if non_null:
                inv["xmTongTonCuoi"] = round(sum(non_null), 3)

        ca_note = " (Ca 3 hôm trước)" if now.hour < 7 and not is_fallback else (" (tạm)" if is_fallback else "")
        portal_info = {
            "status": "ok",
            "note": f"BCSX ca XXM T{used_date.month} • Sheet {used_date.day:02d}{ca_note}",
            "url": "",
        }
    except Exception as exc:
        portal_info["status"] = "error"
        portal_info["note"] = str(exc)[:180]
    return portal_info, inv, report_date


_nmbp_cookie_cache: Dict[str, Any] = {"cookie": ""}
_nmbp_cookie_lock = threading.Lock()


def _nmbp_login_http(config: Dict[str, Any]) -> str:
    """Đăng nhập NMBP trực tiếp bằng HTTP POST (~0.3s) để lấy cookie phiên sống."""
    creds = (config.get("portal_credentials") or {}).get("nmbp") or {}
    username = str(creds.get("username") or "").strip()
    password = str(creds.get("password") or "")
    if not username or not password:
        return ""
    ctx = ssl._create_unverified_context()
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(
        urllib.request.HTTPSHandler(context=ctx),
        urllib.request.HTTPCookieProcessor(cj),
    )
    login_url = "https://nmbp.vicemhatien.vn/Auth/Login?ReturnUrl=%2FDanhSach%2Findex"
    with opener.open(login_url, timeout=8) as r:
        html = r.read().decode("utf-8", errors="ignore")
    m = re.search(r'name="__RequestVerificationToken"[^>]*value="([^"]+)"', html)
    token = m.group(1) if m else ""
    form_data = urllib.parse.urlencode({
        "UserName": username,
        "Password": password,
        "RememberMe": "true",
        "ReturnUrl": "/DanhSach/index",
        "__RequestVerificationToken": token,
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://nmbp.vicemhatien.vn/Auth/Login",
        data=form_data,
        headers={"Content-Type": "application/x-www-form-urlencoded", "Referer": login_url},
        method="POST",
    )
    with opener.open(req, timeout=8) as resp:
        final_url = resp.geturl() or ""
    if "auth/login" in final_url.lower():
        return ""
    return "; ".join(f"{ck.name}={ck.value}" for ck in cj)


def _nmbp_get_cookie(port: int, config: Dict[str, Any], force_refresh: bool = False) -> str:
    with _nmbp_cookie_lock:
        if (not force_refresh) and _nmbp_cookie_cache.get("cookie"):
            return str(_nmbp_cookie_cache["cookie"])
    cookie = ""
    if not force_refresh:
        try:
            ws = get_tab_ws("nmbp.vicemhatien.vn", port)
            if ws:
                c = CDPClient(ws, timeout=5)
                try:
                    ck = c.call("Network.getCookies", {"urls": ["https://nmbp.vicemhatien.vn"]})
                    cookies = ck.get("cookies", [])
                    cookie = "; ".join(f"{x['name']}={x['value']}" for x in cookies if x.get("name"))
                finally:
                    c.close()
        except Exception:
            cookie = ""
    if (not cookie) or force_refresh:
        try:
            cookie = _nmbp_login_http(config)
        except Exception:
            cookie = ""
    if cookie:
        with _nmbp_cookie_lock:
            _nmbp_cookie_cache["cookie"] = cookie
    return cookie


def _nmbp_post_json(url: str, payload: Dict[str, Any], cookie: str, timeout: float = 7.0) -> Tuple[bool, Any]:
    ctx = ssl._create_unverified_context()
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "Cookie": cookie},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, context=ctx, timeout=timeout) as r:
            final_url = (r.geturl() or "").lower()
            raw = r.read().decode("utf-8", errors="ignore")
            if "auth/login" in final_url or not raw.strip().startswith("{"):
                return False, "login_required"
            return True, json.loads(raw)
    except Exception as exc:
        msg = str(exc)
        if "401" in msg or "403" in msg:
            return False, "login_required"
        return False, msg


def collect_nmbp_telemetry(port: int = 9223, config: Optional[Dict[str, Any]] = None) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Đọc siêu nhanh (~0.5–0.8s) xe chờ Tro bay (lọc từng NPP: Cân lần 1 / Đã xếp lượt) & Clinker từ NMBP API trực tiếp."""
    cfg = config or {}
    portal_info: Dict[str, Any] = {"status": "unknown", "note": "", "url": PORTAL_URLS["nmbp"]}
    q: Dict[str, Any] = {
        "xeChoTroBay": None,
        "troBayByNpp": [],
        "troBayDetail": "",
        "xeChoClinker": None,
        "clinkerHt1": None,
        "clinkerBan": None,
        "clinkerDetail": "",
    }

    list_url = "https://nmbp.vicemhatien.vn/DanhSach/PostData_ListXepTai"
    detail_url = "https://nmbp.vicemhatien.vn/DanhSach/PostData_DanhSachChiTietXepTai"

    cookie = _nmbp_get_cookie(port, cfg, force_refresh=False)
    if not cookie:
        portal_info["status"] = "login_required"
        portal_info["note"] = "Chưa có phiên đăng nhập NMBP — kiểm tra tài khoản trong kết nối ngầm"
        return portal_info, q

    ok, list_data = _nmbp_post_json(list_url, {}, cookie, timeout=7.0)
    if (not ok) and list_data == "login_required":
        cookie = _nmbp_get_cookie(port, cfg, force_refresh=True)
        if cookie:
            ok, list_data = _nmbp_post_json(list_url, {}, cookie, timeout=7.0)

    if not ok:
        portal_info["status"] = "login_required" if list_data == "login_required" else "error"
        portal_info["note"] = "Phiên NMBP hết hạn — kiểm tra lại tài khoản/mật khẩu" if list_data == "login_required" else str(list_data)[:180]
        return portal_info, q

    all_rows = list_data.get("items") if isinstance(list_data, dict) else []
    rows = [r for r in (all_rows or []) if isinstance(r, dict) and r.get("deleted") is not True and r.get("actived") is not False]

    clk_ht1 = 0
    clk_ban = 0
    tb_rows: List[Dict[str, Any]] = []
    nmbp_active: List[Dict[str, Any]] = []
    for r in rows:
        item_raw = str(r.get("itemName") or "").strip()
        item = item_raw.upper()
        cust_raw = str(r.get("customerNames") or "").strip()
        m_veh = re.match(r"^\s*(\d+)\s*/\s*(\d+)\s*$", str(r.get("numberVehicle") or ""))
        called, reg = (int(m_veh.group(1)), int(m_veh.group(2))) if m_veh else (0, 0)
        wait = max(0, reg - called)
        if item_raw and (reg > 0 or called > 0) and len(nmbp_active) < 15:
            nmbp_active.append({
                "item": item_raw[:70],
                "customers": cust_raw[:80],
                "called": called,
                "reg": reg,
                "wait": wait,
            })
        if "CLINKER" in item:
            cust = cust_raw.upper()
            codes = r.get("customerCodes") if isinstance(r.get("customerCodes"), list) else []
            if "VICEM HÀ TIÊN" in cust or "0301446422" in codes:
                clk_ht1 += wait
            else:
                clk_ban += wait
        elif "TRO BAY" in item:
            tb_rows.append(r)

    npp_map: Dict[str, Dict[str, Any]] = {}
    tb_wait = 0
    detail_errors = 0
    rx_exclude = re.compile(r"cân\s*lần\s*2|ra\s*cổng|hủy|huỷ|hoàn\s*thành", re.I)
    rx_wait = re.compile(r"cân\s*lần\s*1|đã\s*xếp\s*lượt", re.I)
    rx_cl1 = re.compile(r"cân\s*lần\s*1", re.I)
    rx_dxl = re.compile(r"đã\s*xếp\s*lượt", re.I)

    def _fetch_detail(row: Dict[str, Any]) -> Tuple[Dict[str, Any], List[Dict[str, Any]], bool]:
        ok_d, data_d = _nmbp_post_json(detail_url, row, cookie, timeout=6.0)
        if ok_d and isinstance(data_d, dict):
            return row, list(data_d.get("items") or []), False
        return row, [], True

    if tb_rows:
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(tb_rows))) as pool:
            for row, items, had_err in pool.map(_fetch_detail, tb_rows):
                if had_err:
                    detail_errors += 1
                    continue
                fb_npp = str(row.get("customerNames") or "Không rõ NPP").strip()
                for it in items:
                    st = str(it.get("carStateName") or "").strip()
                    st_low = st.lower()
                    code = it.get("carState")
                    if rx_exclude.search(st_low):
                        continue
                    is_wait = bool(rx_wait.search(st_low)) or (not st_low and code in (2, 7))
                    if not is_wait:
                        continue
                    npp = str(it.get("customerName") or fb_npp or "Không rõ NPP").strip()
                    if npp not in npp_map:
                        npp_map[npp] = {"name": npp, "count": 0, "canLan1": 0, "daXepLuot": 0}
                    npp_map[npp]["count"] += 1
                    if rx_cl1.search(st_low) or (not st_low and code == 7):
                        npp_map[npp]["canLan1"] += 1
                    elif rx_dxl.search(st_low) or (not st_low and code == 2):
                        npp_map[npp]["daXepLuot"] += 1
                    tb_wait += 1

    tb_by_npp = sorted(npp_map.values(), key=lambda x: (-x["count"], x["name"]))
    q["xeChoClinker"] = clk_ht1 + clk_ban
    q["clinkerHt1"] = clk_ht1
    q["clinkerBan"] = clk_ban
    q["clinkerDetail"] = f"HT1: {clk_ht1} • Bán: {clk_ban}"
    q["xeChoTroBay"] = tb_wait
    q["troBayByNpp"] = tb_by_npp
    q["troBayDetail"] = " • ".join(f"{x['name']}: {x['canLan1']}/{x['daXepLuot']}" for x in tb_by_npp) if tb_by_npp else "Không có xe chờ"
    q["_extraNmbp"] = {"nmbpActive": nmbp_active}
    err_note = f" (lỗi {detail_errors} NPP)" if detail_errors else ""
    portal_info["status"] = "ok"
    portal_info["note"] = f"Đọc {len(rows)} dòng • Tro bay {tb_wait} xe{err_note}"
    return portal_info, q


_qlgh_session_cache: Dict[str, Any] = {"opener": None, "sess": "", "step": "40", "referer": ""}
_qlgh_session_lock = threading.Lock()


def _qlgh_login_http(config: Dict[str, Any]) -> Tuple[Optional[Any], str, str, str]:
    """Đăng nhập QLGH Oracle APEX trực tiếp bằng HTTP (~0.4s), KHÔNG cần mở trình duyệt Chrome 3D."""
    creds = (config.get("portal_credentials") or {}).get("qlgh") or {}
    username = str(creds.get("username") or "").strip()
    password = str(creds.get("password") or "")
    if not username or not password:
        return None, "", "40", ""

    import html as htmllib

    ctx = ssl._create_unverified_context()
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(
        urllib.request.HTTPSHandler(context=ctx),
        urllib.request.HTTPCookieProcessor(cj),
    )
    opener.addheaders = [(
        "User-Agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    )]

    with opener.open(PORTAL_URLS["qlgh"], timeout=10) as r:
        login_url = r.geturl()
        page_html = r.read().decode("utf-8", errors="ignore")

    if "login" not in login_url.lower() and "P9999_USERNAME" not in page_html:
        m_s = re.search(r"[?&]session=(\d+)", login_url)
        m_step = re.search(r'id="pFlowStepId"[^>]*value="(\d+)"', page_html)
        return opener, (m_s.group(1) if m_s else ""), (m_step.group(1) if m_step else "40"), login_url

    def _val(name: str) -> str:
        m = re.search(rf'<input[^>]+(?:name|id)="{re.escape(name)}"[^>]*>', page_html)
        if not m:
            return ""
        mv = re.search(r'value="([^"]*)"', m.group(0))
        return htmllib.unescape(mv.group(1)) if mv else ""

    m_form = re.search(r'<form[^>]+action="([^"]+)"', page_html)
    accept_url = urllib.parse.urljoin("https://qlgh.vicemhatien.com.vn/ords/", htmllib.unescape(m_form.group(1))) if m_form else login_url

    p_flow_id = _val("p_flow_id") or "109"
    p_step_id = _val("p_flow_step_id") or "9999"
    p_instance = _val("p_instance")
    p_sub_id = _val("p_page_submission_id")
    p_salt = _val("pSalt")
    p_protected = _val("pPageItemsProtected")

    p_json_obj = {
        "pageItems": {
            "itemsToSubmit": [
                {"n": "P9999_USERNAME", "v": username},
                {"n": "P9999_PASSWORD", "v": password},
            ],
            "protected": p_protected,
            "rowVersion": "",
        },
        "salt": p_salt,
    }
    post_data = urllib.parse.urlencode({
        "p_flow_id": p_flow_id,
        "p_flow_step_id": p_step_id,
        "p_instance": p_instance,
        "p_debug": "",
        "p_request": "LOGIN",
        "p_reload_on_submit": "S",
        "p_page_submission_id": p_sub_id,
        "p_json": json.dumps(p_json_obj),
    }).encode("utf-8")

    req = urllib.request.Request(
        accept_url,
        data=post_data,
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "Referer": login_url,
            "X-Requested-With": "XMLHttpRequest",
        },
    )
    with opener.open(req, timeout=10) as resp:
        res_txt = resp.read().decode("utf-8", errors="ignore")

    sess = p_instance
    if res_txt.lstrip().startswith("{"):
        j = json.loads(res_txt)
        redir = j.get("redirectURL")
        if not redir:
            return None, "", "40", ""
        m_s = re.search(r"[?&]session=(\d+)", redir)
        if m_s:
            sess = m_s.group(1)

    target_url = f"{PORTAL_URLS['qlgh']}?session={sess}" if sess else PORTAL_URLS["qlgh"]
    with opener.open(target_url, timeout=10) as rp:
        final_url = rp.geturl()
        target_html = rp.read().decode("utf-8", errors="ignore")
    if "login" in final_url.lower():
        return None, "", "40", ""
    m_s2 = re.search(r"[?&]session=(\d+)", final_url)
    if m_s2:
        sess = m_s2.group(1)
    m_step = re.search(r'id="pFlowStepId"[^>]*value="(\d+)"', target_html)
    step = m_step.group(1) if m_step else "40"
    return opener, sess, step, final_url


def _qlgh_fetch_yard(config: Dict[str, Any], force_login: bool = False) -> Optional[Dict[str, Any]]:
    with _qlgh_session_lock:
        opener = None if force_login else _qlgh_session_cache.get("opener")
        sess = "" if force_login else str(_qlgh_session_cache.get("sess") or "")
        step = str(_qlgh_session_cache.get("step") or "40")
        ref = str(_qlgh_session_cache.get("referer") or PORTAL_URLS["qlgh"])

    if opener is None or not sess:
        opener, sess, step, ref = _qlgh_login_http(config)
        if not opener or not sess:
            return None
        with _qlgh_session_lock:
            _qlgh_session_cache.update({"opener": opener, "sess": sess, "step": step, "referer": ref})

    ajax_url = f"https://qlgh.vicemhatien.com.vn/ords/wwv_flow.ajax?p_context=ereport/bai-xuat-hang-3d/{sess}"
    ajax_body = urllib.parse.urlencode({
        "p_flow_id": "109",
        "p_flow_step_id": step,
        "p_instance": sess,
        "p_request": "APPLICATION_PROCESS=GET_YARD",
        "x01": "UBP",
    }).encode("utf-8")
    req_ax = urllib.request.Request(
        ajax_url,
        data=ajax_body,
        headers={
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": ref or PORTAL_URLS["qlgh"],
        },
    )
    try:
        with opener.open(req_ax, timeout=8) as rx:
            raw = rx.read().decode("utf-8", errors="ignore")
        if raw.lstrip().startswith("{"):
            return json.loads(raw)
    except Exception:
        pass

    if not force_login:
        return _qlgh_fetch_yard(config, force_login=True)
    return None


def _parse_qlgh_ts(raw: Any) -> Optional[dt.datetime]:
    if not raw:
        return None
    s = str(raw).strip()
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S.%f"):
        try:
            return dt.datetime.strptime(s[:26], fmt)
        except ValueError:
            continue
    return None


def _fmt_dur_vn(minutes: float) -> str:
    m = max(0, int(minutes))
    if m < 60:
        return f"{m}'"
    if m < 1440:
        return f"{m // 60} giờ {m % 60}'"
    return f"{m // 1440} ngày {(m % 1440) // 60} giờ {m % 60}'"


def collect_qlgh_telemetry(
    port: int = 9223,
    config: Optional[Dict[str, Any]] = None,
    force_reload: bool = False,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Đọc siêu nhẹ (~0.3s, 0% CPU) xe chờ nhận Xi măng từ QLGH qua APEX JSON API GET_YARD."""
    cfg = config or {}
    portal_info: Dict[str, Any] = {"status": "unknown", "note": "", "url": PORTAL_URLS["qlgh"]}
    q: Dict[str, Any] = {
        "xeChoXiMang": None,
        "xiMangDetail": "",
        "xiMangTongNhaMay": None,
        "xiMangDangNhan": None,
        "xiMangChoCanRa": None,
        "xiMangCho180p": None,
        "xiMangChoTB": "",
    }

    try:
        data = _qlgh_fetch_yard(cfg, force_login=False)
        if not data or not isinstance(data.get("lines"), list):
            portal_info["status"] = "login_required"
            portal_info["note"] = "Đăng nhập QLGH chưa thành công — kiểm tra tài khoản/mật khẩu"
            return portal_info, q

        lines = [ln for ln in data["lines"] if isinstance(ln, dict)]
        now_dt = _parse_qlgh_ts(data.get("now")) or dt.datetime.now()
        snap_dt = _parse_qlgh_ts(data.get("snapshot"))

        # Gộp các dòng đơn hàng theo từng xe (ln["key"]) giống hệt yard3d.js
        # Dùng vehStatus cấp xe + thứ tự ưu tiên trạng thái để tránh xe 2 đơn bị gán nhầm trạng thái dòng đầu
        status_rank = {"RECEIVED": 5, "PRINTED": 4, "PRINTING": 3, "RECEIVING": 2, "GATE": 1, "": 0}
        vehicles: Dict[str, Dict[str, Any]] = {}
        for ln in lines:
            vkey = str(ln.get("key") or ln.get("plate") or id(ln))
            qty = float(ln.get("qty") or ln.get("tons") or 0)
            st_raw = str(ln.get("vehStatus") or ln.get("effStatus") or ln.get("status") or "").upper().strip()
            water = str(ln.get("water") or "N").upper() == "Y"
            bulk = str(ln.get("bulk") or "N").upper() == "Y"
            suspect = str(ln.get("suspect") or ln.get("isSuspect") or "N").upper() == "Y"
            wb_in = _parse_qlgh_ts(ln.get("wbInAt") or ln.get("wbIn"))
            sms_dt = _parse_qlgh_ts(ln.get("lastSmsAt") or ln.get("smsAt"))
            voice_dt = _parse_qlgh_ts(ln.get("lastVoiceAt") or ln.get("callAt"))
            call_dt = max((d for d in (sms_dt, voice_dt) if d is not None), default=None)
            bay_id = ln.get("bayId")
            has_bay = bay_id is not None and str(bay_id).strip() not in ("", "-1")

            if vkey not in vehicles:
                vehicles[vkey] = {
                    "plate": str(ln.get("plate") or vkey.split("|")[1] if "|" in vkey else vkey).strip(),
                    "customer": str(ln.get("customer") or "").strip(),
                    "product": str(ln.get("product") or "").strip(),
                    "status": st_raw,
                    "water": water,
                    "bulk": bulk,
                    "suspect": suspect,
                    "tons": qty,
                    "wbIn": wb_in,
                    "call": call_dt,
                    "hasBay": has_bay,
                }
            else:
                v = vehicles[vkey]
                if status_rank.get(st_raw, 0) > status_rank.get(v["status"], 0):
                    v["status"] = st_raw
                v["tons"] += qty
                v["bulk"] = v["bulk"] or bulk
                v["suspect"] = v["suspect"] or suspect
                v["hasBay"] = v["hasBay"] or has_bay
                if not v["customer"] and ln.get("customer"):
                    v["customer"] = str(ln.get("customer")).strip()
                if not v["product"] and ln.get("product"):
                    v["product"] = str(ln.get("product")).strip()
                if v["wbIn"] is None and wb_in is not None:
                    v["wbIn"] = wb_in
                if call_dt is not None and (v["call"] is None or call_dt > v["call"]):
                    v["call"] = call_dt

        gate_cnt = 0
        lot_vehs: List[Dict[str, Any]] = []
        called_cnt = 0
        bay_cnt = 0
        exit_cnt = 0
        plant_vehs: List[Dict[str, Any]] = []
        wait_mins: List[float] = []

        for v in vehicles.values():
            st = v["status"]
            if st == "RECEIVED":
                continue

            plant_vehs.append(v)
            wb_in = v["wbIn"]
            if st in ("RECEIVING", "PRINTING") and wb_in is not None:
                wait_mins.append(max(0.0, (now_dt - wb_in).total_seconds() / 60.0))

            if v["water"]:
                continue

            if st == "PRINTED":
                exit_cnt += 1
            elif st == "PRINTING":
                bay_cnt += 1
            elif st == "RECEIVING":
                if wb_in is None:
                    gate_cnt += 1
                else:
                    call_dt = v["call"]
                    is_called = (not v["bulk"]) and (not v["suspect"]) and (call_dt is not None) and (call_dt >= wb_in)
                    if is_called:
                        called_cnt += 1
                    else:
                        lot_vehs.append(v)
            else:
                gate_cnt += 1

        plant_cnt = len(plant_vehs)
        plant_bao = sum(1 for x in plant_vehs if not x["bulk"] and not x["water"])
        plant_xa = sum(1 for x in plant_vehs if x["bulk"] and not x["water"])
        plant_tons = sum(x["tons"] for x in plant_vehs)

        over_180 = sum(1 for m in wait_mins if m >= 180.0)
        avg_min = round(sum(wait_mins) / len(wait_mins)) if wait_mins else 0

        def _fmt_t(val: float) -> str:
            return f"{val:,.1f}".replace(",", "X").replace(".", ",").replace("X", ".") + " t"

        stage_parts = []
        if gate_cnt > 0:
            stage_parts.append(f"Chờ cân vào {gate_cnt}")
        if len(lot_vehs) > 0:
            stage_parts.append(f"Chờ bãi {len(lot_vehs)}")
        if called_cnt > 0:
            stage_parts.append(f"Đã gọi {called_cnt}")
        if bay_cnt > 0:
            stage_parts.append(f"Đang nhận {bay_cnt}")
        if exit_cnt > 0:
            stage_parts.append(f"Cân ra {exit_cnt}")

        # Khớp chính xác số "Tất cả" trên bảng Bãi xuất hàng 3D của QLGH
        q["xeChoXiMang"] = plant_cnt
        q["xiMangTongNhaMay"] = plant_cnt
        q["xiMangChoBai"] = len(lot_vehs)
        q["xiMangDaGoi"] = called_cnt
        q["xiMangDangNhan"] = bay_cnt
        q["xiMangChoCanRa"] = exit_cnt
        q["xiMangCho180p"] = over_180
        q["xiMangChoTB"] = _fmt_dur_vn(avg_min) if wait_mins else "0'"
        q["xiMangPlantDetail"] = f"Bao {plant_bao} • Xá {plant_xa} • {_fmt_t(plant_tons)}"
        q["xiMangStageDetail"] = " • ".join(stage_parts)
        q["xiMangDetail"] = f"Bao {plant_bao} • Xá {plant_xa} • {_fmt_t(plant_tons)}" if plant_cnt > 0 else "Không có xe trong nhà máy"

        # Trích xuất thêm dữ liệu mở rộng từ JSON GET_YARD (0ms thêm) cho trợ lý ảo
        stage_label_map = {
            "PRINTED": "Chờ cân ra",
            "PRINTING": "Đang nhận",
            "RECEIVING": "Bãi chờ",
            "GATE": "Chờ cân vào",
        }
        top_wait_rows = []
        for v in plant_vehs:
            wm = round(max(0.0, (now_dt - v["wbIn"]).total_seconds() / 60.0)) if v["wbIn"] is not None else 0
            st_vi = stage_label_map.get(v["status"], v["status"])
            if v["status"] == "RECEIVING" and v["wbIn"] is not None and v["call"] is not None and v["call"] >= v["wbIn"] and not v["bulk"] and not v["suspect"]:
                st_vi = "Đã gọi vào máng"
            top_wait_rows.append({
                "plate": v.get("plate", ""),
                "customer": (v.get("customer") or "")[:45],
                "product": (v.get("product") or "")[:36],
                "tons": round(float(v.get("tons") or 0), 1),
                "bulk": bool(v.get("bulk")),
                "stage": st_vi,
                "waitMin": wm,
            })
        top_wait_rows.sort(key=lambda x: -x["waitMin"])
        q["_extraQlgh"] = {
            "qlghTonsToday": round(float(data.get("tonsToday") or 0), 1),
            "qlghTonsBao": round(float(data.get("tonsTodayBao") or 0), 1),
            "qlghTonsXa": round(float(data.get("tonsTodayXa") or 0), 1),
            "qlghActiveBays": len(data.get("bays") or []) if isinstance(data.get("bays"), list) else 0,
            "qlghTopWaiting": top_wait_rows[:10],
        }

        snap_lbl = snap_dt.strftime("%H:%M") if snap_dt else "--:--"
        portal_info["status"] = "ok"
        portal_info["note"] = f"Tải lúc {now_dt.strftime('%H:%M:%S')} · dữ liệu {snap_lbl} (HTTP API)"
    except Exception as exc:
        portal_info["status"] = "error"
        portal_info["note"] = str(exc)[:180]

    return portal_info, q


def collect_all_telemetry(
    config: Dict[str, Any],
    queues_only: bool = False,
    force_reload: bool = False,
) -> Dict[str, Any]:
    port = int(config.get("telemetry_cdp_port", 9223))
    fb_port = int(config.get("fallback_cdp_port", 0) or 0)

    # Chạy SONG SONG BCSX (ổ Z:) + NMBP (HTTP API) + QLGH (9223) để tối đa tốc độ nạp thực tế
    bcsx_info: Dict[str, Any] = {"status": "skipped", "note": "", "url": ""}
    inv: Dict[str, Any] = {}
    report_date = ""
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        fut_bcsx = None if queues_only else pool.submit(collect_bcsx_inventory, config, force_reload)
        fut_nmbp = pool.submit(collect_nmbp_telemetry, port, config)
        fut_qlgh = pool.submit(collect_qlgh_telemetry, port, config, force_reload)

        if fut_bcsx is not None:
            bcsx_info, inv, report_date = fut_bcsx.result()
        nmbp_info, q_nmbp = fut_nmbp.result()
        qlgh_info, q_qlgh = fut_qlgh.result()

    # Fallback sang Cốc Cốc 9222 chỉ khi tab NMBP/QLGH trên trình duyệt ẩn lỗi
    if fb_port and fb_port != port and (nmbp_info.get("status") != "ok" or qlgh_info.get("status") != "ok"):
        if get_cdp_tabs(fb_port):
            fb_cfg = {**config, "headless_browser": False}
            if nmbp_info.get("status") != "ok":
                fb_info, fb_q = collect_nmbp_telemetry(fb_port, fb_cfg)
                if fb_info.get("status") == "ok":
                    nmbp_info, q_nmbp = fb_info, fb_q
                    nmbp_info["note"] = f"{nmbp_info.get('note', '')} • Cốc Cốc {fb_port}".strip(" •")
            if qlgh_info.get("status") != "ok":
                fb_info, fb_q = collect_qlgh_telemetry(fb_port, fb_cfg, force_reload)
                if fb_info.get("status") == "ok":
                    qlgh_info, q_qlgh = fb_info, fb_q
                    qlgh_info["note"] = f"{qlgh_info.get('note', '')} • Cốc Cốc {fb_port}".strip(" •")

    extra_nmbp = q_nmbp.pop("_extraNmbp", {}) if isinstance(q_nmbp, dict) else {}
    extra_qlgh = q_qlgh.pop("_extraQlgh", {}) if isinstance(q_qlgh, dict) else {}
    extra = {**extra_nmbp, **extra_qlgh}

    queues = {**q_nmbp, **q_qlgh}
    synced_at = dt.datetime.now().strftime("%Y-%m-%dT%H:%M:%S+07:00")
    mode_tag = " [queues]" if queues_only else ""
    log(
        f"Telemetry{mode_tag}: BCSX={bcsx_info['status']} "
        f"(CLK={inv.get('clinkerTonCuoi')}, PCB40={inv.get('xmPcb40TonCuoi')}, XCN={inv.get('xmXcnTonCuoi')}, C150={inv.get('xmC150TonCuoi')}) | "
        f"NMBP={nmbp_info['status']} (TB={queues.get('xeChoTroBay')}, CLK={queues.get('xeChoClinker')}) | "
        f"QLGH={qlgh_info['status']} (XM={queues.get('xeChoXiMang')})"
    )
    return {
        "reportDate": report_date,
        "syncedAt": synced_at,
        "portals": {
            "bcsx": bcsx_info,
            "xhq": bcsx_info,
            "nmbp": nmbp_info,
            "qlgh": qlgh_info,
        },
        "inventory": inv,
        "queues": queues,
        "extra": extra,
    }


# ==============================================================================
# 3. OUTLOOK DESKTOP & Ổ Z: (TÙY CHỌN)
# ==============================================================================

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
    if not folder_path:
        return None
    head = folder_path[0].strip().lower()
    if head in ("inbox", "hộp thư đến"):
        try:
            current = namespace.GetDefaultFolder(6)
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
    if not body:
        return ""
    text = body.replace("\r\n", "\n").replace("\r", "\n")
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
    summary = re.sub(r"\s+", " ", " ".join(lines)).strip()
    if not summary:
        summary = re.sub(r"\s+", " ", text).strip()
    return summary[:max_len] + ("..." if len(summary) > max_len else "")


def scan_outlook_via_powershell(
    config: Dict[str, Any],
    seen_ids: Set[str],
) -> Tuple[List[Dict[str, Any]], List[str]]:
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
# Dùng Folder.GetTable() chỉ đọc EntryID/Subject/ReceivedTime (KHÔNG chạm SenderName/Body)
# để tránh hộp thoại cảnh báo bảo mật của Outlook Object Model Guard.
$tbl = $f.GetTable("[MessageClass] = 'IPM.Note'")
$tbl.Columns.RemoveAll()
[void]$tbl.Columns.Add('EntryID')
[void]$tbl.Columns.Add('Subject')
[void]$tbl.Columns.Add('ReceivedTime')
$tbl.Sort('[ReceivedTime]', $true)
$cutoff = [datetime]'{cutoff_str}'
$res = @()
$cnt = 0
while (-not $tbl.EndOfTable -and $cnt -lt 60) {{
  $row = $tbl.GetNextRow()
  $cnt++
  $rt = $row.Item('ReceivedTime')
  if ($rt -and $rt -lt $cutoff) {{ break }}
  $res += [pscustomobject]@{{
    entryId = [string]$row.Item('EntryID')
    subject = [string]$row.Item('Subject')
    sender = '{label.replace("'", "''")}'
    receivedAt = if ($rt) {{ ([datetime]$rt).ToString('yyyy-MM-ddTHH:mm:ss+07:00') }} else {{ (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss+07:00') }}
    body = ''
  }}
}}
$res | ConvertTo-Json -Compress -Depth 3
"""
        try:
            creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            startupinfo = None
            if os.name == "nt":
                startupinfo = subprocess.STARTUPINFO()
                startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                startupinfo.wShowWindow = 0
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps],
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=60,
                creationflags=creationflags,
                startupinfo=startupinfo,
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
                priority = "high" if any(k in subj.lower() for k in ("khẩn", "gấp", "sự cố", "dừng máy", "mất an toàn")) else "medium"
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
    folders_cfg = config.get("outlook_folders", [])
    if not folders_cfg:
        return [], []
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
            continue
        try:
            # Dùng Folder.GetTable() chỉ đọc metadata không bị chặn (EntryID, Subject, ReceivedTime)
            # để không kích hoạt popup bảo mật của Outlook Object Model Guard.
            table = folder.GetTable("[MessageClass] = 'IPM.Note'")
            cols = table.Columns
            cols.RemoveAll()
            cols.Add("EntryID")
            cols.Add("Subject")
            cols.Add("ReceivedTime")
            table.Sort("[ReceivedTime]", True)
        except Exception:
            continue
        count = 0
        while not table.EndOfTable and count < 60:
            count += 1
            try:
                row = table.GetNextRow()
                recv_raw = row.Item("ReceivedTime")
                if recv_raw is not None:
                    recv_dt = dt.datetime(recv_raw.year, recv_raw.month, recv_raw.day, recv_raw.hour, recv_raw.minute, recv_raw.second)
                    if recv_dt < cutoff:
                        break
                    recv_iso = recv_dt.isoformat()
                else:
                    recv_iso = dt.datetime.now().isoformat()
                entry_id = str(row.Item("EntryID") or "").strip()
                if not entry_id or entry_id in seen_ids:
                    continue
                subject = clean_mail_subject(str(row.Item("Subject") or "").strip())
                if not subject:
                    continue
                sender = str(label).strip()
                snippet = ""
                node_id = infer_node_id(subject, snippet, default_node, rules)
                priority = "high" if any(k in subject.lower() for k in ("khẩn", "gấp", "urgent", "sự cố", "dừng máy")) else "medium"
                collected.append({
                    "entryId": entry_id,
                    "subject": subject,
                    "sender": sender,
                    "snippet": snippet,
                    "receivedAt": recv_iso,
                    "folderName": label,
                    "nodeId": node_id,
                    "priority": priority,
                    "dueDate": "",
                })
                new_entry_ids.append(entry_id)
            except Exception:
                pass
    log(f"Phát hiện {len(collected)} mail mới chưa đồng bộ từ Outlook.")
    return collected, new_entry_ids


def safe_xlsx_summary(path: Path) -> str:
    if path.suffix.lower() != ".xlsx" or openpyxl is None:
        return "Đã kiểm tra metadata file."
    wb = None
    try:
        wb = openpyxl.load_workbook(filename=str(path), read_only=True, data_only=True)
        names = wb.sheetnames[:3]
        return f"Sheets: {', '.join(names)}" if names else "File xlsx hợp lệ."
    except PermissionError:
        return "File đang mở (chỉ lấy metadata)."
    except Exception as exc:
        return f"Chỉ lấy metadata ({type(exc).__name__})."
    finally:
        if wb is not None:
            try:
                wb.close()
            except Exception:
                pass


def scan_z_drive_files(config: Dict[str, Any]) -> List[Dict[str, Any]]:
    cfgs = config.get("z_drive_files") or []
    if not cfgs:
        return []
    now = dt.datetime.now()
    results: List[Dict[str, Any]] = []
    for fcfg in cfgs:
        fid = str(fcfg.get("id", "")).strip()
        name = str(fcfg.get("name", fid)).strip()
        raw_path = str(fcfg.get("path", "")).strip()
        stale_hours = float(fcfg.get("stale_hours", 10))
        path = Path(raw_path)
        if not raw_path or not path.exists():
            results.append({"id": fid, "name": name, "path": raw_path, "exists": False, "status": "missing", "modifiedAt": "", "sizeKb": 0, "staleHours": stale_hours, "summaryNote": "Không tìm thấy file."})
            continue
        try:
            stat = path.stat()
            mod_dt = dt.datetime.fromtimestamp(stat.st_mtime)
            age_hours = (now - mod_dt).total_seconds() / 3600.0
            results.append({
                "id": fid, "name": name, "path": raw_path, "exists": True,
                "status": "fresh" if age_hours <= stale_hours else "stale",
                "modifiedAt": mod_dt.isoformat(),
                "sizeKb": round(stat.st_size / 1024.0, 1),
                "staleHours": stale_hours,
                "summaryNote": f"Cập nhật cách đây {age_hours:.1f}h • {safe_xlsx_summary(path)}",
            })
        except Exception as exc:
            results.append({"id": fid, "name": name, "path": raw_path, "exists": False, "status": "error", "modifiedAt": "", "sizeKb": 0, "staleHours": stale_hours, "summaryNote": f"Lỗi: {exc}"})
    return results


# ==============================================================================
# 4. ĐẨY DỮ LIỆU LÊN APPS SCRIPT & CHẠY CHU KỲ
# ==============================================================================

def post_to_apps_script(url: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if requests is not None:
        resp = requests.post(url, data=body_bytes, headers={"Content-Type": "text/plain;charset=utf-8"}, timeout=45, allow_redirects=True)
        resp.raise_for_status()
        return resp.json()
    req = urllib.request.Request(url, data=body_bytes, headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST")
    with urllib.request.urlopen(req, timeout=45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_sync_cycle(
    config: Dict[str, Any],
    state_path: Path,
    dry_run: bool = False,
    skip_outlook: bool = False,
    queues_only: bool = False,
    skip_telemetry: bool = False,
    async_sheets_push: bool = False,
    push_sheets: bool = True,
    force_reload: bool = False,
) -> Dict[str, Any]:
    with _sync_lock:
        url = str(config.get("apps_script_url", "")).strip()
        bridge_key = str(config.get("bridge_api_key", "")).strip()
        state = load_json(state_path, {"seen_entry_ids": []})
        seen_list: List[str] = list(state.get("seen_entry_ids", []))
        seen_set: Set[str] = set(seen_list)

        new_mails: List[Dict[str, Any]] = []
        new_ids: List[str] = []
        if not skip_outlook:
            new_mails, new_ids = scan_outlook_folders(config, seen_set)

        z_files = scan_z_drive_files(config) if not skip_outlook else []

        telemetry: Optional[Dict[str, Any]] = None
        if (not skip_telemetry) and config.get("telemetry_enabled", True):
            telemetry = collect_all_telemetry(config, queues_only=queues_only, force_reload=force_reload)

        if dry_run:
            log("[DRY-RUN] Không gửi dữ liệu lên Apps Script.")
            out = {"outlook_new_count": len(new_mails), "z_files": z_files, "telemetry": telemetry}
            print(json.dumps(out, ensure_ascii=False, indent=2))
            return out

        if not url or "YOUR_DEPLOYMENT_ID" in url or not bridge_key or "REPLACE_WITH" in bridge_key:
            log("Chưa cấu hình apps_script_url hoặc bridge_api_key thật trong bridge_config.json.")
            return {"ok": False, "error": "missing_config", "telemetry": telemetry}

        if new_mails:
            res_mail = post_to_apps_script(url, {"action": "bridge_sync_outlook", "bridgeKey": bridge_key, "items": new_mails})
            log(f"Đồng bộ Outlook -> Apps Script: {res_mail}")
            if res_mail.get("ok"):
                seen_list.extend(new_ids)
                state["seen_entry_ids"] = list(dict.fromkeys(seen_list))[-MAX_SEEN_ENTRY_IDS:]
                state["last_outlook_sync"] = dt.datetime.now().isoformat()

        if z_files:
            res_z = post_to_apps_script(url, {"action": "bridge_sync_zfiles", "bridgeKey": bridge_key, "files": z_files})
            log(f"Đồng bộ ổ Z: -> Apps Script: {res_z}")
            if res_z.get("ok"):
                state["last_zdrive_sync"] = dt.datetime.now().isoformat()

        if telemetry is not None:
            # Gộp có chọn lọc:
            # - BCSX: khi queues_only hoặc lỗi -> giữ nguyên inventory, reportDate, portals.bcsx gần nhất
            # - NMBP/QLGH: khi status == "ok" -> luôn ghi nhận giá trị mới nhất (kể cả 0 hoặc [])
            prev_t = state.get("last_telemetry") or {}
            prev_portals = prev_t.get("portals") or {}
            prev_inv = prev_t.get("inventory") or {}
            prev_q = prev_t.get("queues") or {}
            cur_portals = telemetry.get("portals") or {}
            cur_inv = telemetry.get("inventory") or {}
            cur_q = telemetry.get("queues") or {}

            bcsx_ok = (cur_portals.get("bcsx") or {}).get("status") == "ok"
            if queues_only:
                telemetry["inventory"] = dict(prev_inv)
                if prev_t.get("reportDate"):
                    telemetry["reportDate"] = prev_t["reportDate"]
                prev_bcsx = prev_portals.get("bcsx") or prev_portals.get("xhq")
                if prev_bcsx:
                    cur_portals["bcsx"] = dict(prev_bcsx)
                    cur_portals["xhq"] = dict(prev_bcsx)
            else:
                inv_keys = ("clinkerTonCuoi", "xmPcb40TonCuoi", "xmXcnTonCuoi", "xmC150TonCuoi", "xmTongTonCuoi")
                telemetry["inventory"] = {
                    k: (cur_inv.get(k) if (bcsx_ok or cur_inv.get(k) is not None) else prev_inv.get(k))
                    for k in inv_keys
                }
                if not telemetry.get("reportDate") and prev_t.get("reportDate"):
                    telemetry["reportDate"] = prev_t["reportDate"]

            nmbp_ok = (cur_portals.get("nmbp") or {}).get("status") == "ok"
            qlgh_ok = (cur_portals.get("qlgh") or {}).get("status") == "ok"
            nmbp_keys = ("xeChoTroBay", "troBayByNpp", "troBayDetail", "xeChoClinker", "clinkerHt1", "clinkerBan", "clinkerDetail")
            qlgh_keys = ("xeChoXiMang", "xiMangDetail", "xiMangPlantDetail", "xiMangStageDetail", "xiMangTongNhaMay", "xiMangChoBai", "xiMangDaGoi", "xiMangDangNhan", "xiMangChoCanRa", "xiMangCho180p", "xiMangChoTB")
            merged_q: Dict[str, Any] = dict(prev_q)
            for k in nmbp_keys:
                if nmbp_ok:
                    merged_q[k] = cur_q.get(k)
                elif cur_q.get(k) not in (None, "", []):
                    merged_q[k] = cur_q.get(k)
            for k in qlgh_keys:
                if qlgh_ok:
                    merged_q[k] = cur_q.get(k)
                elif cur_q.get(k) not in (None, ""):
                    merged_q[k] = cur_q.get(k)
            telemetry["queues"] = merged_q

            prev_extra = prev_t.get("extra") if isinstance(prev_t.get("extra"), dict) else {}
            cur_extra = telemetry.get("extra") if isinstance(telemetry.get("extra"), dict) else {}
            merged_extra: Dict[str, Any] = dict(prev_extra)
            if nmbp_ok and "nmbpActive" in cur_extra:
                merged_extra["nmbpActive"] = cur_extra["nmbpActive"]
            if qlgh_ok:
                for ek in ("qlghTonsToday", "qlghTonsBao", "qlghTonsXa", "qlghActiveBays", "qlghTopWaiting"):
                    if ek in cur_extra:
                        merged_extra[ek] = cur_extra[ek]
            telemetry["extra"] = merged_extra

            state["last_telemetry_sync"] = dt.datetime.now().isoformat()
            state["last_telemetry"] = telemetry

            def _push_sheets(t_copy: Dict[str, Any]) -> None:
                try:
                    res_t = post_to_apps_script(url, {"action": "bridge_sync_telemetry", "bridgeKey": bridge_key, "telemetry": t_copy})
                    log(f"Đồng bộ Telemetry -> Apps Script: {res_t}")
                except Exception as exc:
                    log(f"Lỗi đẩy Telemetry -> Apps Script: {exc}")

            if push_sheets:
                if async_sheets_push:
                    threading.Thread(target=_push_sheets, args=(json.loads(json.dumps(telemetry)),), daemon=True, name="PushTelemetrySheets").start()
                else:
                    _push_sheets(telemetry)

        save_json(state_path, state)
        return {"ok": True, "outlook_new_count": len(new_mails), "telemetry": telemetry}


# ==============================================================================
# 5. LOCAL BRIDGE HTTP API (--serve, CHỈ CHO PHÉP 127.0.0.1:8788 & CORS WHITELIST)
# ==============================================================================

def make_bridge_handler(config: Dict[str, Any], config_path: Path, state_path: Path, remote_token: str = ""):
    cdp_port = int(config.get("telemetry_cdp_port", 9223))

    class Handler(http.server.BaseHTTPRequestHandler):
        def _is_local_request(self) -> bool:
            # Nếu đi qua Cloudflare Tunnel / proxy thì luôn có CF-Connecting-IP / CF-Ray / X-Forwarded-For
            if self.headers.get("CF-Connecting-IP") or self.headers.get("CF-Ray") or self.headers.get("X-Forwarded-For"):
                return False
            return str(self.client_address[0]) in ("127.0.0.1", "::1")

        def _require_remote_auth(self) -> bool:
            if self._is_local_request():
                return True
            incoming = str(self.headers.get("X-Bridge-Token") or "").strip()
            if not remote_token or not incoming or not secrets.compare_digest(incoming, remote_token):
                self._send_json(401, {"ok": False, "error": "unauthorized_remote_bridge"})
                return False
            return True

        def _cors(self) -> None:
            origin = self.headers.get("Origin", "")
            if origin in ALLOWED_CORS_ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Token")

        def _send_json(self, code: int, obj: Dict[str, Any]) -> None:
            try:
                raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
                self.send_response(code)
                self._cors()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                pass

        def log_message(self, fmt: str, *args: Any) -> None:
            log(f"[HTTP] {fmt % args}")

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self) -> None:
            if not self._require_remote_auth():
                return
            is_local = self._is_local_request()
            if self.path.startswith("/api/health"):
                st_data = load_json(state_path, {})
                self._send_json(200, {
                    "ok": True,
                    "remote": not is_local,
                    "zeroChrome": True,
                    "cdpPort": cdp_port,
                    "headless": True,
                    "cdpOnline": False,
                    "openPortals": {"bcsx": True, "nmbp": True, "qlgh": True},
                    "lastTelemetry": st_data.get("last_telemetry") or None,
                })
                return
            if self.path.startswith("/api/portal-credentials"):
                if not is_local:
                    self._send_json(403, {"ok": False, "error": "local_only"})
                    return
                saved = config.get("portal_credentials") or {}
                out = {}
                for k in ("xhq", "nmbp", "qlgh"):
                    item = saved.get(k) or {}
                    out[k] = {
                        "username": str(item.get("username") or ""),
                        "hasPassword": bool(item.get("password")),
                    }
                self._send_json(200, {"ok": True, "credentials": out})
                return
            self._send_json(404, {"ok": False, "error": "not_found"})

        def do_POST(self) -> None:
            if not self._require_remote_auth():
                return
            is_local = self._is_local_request()
            length = int(self.headers.get("Content-Length") or "0")
            body = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            try:
                payload = json.loads(body) if body.strip() else {}
            except Exception:
                payload = {}

            if self.path.startswith("/api/portal-credentials"):
                if not is_local:
                    self._send_json(403, {"ok": False, "error": "local_only"})
                    return
                incoming = payload.get("credentials") or {}
                existing = config.setdefault("portal_credentials", {})
                for k in ("xhq", "nmbp", "qlgh"):
                    if k not in incoming:
                        continue
                    cur = existing.get(k) or {}
                    u = str(incoming[k].get("username") or "").strip()
                    p = str(incoming[k].get("password") or "")
                    existing[k] = {
                        "username": u,
                        "password": p if p else str(cur.get("password") or ""),
                    }
                save_json(config_path, config)
                log("Đã lưu portal_credentials cục bộ vào bridge_config.json.")
                self._send_json(200, {"ok": True})
                return

            if self.path.startswith("/api/refresh-telemetry"):
                try:
                    mode = str(payload.get("mode") or "all").lower()
                    push_sheets = bool(payload.get("pushSheets", False))
                    force_reload = bool(payload.get("forceReload", False))
                    res = run_sync_cycle(
                        config,
                        state_path,
                        dry_run=False,
                        skip_outlook=True,
                        queues_only=(mode == "queues"),
                        async_sheets_push=True,
                        push_sheets=push_sheets,
                        force_reload=force_reload,
                    )
                    self._send_json(200, {"ok": True, "telemetry": res.get("telemetry")})
                except Exception as exc:
                    self._send_json(500, {"ok": False, "error": str(exc)})
                return

            if self.path.startswith("/api/open-portal"):
                if not is_local:
                    self._send_json(403, {"ok": False, "error": "local_only"})
                    return
                target = str(payload.get("portal") or "all").lower()
                keys = ["xhq", "nmbp", "qlgh"] if target == "all" else ([target] if target in PORTAL_URLS else [])
                if not keys:
                    self._send_json(400, {"ok": False, "error": "portal không hợp lệ"})
                    return
                opened = {}
                host_map = {"xhq": "xhq.vicemhatien.vn", "nmbp": "nmbp.vicemhatien.vn", "qlgh": "qlgh.vicemhatien.com.vn"}
                for k in keys:
                    existing_tab = dedupe_portal_tabs(host_map[k], cdp_port)
                    opened[k] = True if existing_tab else open_cdp_tab(PORTAL_URLS[k], cdp_port)
                self._send_json(200, {"ok": any(opened.values()), "opened": opened, "cdpPort": cdp_port})
                return

            self._send_json(404, {"ok": False, "error": "not_found"})

    return Handler


def find_cloudflared_executable() -> Optional[str]:
    in_path = shutil.which("cloudflared")
    if in_path:
        return in_path
    candidates = [
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "cloudflared", "cloudflared.exe"),
        os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "cloudflared", "cloudflared.exe"),
    ]
    for p in candidates:
        if p and os.path.exists(p):
            return p
    return None


def start_cloudflare_tunnel_loop(config: Dict[str, Any], port: int, remote_token: str, state_path: Path) -> Dict[str, Any]:
    """Khởi chạy cloudflared ẩn & tự đăng ký URL https://*.trycloudflare.com lên Apps Script (có retry khi mạng chưa sẵn sàng)."""
    holder: Dict[str, Any] = {"proc": None, "url": "", "registered": False}
    exe = find_cloudflared_executable()
    if not exe or not config.get("cloudflare_tunnel_enabled", True):
        if not exe:
            log("Chưa thấy cloudflared.exe — bỏ qua Cloudflare Tunnel (chỉ chạy cục bộ 127.0.0.1).")
        return holder

    apps_url = str(config.get("apps_script_url", "")).strip()
    bridge_key = str(config.get("bridge_api_key", "")).strip()
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)

    def _register_with_retry(tunnel_url: str, target_proc: Any) -> None:
        if not (apps_url and bridge_key and "YOUR_DEPLOYMENT_ID" not in apps_url):
            return
        while holder.get("proc") is target_proc and holder.get("url") == tunnel_url:
            try:
                res = post_to_apps_script(
                    apps_url,
                    {
                        "action": "bridge_register_tunnel",
                        "bridgeKey": bridge_key,
                        "tunnelUrl": tunnel_url,
                        "remoteToken": remote_token,
                    },
                )
                if isinstance(res, dict) and res.get("ok"):
                    holder["registered"] = True
                    log(f"Đăng ký Cloudflare Tunnel -> Apps Script: {res}")
                    try:
                        st = load_json(state_path, default={}) or {}
                        st["tunnel_url"] = tunnel_url
                        st["tunnel_registered_at"] = dt.datetime.now().isoformat()
                        save_json(state_path, st)
                    except Exception:
                        pass
                    return
                log(f"Phản hồi đăng ký Tunnel chưa thành công: {res} (sẽ thử lại sau 10s)")
            except Exception as exc:
                log(f"Lỗi đăng ký Tunnel -> Apps Script: {exc} (sẽ thử lại sau 10s)")
            time.sleep(10)

    def _runner() -> None:
        while True:
            proc = None
            try:
                proc = subprocess.Popen(
                    [exe, "tunnel", "--url", f"http://127.0.0.1:{port}", "--no-autoupdate"],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    creationflags=creationflags,
                )
                holder["proc"] = proc
                holder["registered"] = False
                seen_url = False
                if proc.stdout is not None:
                    for line in proc.stdout:
                        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
                        if m and not seen_url:
                            seen_url = True
                            tunnel_url = m.group(0)
                            holder["url"] = tunnel_url
                            log(f"Cloudflare Tunnel sẵn sàng: {tunnel_url}")
                            threading.Thread(
                                target=_register_with_retry,
                                args=(tunnel_url, proc),
                                daemon=True,
                                name="TunnelRegisterRetry",
                            ).start()
                proc.wait()
                log(f"Cloudflare Tunnel đã dừng (code={proc.returncode}) — tự khởi động lại sau 5s...")
            except Exception as exc:
                log(f"Lỗi Cloudflare Tunnel: {exc}")
            finally:
                holder["proc"] = None
            time.sleep(5)

    threading.Thread(target=_runner, daemon=True, name="CloudflareTunnel").start()
    return holder


def main() -> int:
    parser = argparse.ArgumentParser(description="XXM 3D OPERATION — Local Sync Bridge")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG_PATH)
    parser.add_argument("--state", type=Path, default=DEFAULT_STATE_PATH)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--daemon", action="store_true")
    parser.add_argument("--serve", action="store_true", help="Chạy HTTP bridge cục bộ 127.0.0.1:8788")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    if not args.config.exists():
        log(f"Chưa tìm thấy file cấu hình: {args.config}")
        return 1

    config = load_json(args.config)
    tele_mins = max(1, int(config.get("telemetry_interval_minutes", 15)))
    mail_mins = max(15, int(config.get("outlook_interval_minutes", float(config.get("interval_hours", 2)) * 60)))

    if args.serve:
        port = int(config.get("local_server_port", 8788))
        # Chống chạy trùng 2 tiến trình sync_bridge cùng cổng 8788
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=2) as chk:
                if chk.status == 200:
                    log(f"sync_bridge đã đang chạy sẵn trên cổng {port} — thoát phiên trùng.")
                    return 0
        except Exception:
            pass

        remote_token = str(config.get("remote_bridge_token") or "").strip()
        if not remote_token:
            remote_token = secrets.token_hex(24)
            config["remote_bridge_token"] = remote_token
            save_json(args.config, config)

        def _periodic_loop() -> None:
            mail_sec = mail_mins * 60
            log(f"Luồng đồng bộ nền đã bật: Mail BQD mỗi {mail_mins} phút (Tồn kho BCSX & Xe chờ nạp tức thì khi mở app, KHÔNG tự ghi Google Sheets).")
            # Làm nóng cục bộ (cookie NMBP/QLGH, cache BCSX) — 0 lượt ghi Google Sheets
            time.sleep(1.5)
            try:
                run_sync_cycle(config, args.state, dry_run=False, skip_outlook=True, push_sheets=False)
            except Exception as exc:
                log(f"Lỗi làm nóng cục bộ: {exc}")
            while True:
                time.sleep(mail_sec)
                try:
                    run_sync_cycle(config, args.state, dry_run=False, skip_outlook=False, skip_telemetry=True)
                except Exception as exc:
                    log(f"Lỗi đồng bộ Mail BQD định kỳ: {exc}")

        threading.Thread(target=_periodic_loop, daemon=True, name="PeriodicSync").start()
        tunnel_holder = start_cloudflare_tunnel_loop(config, port, remote_token, args.state)

        socketserver.TCPServer.allow_reuse_address = True
        server = http.server.ThreadingHTTPServer(("127.0.0.1", port), make_bridge_handler(config, args.config, args.state, remote_token))
        log(f"Local bridge API đang lắng nghe tại http://127.0.0.1:{port} (Zero-Chrome mode)")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            server.server_close()
        finally:
            t_proc = tunnel_holder.get("proc")
            if t_proc is not None:
                try:
                    t_proc.terminate()
                except Exception:
                    pass
        return 0

    if args.daemon and not args.once:
        log(f"Khởi động cầu nối định kỳ: XHQ/Xe chờ mỗi {tele_mins} phút • Mail BQD mỗi {mail_mins} phút.")
        last_mail_ts = 0.0
        while True:
            try:
                now_ts = time.monotonic()
                due_mail = (now_ts - last_mail_ts) >= (mail_mins * 60)
                run_sync_cycle(config, args.state, dry_run=args.dry_run, skip_outlook=(not due_mail))
                if due_mail:
                    last_mail_ts = now_ts
            except Exception as exc:
                log(f"Lỗi vòng đồng bộ: {exc}")
            time.sleep(tele_mins * 60)
    else:
        run_sync_cycle(config, args.state, dry_run=args.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
