"""The app's WebView read through Chrome DevTools, where uiautomator is blind.

Some System WebView versions expose no checked state through
accessibility: every CheckBox and RadioButton of the app dumps as
``checkable="false" checked="false"``. The DOM still knows, and a
debuggable WebView (a debug APK: Capacitor turns WebView debugging on for
those) serves it over the DevTools protocol on an abstract unix socket
named ``webview_devtools_remote_<pid>``.

checkbox_state() finds that socket in ``/proc/net/unix``, forwards it to a
free local TCP port with ``adb forward tcp:0``, lists the targets at
``/json``, opens the page target's websocket and sends one
``Runtime.evaluate`` of READ_EXPRESSION, then removes the forward. A
release build has no such socket: the answer is then None, as for any
failure on the way.

Only reads: READ_EXPRESSION is fixed, it queries the DOM and returns a
value. The label it looks for reaches it as a JSON string literal, never
pasted into the code, so no label text can turn into a statement.

Standard library only, as the rest of the toolkit: the websocket client
below is the minimal RFC 6455 client the protocol needs (handshake,
masked text frames out, text frames in, ping answered, close honoured).
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import socket
import struct
import urllib.request
from urllib.parse import urlsplit

from .device import PACKAGE
from .errors import AdbError

SOCKET_PREFIX = "webview_devtools_remote_"
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"  # RFC 6455, section 1.3
OP_CONT, OP_TEXT, OP_BINARY, OP_CLOSE, OP_PING, OP_PONG = 0x0, 0x1, 0x2, 0x8, 0x9, 0xA
MAX_MESSAGE = 8 * 1024 * 1024  # a reply larger than this is refused, not buffered
LABEL_SLOT = "__LABEL_JSON__"

# The checked state of the one <input type=checkbox> wrapped by the one
# <label> whose text, whitespace collapsed, is the label sought; null when
# no label, several labels or several boxes match. Only reads the DOM.
READ_EXPRESSION = (
    "(() => {"
    " const wanted = __LABEL_JSON__;"
    " const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();"
    " const hits = Array.from(document.querySelectorAll('label')).filter((l) => norm(l.textContent) === wanted);"
    " if (hits.length !== 1) return null;"
    " const boxes = hits[0].querySelectorAll('input[type=checkbox]');"
    " return boxes.length === 1 ? boxes[0].checked : null;"
    " })()"
)


class WebSocketError(OSError):
    """The websocket handshake or a frame is not what RFC 6455 allows, or the peer closed."""


# ── Pure helpers ─────────────────────────────────────────────────────────


def normalize_label(text: str) -> str:
    """text with runs of whitespace collapsed to one space and the ends trimmed, as the expression reads labels."""
    return " ".join(text.split())


def read_expression(label_text: str) -> str:
    """READ_EXPRESSION looking for label_text, passed as a JSON string literal.

    ``ensure_ascii`` escapes every non-ASCII character, U+2028 and U+2029
    included, so the literal is valid JavaScript whatever the label holds.
    """
    return READ_EXPRESSION.replace(LABEL_SLOT, json.dumps(normalize_label(label_text), ensure_ascii=True))


def parse_pids(pidof_output: str) -> list[int]:
    """The pids ``pidof`` printed (space separated), in order; empty when none."""
    return [int(p) for p in pidof_output.split() if p.isdigit()]


def devtools_socket(proc_net_unix: str, pids: list[int]) -> str | None:
    """The abstract socket name serving DevTools for one of pids, without its "@"; None when absent.

    proc_net_unix is the text of ``/proc/net/unix``: a header line, then
    one socket per line whose last column, when present, is its path; an
    abstract socket's path starts with "@". The name must be exactly
    SOCKET_PREFIX + pid: a longer number is another process.
    """
    wanted = {f"{SOCKET_PREFIX}{pid}" for pid in pids}
    for line in proc_net_unix.splitlines()[1:]:
        fields = line.split()
        if len(fields) < 8 or not fields[-1].startswith("@"):
            continue
        name = fields[-1][1:]
        if name in wanted:
            return name
    return None


def parse_forward_port(adb_output: str) -> int | None:
    """The local port ``adb forward tcp:0`` allocated (it prints the number alone); None otherwise."""
    text = adb_output.strip()
    return int(text) if text.isdigit() and 0 < int(text) < 65536 else None


def choose_target(targets: list[dict]) -> str | None:
    """The websocket path of the app's page among the DevTools targets; None when not exactly one.

    Only ``type == "page"`` targets that carry a ``webSocketDebuggerUrl``
    count (a page another client is attached to carries none). Several
    pages are narrowed to those served from localhost, where Capacitor
    serves the app. The path is returned alone: the host the URL names is
    the one the request was sent to, the caller connects to its own forward.
    """
    pages = [t for t in targets if isinstance(t, dict) and t.get("type") == "page" and t.get("webSocketDebuggerUrl")]
    if len(pages) > 1:
        pages = [t for t in pages if urlsplit(str(t.get("url", ""))).hostname == "localhost"]
    if len(pages) != 1:
        return None
    parts = urlsplit(pages[0]["webSocketDebuggerUrl"])
    if parts.scheme != "ws" or not parts.path.startswith("/"):
        return None
    return parts.path + (f"?{parts.query}" if parts.query else "")


def evaluate_value(reply: dict) -> bool | None:
    """The boolean a Runtime.evaluate reply carries; None for null, an exception, an error or any other type."""
    if not isinstance(reply, dict) or "error" in reply:
        return None
    result = reply.get("result")
    if not isinstance(result, dict) or "exceptionDetails" in result:
        return None
    value = result.get("result", {}).get("value") if isinstance(result.get("result"), dict) else None
    return value if isinstance(value, bool) else None


# ── RFC 6455 framing ─────────────────────────────────────────────────────


def accept_key(key: str) -> str:
    """The Sec-WebSocket-Accept a server must answer to Sec-WebSocket-Key key."""
    return base64.b64encode(hashlib.sha1((key + WS_GUID).encode("ascii")).digest()).decode("ascii")


def encode_frame(payload: bytes, opcode: int = OP_TEXT, mask_key: bytes | None = None) -> bytes:
    """One final client frame: FIN set, the mask bit set, payload XORed with mask_key.

    A client masks every frame (RFC 6455, 5.3); mask_key is 4 random bytes
    when not given. The length takes 7 bits up to 125, else 126 and 16
    bits up to 65535, else 127 and 64 bits.
    """
    if mask_key is None:
        mask_key = os.urandom(4)
    if len(mask_key) != 4:
        raise ValueError("mask_key: 4 bytes")
    n = len(payload)
    head = bytes([0x80 | (opcode & 0x0F)])
    if n < 126:
        head += bytes([0x80 | n])
    elif n < 1 << 16:
        head += bytes([0x80 | 126]) + struct.pack("!H", n)
    else:
        head += bytes([0x80 | 127]) + struct.pack("!Q", n)
    return head + mask_key + bytes(b ^ mask_key[i % 4] for i, b in enumerate(payload))


def decode_frame(buf: bytes) -> tuple[bool, int, bytes, int] | None:
    """(fin, opcode, payload, bytes used) of the frame at the start of buf; None while buf is short.

    A server frame is normally unmasked; a masked one is unmasked all the
    same. Raises WebSocketError for a length over MAX_MESSAGE.
    """
    if len(buf) < 2:
        return None
    fin = bool(buf[0] & 0x80)
    opcode = buf[0] & 0x0F
    masked = bool(buf[1] & 0x80)
    n = buf[1] & 0x7F
    pos = 2
    if n == 126:
        if len(buf) < pos + 2:
            return None
        (n,) = struct.unpack("!H", buf[pos : pos + 2])
        pos += 2
    elif n == 127:
        if len(buf) < pos + 8:
            return None
        (n,) = struct.unpack("!Q", buf[pos : pos + 8])
        pos += 8
    if n > MAX_MESSAGE:
        raise WebSocketError(f"trame trop longue / frame too long: {n}")
    key = b""
    if masked:
        if len(buf) < pos + 4:
            return None
        key = buf[pos : pos + 4]
        pos += 4
    if len(buf) < pos + n:
        return None
    payload = buf[pos : pos + n]
    if masked:
        payload = bytes(b ^ key[i % 4] for i, b in enumerate(payload))
    return fin, opcode, payload, pos + n


class WebSocket:
    """A client websocket over one TCP connection; text messages only.

    ``recv_text`` answers a ping with a pong and joins continuation frames;
    a close frame or a closed connection raises WebSocketError.
    """

    def __init__(self, host: str, port: int, path: str, timeout: float = 5.0):
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.buf = b""
        try:
            self._handshake(f"{host}:{port}", path)
        except BaseException:
            self.sock.close()
            raise

    def _handshake(self, host: str, path: str) -> None:
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        request = (
            f"GET {path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(request.encode("ascii"))
        while b"\r\n\r\n" not in self.buf:
            self._fill()
            if len(self.buf) > 65536:
                raise WebSocketError("réponse de poignée de main trop longue / handshake reply too long")
        head, self.buf = self.buf.split(b"\r\n\r\n", 1)
        lines = head.decode("latin-1").split("\r\n")
        status = lines[0].split()
        if len(status) < 2 or status[1] != "101":
            raise WebSocketError(f"poignée de main refusée / handshake refused: {lines[0]!r}")
        headers = {}
        for line in lines[1:]:
            name, _, value = line.partition(":")
            headers[name.strip().lower()] = value.strip()
        if headers.get("sec-websocket-accept") != accept_key(key):
            raise WebSocketError("Sec-WebSocket-Accept inattendu / unexpected")

    def _fill(self) -> None:
        chunk = self.sock.recv(65536)
        if not chunk:
            raise WebSocketError("connexion fermée / connection closed")
        self.buf += chunk

    def send_text(self, text: str) -> None:
        self.sock.sendall(encode_frame(text.encode("utf-8"), OP_TEXT))

    def recv_text(self) -> str:
        parts: list[bytes] = []
        while True:
            frame = decode_frame(self.buf)
            if frame is None:
                self._fill()
                continue
            fin, opcode, payload, used = frame
            self.buf = self.buf[used:]
            if opcode == OP_PING:
                self.sock.sendall(encode_frame(payload, OP_PONG))
                continue
            if opcode == OP_PONG:
                continue
            if opcode == OP_CLOSE:
                raise WebSocketError("fermée par le serveur / closed by the server")
            if opcode not in (OP_TEXT, OP_CONT) or (opcode == OP_CONT) != bool(parts):
                raise WebSocketError(f"trame inattendue / unexpected frame: opcode {opcode}")
            parts.append(payload)
            if sum(len(p) for p in parts) > MAX_MESSAGE:
                raise WebSocketError("message trop long / message too long")
            if fin:
                return b"".join(parts).decode("utf-8")

    def close(self) -> None:
        try:
            self.sock.sendall(encode_frame(struct.pack("!H", 1000), OP_CLOSE))
        except OSError:
            pass
        self.sock.close()


# ── Through adb ──────────────────────────────────────────────────────────


def _get_json(port: int, path: str, timeout: float) -> object:
    """GET http://127.0.0.1:port/path, parsed; no proxy, since the forward is local."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(f"http://127.0.0.1:{port}{path}", timeout=timeout) as resp:
        return json.loads(resp.read(MAX_MESSAGE).decode("utf-8"))


def evaluate_read(port: int, ws_path: str, expression: str, timeout: float = 5.0) -> bool | None:
    """Sends one Runtime.evaluate of expression on the page at ws_path; its boolean value, else None.

    No domain is enabled, so the only reply expected is the one to id 1;
    any other message is skipped.
    """
    ws = WebSocket("127.0.0.1", port, ws_path, timeout=timeout)
    try:
        request = {
            "id": 1,
            "method": "Runtime.evaluate",
            "params": {"expression": expression, "returnByValue": True},
        }
        ws.send_text(json.dumps(request))
        for _ in range(100):
            reply = json.loads(ws.recv_text())
            if isinstance(reply, dict) and reply.get("id") == 1:
                return evaluate_value(reply)
        return None
    finally:
        ws.close()


def checkbox_state(d, label_text: str, timeout: float = 5.0) -> bool | None:
    """Whether the checkbox wrapped by the <label> reading label_text is ticked, from the DOM.

    d is the Device: every adb call goes to its serial. Returns None when
    the app runs no debuggable WebView, when no single label and box
    match, or when any step fails (adb, the forward, the HTTP list, the
    websocket). The adb forward it creates is removed before returning.
    """
    try:
        pids = parse_pids(d.shell("pidof", PACKAGE, check=False))
        if not pids:
            return None
        name = devtools_socket(d.shell("cat", "/proc/net/unix", check=False), pids)
        if name is None:
            return None
        port = parse_forward_port(d.adb("forward", "tcp:0", f"localabstract:{name}").decode("ascii", "replace"))
    except (AdbError, OSError, ValueError):
        return None
    if port is None:
        return None
    try:
        targets = _get_json(port, "/json", timeout)
        ws_path = choose_target(targets if isinstance(targets, list) else [])
        if ws_path is None:
            return None
        return evaluate_read(port, ws_path, read_expression(label_text), timeout=timeout)
    except (OSError, ValueError, UnicodeDecodeError):
        return None
    finally:
        try:
            d.adb("forward", "--remove", f"tcp:{port}", check=False)
        except AdbError:
            pass
