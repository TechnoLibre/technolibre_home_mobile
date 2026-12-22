"""Offline tests of the security scenario's readers: no phone, no adb."""

from __future__ import annotations

import os
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import dump, node  # noqa: E402

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import security  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

FR = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")


def fr_value(key: str) -> str:
    """The French text of key in src/i18n/fr.ts; fails the test when the key is absent."""
    m = re.search(rf'^\s*"{re.escape(key)}": "((?:[^"\\]|\\.)*)",?$', FR, re.MULTILINE)
    if m is None:
        raise AssertionError(f"{key} absent from fr.ts")
    return m.group(1)


def page(*texts: str):
    return parse_dump(dump(*(node(text=t) for t in texts)))


class TextsTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(security.ROW_TITLE, fr_value("security.title"))
        self.assertEqual(security.SUMMARY_TITLE, fr_value("security.summary.title"))
        self.assertEqual(security.GUIDE_TITLE, fr_value("security.practices.title"))
        self.assertEqual(security.FIRST_TOPIC, fr_value("security.practices.account.title"))
        self.assertEqual(security.LAST_TOPIC, fr_value("security.practices.lost.title"))
        self.assertRegex(fr_value("security.summary.read") + " ›", security.READ_RE)
        self.assertRegex(fr_value("security.summary.read"), security.READ_RE)
        self.assertRegex(fr_value("guide.larger"), security.LARGER_RE)
        self.assertRegex(fr_value("guide.smaller"), security.SMALLER_RE)
        self.assertEqual(security.DEVICE_TITLE, fr_value("security.device.title"))
        self.assertEqual(security.FIRST_FINDING, fr_value("security.device.screen_lock.title"))
        self.assertRegex(fr_value("security.device.open") + " ›", security.DEVICE_OPEN_RE)
        score = fr_value("security.score").replace("{ok}", "7").replace("{fix}", "2").replace("{unknown}", "1")
        self.assertRegex(score, security.SCORE_RE)
        self.assertEqual(security.FIRST_NETWORK_FINDING, fr_value("security.network.wifi.title"))
        for key in ("security.status.ok", "security.status.fix", "security.status.unknown", "security.status.review"):
            self.assertRegex(fr_value(key), security.STATUS_RE)
            self.assertRegex("⚠" + fr_value(key), security.STATUS_RE)

    def test_tool_read_alone_or_with_its_line(self):
        title = fr_value("security.practices.title")
        self.assertRegex(title, security.TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.practices')}", security.TOOL_RE)
        self.assertNotRegex(f"{title}X", security.TOOL_RE)


class PageReadyTest(unittest.TestCase):
    def test_summary_and_tool(self):
        self.assertTrue(security.page_ready(page("Sécurité", "Par où commencer", "Bonnes pratiques")))

    def test_options_page_is_not_the_security_page(self):
        self.assertFalse(security.page_ready(page("Sécurité", "Biométrie", "Permissions")))

    def test_summary_without_tool(self):
        self.assertFalse(security.page_ready(page("Par où commencer")))


class DeviceReadyTest(unittest.TestCase):
    def test_score_finding_and_status(self):
        self.assertTrue(security.device_ready(page(
            "OK : 7 · À corriger : 2 · Inconnu : 1", "Verrouillage de l'écran", "À corriger")))

    def test_reading_is_not_ready(self):
        self.assertFalse(security.device_ready(page("Bilan de l'appareil", "Lecture des réglages du téléphone…")))

    def test_status_word_needed(self):
        self.assertFalse(security.device_ready(page("OK : 7 · À corriger : 2 · Inconnu : 1", "Verrouillage de l'écran")))


class NetworkReadyTest(unittest.TestCase):
    def test_tool_read_alone_or_with_its_line(self):
        title = fr_value("security.network.title")
        self.assertRegex(title, security.NETWORK_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.network')}", security.NETWORK_TOOL_RE)
        self.assertNotRegex(fr_value("security.network.wifi.title"), security.NETWORK_TOOL_RE)

    def test_score_finding_and_status(self):
        self.assertTrue(security.network_ready(page(
            "OK : 4 · À corriger : 1 · Inconnu : 1", "Wi-Fi courant", "Inconnu")))

    def test_reading_is_not_ready(self):
        self.assertFalse(security.network_ready(page("Réseau Wi-Fi courant", "Lecture du réseau du téléphone…")))


class ServersReadyTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(security.NO_SERVER, fr_value("security.servers.none"))
        check = fr_value("security.servers.check")
        self.assertRegex(check, security.SERVER_CHECK_RE)
        self.assertRegex(f"{check} : odoo.example.org ›", security.SERVER_CHECK_RE)
        self.assertNotRegex(fr_value("security.servers.check_again"), security.SERVER_CHECK_RE)

    def test_tool_read_alone_or_with_its_line(self):
        title = fr_value("security.servers.title")
        self.assertRegex(title, security.SERVERS_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.servers')}", security.SERVERS_TOOL_RE)

    def test_a_server_or_none(self):
        self.assertTrue(security.servers_ready(page("Serveurs Odoo et TLS", "Vérifier : odoo.example.org ›")))
        self.assertTrue(security.servers_ready(page("Serveurs Odoo et TLS", security.NO_SERVER)))

    def test_the_security_page_is_not_ready(self):
        self.assertFalse(security.servers_ready(page("Sécurité", "Par où commencer", "Serveurs Odoo et TLS")))


class AppReadyTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(security.FIRST_APP_FINDING, fr_value("security.app.database.title"))
        title = fr_value("security.app.title")
        self.assertRegex(title, security.APP_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.app')}", security.APP_TOOL_RE)

    def test_score_finding_and_status(self):
        self.assertTrue(security.app_ready(page(
            "OK : 5 · À corriger : 1 · Inconnu : 0", "Base de données locale", "OK")))

    def test_reading_is_not_ready(self):
        self.assertFalse(security.app_ready(page("Sécurité de l'appli ERPLibre", "Lecture des réglages de l'appli…")))


class LostReadyTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(security.LOST_FIRST_PHASE, fr_value("security.lost.before.title"))
        self.assertEqual(security.LOST_FIRST_STEP, fr_value("security.lost.lock.title"))
        self.assertEqual(security.LOST_LAST_PHASE, fr_value("security.lost.after.title"))
        title = fr_value("security.lost.title")
        self.assertRegex(title, security.LOST_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.lost')}", security.LOST_TOOL_RE)

    def test_phases_and_step(self):
        self.assertTrue(security.lost_ready(page(
            "Téléphone perdu ou volé", "Avant : préparer le téléphone", "Un code de verrouillage", "Après")))

    def test_the_practices_guide_is_not_ready(self):
        self.assertFalse(security.lost_ready(page("Bonnes pratiques", "Téléphone perdu ou volé", "Votre compte ERPLibre")))

    def test_last_phase_needed(self):
        self.assertFalse(security.lost_ready(page("Avant : préparer le téléphone", "Un code de verrouillage")))


class PortsReadyTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(security.PORTS_APP_NONE, fr_value("security.ports.app_none"))
        title = fr_value("security.ports.title")
        self.assertRegex(title, security.PORTS_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.ports')}", security.PORTS_TOOL_RE)
        for key in ("security.ports.start", "security.ports.again"):
            self.assertRegex(fr_value(key), security.PORTS_START_RE)
            self.assertRegex(fr_value(key) + " ›", security.PORTS_START_RE)
        self.assertNotRegex(fr_value("security.ports.running"), security.PORTS_START_RE)
        self.assertRegex(fr_value("security.ports.status.done").replace("{open}", "3"), security.PORTS_DONE_RE)
        self.assertNotRegex(fr_value("security.ports.status.cancelled").replace("{open}", "3"), security.PORTS_DONE_RE)
        self.assertRegex(fr_value("security.status.review"), security.STATUS_RE)
        self.assertRegex("•" + fr_value("security.status.review"), security.STATUS_RE)

    def test_no_port_line_and_status(self):
        self.assertTrue(security.ports_ready(page(
            "Ports du téléphone", security.PORTS_APP_NONE, "Balayage terminé. Ports ouverts : 2.", "À examiner")))

    def test_running_is_not_ready(self):
        self.assertFalse(security.ports_ready(page(security.PORTS_APP_NONE, "Balayage : 40 %")))

    def test_check_runs_before_the_lost_phone_guide(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        self.assertLess(source.index('ctx.check("ports_telephone"'), source.index('ctx.check("telephone_perdu"'))


class WaitPastNoticeTest(unittest.TestCase):
    class Phone:
        """Answers the given dumps in turn and counts the back presses."""

        def __init__(self, *dumps):
            self.dumps = list(dumps)
            self.backs = 0

        def dump(self):
            return self.dumps.pop(0)

        def back(self):
            self.backs += 1

    def test_dismisses_the_notification_request_then_waits_for_the_end(self):
        request = parse_dump(dump(node(text="Autoriser ERPLibre à vous envoyer des notifications ?",
                                       pkg="com.google.android.permissioncontroller")))
        done = page(security.PORTS_APP_NONE, "Balayage terminé. Ports ouverts : 0.")
        phone = self.Phone(request, done)
        self.assertIs(security.wait_past_notice(phone, 5, security.PORTS_DONE_RE), done)
        self.assertEqual(phone.backs, 1)

    def test_returns_at_once_without_a_request(self):
        done = page("Balayage terminé. Ports ouverts : 0.")
        phone = self.Phone(done)
        self.assertIs(security.wait_past_notice(phone, 5, security.PORTS_DONE_RE), done)
        self.assertEqual(phone.backs, 0)


class LanReadyTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        title = fr_value("security.lan.title")
        self.assertRegex(title, security.LAN_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.lan')}", security.LAN_TOOL_RE)
        for key, regex in (("security.lan.mode.risky", security.LAN_RISKY_RE), ("security.lan.mode.all", security.LAN_ALL_RE)):
            self.assertRegex(fr_value(key), regex)
            self.assertRegex(fr_value(key) + " ›", regex)
        self.assertNotRegex(fr_value("security.lan.mode.all"), security.LAN_RISKY_RE)

    def test_both_modes(self):
        self.assertTrue(security.lan_ready(page("Réseau local", "Appareils et services à risque ›", "Appareils et tous les ports ›")))

    def test_one_mode_is_not_ready(self):
        self.assertFalse(security.lan_ready(page("Réseau local", "Appareils et services à risque")))

    def test_check_runs_after_the_ports_and_before_the_lost_phone_guide(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        at = source.index('ctx.check("reseau_local"')
        self.assertLess(source.index('ctx.check("ports_telephone"'), at)
        self.assertLess(at, source.index('ctx.check("telephone_perdu"'))


class AllAppsOptionTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(security.PERMISSIONS_ROW, fr_value("button.permissions"))
        self.assertEqual(security.ALL_APPS_LABEL, fr_value("permissions.all_packages.label"))

    def test_check_runs_after_the_local_network_and_before_the_lost_phone_guide(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        at = source.index('ctx.check("option_applis"')
        self.assertLess(source.index('ctx.check("reseau_local"'), at)
        self.assertLess(at, source.index('ctx.check("telephone_perdu"'))

    def test_check_never_touches_the_box(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        body = source[source.index("def check_all_apps_option("):source.index("def run(")]
        self.assertEqual(body.count("app.tap_in_view("), 1)
        self.assertIn("text=PERMISSIONS_ROW", body)


class AuditReadyTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        title = fr_value("security.audit.title")
        self.assertRegex(title, security.AUDIT_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.audit')}", security.AUDIT_TOOL_RE)
        self.assertEqual(security.AUDIT_FIRST_SECTION, fr_value("security.audit.access.title"))

    def test_first_section_and_score(self):
        self.assertTrue(security.audit_ready(page("Audit des applis", "OK : 1 · À corriger : 0 · Inconnu : 0", "Accès puissants")))

    def test_section_without_score_is_not_ready(self):
        self.assertFalse(security.audit_ready(page("Audit des applis", "Accès puissants")))

    def test_check_runs_after_the_option_and_before_the_lost_phone_guide(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        at = source.index('ctx.check("audit_applis"')
        self.assertLess(source.index('ctx.check("option_applis"'), at)
        self.assertLess(at, source.index('ctx.check("telephone_perdu"'))

    def test_check_touches_only_the_tool(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        body = source[source.index("def check_audit("):source.index("def check_all_apps_option(")]
        self.assertEqual(body.count("app.tap_in_view("), 1)
        self.assertIn("regex=AUDIT_TOOL_RE", body)


class LogReadyTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        title = fr_value("security.log.title")
        self.assertRegex(title, security.LOG_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.log')}", security.LOG_TOOL_RE)
        self.assertEqual(security.LOG_RETENTION, fr_value("security.log.retention"))

    def test_check_runs_after_the_audit_and_before_the_lost_phone_guide(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        at = source.index('ctx.check("journal_securite"')
        self.assertLess(source.index('ctx.check("audit_applis"'), at)
        self.assertLess(at, source.index('ctx.check("telephone_perdu"'))

    def test_check_touches_only_the_tool(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        body = source[source.index("def check_log("):source.index("def audit_ready(")]
        self.assertEqual(body.count("app.tap_in_view("), 1)
        self.assertIn("regex=LOG_TOOL_RE", body)
        self.assertIn("text=LOG_RETENTION", body)


class HibpReadyTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        title = fr_value("security.hibp.title")
        self.assertRegex(title, security.HIBP_TOOL_RE)
        self.assertRegex(f"{title} {fr_value('security.tools.hibp')}", security.HIBP_TOOL_RE)
        self.assertEqual(security.HIBP_TYPED_TITLE, fr_value("security.hibp.typed.title"))

    def test_check_runs_after_the_log_and_before_the_lost_phone_guide(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        at = source.index('ctx.check("mot_de_passe_divulgue"')
        self.assertLess(source.index('ctx.check("journal_securite"'), at)
        self.assertLess(at, source.index('ctx.check("telephone_perdu"'))

    def test_check_touches_only_the_tool(self):
        source = Path(security.__file__).read_text(encoding="utf-8")
        body = source[source.index("def check_hibp("):source.index("def check_log(")]
        self.assertEqual(body.count("app.tap_in_view("), 1)
        self.assertIn("regex=HIBP_TOOL_RE", body)
        self.assertIn("text=HIBP_TYPED_TITLE", body)


class RegistryTest(unittest.TestCase):
    def test_registered_and_default(self):
        self.assertIs(SCENARIOS["security"], security)
        self.assertIn("security", DEFAULT)
        self.assertTrue(security.__doc__ and callable(security.run))

    def test_runs_just_before_graphic(self):
        # graphic, which switches the theme and the font, stays the last one
        self.assertEqual(list(SCENARIOS)[-2:], ["security", "graphic"])

    def test_manual_pairs(self):
        self.assertTrue(security.MANUAL)
        for item in security.MANUAL:
            self.assertEqual(len(item), 2)
            for text in item:
                self.assertTrue(text.strip())

    def test_security_alerts_are_manual_lines(self):
        french = " ".join(item[0] for item in security.MANUAL)
        self.assertIn(fr_value("security.log.type.usb_debugging_on"), french)
        self.assertIn("jobscheduler run -f ca.erplibre.home 4826", french)
        self.assertIn(fr_value("security.log.notifications_off"), french)

    def test_refused_unlock_is_a_manual_line(self):
        french = " ".join(item[0] for item in security.MANUAL)
        self.assertIn(fr_value("security.log.type.biometry_failed"), french)


if __name__ == "__main__":
    unittest.main()
