"""Offline tests of the Applications helpers against the add form and the list: no phone, no adb.

Every sample is invented: example.com hosts and a role word for the user.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import dump  # noqa: E402

from uia import applications  # noqa: E402
from uia.errors import UiTimeout  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

BUTTON = "android.widget.Button"
TEXT = "android.widget.TextView"


def _node(text="", rid="", cls="android.view.View", desc="", bounds="[0,0][100,50]", children=""):
    head = (
        f'<node text="{text}" resource-id="{rid}" class="{cls}" package="ca.erplibre.home" '
        f'content-desc="{desc}" bounds="{bounds}"'
    )
    return f"{head}>{children}</node>" if children else f"{head}/>"


class SummaryLabelsTest(unittest.TestCase):
    def test_sync_summary_matches_old_and_new_label(self):
        for text in ("☁ Synchronisation Odoo (optionnel)", "Synchronisation Odoo optionnel", " Synchronisation Odoo optionnel "):
            self.assertRegex(text, applications.SYNC_SUMMARY_RE)

    def test_sync_summary_does_not_match_the_ntfy_row(self):
        self.assertNotRegex("Notifications NTFY optionnel", applications.SYNC_SUMMARY_RE)

    def test_manual_summary(self):
        for text in ("Saisir manuellement", "ou saisir manuellement"):
            self.assertRegex(text, applications.MANUAL_RE)


class EntriesTest(unittest.TestCase):
    def test_entry_read_past_the_address_button(self):
        row = _node(
            bounds="[40,200][960,420]",
            children="".join(
                [
                    _node("https://erp.example.com", cls=TEXT, bounds="[60,210][900,250]"),
                    _node("", cls=BUTTON, desc="Adresse : https://erp.example.com", bounds="[60,200][900,260]"),
                    _node("demo", cls=TEXT, bounds="[120,270][900,300]"),
                    _node("", cls=BUTTON, bounds="[60,320][200,400]"),
                    _node("ℹ", cls=BUTTON, desc="Informations Odoo", bounds="[220,320][360,400]"),
                    _node("", cls=BUTTON, bounds="[380,320][520,400]"),
                    _node("", cls=BUTTON, bounds="[540,320][680,400]"),
                ]
            ),
        )
        xml = dump(_node(rid=applications.LIST_ID, cls="android.widget.ListView", bounds="[40,200][960,860]", children=row))
        self.assertEqual(applications.entries(parse_dump(xml)), [("https://erp.example.com", "demo")])


class AddApplicationTest(unittest.TestCase):
    """add_application opens the folded manual block before it types, and unfolds the sync row by its new label."""

    def _ctx(self, device):
        config = {
            "UIA_CHAT_SERVER": "https://erp.example.com",
            "UIA_SELF_LOGIN": "demo",
            "UIA_SELF_PASSWORD": "invented-secret",
            "UIA_CHAT_DB": "demo_db",
        }
        ctx = mock.Mock()
        ctx.device = device
        ctx.require_config.side_effect = lambda key, _what: config[key]
        return ctx

    def _run(self, url_shown_at_first: bool):
        device = mock.Mock()
        waits = []

        def wait_for(timeout=15, **criteria):
            waits.append((timeout, criteria))
            if criteria.get("resource_id") == applications.URL_ID and not url_shown_at_first and len(waits) == 2:
                raise UiTimeout("not yet")
            return mock.Mock()

        device.wait_for.side_effect = wait_for
        device.find.side_effect = [None, mock.Mock()]
        with (
            mock.patch.object(applications, "open_applications"),
            mock.patch.object(applications, "_type_into"),
            mock.patch.object(applications, "wait_added"),
            mock.patch.object(applications.app, "tap_in_view") as tap,
        ):
            applications.add_application(self._ctx(device))
        return waits, [c.kwargs for c in tap.call_args_list]

    def test_folded_manual_block_is_opened_first(self):
        waits, taps = self._run(url_shown_at_first=False)
        self.assertEqual(waits[1], (3, {"resource_id": applications.URL_ID}))
        self.assertEqual(taps[0], {"regex": applications.MANUAL_RE})
        self.assertIn({"regex": applications.SYNC_SUMMARY_RE}, taps)
        self.assertEqual(taps[-1], {"resource_id": applications.SUBMIT_ID})

    def test_open_manual_block_is_not_tapped(self):
        _waits, taps = self._run(url_shown_at_first=True)
        self.assertNotIn({"regex": applications.MANUAL_RE}, taps)
        self.assertIn({"regex": applications.SYNC_SUMMARY_RE}, taps)


if __name__ == "__main__":
    unittest.main()
