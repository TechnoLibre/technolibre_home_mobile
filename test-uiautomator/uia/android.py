"""Android's app chooser in front of the app, and how a run gets past it without choosing.

A card holding an NDEF message that comes near the phone while no app
reads in reader mode (ERPLibre's NFC screen closed) is dispatched by
Android; when more than one app handles it, Android's own chooser
(« Continuer avec ERPLibre », « Une seule fois », « Toujours ») stands in
front of every app until it is answered. Back cancels it and starts
nothing: dismiss_app_chooser never picks an app, so no default is ever
recorded on the phone.

The texts below are Android's, in French and in English: the phone's
language picks them, not UIA_LANG.

The dismissals are bounded like Device.recoveries: within
``dismissals(d, n)`` at most n in all, an enclosing bound still holding;
outside any bound, every chooser seen is dismissed.

Within ``watch_chooser(d, n)``, every screen the device reads
(Device.dump) is looked at: a chooser in it is dismissed and the screen
read again, so each helper's own reads get past it, with no read of
their own.
"""

from __future__ import annotations

import contextlib
import time
from typing import Iterator

from .errors import UiError
from .lang import tr
from .nodes import Node

#: The packages that draw the chooser: the system before Android 14, its
#: IntentResolver module after.
CHOOSER_PACKAGES = frozenset({"android", "com.android.intentresolver", "com.google.android.intentresolver"})
#: Its two buttons, by text and by the end of their resource-id.
CHOOSER_BUTTONS = frozenset({"Une seule fois", "Just once", "Toujours", "Always"})
CHOOSER_BUTTON_IDS = ("/button_once", "/button_always")
#: The start of its title (« Continuer avec ERPLibre »), in pairs: Android's
#: French « Continuer avec » is its English « Complete action using ».
CHOOSER_TITLES = ("Continuer avec", "Complete action", "Ouvrir avec", "Open with")
#: The packages of a runtime permission request (« Autoriser ERPLibre à… »),
#: AOSP's then Google's build. The request is an activity in front of the
#: app; back dismisses it, which from Android 11 is not counted as a refusal:
#: it comes back at the next ask, and no « ne plus demander » is recorded.
PERMISSION_PACKAGES = frozenset({"com.android.permissioncontroller", "com.google.android.permissioncontroller"})

#: Dismissals per step of nfc_card, and per reset_to_home.
MAX_DISMISSALS = 3
#: Seconds left to the screen under the chooser to come back after back.
SETTLE = 1.0

WARNING = (
    "⚠ Android a proposé un choix d'app : une carte était trop près du téléphone ; éloignez-la.",
    "⚠ Android offered a choice of app: a card was too close to the phone; take it away.",
)


def is_app_chooser(nodes: list[Node]) -> bool:
    """Whether the dump shows Android's app chooser: a node of CHOOSER_PACKAGES with one of its buttons or its title.

    The package alone is not enough: "android" also draws the system's
    other dialogs.
    """
    for n in nodes:
        if n.package not in CHOOSER_PACKAGES:
            continue
        text = n.text.strip()
        if text in CHOOSER_BUTTONS or text.startswith(CHOOSER_TITLES) or n.resource_id.endswith(CHOOSER_BUTTON_IDS):
            return True
    return False


def is_permission_request(nodes: list[Node]) -> bool:
    """Whether the dump shows a runtime permission request: a node of PERMISSION_PACKAGES."""
    return any(n.package in PERMISSION_PACKAGES for n in nodes)


@contextlib.contextmanager
def dismissals(d, count: int) -> Iterator[None]:
    """Within the block, dismiss_app_chooser presses back count times at most in all.

    The bound lives on the device (``chooser_dismissals_left``). An
    enclosing bound still holds: the block gets the lesser of the two, and
    the dismissals made in it count against the enclosing one after it.
    """
    previous = d.chooser_dismissals_left
    granted = count if previous is None else min(count, previous)
    d.chooser_dismissals_left = granted
    try:
        yield
    finally:
        used = granted - max(0, d.chooser_dismissals_left or 0)
        d.chooser_dismissals_left = None if previous is None else previous - used


@contextlib.contextmanager
def watch_chooser(d, count: int = MAX_DISMISSALS) -> Iterator[None]:
    """Within the block, every read of d (Device.dump) dismisses the chooser it shows, count times at most in all.

    The device's on_dump is dismiss_app_chooser on the nodes read: a
    chooser is cancelled by back, then Device.dump reads the screen under
    it. The bound is dismissals(d, count); once spent, the read that shows
    the chooser raises UiError. The previous on_dump comes back after the
    block.
    """
    previous = d.on_dump
    d.on_dump = lambda nodes: dismiss_app_chooser(d, nodes)
    try:
        with dismissals(d, count):
            yield
    finally:
        d.on_dump = previous


def dismiss_app_chooser(d, nodes: list[Node] | None = None) -> bool:
    """Presses back on Android's app chooser when nodes (a fresh dump when None) show it; returns whether it did.

    Back cancels the chooser: no app is picked, none becomes the default.
    The device reports WARNING first (Device.report). Raises UiError,
    without pressing anything, when the chooser shows once the bound of
    dismissals is spent: a card stays near the phone.
    """
    nodes = d.dump() if nodes is None else nodes
    if not is_app_chooser(nodes):
        return False
    left = d.chooser_dismissals_left
    if left is not None:
        if left <= 0:
            raise UiError(
                tr(
                    "le choix d'app d'Android revient sans cesse : une carte NFC reste près du téléphone ; "
                    "éloignez-la, puis relancez",
                    "Android's app chooser keeps coming back: an NFC card stays near the phone; "
                    "take it away, then run again",
                )
            )
        d.chooser_dismissals_left = left - 1
    d.report(tr(*WARNING))
    d.back()
    time.sleep(SETTLE)
    return True
