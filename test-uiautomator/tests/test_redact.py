"""Offline tests of the masking of secrets: no phone, no adb.

Every secret here is invented. adb is replaced by a shell script of a
temporary directory that echoes its arguments, so the real adb never runs.
"""

from __future__ import annotations

import contextlib
import io
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from scenarios import bench_setup  # noqa: E402
from uia import applications  # noqa: E402
from uia.config import secret_values  # noqa: E402
from uia.device import LAST_SEEN_SUFFIX, Device  # noqa: E402
from uia.errors import AdbError, UiError, UiTimeout  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.redact import MASK, Redactor, forms, link_secrets, mask_fields  # noqa: E402
from uia.runner import FAIL, Context  # noqa: E402
from uia.textinput import UnsupportedText  # noqa: E402

PASSWORD = "made up pw'7"
PEER_PASSWORD = "other-made-up-pw"
TOKEN = "tk_madeup_9f3"
LINK = f"erplibre-ntfy:setup?v=1&url=https%3A%2F%2F192.0.2.10%3A18453&token={TOKEN}&prefix=bench"
CONFIG = {"_path": "", "UIA_SELF_PASSWORD": PASSWORD, "UIA_PEER_PASSWORD": PEER_PASSWORD, "UIA_NTFY_LINK": LINK}


def leaks(text: str) -> list[str]:
    """The secrets of CONFIG, in any spelling, that text still holds."""
    return [s for s in (PASSWORD, PEER_PASSWORD, LINK, TOKEN) for f in forms(s) if f in text]


def node(text="", rid="", cls="android.view.View", bounds="[0,0][100,50]", extra=""):
    return (
        f'<node text="{escape(text, {chr(34): "&quot;"})}" resource-id="{rid}" class="{cls}" '
        f'package="ca.erplibre.home" content-desc="" bounds="{bounds}" {extra}/>'
    )


def dump(*nodes: str) -> str:
    return "<?xml version='1.0' ?><hierarchy rotation=\"0\">" + "".join(nodes) + "</hierarchy>"


def fake_adb(tmp: Path, body: str) -> str:
    """A shell script standing for adb, written in tmp; returns its path."""
    path = tmp / "adb"
    path.write_text("#!/bin/sh\n" + body + "\n", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return str(path)


class ScreenDevice(Device):
    """A Device whose dumps are xml and whose screenshots are counted, never taken."""

    def __init__(self, xml: str, out_dir: Path):
        super().__init__(serial="FAKE", out_dir=out_dir)
        self.xml = xml
        self.calls: list[tuple[str, ...]] = []
        self.screenshots = 0

    def adb(self, *args, timeout=30, check=True):
        self.calls.append(args)
        return b""

    def dump(self, retries=3):
        self.last_xml = self.xml
        return parse_dump(self.xml)

    def screen_state(self):
        return True, False

    def screenshot(self, path):
        self.screenshots += 1
        Path(path).write_bytes(b"png")
        return Path(path)


class RedactorTest(unittest.TestCase):
    def test_every_spelling_is_masked_with_a_fixed_mask(self):
        r = Redactor()
        r.add(PASSWORD, LINK)
        for f in forms(PASSWORD) | forms(LINK):
            self.assertEqual(r.redact(f"<{f}>"), f"<{MASK}>")
        self.assertEqual(r.redact("a"), "a")
        self.assertTrue(r.holds(escape(LINK)))
        self.assertFalse(r.holds("nothing here"))

    def test_mask_tells_no_length(self):
        r = Redactor()
        r.add("ab1", "a much longer invented secret")
        self.assertEqual(r.redact("ab1"), r.redact("a much longer invented secret"))

    def test_empty_values_are_ignored(self):
        r = Redactor()
        r.add("", "")
        self.assertFalse(r)
        self.assertEqual(r.redact("text"), "text")

    def test_link_secrets_keep_the_token_apart(self):
        self.assertEqual(link_secrets(LINK), [LINK, TOKEN])
        self.assertEqual(link_secrets(""), [])

    def test_config_secrets(self):
        values = secret_values(CONFIG)
        for secret in (PASSWORD, PEER_PASSWORD, LINK, TOKEN):
            self.assertIn(secret, values)
        self.assertEqual(secret_values({"UIA_SELF_LOGIN": "phone_user"}), [])


class TypeTextTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def run_adb(self, body: str, call):
        d = Device(serial="FAKE", adb=fake_adb(self.dir, body), out_dir=self.dir / "out")
        d.verbose = True
        out = io.StringIO()
        with contextlib.redirect_stdout(out), self.assertRaises(AdbError) as cm:
            call(d)
        return out.getvalue(), str(cm.exception), d

    def test_verbose_line_and_error_never_hold_the_secret(self):
        # The fake adb echoes its whole command line on stderr and fails
        printed, message, d = self.run_adb('echo "error: $*" >&2; exit 1', lambda d: d.type_text(PASSWORD, secret=True))
        self.assertIn("input text", printed)
        self.assertIn(MASK, printed)
        self.assertIn(MASK, message)
        self.assertEqual(leaks(printed + message), [])
        self.assertTrue(d.secret_typed)

    def test_timeout_message_never_holds_the_secret(self):
        def call(d):
            d.redactor.add(LINK)
            d.adb("shell", "input", "text", LINK, timeout=0.2)

        printed, message, _ = self.run_adb("exec sleep 5", call)
        self.assertIn("adb trop long", message)
        self.assertEqual(leaks(printed + message), [])

    def test_plain_text_still_prints(self):
        printed, message, d = self.run_adb('echo "error: $*" >&2; exit 1', lambda d: d.type_text("uia 1"))
        self.assertIn("uia%s1", printed)
        self.assertFalse(d.secret_typed)

    def test_untypable_secret_names_no_character(self):
        d = Device(serial="FAKE", adb=fake_adb(self.dir, "exit 0"), out_dir=self.dir)
        with self.assertRaises(UnsupportedText) as cm:
            d.type_text("pwé9", secret=True)
        self.assertNotIn("é", str(cm.exception))
        self.assertNotIn("pw", str(cm.exception))

    def test_criteria_are_masked_in_timeouts(self):
        d = ScreenDevice(dump(node("nothing")), self.dir)
        d.redactor.add(LINK)
        with self.assertRaises(UiTimeout) as cm:
            d.wait_for(timeout=0, text=LINK)
        with self.assertRaises(UiError) as cm2:
            d.require(text=LINK)
        self.assertEqual(leaks(str(cm.exception) + str(cm2.exception)), [])


class SaveFailureTest(unittest.TestCase):
    SECRET_SCREEN = dump(node(LINK, cls="android.widget.EditText"), node(f"token {TOKEN}"), node(PASSWORD))

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_dump_is_written_masked_and_without_screenshot(self):
        d = ScreenDevice(self.SECRET_SCREEN, self.dir)
        d.redactor.add(*secret_values(CONFIG))
        files = d.save_failure("bench_setup_lien_ntfy")
        self.assertEqual([f.suffix for f in files], [".xml"])
        self.assertEqual(d.screenshots, 0)
        saved = files[0].read_text(encoding="utf-8")
        self.assertIn(MASK, saved)
        self.assertEqual(leaks(saved), [])
        self.assertEqual(leaks("".join(p.read_text("utf-8", "replace") for p in self.dir.iterdir())), [])

    def test_no_screenshot_once_a_secret_was_typed(self):
        d = ScreenDevice(dump(node("Services")), self.dir)
        d.type_text(PASSWORD, secret=True)
        self.assertEqual([f.suffix for f in d.save_failure("x")], [".xml"])
        self.assertEqual(d.screenshots, 0)

    def test_the_last_dump_read_is_kept_when_the_screen_changed(self):
        d = ScreenDevice(dump(node("Services")), self.dir)
        d.last_xml = dump(node(f"token {TOKEN}"))
        d.redactor.add(*secret_values(CONFIG))
        files = d.save_failure("x")
        self.assertEqual(sorted(f.name[16:] for f in files), ["x.png", "x.xml", "x_derniere_lecture.xml"])
        seen = next(f for f in files if f.name.endswith(LAST_SEEN_SUFFIX)).read_text(encoding="utf-8")
        self.assertIn("token", seen)
        self.assertEqual(leaks(seen), [])

    def test_no_second_dump_when_the_screen_is_the_same(self):
        d = ScreenDevice(dump(node("Services")), self.dir)
        d.last_xml = d.xml
        self.assertEqual(sorted(f.suffix for f in d.save_failure("x")), [".png", ".xml"])

    def test_screenshot_kept_when_nothing_secret_shows(self):
        d = ScreenDevice(dump(node("Services")), self.dir)
        d.redactor.add(*secret_values(CONFIG))
        self.assertEqual(sorted(f.suffix for f in d.save_failure("x")), [".png", ".xml"])


class ContextTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_log_detail_and_evidence_are_masked(self):
        d = ScreenDevice(self.SCREEN, self.dir)
        ctx = Context("bench_setup", d, CONFIG)
        out = io.StringIO()

        def failing():
            ctx.log(f"typing {LINK}")
            ctx.manual(f"paste {LINK} by hand")
            raise UiError(f"refused {PASSWORD} for {TOKEN}")

        def crashing():
            raise RuntimeError(f"bug with {PEER_PASSWORD}")

        with contextlib.redirect_stdout(out):
            first = ctx.check("one", failing)
            second = ctx.check("two", crashing)
        self.assertEqual((first.status, second.status), (FAIL, FAIL))
        self.assertEqual(leaks(out.getvalue() + first.detail + second.detail + "".join(ctx.manual_items)), [])
        saved = "".join(Path(p).read_text("utf-8", "replace") for r in ctx.results for p in r.evidence)
        self.assertEqual(leaks(saved), [])

    SCREEN = dump(node(LINK))

    def test_each_check_starts_without_typed_secret(self):
        d = ScreenDevice(dump(node("Services")), self.dir)
        ctx = Context("x", d, {"_path": ""})

        def typing():
            d.type_text(PASSWORD, secret=True)
            raise UiError("failed")

        with contextlib.redirect_stdout(io.StringIO()):
            typed = ctx.check("typed", typing)
            plain = ctx.check("plain", lambda: (_ for _ in ()).throw(UiError("failed")))
        self.assertFalse(any(p.endswith(".png") for p in typed.evidence))
        self.assertTrue(any(p.endswith(".png") for p in plain.evidence))


class ScenarioSecretTest(unittest.TestCase):
    LABEL = "192.0.2.10:18453"

    def card(self, field_text: str) -> str:
        return dump(
            node(self.LABEL),
            node("ntfy : aucun"),
            node(bench_setup.PUSH_PASTE, cls="android.widget.Button", bounds="[0,300][100,350]"),
            node(field_text, cls="android.widget.EditText", bounds="[0,400][900,450]"),
            node(bench_setup.PUSH_APPLY, cls="android.widget.Button", bounds="[0,500][100,550]"),
        )

    def test_typed_link_is_read_by_place(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = ScreenDevice(self.card(LINK), Path(tmp))
            bench_setup.wait_link_typed(d, self.LABEL, LINK, timeout=0)

    def test_link_mismatch_is_told_by_its_ntfy_url(self):
        other = LINK.replace("tk_madeup_9f3", "tk_madeup_9f4")
        with tempfile.TemporaryDirectory() as tmp:
            d = ScreenDevice(self.card(other), Path(tmp))
            with self.assertRaises(UiError) as cm:
                bench_setup.wait_link_typed(d, self.LABEL, LINK, timeout=0)
        message = str(cm.exception)
        self.assertIn("https://192.0.2.10:18453", message)
        self.assertNotIn("tk_madeup", message)
        self.assertEqual(leaks(message), [])

    def prefixes(self, text: str) -> list[str]:
        """The 8-character prefixes of TOKEN that text still holds."""
        return [TOKEN[i : i + 8] for i in range(len(TOKEN) - 7) if TOKEN[i : i + 8] in text]

    def failed_link_evidence(self, field_text: str) -> tuple[str, str]:
        """Types LINK as a secret on a card whose field reads field_text; (detail, saved files)."""
        with tempfile.TemporaryDirectory() as tmp:
            d = ScreenDevice(self.card(field_text), Path(tmp))
            ctx = Context("bench_setup", d, CONFIG)

            def typing():
                d.type_text(LINK, secret=True)
                bench_setup.wait_link_typed(d, self.LABEL, LINK, timeout=0)

            with contextlib.redirect_stdout(io.StringIO()):
                result = ctx.check("lien_ntfy", typing)
            self.assertEqual(result.status, FAIL)
            self.assertEqual(d.screenshots, 0)
            saved = "".join(Path(p).read_text("utf-8", "replace") for p in result.evidence)
            self.assertTrue(saved)
        return result.detail, saved

    def test_link_short_of_one_token_character_is_masked_in_the_dump(self):
        detail, saved = self.failed_link_evidence(LINK.replace(TOKEN, TOKEN[:-1]))
        self.assertEqual(self.prefixes(detail + saved), [])

    def test_link_with_garbled_key_or_cut_short_is_masked_in_the_dump(self):
        short = LINK.replace(TOKEN, TOKEN[:-1])
        cut = LINK[: LINK.index(TOKEN) + 9]
        for typed in (short.replace("token=", "tokn="), cut, short[1:].replace("token=", "t0ken=")):
            with self.subTest(typed=typed[:20]):
                _detail, saved = self.failed_link_evidence(typed)
                self.assertEqual(self.prefixes(saved), [])

    def test_url_encoded_token_is_masked_by_pattern(self):
        r = Redactor()
        encoded = LINK.replace(f"&token={TOKEN}", f"%26token%3D{TOKEN[:-1]}")
        self.assertEqual(self.prefixes(r.redact(encoded)), [])
        self.assertEqual(self.prefixes(r.redact(f"tokén {encoded}")), [])

    def test_patterns_leave_a_dump_well_formed(self):
        xml = dump(node("Services", extra='password="false" checkable="false"'))
        self.assertEqual(Redactor().redact(xml), xml)
        self.assertIsNotNone(parse_dump(mask_fields(self.card(LINK))))

    def test_read_link(self):
        self.assertIn("champ introuvable", bench_setup.read_link(None))
        self.assertIn("champ vide", bench_setup.read_link(""))
        self.assertIn("pas un lien", bench_setup.read_link(TOKEN))
        self.assertNotIn(TOKEN, bench_setup.read_link(LINK))

    def test_password_is_typed_secret_and_never_read_back(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = ScreenDevice(dump(node("form")), Path(tmp))
            saved = applications.app.tap_in_view
            applications.app.tap_in_view = lambda *_a, **_k: None
            searched = []
            d.wait_for = lambda timeout=15, **criteria: searched.append(criteria)
            try:
                applications._type_into(d, applications.PASSWORD_ID, PASSWORD, secret=True)
            finally:
                applications.app.tap_in_view = saved
        self.assertEqual(searched, [])
        self.assertTrue(d.secret_typed)
        self.assertTrue(d.redactor.holds(PASSWORD))
        self.assertTrue(any(c[:3] == ("shell", "input", "text") for c in d.calls))


if __name__ == "__main__":
    unittest.main()
