"""Offline tests of the chat_push helpers: no phone, no adb, no real server.

Every sample below is invented: example.com hosts, made-up ids and texts,
role words for people. The dumpsys outputs follow the shape Android
prints, trimmed to the lines the parsers read.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from scenarios import chat_push  # noqa: E402
from uia import chat, notifications  # noqa: E402
from uia.config import KNOWN_KEYS, chat_config  # noqa: E402
from uia.device import Device  # noqa: E402
from uia.errors import ScenarioSkipped, UiError, UiTimeout  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.odoo import (  # noqa: E402
    OdooClient,
    OdooError,
    OdooHttpError,
    global_mute_of,
    message_id_of,
    odoo_datetime_epoch,
    reaction_count_of,
    self_partner_of,
    session_cookie,
    unread_summary,
)
from uia.runner import SKIP, Context  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"

NOTIFICATIONS_DUMP = """\
Current Notification Manager state:
  Notification List:
    NotificationRecord(0x0a1b2c3d: pkg=ca.erplibre.home user=UserHandle{0} id=1128812628 tag=chat:cfg-7:42 importance=4 key=0|ca.erplibre.home|1128812628|chat:cfg-7:42|10999: Notification(channel=chat.0a1b2c3d4e5f shortcut=null contentView=null vibrate=null sound=null defaults=0x0 flags=0x10 color=0x00000000 category=msg groupKey=server.0a1b2c3d4e5f actions=3 vis=PRIVATE publicVersion=Notification(channel=chat.0a1b2c3d4e5f shortcut=null contentView=null vibrate=null sound=null defaults=0x0 flags=0x0 color=0x00000000 vis=PRIVATE)))
      uid=10999 userId=0
      opPkg=ca.erplibre.home
      flags=AUTO_CANCEL
      pri=1
      notification=
          fullscreenIntent=null
          when=1765000000000/1765000000000
          vis=0
          actions={
              [0] "Répondre" -> PendingIntent{1111: PendingIntentRecord{2222 ca.erplibre.home broadcastIntent}}
              [1] "Marquer lu" -> PendingIntent{3333: PendingIntentRecord{4444 ca.erplibre.home broadcastIntent}}
              [2] "👍" -> PendingIntent{5555: PendingIntentRecord{6666 ca.erplibre.home broadcastIntent}}
            }
          extras={
              android.title=String (Pair Exemple)
              android.text=String (uia-L1-101500-1)
              android.conversationTitle=String (Pair Exemple)
              android.bigText=SpannableString (first line
second line)
              erplibre.message_ids=long[] (1)
                    [0] 77
          }
      publicNotification=
          fullscreenIntent=null
          vis=1
          extras={
              android.title=String (Nouveau message — bureau)
          }
      stats=SingleNotificationStats{posttimeElapsedMs=1}
      mChannel=NotificationChannel{mId='chat.0a1b2c3d4e5f', mName=Clavardage, mImportance=4}
    NotificationRecord(0x0b1b2c3d: pkg=ca.erplibre.home user=UserHandle{0} id=9103 tag=null importance=2 key=0|ca.erplibre.home|9103|null|10999: Notification(channel=erplibre_chat_realtime shortcut=null contentView=null vibrate=null sound=null defaults=0x0 flags=0x62 color=0x00000000 category=service vis=PUBLIC))
      uid=10999 userId=0
      flags=ONGOING_EVENT|NO_CLEAR|FOREGROUND_SERVICE
      notification=
          extras={
              android.title=String (Clavardage en temps réel)
              android.text=String (À l'écoute d'un serveur)
          }
      publicNotification=
          None
      stats=SingleNotificationStats{posttimeElapsedMs=2}
    NotificationRecord(0x0c1b2c3d: pkg=ca.erplibre.home user=UserHandle{0} id=1128812628 tag=summary:cfg-9 importance=4 key=0|ca.erplibre.home|1128812628|summary:cfg-9|10999: Notification(channel=chat.9f8e7d6c5b4a shortcut=null contentView=null vibrate=null sound=null defaults=0x0 flags=0x10 color=0x00000000 vis=PUBLIC))
      flags=AUTO_CANCEL
      notification=
          extras={
              android.title=String (3 nouveaux messages — atelier)
          }
      stats=SingleNotificationStats{posttimeElapsedMs=3}
    NotificationRecord(0x0d1b2c3d: pkg=ca.erplibre.home user=UserHandle{0} id=1128812628 tag=chat:cfg-7:43 importance=4 key=0|ca.erplibre.home|1128812628|chat:cfg-7:43|10999: Notification(channel=chat.0a1b2c3d4e5f shortcut=null contentView=null vibrate=null sound=null defaults=0x0 flags=0x10 color=0x00000000 category=msg))
      notification=
          vis=-1
          extras={
              android.text=String (uia-lock-101600-2)
          }
    NotificationRecord(0x0e1b2c3d: pkg=org.example.other user=UserHandle{0} id=5 tag=null importance=3 key=0|org.example.other|5|null|10500: Notification(channel=misc shortcut=null vis=PUBLIC))
      notification=
          extras={
              android.text=String (uia-L1-101500-1 quoted elsewhere)
          }
    NotificationRecord(0x0e2b2c3d: pkg=ca.erplibre.home user=UserHandle{0} id=9101 tag=null importance=2 key=0|ca.erplibre.home|9101|null|10999: Notification(channel=erplibre_sms_gateway shortcut=null contentView=null vibrate=null sound=null defaults=0x0 flags=0x62 color=0x00000000 vis=PUBLIC))
      flags=ONGOING_EVENT|NO_CLEAR|FOREGROUND_SERVICE
      notification=
          extras={
              android.title=String (Passerelle SMS ERPLibre)
              android.text=String (En service)
          }
  Snoozed notifications:
    NotificationRecord(0x0f1b2c3d: pkg=ca.erplibre.home user=UserHandle{0} id=1 tag=chat:cfg-7:99 importance=4 key=x: Notification(channel=chat.0a1b2c3d4e5f vis=PUBLIC))
"""

SERVICES_DUMP = """\
ACTIVITY MANAGER SERVICES (dumpsys activity services)
  User 0 active services:
  * ServiceRecord{1a2b3c u0 ca.erplibre.home/.chatpush.realtime.ChatPushService c:ca.erplibre.home}
    intent={cmp=ca.erplibre.home/.chatpush.realtime.ChatPushService}
    packageName=ca.erplibre.home
    isForeground=true foregroundId=9103 types=0x40000000 foregroundNoti=Notification(channel=erplibre_chat_realtime shortcut=null vis=PUBLIC)
    createTime=-5m2s startingBgTimeout=--
  * ServiceRecord{4d5e6f u0 ca.erplibre.home/ca.erplibre.home.SmsGatewayService}
    isForeground=true foregroundId=9101 types=0x40000000 foregroundNoti=Notification(channel=erplibre_sms_gateway shortcut=null vis=PUBLIC)
"""

JOBS_DUMP = """\
Started users: [0]
Registered 2 jobs:
  JOB #u0a999/4823: 7f6e5d ca.erplibre.home/.chatpush.ChatPushJob
    u0a999 tag=*job*/ca.erplibre.home/.chatpush.ChatPushJob
  JOB #u0a999/4822: 8a7b6c ca.erplibre.home/.NoteSyncJob
Job history:
     -1m3s   START: #u0a999/4825 ca.erplibre.home/.chatpush.ChatClimbJob
"""


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def notification(nid: int, channel: str, title: str = "", text: str = "") -> notifications.NotificationRecord:
    """A posted notification of the app with nid on channel, its title and text in the extras."""
    extras = {k: v for k, v in (("android.title", title), ("android.text", text)) if v}
    return notifications.NotificationRecord(
        package=chat.PACKAGE,
        id=nid,
        tag=None,
        channel=channel,
        importance=2,
        visibility="PUBLIC",
        has_public_version=False,
        flags="ONGOING_EVENT|NO_CLEAR|FOREGROUND_SERVICE",
        extras=extras,
    )


# ── dumpsys notification ─────────────────────────────────────────────────


class NotificationParseTest(unittest.TestCase):
    def setUp(self):
        self.records = notifications.parse_notifications(NOTIFICATIONS_DUMP)

    def test_records_of_the_active_list_only(self):
        self.assertEqual(len(self.records), 6)  # the snoozed section is left out
        self.assertEqual(len(notifications.of_package(self.records, "ca.erplibre.home")), 5)

    def test_header_fields(self):
        r = self.records[0]
        self.assertEqual(r.package, "ca.erplibre.home")
        self.assertEqual(r.id, chat.CHAT_NOTIFICATION_ID)
        self.assertEqual(r.tag, "chat:cfg-7:42")
        self.assertEqual(r.channel, "chat.0a1b2c3d4e5f")
        self.assertEqual(r.importance, 4)
        self.assertEqual(r.visibility, "PRIVATE")
        self.assertTrue(r.has_public_version)
        self.assertEqual(r.flags, "AUTO_CANCEL")
        self.assertIsNone(self.records[1].tag)

    def test_actions_and_extras(self):
        r = self.records[0]
        self.assertEqual(r.actions, ["Répondre", "Marquer lu", "👍"])
        self.assertEqual(r.title, "Pair Exemple")
        self.assertEqual(r.text, "uia-L1-101500-1")
        self.assertEqual(r.extras["android.bigText"], "first line\nsecond line")
        self.assertNotIn("android.title", {k for k, v in r.extras.items() if "Nouveau" in v})

    def test_public_version_kept_apart(self):
        r = self.records[0]
        self.assertTrue(r.shows("uia-L1-101500-1"))
        self.assertNotIn("uia-L1-101500-1", r.public_text)
        self.assertIn("Nouveau message — bureau", r.public_text)
        self.assertNotIn("Nouveau message — bureau", r.private_text)

    def test_no_public_version(self):
        realtime = self.records[1]
        self.assertFalse(realtime.has_public_version)
        self.assertEqual(realtime.visibility, "PUBLIC")
        self.assertIn("FOREGROUND_SERVICE", realtime.flags)

    def test_realtime_notification_apart_from_the_sms_gateway(self):
        realtime, sms = self.records[1], self.records[5]
        self.assertIs(chat.realtime_notification(self.records), realtime)
        self.assertEqual(realtime.title, chat.REALTIME_TITLE)
        self.assertTrue(any(line in realtime.text for line in chat.REALTIME_LINES))
        self.assertIs(chat.sms_gateway_notification(self.records), sms)
        self.assertEqual((sms.id, sms.channel), (chat.SMS_GATEWAY_ID, chat.SMS_GATEWAY_CHANNEL))
        self.assertIsNone(chat.realtime_notification([sms]))
        self.assertIsNone(chat.sms_gateway_notification([realtime]))
        self.assertNotIn(sms, chat.chat_records(self.records))
        self.assertNotIn(realtime, chat.chat_records(self.records))

    def test_realtime_needs_both_id_and_channel(self):
        other_channel = notification(chat.REALTIME_ID, chat.SMS_GATEWAY_CHANNEL)
        other_id = notification(chat.SMS_GATEWAY_ID, chat.REALTIME_CHANNEL)
        self.assertIsNone(chat.realtime_notification([other_channel, other_id]))
        self.assertIsNone(chat.sms_gateway_notification([other_channel, other_id]))

    def test_visibility_from_the_body_integer(self):
        self.assertEqual(self.records[3].visibility, "SECRET")

    def test_chat_records_and_showing(self):
        mine = chat.chat_records(self.records)
        self.assertEqual([r.tag for r in mine], ["chat:cfg-7:42", "chat:cfg-7:43"])
        self.assertEqual(len(notifications.showing(self.records, "uia-L1-101500-1")), 2)
        self.assertEqual(len(notifications.showing(mine, "uia-L1-101500-1")), 1)

    def test_summary_title(self):
        summary = self.records[2]
        self.assertEqual(chat.summary_count(summary.title), (3, "atelier"))
        self.assertEqual(chat.summary_count("1 nouveau message — bureau"), (1, "bureau"))
        self.assertIsNone(chat.summary_count("Nouveau message — bureau"))

    def test_channel_from_mchannel_when_header_lacks_it(self):
        text = (
            "    NotificationRecord(0x1: pkg=ca.erplibre.home user=UserHandle{0} id=3 tag=t importance=2 key=k)\n"
            "      mChannel=NotificationChannel{mId='status', mName=x}\n"
        )
        self.assertEqual(notifications.parse_notifications(text)[0].channel, "status")

    def test_empty(self):
        self.assertEqual(notifications.parse_notifications(""), [])


class RedactionTest(unittest.TestCase):
    def test_redaction_of(self):
        self.assertEqual(notifications.redaction_of(1, 0), notifications.HIDDEN)
        self.assertEqual(notifications.redaction_of(0, None), notifications.HIDDEN)
        self.assertEqual(notifications.redaction_of(1, 1), notifications.ALLOWED)
        self.assertEqual(notifications.redaction_of(None, 1), notifications.UNKNOWN)

    def test_expected_visibility(self):
        self.assertEqual(notifications.expected_visibility(notifications.HIDDEN), "PRIVATE")
        self.assertEqual(notifications.expected_visibility(notifications.ALLOWED), "SECRET")
        self.assertEqual(notifications.expected_visibility(notifications.UNKNOWN), "SECRET")

    def test_setting_int(self):
        self.assertEqual(notifications.setting_int("1\n"), 1)
        self.assertIsNone(notifications.setting_int("null"))


class ServicesAndJobsTest(unittest.TestCase):
    def test_services(self):
        services = notifications.parse_services(SERVICES_DUMP)
        self.assertEqual(len(services), 2)
        push = notifications.service_running(services, chat.SERVICE)
        self.assertIsNotNone(push)
        self.assertTrue(push.foreground)
        self.assertEqual(push.foreground_id, chat.REALTIME_ID)
        self.assertEqual(push.foreground_channel, chat.REALTIME_CHANNEL)
        sms = notifications.service_running(services, "ca.erplibre.home/ca.erplibre.home.SmsGatewayService")
        self.assertTrue(sms.foreground)
        self.assertEqual((sms.foreground_id, sms.foreground_channel), (chat.SMS_GATEWAY_ID, chat.SMS_GATEWAY_CHANNEL))
        self.assertIsNone(notifications.service_running(notifications.parse_services("(nothing)"), chat.SERVICE))

    def test_jobs(self):
        self.assertEqual(
            notifications.registered_jobs(JOBS_DUMP),
            [(4823, "ca.erplibre.home/.chatpush.ChatPushJob"), (4822, "ca.erplibre.home/.NoteSyncJob")],
        )
        self.assertTrue(notifications.job_registered(JOBS_DUMP, "ca.erplibre.home", chat.JOB_ID))
        self.assertFalse(notifications.job_registered(JOBS_DUMP, "ca.erplibre.home", 4825))  # history only
        self.assertFalse(notifications.job_registered(JOBS_DUMP, "org.example.other", 4823))
        namespaced = "  JOB #u0a999/ns/4823: 1a ca.erplibre.home/.chatpush.ChatPushJob\n"
        self.assertTrue(notifications.job_registered(namespaced, "ca.erplibre.home", 4823))

    def test_job_run_output(self):
        self.assertTrue(notifications.job_run_started("Running job [FORCED]\n"))
        self.assertFalse(notifications.job_run_started("Could not find job 4823 in package ca.erplibre.home\n"))

    def test_one_liners(self):
        self.assertTrue(
            notifications.notifications_permission("  android.permission.POST_NOTIFICATIONS: granted=true, flags=[]")
        )
        self.assertFalse(notifications.notifications_permission("android.permission.POST_NOTIFICATIONS: granted=false"))
        self.assertIsNone(notifications.notifications_permission("no such line"))
        whitelist = "system-excidle,com.android.example,1000\nuser,ca.erplibre.home,10999\n"
        self.assertTrue(notifications.battery_exempt(whitelist, "ca.erplibre.home"))
        self.assertFalse(notifications.battery_exempt(whitelist, "ca.erplibre"))
        self.assertTrue(notifications.plugged("  AC powered: false\n  USB powered: true\n"))
        self.assertFalse(notifications.plugged("  AC powered: false\n  USB powered: false\n"))


# ── The app's screens and the shade ──────────────────────────────────────


class OptionsScreenTest(unittest.TestCase):
    def setUp(self):
        self.nodes = parse_dump(fixture("chat_options.xml"))

    def test_cards(self):
        cards = chat.account_cards(self.nodes)
        self.assertEqual([c.label for c in cards], ["bureau", "atelier"])
        self.assertTrue(cards[0].has_ntfy)
        self.assertEqual(cards[0].ntfy, "https://ntfy.example.com")
        self.assertFalse(cards[1].has_ntfy)
        self.assertEqual(sorted(cards[1].lock_nodes), sorted(chat.LOCK_LABELS))
        # the chip after « État de l'écoute » is not the second card's
        self.assertLess(cards[1].lock_nodes["hidden_locked"].bounds[1], 1350)

    def test_cards_keep_their_lock_choices_when_the_listening_state_heads_the_section(self):
        nodes = parse_dump(
            "<?xml version='1.0' ?><hierarchy rotation=\"0\">"
            + "".join(
                f'<node text="{text}" resource-id="" class="android.view.View" package="ca.erplibre.home" '
                f'content-desc="" bounds="[0,{100 * k}][900,{100 * k + 50}]" />'
                for k, text in enumerate(
                    [
                        "État de l'écoute",
                        "Aucun état lu pour l'instant.",
                        "bureau",
                        "ntfy : https://ntfy.example.com",
                        *chat.LOCK_LABELS.values(),
                        "maison",
                        "ntfy : aucun",
                        *chat.LOCK_LABELS.values(),
                    ]
                )
            )
            + "</hierarchy>"
        )
        cards = chat.account_cards(nodes)
        self.assertEqual([c.label for c in cards], ["bureau", "maison"])
        for card in cards:
            self.assertEqual(sorted(card.lock_nodes), sorted(chat.LOCK_LABELS))
        # each card's choices are its own, below its heading
        self.assertGreater(cards[1].lock_nodes["never"].index, cards[1].label_node.index)
        self.assertLess(cards[0].lock_nodes["always"].index, cards[1].label_node.index)

    def test_lock_mode(self):
        cards = chat.account_cards(self.nodes)
        self.assertEqual(cards[0].lock_mode, "always")
        self.assertIsNone(cards[1].lock_mode)  # no state exposed

    def test_find_card(self):
        cards = chat.account_cards(self.nodes)
        self.assertEqual(chat.find_card(cards, ["atelier", "atelier.example.com"]).label, "atelier")
        self.assertEqual(chat.find_card(cards, ["absent", "bureau"]).label, "bureau")
        self.assertIsNone(chat.find_card(cards, ["absent"]))

    def test_levels(self):
        self.assertTrue(chat.realtime_build(self.nodes))
        self.assertEqual(chat.checked_level(self.nodes), 3)
        xml = fixture("chat_options.xml").replace(
            'checked="true" clickable="true" bounds="[40,350]', 'checked="false" clickable="true" bounds="[40,350]'
        )
        xml = xml.replace(
            'checked="false" clickable="true" bounds="[40,440]', 'checked="true" clickable="true" bounds="[40,440]'
        )
        self.assertEqual(chat.checked_level(parse_dump(xml)), 4)  # text in the radio's children
        no_state = xml.replace('checkable="true"', 'checkable="false"')
        self.assertIsNone(chat.checked_level(parse_dump(no_state)))

    def no_state(self):
        return parse_dump(fixture("chat_options.xml").replace('checkable="true"', 'checkable="false"'))

    def with_devtools(self, answers):
        """Replaces webview.choice_index by answers, in turn; returns the (group, choices, scope) it was asked."""
        asked = []

        def fake(d, group, choices, scope=None):
            asked.append((group, choices, scope))
            return answers.pop(0)

        patcher = mock.patch.object(chat.webview, "choice_index", fake)
        patcher.start()
        self.addCleanup(patcher.stop)
        return asked

    def test_read_level_exposed_never_asks_devtools(self):
        asked = self.with_devtools([])
        self.assertEqual(chat.read_level(RecordingDevice(), self.nodes), (3, False))
        self.assertEqual(asked, [])

    def test_read_level_hidden_reads_the_dom(self):
        asked = self.with_devtools([3, None])
        self.assertEqual(chat.read_level(RecordingDevice(), self.no_state()), (4, True))
        self.assertEqual(asked, [(chat.LEVEL_GROUP, [chat.LEVEL_LABELS[lv] for lv in (1, 2, 3, 4, 5)], None)])
        # DevTools unreachable as well: no level
        self.assertEqual(chat.read_level(RecordingDevice(), self.no_state()), (None, True))

    def test_read_lock_mode_scoped_to_the_card(self):
        asked = self.with_devtools([2, None])
        cards = chat.account_cards(self.nodes)
        self.assertEqual(chat.read_lock_mode(RecordingDevice(), cards[0]), "always")  # exposed: no DOM read
        self.assertEqual(asked, [])
        self.assertEqual(chat.read_lock_mode(RecordingDevice(), cards[1]), "always")
        self.assertEqual(asked, [(chat.LOCK_GROUP, list(chat.LOCK_LABELS.values()), "atelier")])
        self.assertIsNone(chat.read_lock_mode(RecordingDevice(), cards[1]))

    def test_group_names_are_the_app_texts(self):
        self.assertEqual(chat.LEVEL_GROUP, "Niveau")
        self.assertEqual(chat.LOCK_GROUP, "Sur l'écran verrouillé")

    def test_label_candidates(self):
        self.assertEqual(
            chat.label_candidates("https://bureau.example.com/", "base_test", "role_user"),
            ["bureau", "bureau.example.com", "bureau.example.com/base_test", "bureau · role_user"],
        )
        self.assertEqual(chat.label_candidates("https://Bureau.Example.com"), ["bureau", "bureau.example.com"])
        self.assertEqual(chat.label_candidates("pas une adresse"), [])

    def test_label_host_keeps_the_port_as_the_app_does(self):
        self.assertEqual(
            chat.label_candidates("https://192.0.2.10:18443", "base_test", "role_user"),
            ["192", "192.0.2.10:18443", "192.0.2.10:18443/base_test", "192 · role_user"],
        )
        self.assertEqual(chat.label_host("https://bureau.example.com:443/"), "bureau.example.com")
        self.assertEqual(chat.label_host("http://bureau.example.com:80"), "bureau.example.com")
        self.assertEqual(chat.label_host("http://[2001:db8::1]:8069"), "[2001:db8::1]:8069")
        # A host without a dot keeps its port in its first label
        self.assertEqual(chat.label_candidates("http://localhost:8069")[0], "localhost:8069")


class PushHeaderTest(unittest.TestCase):
    """The Options header of the section, as the accessibility tree shows it."""

    def test_header_without_its_hidden_icon(self):
        # The aria-hidden icon is dropped and the space after it stays
        xml = fixture("chat_options.xml").replace(
            'text="Notifications du clavardage" resource-id="" class="android.widget.TextView"',
            'text=" Notifications du clavardage" resource-id="" class="android.widget.Button"',
        )
        found = [n for n in parse_dump(xml) if n.text and chat.PUSH_HEADER_RE.search(n.text)]
        self.assertEqual([n.text for n in found], [" Notifications du clavardage"])

    def test_header_with_its_icon_or_arrow(self):
        for text in ("Notifications du clavardage", "📳 Notifications du clavardage", " Notifications du clavardage ▼"):
            self.assertRegex(text, chat.PUSH_HEADER_RE)

    def test_other_texts_are_not_the_header(self):
        for text in ("Notifications du clavardage app fermée", "Clavardage", " Clavardage"):
            self.assertNotRegex(text, chat.PUSH_HEADER_RE)


class ShadeTest(unittest.TestCase):
    def setUp(self):
        self.nodes = parse_dump(fixture("chat_shade.xml"))

    def test_row_and_actions(self):
        row = chat.notification_row(self.nodes, "uia-L1-101500-1")
        self.assertTrue(row[0].resource_id.endswith("expandableNotificationRow"))
        actions = chat.row_actions(row)
        self.assertEqual(sorted(actions), sorted(["Répondre", "Marquer lu", "👍"]))
        self.assertEqual(actions["Marquer lu"].bounds[0], 340)  # not the other app's « Marquer lu »
        self.assertIsNotNone(chat.expand_button(row))

    def test_absent(self):
        self.assertEqual(chat.notification_row(self.nodes, "uia-absent"), [])

    def test_row_without_row_id(self):
        xml = fixture("chat_shade.xml").replace("expandableNotificationRow", "plain_container")
        row = chat.notification_row(parse_dump(xml), "uia-L1-101500-1")
        self.assertIn("Répondre", chat.row_actions(row))

    def test_remote_input(self):
        field, send = chat.remote_input(self.nodes)
        self.assertTrue(field.resource_id.endswith("remote_input_text"))
        self.assertEqual(send.content_desc, "Envoyer")


class LevelTableTest(unittest.TestCase):
    def test_table(self):
        self.assertEqual(sorted(chat.LEVELS), [1, 2, 3, 4, 5])
        for level, spec in chat.LEVELS.items():
            self.assertEqual(spec.level, level)
            self.assertTrue(spec.label.startswith(f"{level} · "))
            self.assertGreater(spec.timeout, 0)
        self.assertEqual([lv for lv, s in chat.LEVELS.items() if s.service], [1, 2])
        self.assertEqual([lv for lv, s in chat.LEVELS.items() if s.force_job], [3, 4])
        self.assertEqual([lv for lv, s in chat.LEVELS.items() if not s.job], [5])
        self.assertEqual([lv for lv, s in chat.LEVELS.items() if not s.notifies], [5])
        self.assertLessEqual(chat.LEVELS[1].timeout, chat.LEVELS[3].timeout)
        self.assertEqual(chat.LEVELS[5].timeout, 45)


# ── Configuration ────────────────────────────────────────────────────────


class ChatConfigTest(unittest.TestCase):
    FULL = {
        "UIA_CHAT_SERVER": "https://bureau.example.com",
        "UIA_CHAT_DB": "base_test",
        "UIA_SELF_LOGIN": "phone_user",
        "UIA_SELF_PASSWORD": "not-a-real-secret-1",
        "UIA_PEER_LOGIN": "peer_user",
        "UIA_PEER_PASSWORD": "not-a-real-secret-2",
    }

    def test_full(self):
        cfg = chat_config(dict(self.FULL, UIA_CHAT_CHANNEL="12", UIA_ALLOW_HTTP="1", UIA_CHAT_WAIT_HOURLY="oui"))
        self.assertEqual(cfg.missing, ())
        self.assertEqual(cfg.channel_id, 12)
        self.assertTrue(cfg.allow_http)
        self.assertTrue(cfg.wait_hourly)
        self.assertNotIn("not-a-real-secret", repr(cfg))

    def test_server_falls_back_to_sync_server(self):
        values = dict(self.FULL)
        del values["UIA_CHAT_SERVER"]
        values["UIA_SYNC_SERVER"] = "https://atelier.example.com"
        self.assertEqual(chat_config(values).server, "https://atelier.example.com")

    def test_missing_in_order(self):
        cfg = chat_config({"UIA_SELF_LOGIN": "phone_user"})
        self.assertEqual(
            cfg.missing,
            ("UIA_CHAT_SERVER", "UIA_CHAT_DB", "UIA_SELF_PASSWORD", "UIA_PEER_LOGIN", "UIA_PEER_PASSWORD"),
        )

    def test_bad_channel(self):
        for value in ("abc", "0", "-3", "1.5"):
            with self.assertRaises(ValueError, msg=value):
                chat_config(dict(self.FULL, UIA_CHAT_CHANNEL=value))

    def test_known_keys(self):
        for key in (
            "UIA_CHAT_SERVER",
            "UIA_CHAT_DB",
            "UIA_SELF_LOGIN",
            "UIA_SELF_PASSWORD",
            "UIA_PEER_LOGIN",
            "UIA_PEER_PASSWORD",
            "UIA_CHAT_CHANNEL",
            "UIA_ALLOW_HTTP",
        ):
            self.assertIn(key, KNOWN_KEYS)


# ── JSON-RPC client against a fake Odoo ──────────────────────────────────


class FakeOdoo(BaseHTTPRequestHandler):
    """A few routes shaped like Odoo's; ``calls`` records (path, params, cookie)."""

    calls: list = []
    store_self = True

    def log_message(self, *args):  # silence
        pass

    def _send(self, payload, status=200, cookie=None, location=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        if location:
            self.send_header("Location", location)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        size = int(self.headers.get("Content-Length", 0))
        request = json.loads(self.rfile.read(size))
        params = request["params"]
        cookie = self.headers.get("Cookie", "")
        FakeOdoo.calls.append((self.path, params, cookie))
        ok = {"jsonrpc": "2.0", "id": request["id"]}
        if self.path == "/web/session/authenticate":
            if params.get("password") != "good-test-password":
                return self._send(
                    dict(
                        ok,
                        error={
                            "code": 200,
                            "message": "Odoo Server Error",
                            "data": {"name": "odoo.exceptions.AccessDenied", "message": "Access Denied"},
                        },
                    )
                )
            return self._send(
                dict(ok, result={"uid": 7, "partner_id": 21}), cookie="session_id=abc123; Path=/; HttpOnly"
            )
        if cookie != "session_id=abc123":
            return self._send(
                dict(
                    ok,
                    error={
                        "code": 100,
                        "message": "Odoo Session Expired",
                        "data": {"name": "odoo.http.SessionExpiredException", "message": "Session expired"},
                    },
                )
            )
        if self.path == "/web/session/get_session_info":
            info = {"uid": 7}
            if FakeOdoo.store_self:
                info["storeData"] = {
                    "Store": {"self": {"id": 21, "type": "partner"}, "settings": {"mute_until_dt": False}}
                }
            return self._send(dict(ok, result=info))
        if self.path == "/web/dataset/call_kw/res.users/read":
            return self._send(dict(ok, result=[{"id": 7, "partner_id": [22, "Phone user"]}]))
        if self.path == "/web/dataset/call_kw/mail.message/search_count":
            return self._send(dict(ok, result=len(params["args"][0])))
        if self.path == "/mail/message/post":
            return self._send(
                dict(ok, result={"mail.message": [{"id": 501, "body": params["post_data"]["body"]}]}),
                cookie="session_id=rotated9; Path=/",
            )
        if self.path == "/discuss/channel/messages":
            # Odoo 18: the Store of the messages around params["around"], reactions grouped per (message, content)
            reactions = [
                {
                    "content": "👍",
                    "count": 2,
                    "message": 501,
                    "personas": [{"id": 21, "type": "partner"}, {"id": 30, "type": "partner"}],
                    "sequence": 9,
                },
                {
                    "content": "👍",
                    "count": 1,
                    "message": 502,
                    "personas": [{"id": 30, "type": "partner"}],
                    "sequence": 8,
                },
                {
                    "content": "🎉",
                    "count": 1,
                    "message": 501,
                    "personas": [{"id": 21, "type": "partner"}],
                    "sequence": 7,
                },
            ]
            data = {"mail.message": [{"id": 501}, {"id": 502}], "MessageReactions": reactions}
            return self._send(dict(ok, result={"data": data, "messages": [502, 501]}))
        if self.path == "/mail/message/reaction":
            return self._send(
                dict(
                    ok,
                    error={
                        "code": 200,
                        "message": "Odoo Server Error",
                        "data": {"name": "odoo.exceptions.AccessError", "message": "Not allowed"},
                    },
                )
            )
        if self.path == "/redirect":
            return self._send({}, status=303, location="/web/login")
        if self.path == "/broken":
            return self._send({"oops": True}, status=500)
        return self._send({}, status=404)


class OdooClientTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeOdoo)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        FakeOdoo.calls = []
        FakeOdoo.store_self = True
        self.client = OdooClient(self.url, "base_test", allow_http=True, timeout=5)

    def test_http_refused_without_consent(self):
        with self.assertRaises(ValueError) as cm:
            OdooClient("http://odoo.example.com", "base_test")
        self.assertIn("UIA_ALLOW_HTTP", str(cm.exception))
        with self.assertRaises(ValueError):
            OdooClient("ftp://odoo.example.com", "base_test")
        self.assertEqual(OdooClient("https://odoo.example.com/", "base_test").url, "https://odoo.example.com")

    def test_login_keeps_the_cookie(self):
        info = self.client.login("phone_user", "good-test-password")
        self.assertEqual(info["uid"], 7)
        self.assertEqual(self.client.uid, 7)
        self.assertEqual(self.client.session_id, "abc123")
        path, params, cookie = FakeOdoo.calls[0]
        self.assertEqual(params, {"db": "base_test", "login": "phone_user", "password": "good-test-password"})
        self.assertEqual(cookie, "")
        self.assertEqual(self.client.call_kw("mail.message", "search_count", [[["a", "=", 1], ["b", "=", 2]]]), 2)
        path, params, cookie = FakeOdoo.calls[-1]
        self.assertEqual(path, "/web/dataset/call_kw/mail.message/search_count")
        self.assertEqual(params["model"], "mail.message")
        self.assertEqual(params["kwargs"], {})
        self.assertEqual(cookie, "session_id=abc123")

    def test_cookie_replaced_by_a_new_one(self):
        self.client.login("phone_user", "good-test-password")
        result = self.client.route(
            "/mail/message/post", {"thread_model": "discuss.channel", "thread_id": 4, "post_data": {"body": "uia-x"}}
        )
        self.assertEqual(message_id_of(result), 501)
        self.assertEqual(self.client.session_id, "rotated9")

    def test_login_refused_never_echoes_the_password(self):
        with self.assertRaises(OdooError) as cm:
            self.client.login("phone_user", "wrong-test-password")
        self.assertIn("phone_user", str(cm.exception))
        self.assertIn("Access Denied", str(cm.exception))
        self.assertNotIn("wrong-test-password", str(cm.exception))
        self.assertIsNone(self.client.session_id)

    def test_rpc_error(self):
        with self.assertRaises(OdooError) as cm:
            self.client.call_kw("res.partner", "read", [[1]])
        self.assertEqual(cm.exception.name, "odoo.http.SessionExpiredException")
        self.assertNotIsInstance(cm.exception, OdooHttpError)

    def test_http_errors(self):
        self.client.login("phone_user", "good-test-password")
        with self.assertRaises(OdooHttpError) as cm:
            self.client.route("/broken")
        self.assertEqual(cm.exception.status, 500)
        with self.assertRaises(OdooHttpError) as cm:
            self.client.route("/redirect")
        self.assertEqual(cm.exception.status, 303)  # never followed
        self.assertEqual([c[0] for c in FakeOdoo.calls].count("/web/login"), 0)
        with self.assertRaises(OdooHttpError) as cm:
            self.client.route("/missing")
        self.assertEqual(cm.exception.status, 404)

    def test_unreachable(self):
        port = self.server.server_address[1]
        closed = ThreadingHTTPServer(("127.0.0.1", 0), FakeOdoo)
        dead_port = closed.server_address[1]
        closed.server_close()
        self.assertNotEqual(port, dead_port)
        with self.assertRaises(OdooHttpError):
            OdooClient(f"http://127.0.0.1:{dead_port}", "base_test", allow_http=True, timeout=2).route("/x")

    def _run(self):
        """A ChatRun holding only what own_thumbs and undo_thumb read; ctx records log and manual lines."""
        run = chat_push.ChatRun.__new__(chat_push.ChatRun)
        run.self_client = self.client
        run.channel_id = 4
        run.self_partner = 21
        lines = {"log": [], "manual": []}

        class Ctx:
            def log(self, message):
                lines["log"].append(message)

            def manual(self, item):
                lines["manual"].append(item)

        run.ctx = Ctx()
        return run, lines

    def test_own_thumbs_reads_the_store(self):
        self.client.login("phone_user", "good-test-password")
        run, _ = self._run()
        self.assertEqual(run.own_thumbs(501), 1)
        path, params, _ = FakeOdoo.calls[-1]
        self.assertEqual(path, "/discuss/channel/messages")
        self.assertEqual(params, {"channel_id": 4, "around": 501, "limit": 2})
        self.assertEqual(run.own_thumbs(502), 0)  # another partner's 👍 only
        run.self_partner = 99
        self.assertEqual(run.own_thumbs(501), 0)

    def test_undo_thumb_never_raises(self):
        self.client.login("phone_user", "good-test-password")
        run, lines = self._run()
        run.undo_thumb(501)
        self.assertEqual(FakeOdoo.calls[-1][1], {"message_id": 501, "content": "👍", "action": "remove"})
        self.assertEqual(len(lines["manual"]), 1)
        self.assertIn("501", lines["manual"][0])
        self.assertIn("Not allowed", lines["manual"][0])
        self.assertEqual(lines["log"], [])

    def test_partner_id(self):
        self.client.login("phone_user", "good-test-password")
        self.assertEqual(self.client.partner_id(), 21)
        FakeOdoo.store_self = False
        self.assertEqual(self.client.partner_id(), 22)  # res.users fallback


class OdooHelpersTest(unittest.TestCase):
    def test_session_cookie(self):
        self.assertEqual(session_cookie(["session_id=abc; Path=/; HttpOnly"]), "abc")
        self.assertEqual(session_cookie(["other=1", "session_id=new; Path=/"]), "new")
        self.assertIsNone(session_cookie(["session_id=; expires=Thu, 01 Jan 1970 00:00:00 GMT"]))
        self.assertIsNone(session_cookie([]))

    def test_self_partner_and_mute(self):
        info = {
            "partner_id": 5,
            "storeData": {
                "Store": {"self": {"id": 6, "type": "partner"}, "settings": {"mute_until_dt": "2099-01-01 00:00:00"}}
            },
        }
        self.assertEqual(self_partner_of(info), 6)
        self.assertEqual(self_partner_of({"partner_id": 5}), 5)
        self.assertEqual(self_partner_of({"storeData": {"Store": {"self": {"id": 3, "type": "guest"}}}}), -1)
        self.assertEqual(global_mute_of(info), "2099-01-01 00:00:00")
        self.assertIsNone(global_mute_of({"partner_id": 5}))

    def test_message_id_of(self):
        self.assertEqual(message_id_of({"mail.message": [{"id": 9}]}), 9)
        self.assertEqual(message_id_of({"id": 10}), 10)
        self.assertIsNone(message_id_of({"mail.message": []}))
        self.assertIsNone(message_id_of(None))

    def test_reaction_count_of(self):
        store = {
            "data": {
                "MessageReactions": [
                    {"content": "👍", "message": 7, "personas": [{"id": 3, "type": "partner"}]},
                    {"content": "👍", "message": 7, "personas": [{"id": 3, "type": "guest"}]},
                    {"content": "👍", "message": {"id": 8}, "personas": [{"id": 3, "type": "partner"}]},
                    {"content": "🎉", "message": 7, "personas": [{"id": 3, "type": "partner"}]},
                ]
            }
        }
        self.assertEqual(reaction_count_of(store, 7, "👍", 3), 1)  # a guest with the same id does not count
        self.assertEqual(reaction_count_of(store, 8, "👍", 3), 1)
        self.assertEqual(reaction_count_of(store, 7, "👍", 4), 0)
        self.assertEqual(reaction_count_of(store, 9, "👍", 3), 0)
        self.assertEqual(reaction_count_of({"data": {}}, 7, "👍", 3), 0)
        self.assertEqual(reaction_count_of(None, 7, "👍", 3), 0)

    def test_datetime(self):
        self.assertEqual(odoo_datetime_epoch("1970-01-01 00:01:00"), 60.0)
        self.assertIsNone(odoo_datetime_epoch(False))
        self.assertIsNone(odoo_datetime_epoch("not a date"))


class UnreadSummaryTest(unittest.TestCase):
    NOW = 2_000_000_000.0  # 2033

    def data(self):
        def member(mid, channel, partner, unread):
            return {
                "id": mid,
                "thread": {"id": channel, "model": "discuss.channel"},
                "persona": {"id": partner, "type": "partner"},
                "message_unread_counter": unread,
            }

        return {
            "Store": {"inbox": {"counter": 5}},
            "discuss.channel": [
                {"id": 1, "channel_type": "chat", "is_pinned": True, "message_needaction_counter": 0},
                {"id": 2, "channel_type": "chat", "is_pinned": False},
                {"id": 3, "channel_type": "group", "mute_until_dt": "2099-01-01 00:00:00"},
                {"id": 4, "channel_type": "channel", "message_needaction_counter": 2},
                {
                    "id": 5,
                    "channel_type": "channel",
                    "message_needaction_counter": 1,
                    "custom_notifications": "no_notif",
                },
                {"id": 6, "channel_type": "group", "selfMember": False},
                {"id": 7, "channel_type": "group", "mute_until_dt": "2001-01-01 00:00:00"},
            ],
            "discuss.channel.member": [
                member(11, 1, 21, 3),
                member(12, 2, 21, 4),
                member(13, 3, 21, 6),
                member(14, 4, 21, 9),
                member(15, 5, 21, 0),
                member(16, 6, 21, 8),
                member(17, 7, 21, 1),
                member(18, 1, 99, 50),  # the peer's row: not counted
            ],
        }

    def test_counts_as_the_app(self):
        count = unread_summary(self.data(), 21, None, self.NOW)
        # chat 1: 3; chat 2 unpinned; group 3 muted; channel 4: 2 mentions; channel 5 no_notif;
        # group 6 not a member; group 7: mute in the past, 1
        self.assertEqual(count.chat, 6)
        self.assertEqual(count.inbox, 2)  # 5 minus the 3 mentions the channels count
        self.assertEqual(count.total, 8)

    def test_global_mute_and_general_setting(self):
        self.assertEqual(unread_summary(self.data(), 21, "2099-01-01 00:00:00", self.NOW).chat, 0)
        data = self.data()
        del data["discuss.channel"][4]["custom_notifications"]
        self.assertEqual(unread_summary(data, 21, None, self.NOW, "all").chat, 7)
        self.assertEqual(unread_summary(data, 21, None, self.NOW, "no_notif").chat, 4)  # channel 4 silenced too

    def test_store_self_wins_and_inbox_floor(self):
        data = self.data()
        data["Store"]["self"] = {"id": 99, "type": "partner"}
        data["Store"]["inbox"]["counter"] = 1
        count = unread_summary(data, 21, None, self.NOW)
        self.assertEqual(count.chat, 50)  # only partner 99's rows count: chat 1
        self.assertEqual(count.inbox, 0)

    def test_empty(self):
        self.assertEqual(unread_summary({}, 21, None, self.NOW).total, 0)


# ── The scenario, without a phone ────────────────────────────────────────


class RecordingDevice(Device):
    """A Device that records every adb call and answers nothing."""

    def __init__(self):
        super().__init__(serial="FAKE")
        self.calls: list[tuple[str, ...]] = []

    def adb(self, *args, timeout=30, check=True):
        self.calls.append(args)
        return b""


class ScenarioWithoutConfigTest(unittest.TestCase):
    def test_every_check_skips_and_names_the_keys(self):
        device = RecordingDevice()
        ctx = Context("chat_push", device, {"_path": ""})
        chat_push.run(ctx)
        self.assertEqual([r.status for r in ctx.results], [SKIP] * len(ctx.results))
        self.assertEqual(len(ctx.results), 13)
        self.assertIn("UIA_CHAT_SERVER", ctx.results[0].detail)
        self.assertIn("UIA_PEER_PASSWORD", ctx.results[0].detail)
        self.assertEqual(device.calls, [])  # nothing touched the phone

    def test_bad_channel_skips(self):
        run = chat_push.ChatRun(
            Context("chat_push", RecordingDevice(), dict(ChatConfigTest.FULL, UIA_CHAT_CHANNEL="x"))
        )
        with self.assertRaises(ScenarioSkipped) as cm:
            run.ready()
        self.assertIn("UIA_CHAT_CHANNEL", str(cm.exception))

    def test_level_4_runs_first(self):
        ctx = Context("chat_push", RecordingDevice(), {"_path": ""})
        chat_push.run(ctx)
        names = [r.name for r in ctx.results]
        self.assertEqual(names[:5], ["niveau4", "niveau1", "niveau2", "niveau3", "niveau5"])


class ScreenDevice(RecordingDevice):
    """Answers dumpsys power / window with a screen state; wake_and_unlock moves it to after."""

    def __init__(self, before: tuple[bool, bool], after: tuple[bool, bool]):
        super().__init__()
        self.states = [before, after]

    def screen_state(self):
        return self.states.pop(0) if len(self.states) > 1 else self.states[0]


class EnsureScreenTest(unittest.TestCase):
    def test_awake_and_unlocked_sends_nothing(self):
        d = ScreenDevice((True, False), (True, False))
        chat.ensure_screen(d)
        self.assertEqual(d.calls, [])

    def test_off_screen_is_woken(self):
        d = ScreenDevice((False, True), (True, False))
        chat.ensure_screen(d)
        self.assertIn(("shell", "input", "keyevent", "224"), d.calls)
        self.assertIn(("shell", "wm", "dismiss-keyguard"), d.calls)

    def test_locked_with_a_code_raises_before_any_tap(self):
        d = ScreenDevice((False, True), (True, True))
        with self.assertRaises(UiError) as cm:
            chat.open_push_section(d)
        self.assertIn("verrouillé", str(cm.exception))
        self.assertFalse(any("tap" in c for c in d.calls))


class FakeClient:
    """An OdooClient that logs in and names a partner of its own, without a server."""

    partners = iter(range(21, 99))

    def __init__(self, *_args, **_kw):
        self.partner = next(self.partners)

    def login(self, *_args):
        pass

    def partner_id(self):
        return self.partner


class LevelReadAndRestoreTest(unittest.TestCase):
    """The initial level read off the DOM when the dump hides it, and put back by restaurer_niveau."""

    def prepare(self, dom_answer):
        ctx = mock.Mock(device=RecordingDevice(), config=dict(ChatConfigTest.FULL, UIA_CHAT_CHANNEL="12"))
        nodes = parse_dump(fixture("chat_options.xml").replace('checkable="true"', 'checkable="false"'))
        card = chat.account_cards(nodes)[0]
        with (
            mock.patch.object(chat_push, "OdooClient", FakeClient),
            mock.patch.object(chat, "notifications_allowed", lambda d: True),
            mock.patch.object(chat, "open_push_section", lambda d: nodes),
            mock.patch.object(chat, "read_card", lambda d, candidates: (card, nodes)),
            mock.patch.object(chat.webview, "choice_index", lambda d, group, choices, scope=None: dom_answer),
        ):
            run = chat_push.ChatRun(ctx)
            run.ready()
        return run, ctx

    def restore(self, run):
        levels = []
        with (
            mock.patch.object(chat, "collapse_shade", lambda d: None),
            mock.patch.object(run, "set_level", lambda level: levels.append(level)),
        ):
            chat_push.restore(run)
        return levels

    def test_level_from_the_dom_is_restored(self):
        run, ctx = self.prepare(2)
        self.assertEqual((run.initial_level, run.current_level), (3, 3))
        self.assertTrue(any("niveau 3 (DOM)" in c.args[0] for c in ctx.log.call_args_list))
        run.current_level = 1  # a check left the phone at level 1
        self.assertEqual(self.restore(run), [3])
        ctx.manual.assert_not_called()

    def test_unreadable_everywhere_leaves_the_manual_line(self):
        run, ctx = self.prepare(None)
        self.assertIsNone(run.initial_level)
        self.assertTrue(any("niveau illisible" in c.args[0] for c in ctx.log.call_args_list))
        run.current_level = 1
        self.assertEqual(self.restore(run), [])
        ctx.manual.assert_called_once()
        self.assertIn("laissé à 1", ctx.manual.call_args.args[0])


class HiddenWhenLockedRestoreTest(unittest.TestCase):
    def test_lock_choice_read_off_the_dom_is_put_back(self):
        nodes = parse_dump(fixture("chat_options.xml"))
        card = chat.account_cards(nodes)[1]  # its chips expose no state
        run = mock.Mock(d=RecordingDevice(), candidates=["atelier"])
        run.deliver.side_effect = UiError("stop after the choice")
        modes = []
        with (
            mock.patch.object(chat, "open_push_section", lambda d: nodes),
            mock.patch.object(chat, "read_card", lambda d, candidates: (card, nodes)),
            mock.patch.object(chat, "set_lock_mode", lambda d, candidates, mode: modes.append(mode)),
            mock.patch.object(chat.webview, "choice_index", lambda d, group, choices, scope=None: 1),
            self.assertRaises(UiError),
        ):
            chat_push.check_hidden_when_locked(run)
        self.assertEqual(modes, ["hidden_locked", "never"])


class FakeRun:
    """The part of ChatRun check_level uses, recording its steps."""

    def __init__(self):
        self.d = RecordingDevice()
        self.steps: list[str] = []
        self.cfg = mock.Mock(wait_hourly=False)
        self.ctx = mock.Mock()

    def ready(self, **_):
        pass

    def set_level(self, level):
        self.steps.append(f"level{level}")

    def unique(self, prefix):
        return f"uia-{prefix}-1"

    def post_from_peer(self, text):
        self.steps.append("post")
        return 1


class CheckLevelOrderTest(unittest.TestCase):
    def run_level(self, level: int) -> list[str]:
        run = FakeRun()
        record = notifications.NotificationRecord(
            package=chat.PACKAGE,
            id=chat.CHAT_NOTIFICATION_ID,
            tag="chat:1:2",
            channel="chat.0123456789ab",
            importance=None,
            visibility="",
            has_public_version=False,
            flags="",
        )
        with (
            mock.patch.object(chat, "home", lambda d: run.steps.append("home")),
            mock.patch.object(chat, "run_job", lambda d: run.steps.append("job")),
            mock.patch.object(chat, "wait_notification", lambda d, text, timeout: record),
        ):
            chat_push.check_level(run, level)
        return run.steps

    def test_level_4_posts_at_level_5_then_forces_the_job(self):
        self.assertEqual(self.run_level(4), ["level5", "home", "post", "level4", "home", "job"])

    def test_level_3_posts_after_choosing_it(self):
        self.assertEqual(self.run_level(3), ["level3", "home", "post", "job"])


class LevelRun(FakeRun):
    """A FakeRun that remembers the level last chosen, for fakes that answer by level."""

    def __init__(self):
        super().__init__()
        self.level = None

    def set_level(self, level):
        super().set_level(level)
        self.level = level


class CheckRealtimeServiceTest(unittest.TestCase):
    """check_permanent_service: the chat service's own notification at level 1, gone at level 3."""

    REALTIME = notification(chat.REALTIME_ID, chat.REALTIME_CHANNEL, chat.REALTIME_TITLE, "À l'écoute d'un serveur")
    SMS = notification(chat.SMS_GATEWAY_ID, chat.SMS_GATEWAY_CHANNEL, "Passerelle SMS ERPLibre", "En service")

    def run_check(self, shown: dict[int, list], service_at_1: notifications.ServiceRecord | None = None) -> LevelRun:
        """Runs the check with the records shown at each level; the clock jumps 10 s per read, sleeps do nothing."""
        run = LevelRun()
        if service_at_1 is None:
            service_at_1 = notifications.ServiceRecord(chat.SERVICE, True, chat.REALTIME_ID, chat.REALTIME_CHANNEL)
        clock = iter(range(0, 10_000, 10))
        with (
            mock.patch.object(chat, "chat_service", lambda d: service_at_1 if run.level == 1 else None),
            mock.patch.object(chat, "app_notifications", lambda d: list(shown[run.level])),
            mock.patch.object(chat.time, "monotonic", lambda: next(clock)),
            mock.patch.object(chat.time, "sleep", lambda s: None),
        ):
            chat_push.check_permanent_service(run)
        return run

    def logged(self, run: LevelRun) -> str:
        return "\n".join(str(c.args[0]) for c in run.ctx.log.call_args_list)

    def test_alone(self):
        run = self.run_check({1: [self.REALTIME], 3: []})
        self.assertEqual(run.steps, ["level1", "level3"])
        self.assertNotIn("passerelle SMS", self.logged(run))
        self.assertNotIn("INFO", self.logged(run))

    def test_sms_gateway_notification_ignored(self):
        run = self.run_check({1: [self.SMS, self.REALTIME], 3: [self.SMS]})
        self.assertEqual(self.logged(run).count("notification de la passerelle SMS ignorée"), 2)

    def test_sms_gateway_notification_never_stands_for_the_chat_service(self):
        with self.assertRaises(UiTimeout) as cm:
            self.run_check({1: [self.SMS], 3: [self.SMS]})
        self.assertIn("absente", str(cm.exception))
        self.assertIn(str(chat.REALTIME_ID), str(cm.exception))

    def test_foreground_under_the_sms_gateway_id_fails(self):
        service = notifications.ServiceRecord(chat.SERVICE, True, chat.SMS_GATEWAY_ID, chat.SMS_GATEWAY_CHANNEL)
        with self.assertRaises(UiError) as cm:
            self.run_check({1: [self.SMS, self.REALTIME], 3: []}, service)
        self.assertIn(str(chat.SMS_GATEWAY_ID), str(cm.exception))

    def test_foreground_on_another_channel_fails(self):
        service = notifications.ServiceRecord(chat.SERVICE, True, chat.REALTIME_ID, chat.SMS_GATEWAY_CHANNEL)
        with self.assertRaises(UiError) as cm:
            self.run_check({1: [self.REALTIME], 3: []}, service)
        self.assertIn(chat.SMS_GATEWAY_CHANNEL, str(cm.exception))

    def test_dump_without_id_nor_channel_is_accepted(self):
        self.run_check({1: [self.REALTIME], 3: []}, notifications.ServiceRecord(chat.SERVICE, True, None, ""))

    def test_still_shown_at_level_3_fails(self):
        with self.assertRaises(UiTimeout) as cm:
            self.run_check({1: [self.REALTIME], 3: [self.REALTIME]})
        self.assertIn("toujours affichée", str(cm.exception))

    def test_unexpected_title_is_logged_only(self):
        other = notification(chat.REALTIME_ID, chat.REALTIME_CHANNEL, "Realtime chat", "Listening to one server")
        run = self.run_check({1: [other], 3: []})
        self.assertIn("INFO : titre", self.logged(run))


if __name__ == "__main__":
    unittest.main()
