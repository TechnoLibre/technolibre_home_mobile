"""Offline tests of the WebView DevTools reader: no phone, no adb.

The DevTools side is a fake served on 127.0.0.1 by the test itself; the
pids, socket inodes and target ids are invented.
"""

from __future__ import annotations

import json
import os
import re
import socket
import struct
import sys
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"
sys.path.insert(0, str(Path(__file__).resolve().parent))  # test_bench_setup's fakes

from test_bench_setup import RecordingDevice, Scrolling, dump, node  # noqa: E402

import uia.device as device_module  # noqa: E402
from scenarios import bench_setup  # noqa: E402
from uia import webview  # noqa: E402
from uia.device import PACKAGE, Device  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

# What Device.WINDOW_FOCUS_COMMAND prints, trimmed, while the app's own
# activity window holds the focus; WINDOWS_DIALOG while a native dialog of
# the app does (a window of its own, same title, type APPLICATION).
WINDOWS_APP = """\
  mCurrentFocus=Window{f731ee5 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}
  Window #4 Window{f9e7ce1 u0 NavigationBar0}:
    mAttrs={(0,0)(fillxwrap) gr=BOTTOM sim={adjust=pan} ty=NAVIGATION_BAR fmt=TRANSLUCENT
  Window #9 Window{f731ee5 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}:
    mAttrs={(0,0)(fillxfill) sim={adjust=nothing} ty=BASE_APPLICATION wanim=0x10302fe
  Window #11 Window{32a9cfd u0 com.example.launcher/com.example.launcher.Home}:
    mAttrs={(0,0)(fillxfill) ty=BASE_APPLICATION wanim=0x10302f8
"""
WINDOWS_DIALOG = """\
  mCurrentFocus=Window{5050666 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}
  Window #9 Window{5050666 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}:
    mAttrs={(0,0)(wrapxwrap) gr=CENTER sim={adjust=pan} ty=APPLICATION fmt=TRANSLUCENT
  Window #10 Window{f731ee5 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}:
    mAttrs={(0,0)(fillxfill) sim={adjust=nothing} ty=BASE_APPLICATION wanim=0x10302fe
"""

PROC_NET_UNIX = """\
Num       RefCount Protocol Flags    Type St Inode Path
0000000000000000: 00000002 00000000 00010000 0001 01 41001 /dev/socket/zygote
0000000000000000: 00000002 00000000 00010000 0001 01 41002 @webview_devtools_remote_43210
0000000000000000: 00000002 00000000 00010000 0001 01 41003 @webview_devtools_remote_4321
0000000000000000: 00000003 00000000 00000000 0001 03 41004
0000000000000000: 00000002 00000000 00010000 0001 01 41005 @chrome_devtools_remote
"""


class FramingTest(unittest.TestCase):
    KEY = bytes.fromhex("37fa213d")  # RFC 6455, section 5.7

    def test_masked_hello_matches_the_rfc(self):
        self.assertEqual(webview.encode_frame(b"Hello", mask_key=self.KEY).hex(), "818537fa213d7f9f4d5158")

    def test_every_client_frame_is_masked(self):
        frame = webview.encode_frame(b"x")
        self.assertEqual(frame[0], 0x81)
        self.assertTrue(frame[1] & 0x80)
        self.assertEqual(webview.decode_frame(frame)[:3], (True, webview.OP_TEXT, b"x"))

    def test_length_126_and_127(self):
        mid = webview.encode_frame(b"a" * 256, mask_key=self.KEY)
        self.assertEqual(mid[:4], bytes([0x81, 0x80 | 126, 0x01, 0x00]))
        self.assertEqual(len(mid), 4 + 4 + 256)
        big = webview.encode_frame(b"b" * 65536, mask_key=self.KEY)
        self.assertEqual(big[:10], bytes([0x81, 0x80 | 127]) + struct.pack("!Q", 65536))
        self.assertEqual(len(big), 10 + 4 + 65536)
        small = webview.encode_frame(b"c" * 125, mask_key=self.KEY)
        self.assertEqual(small[1], 0x80 | 125)
        for frame, payload in ((mid, b"a" * 256), (big, b"b" * 65536), (small, b"c" * 125)):
            self.assertEqual(webview.decode_frame(frame), (True, webview.OP_TEXT, payload, len(frame)))

    def test_decode_server_frames(self):
        self.assertEqual(webview.decode_frame(bytes.fromhex("810548656c6c6f")), (True, 1, b"Hello", 7))
        # A first fragment (FIN clear), then the rest of the buffer stays for the next frame
        buf = bytes.fromhex("01034865 6c") + bytes.fromhex("80026c6f")
        self.assertEqual(webview.decode_frame(buf), (False, 1, b"Hel", 5))
        self.assertEqual(webview.decode_frame(buf[5:]), (True, 0, b"lo", 4))
        mid = bytes([0x81, 126]) + struct.pack("!H", 300) + b"m" * 300
        self.assertEqual(webview.decode_frame(mid), (True, 1, b"m" * 300, 304))
        big = bytes([0x81, 127]) + struct.pack("!Q", 70000) + b"g" * 70000
        self.assertEqual(webview.decode_frame(big), (True, 1, b"g" * 70000, 70010))

    def test_short_buffers_wait_for_more(self):
        full = bytes([0x81, 127]) + struct.pack("!Q", 70000) + b"g" * 70000
        for cut in (0, 1, 2, 9, 10, 70009):
            self.assertIsNone(webview.decode_frame(full[:cut]), cut)
        self.assertIsNone(webview.decode_frame(bytes([0x81, 126, 0x01])))

    def test_oversized_frame_is_refused(self):
        with self.assertRaises(webview.WebSocketError):
            webview.decode_frame(bytes([0x81, 127]) + struct.pack("!Q", webview.MAX_MESSAGE + 1))

    def test_accept_key_matches_the_rfc(self):
        self.assertEqual(webview.accept_key("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")


class ParsingTest(unittest.TestCase):
    def test_pids(self):
        self.assertEqual(webview.parse_pids("4321\n"), [4321])
        self.assertEqual(webview.parse_pids("4321 4400"), [4321, 4400])
        self.assertEqual(webview.parse_pids(""), [])

    def test_devtools_socket_is_the_one_of_the_pid(self):
        self.assertEqual(webview.devtools_socket(PROC_NET_UNIX, [4321]), "webview_devtools_remote_4321")
        self.assertEqual(webview.devtools_socket(PROC_NET_UNIX, [43210]), "webview_devtools_remote_43210")
        self.assertIsNone(webview.devtools_socket(PROC_NET_UNIX, [432]))
        self.assertIsNone(webview.devtools_socket(PROC_NET_UNIX, []))
        self.assertIsNone(webview.devtools_socket("", [4321]))

    def test_forward_port(self):
        self.assertEqual(webview.parse_forward_port("41827\n"), 41827)
        self.assertIsNone(webview.parse_forward_port(""))
        self.assertIsNone(webview.parse_forward_port("error: cannot bind"))
        self.assertIsNone(webview.parse_forward_port("70000"))

    def test_choose_target(self):
        page = {
            "type": "page",
            "url": "https://localhost/options",
            "webSocketDebuggerUrl": "ws://127.0.0.1/devtools/page/A1B2",
        }
        worker = {"type": "service_worker", "url": "https://localhost/sw.js", "webSocketDebuggerUrl": "ws://x/w"}
        self.assertEqual(webview.choose_target([worker, page]), "/devtools/page/A1B2")
        # A page another client is attached to carries no websocket URL
        self.assertIsNone(webview.choose_target([{k: v for k, v in page.items() if k != "webSocketDebuggerUrl"}]))
        other = dict(page, url="https://www.example.com/", webSocketDebuggerUrl="ws://127.0.0.1/devtools/page/C3")
        self.assertEqual(webview.choose_target([other, page]), "/devtools/page/A1B2")
        self.assertIsNone(webview.choose_target([page, dict(page, webSocketDebuggerUrl="ws://h/devtools/page/D4")]))
        self.assertIsNone(webview.choose_target([]))
        self.assertIsNone(webview.choose_target([dict(page, webSocketDebuggerUrl="http://h/devtools/page/A1B2")]))

    def test_evaluate_value(self):
        def reply(value):
            return {"id": 1, "result": {"result": {"type": type(value).__name__, "value": value}}}

        self.assertIs(webview.evaluate_value(reply(True)), True)
        self.assertIs(webview.evaluate_value(reply(False)), False)
        self.assertIsNone(webview.evaluate_value(reply(None)))
        self.assertIsNone(webview.evaluate_value(reply("true")))
        self.assertIsNone(webview.evaluate_value({"id": 1, "error": {"message": "no"}}))
        thrown = {"id": 1, "result": {"result": {"type": "object"}, "exceptionDetails": {"text": "x"}}}
        self.assertIsNone(webview.evaluate_value(thrown))

    def test_evaluate_index(self):
        def reply(value):
            return {"id": 1, "result": {"result": {"type": "number", "value": value}}}

        self.assertEqual(webview.evaluate_index(reply(0), 5), 0)
        self.assertEqual(webview.evaluate_index(reply(4), 5), 4)
        self.assertEqual(webview.evaluate_index(reply(2.0), 5), 2)
        for value in (5, -1, 1.5, True, False, None, "2", [2]):
            self.assertIsNone(webview.evaluate_index(reply(value), 5), value)
        self.assertIsNone(webview.evaluate_index({"id": 1, "error": {"message": "no"}}, 5))


class ExpressionTest(unittest.TestCase):
    WRITES = (
        "click",
        "dispatchEvent",
        "focus",
        "submit",
        "set",
        "remove",
        "append",
        "insert",
        "replaceChild",
        "innerHTML",
        "outerHTML",
        "Storage",
        "indexedDB",
        "fetch",
        "XMLHttpRequest",
        "eval",
        "Function",
        "postMessage",
        "location",
        "++",
        "--",
    )

    def assert_only_reads(self, code: str, selectors: tuple[str, ...]):
        for word in self.WRITES:
            self.assertNotIn(word, code, word)
        # Every "=" is a comparison, an arrow, the declaration of a local const or in a selector
        rest = re.sub(r"===|!==|=>|\bconst \w+ =", "", code)
        for selector in selectors:
            rest = rest.replace(selector, "")
        self.assertNotIn("=", rest)

    def test_template_only_reads(self):
        self.assert_only_reads(webview.READ_EXPRESSION, ("input[type=checkbox]",))
        self.assertEqual(webview.READ_EXPRESSION.count(webview.LABEL_SLOT), 1)

    def test_choice_template_only_reads(self):
        code = webview.CHOICE_EXPRESSION
        self.assert_only_reads(code, ("[role=radiogroup]", "[role=radio]", "input[type=radio]"))
        self.assertEqual(code.count(webview.ARGS_SLOT), 1)

    def test_choice_arguments_reach_the_code_as_one_json_literal(self):
        hostile = "x'; document.body.remove(); '\" `${1}` \\ </script> é\u2028"
        expr = webview.choice_expression(hostile, ["a  b", hostile], scope=" carte\n1 ")
        found = re.search(r"const args = (.*?); const norm", expr).group(1)
        self.assertTrue(found.isascii())
        self.assertEqual(
            json.loads(found),
            {
                "group": webview.normalize_label(hostile),
                "choices": ["a b", webview.normalize_label(hostile)],
                "scope": "carte 1",
            },
        )
        self.assertEqual(expr.replace(found, webview.ARGS_SLOT), webview.CHOICE_EXPRESSION)
        unscoped = re.search(r"const args = (.*?); const norm", webview.choice_expression("g", ["c"])).group(1)
        self.assertIsNone(json.loads(unscoped)["scope"])

    def test_label_reaches_the_code_as_a_json_literal(self):
        hostile = "x'; document.body.remove(); '\" `${1}` \\ </script> é"
        expr = webview.read_expression(hostile)
        literal = json.dumps(webview.normalize_label(hostile), ensure_ascii=True)
        self.assertEqual(expr, webview.READ_EXPRESSION.replace(webview.LABEL_SLOT, literal))
        found = re.search(r"const wanted = (.*?); const norm", expr).group(1)
        self.assertEqual(json.loads(found), webview.normalize_label(hostile))
        self.assertTrue(found.isascii())
        self.assertNotIn(" ", expr)
        self.assertEqual(expr.replace(found, webview.LABEL_SLOT), webview.READ_EXPRESSION)

    def test_label_whitespace_is_collapsed(self):
        self.assertEqual(webview.normalize_label("  Autoriser\n http  (non chiffré) "), "Autoriser http (non chiffré)")


class FakeDevTools:
    """A DevTools endpoint on 127.0.0.1: /json lists one page, its websocket answers Runtime.evaluate.

    Records every request it receives; the reply is fragmented, preceded
    by a ping and an event, to exercise the client's reading loop.
    """

    def __init__(self, value):
        self.value = value
        self.requests: list[dict] = []
        self.pongs = 0
        self.closed = threading.Event()  # set once the websocket client sent its close frame
        self.server = socket.create_server(("127.0.0.1", 0))
        self.port = self.server.getsockname()[1]
        self.thread = threading.Thread(target=self.serve, daemon=True)
        self.thread.start()

    def serve(self):
        self.server.settimeout(10)
        try:
            while True:
                conn, _ = self.server.accept()
                with conn:
                    self.handle(conn)
        except OSError:
            return

    def handle(self, conn):
        data = b""
        while b"\r\n\r\n" not in data:
            data += conn.recv(4096)
        head, rest = data.split(b"\r\n\r\n", 1)
        lines = head.decode("latin-1").split("\r\n")
        path = lines[0].split()[1]
        if path == "/json":
            body = json.dumps(
                [
                    {
                        "type": "page",
                        "url": "https://localhost/",
                        "webSocketDebuggerUrl": f"ws://127.0.0.1:{self.port}/devtools/page/F00D",
                    }
                ]
            ).encode()
            conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n" % len(body))
            conn.sendall(body)
            return
        headers = {k.strip().lower(): v.strip() for k, _, v in (line.partition(":") for line in lines[1:])}
        accept = webview.accept_key(headers["sec-websocket-key"])
        conn.sendall(
            f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n".encode()
        )
        buf = rest
        while True:
            frame = webview.decode_frame(buf)
            if frame is None:
                chunk = conn.recv(65536)
                if not chunk:
                    return
                buf += chunk
                continue
            _fin, opcode, payload, used = frame
            masked = bool(buf[1] & 0x80)
            buf = buf[used:]
            if opcode == webview.OP_PONG:
                self.pongs += 1
                continue
            if opcode == webview.OP_CLOSE:
                self.closed.set()
                return
            assert masked, "client frames are masked"
            request = json.loads(payload)
            self.requests.append(request)
            conn.sendall(bytes([0x89, 2]) + b"hi")  # ping
            event = json.dumps({"method": "Runtime.executionContextCreated", "params": {}}).encode()
            conn.sendall(bytes([0x81, len(event)]) + event)
            kind = "boolean" if isinstance(self.value, bool) else "number" if self.value is not None else "object"
            reply = json.dumps({"id": request["id"], "result": {"result": {"type": kind, "value": self.value}}})
            reply = reply.encode() + b" " * 200  # over 125 bytes: a 126 length on the way back
            half = len(reply) // 2
            conn.sendall(bytes([0x01, 126]) + struct.pack("!H", half) + reply[:half])
            conn.sendall(bytes([0x80, 126]) + struct.pack("!H", len(reply) - half) + reply[half:])

    def close(self):
        self.server.close()


class AdbFake(RecordingDevice):
    """A Device whose adb answers pidof, /proc/net/unix and the forward with the fake's port."""

    def __init__(self, port: int, pid: str = "4321\n", windows: str = WINDOWS_APP):
        super().__init__()
        self.port = port
        self.pid = pid
        self.windows = windows

    def adb(self, *args, timeout=30, check=True):
        self.calls.append(args)
        if args[:2] == ("shell", "pidof"):
            return self.pid.encode()
        if args[:2] == ("shell", "cat"):
            return PROC_NET_UNIX.encode()
        if args[:2] == ("forward", "tcp:0"):
            return f"{self.port}\n".encode()
        if args[:1] == ("shell",) and args[1:2] and args[1].startswith("dumpsys window"):
            return self.windows.encode()
        return b""


class CheckboxStateTest(unittest.TestCase):
    def run_fake(self, value, pid="4321\n"):
        fake = FakeDevTools(value)
        self.addCleanup(fake.close)
        d = AdbFake(fake.port, pid)
        return webview.checkbox_state(d, bench_setup.APPLY_OTHERS_LABEL), d, fake

    def test_reads_the_value_and_removes_the_forward(self):
        for value in (True, False, None):
            state, d, fake = self.run_fake(value)
            self.assertIs(state, value)
            self.assertIn(("shell", "pidof", PACKAGE), d.calls)
            self.assertIn(("forward", "tcp:0", "localabstract:webview_devtools_remote_4321"), d.calls)
            self.assertEqual(d.calls[-1], ("forward", "--remove", f"tcp:{fake.port}"))
            self.assertTrue(fake.closed.wait(5))
            self.assertEqual([r["method"] for r in fake.requests], ["Runtime.evaluate"])
            params = fake.requests[0]["params"]
            self.assertEqual(params["expression"], webview.read_expression(bench_setup.APPLY_OTHERS_LABEL))
            self.assertTrue(params["returnByValue"])
            self.assertEqual(fake.pongs, 1)

    def test_no_app_or_no_socket_is_none_without_forward(self):
        state, d, _fake = self.run_fake(True, pid="")
        self.assertIsNone(state)
        self.assertFalse([c for c in d.calls if c[0] == "forward"])
        state, d, _fake = self.run_fake(True, pid="999\n")  # release build: no devtools socket
        self.assertIsNone(state)
        self.assertFalse([c for c in d.calls if c[0] == "forward"])

    def test_unreachable_port_is_none_and_the_forward_is_removed(self):
        closed = socket.create_server(("127.0.0.1", 0))
        port = closed.getsockname()[1]
        closed.close()
        d = AdbFake(port)
        self.assertIsNone(webview.checkbox_state(d, "x", timeout=2))
        self.assertEqual(d.calls[-1], ("forward", "--remove", f"tcp:{port}"))

    def test_every_adb_call_goes_to_the_device_serial(self):
        cmd = []
        closed = socket.create_server(("127.0.0.1", 0))
        port = closed.getsockname()[1]
        closed.close()
        answers = {"pidof": b"4321\n", "cat": PROC_NET_UNIX.encode(), "tcp:0": f"{port}\n".encode()}

        class Done:
            returncode, stderr = 0, b""

            def __init__(self, stdout):
                self.stdout = stdout

        def run(argv, **_kw):
            cmd.append(argv)
            return Done(answers.get(argv[4] if len(argv) > 4 else "", b""))

        original = device_module.subprocess.run
        device_module.subprocess.run = run
        try:
            self.assertIsNone(webview.checkbox_state(Device(serial="FAKE"), "x"))
        finally:
            device_module.subprocess.run = original
        self.assertEqual([argv[3] for argv in cmd], ["shell", "shell", "forward", "forward"])
        self.assertEqual(cmd[-1][3:], ["forward", "--remove", f"tcp:{port}"])
        self.assertTrue(all(argv[:3] == ["adb", "-s", "FAKE"] for argv in cmd), cmd)


class ChoiceIndexTest(unittest.TestCase):
    CHOICES = ["1 · un", "2 · deux", "3 · trois"]

    def run_fake(self, value, pid="4321\n"):
        fake = FakeDevTools(value)
        self.addCleanup(fake.close)
        d = AdbFake(fake.port, pid)
        return webview.choice_index(d, "Groupe", self.CHOICES, scope="carte"), d, fake

    def test_reads_the_index_and_removes_the_forward(self):
        index, d, fake = self.run_fake(2)
        self.assertEqual(index, 2)
        self.assertEqual(d.calls[-1], ("forward", "--remove", f"tcp:{fake.port}"))
        self.assertTrue(fake.closed.wait(5))
        params = fake.requests[0]["params"]
        self.assertEqual(params["expression"], webview.choice_expression("Groupe", self.CHOICES, "carte"))
        self.assertTrue(params["returnByValue"])

    def test_null_out_of_range_or_boolean_is_none(self):
        for value in (None, 3, -1, True):
            index, d, fake = self.run_fake(value)
            self.assertIsNone(index, value)
            self.assertEqual(d.calls[-1], ("forward", "--remove", f"tcp:{fake.port}"))

    def test_no_devtools_socket_is_none_without_forward(self):
        index, d, _fake = self.run_fake(1, pid="999\n")
        self.assertIsNone(index)
        self.assertFalse([c for c in d.calls if c[0] == "forward"])


class BenchFallbackTest(unittest.TestCase):
    """bench_setup asks uiautomator first, DevTools only when uiautomator shows no state."""

    TICKED = 'checkable="true" checked="true"'
    NO_STATE = 'checkable="false" checked="false"'

    @staticmethod
    def section(box_attrs: str) -> str:
        return dump(
            node("192.0.2.10:18443"),
            node("ntfy : aucun"),
            node(
                rid=bench_setup.APPLY_OTHERS_ID,
                cls="android.widget.CheckBox",
                bounds="[40,300][90,350]",
                extra=box_attrs,
            ),
        )

    def with_devtools(self, answers):
        """Replaces webview.checkbox_state by answers, in turn; returns the labels it was asked."""
        asked = []
        saved = bench_setup.webview.checkbox_state

        def fake(d, label):
            asked.append(label)
            return answers.pop(0)

        bench_setup.webview.checkbox_state = fake
        self.addCleanup(setattr, bench_setup.webview, "checkbox_state", saved)
        return asked

    def untick(self, dumps):
        device = Scrolling(dumps)
        bench_setup.untick_apply_others(device, "192.0.2.10:18443", ["odoo"])
        return device

    def test_exposed_state_never_asks_devtools(self):
        asked = self.with_devtools([])
        device = self.untick([self.section(self.TICKED), self.section('checkable="true" checked="false"')])
        self.assertEqual(asked, [])
        self.assertEqual(len(device.taps()), 1)

    def test_hidden_state_ticked_is_tapped_and_read_again_from_the_dom(self):
        asked = self.with_devtools([True, False])
        device = self.untick([self.section(self.NO_STATE)])
        self.assertEqual(asked, [bench_setup.APPLY_OTHERS_LABEL] * 2)
        self.assertEqual(len(device.taps()), 1)

    def test_hidden_state_clear_is_left_alone(self):
        asked = self.with_devtools([False])
        device = self.untick([self.section(self.NO_STATE)])
        self.assertEqual(len(asked), 1)
        self.assertEqual(device.taps(), [])

    def test_still_ticked_or_unreadable_after_the_tap_fails(self):
        self.with_devtools([True, True])
        with self.assertRaisesRegex(UiError, "toujours coché"):
            self.untick([self.section(self.NO_STATE)])
        self.with_devtools([True, None])
        with self.assertRaisesRegex(UiError, "illisible après le toucher"):
            self.untick([self.section(self.NO_STATE)])

    def test_devtools_unreachable_keeps_the_refusal(self):
        asked = self.with_devtools([None])
        device = Scrolling([self.section(self.NO_STATE)])
        with self.assertRaisesRegex(UiError, "ne montre pas son état"):
            bench_setup.untick_apply_others(device, "192.0.2.10:18443", ["odoo"])
        self.assertEqual(asked, [bench_setup.APPLY_OTHERS_LABEL])
        self.assertEqual(device.taps(), [])

    def http_section(self, box_attrs: str) -> str:
        return dump(
            node("Sécurité"),
            node(cls="android.widget.CheckBox", bounds="[40,300][90,350]", extra=box_attrs),
            node("Serveur de test seulement"),
        )

    def turn_on(self, dumps):
        class Options(Scrolling):
            def wait_for(self, timeout=15, **criteria):
                return parse_dump(dump(node("Options", cls="android.widget.TextView")))[0]

            def find(self, nodes=None, **criteria):
                return parse_dump(dump(node("Sécurité")))[0]

        saved = (bench_setup.chat.ensure_screen, bench_setup.app.reset_to_home, bench_setup.app.tap_in_view)
        bench_setup.chat.ensure_screen = lambda d: None
        bench_setup.app.reset_to_home = lambda d: None
        bench_setup.app.tap_in_view = lambda d, **kw: None
        try:
            device = Options(dumps)
            bench_setup.turn_on_http(device)
        finally:
            bench_setup.chat.ensure_screen, bench_setup.app.reset_to_home, bench_setup.app.tap_in_view = saved
        return device

    def test_turn_on_http_reads_the_dom_when_hidden(self):
        asked = self.with_devtools([False, True])
        device = self.turn_on([self.http_section(self.NO_STATE)])
        self.assertEqual(asked, [bench_setup.ALLOW_HTTP_LABEL] * 2)
        self.assertEqual(len(device.taps()), 2)  # Options, then the box
        self.with_devtools([True])
        device = self.turn_on([self.http_section(self.NO_STATE)])
        self.assertEqual(len(device.taps()), 1)  # Options only: already ticked
        self.with_devtools([False, False])
        with self.assertRaisesRegex(UiError, "ne se coche pas"):
            self.turn_on([self.http_section(self.NO_STATE)])
        # Neither source answers: one blind tap, as before
        asked = self.with_devtools([None])
        device = self.turn_on([self.http_section(self.NO_STATE)])
        self.assertEqual(len(asked), 1)
        self.assertEqual(len(device.taps()), 2)

    def test_box_labels_are_the_app_texts(self):
        self.assertEqual(bench_setup.ALLOW_HTTP_LABEL, "Autoriser http (non chiffré)")
        self.assertEqual(bench_setup.APPLY_OTHERS_LABEL, "Appliquer aussi aux comptes sans ntfy")


if __name__ == "__main__":
    unittest.main()
