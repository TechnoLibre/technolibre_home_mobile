"""What a scenario receives (Context) and how its checks are counted.

A scenario module exposes ``NAME``, ``TITLE`` (a ``(French, English)``
pair, see lang) and ``run(ctx)``. Inside run, each independent check goes through
``ctx.check(name, fn)``: a failing check is recorded with its screenshot
and dump, and the next check still runs. A scenario that calls no check
is counted as one check, run by the runner itself.

The secrets of the configuration (config.SECRET_KEYS, and the token of
the ntfy link) are registered with the device's redactor when the Context
is made: every line the Context prints and every detail it records goes
through it, as do the device's messages and saved dumps.

A status is a code (PASS, FAIL, SKIP) that never depends on the
language; status_label gives what a line shows for it.

After a check's status line and its captures, one line tells where the
check's time went (profile.summary_line): the phone's commands by kind,
the waits, the person. A check that sent no command prints none.
"""

from __future__ import annotations

import traceback
from dataclasses import dataclass, field
from typing import Callable, TextIO

from . import console
from .config import secret_values
from .device import Device
from .errors import AdbError, ScenarioSkipped
from .lang import tr
from .profile import summary_line

PASS, FAIL, SKIP = "OK", "FAIL", "SKIP"

#: The icon and the (French, English) word of each status.
STATUS_LABELS = {
    PASS: ("✅", ("OK", "OK")),
    FAIL: ("❌", ("ÉCHEC", "FAIL")),
    SKIP: ("⏭", ("IGNORÉ", "SKIP")),
}


def status_label(status: str) -> str:
    """What a line shows for status: its icon, then its word in brackets (``❌ [ÉCHEC]``)."""
    icon, words = STATUS_LABELS[status]
    return f"{icon} [{tr(*words)}]"


@dataclass
class CheckResult:
    """The outcome of one check: status is PASS, FAIL or SKIP."""

    scenario: str
    name: str
    status: str
    detail: str = ""
    evidence: list[str] = field(default_factory=list)


class Context:
    """The device, the configuration and the result list of one scenario run."""

    def __init__(self, scenario: str, device: Device, config: dict[str, str], verbose: bool = False):
        self.scenario = scenario
        self.device = device
        self.config = config
        self.verbose = verbose
        self.results: list[CheckResult] = []
        self.manual_items: list[str] = []
        #: The stream wait_enter reads; None: sys.stdin.
        self.stdin: TextIO | None = None
        device.redactor.add(*secret_values(config))

    def redact(self, text: str) -> str:
        """text with the run's secrets masked."""
        return self.device.redact(text)

    def log(self, message: str) -> None:
        """Prints one progress line, indented under the scenario, secrets masked."""
        print(f"    {self.redact(message)}", flush=True)

    def ask(self, instruction: str, detail: str = "", icon: str = console.CARD) -> None:
        """Prints a request to the person running the test as a box (console.box), secrets masked."""
        console.print_box(console.box(self.redact(instruction), self.redact(detail), icon))

    def wait_enter(self) -> str:
        """Waits, with no timeout, for the person's Enter on self.stdin (console.wait_enter: ENTER, NOT_TTY or CLOSED).

        The wait is the person's time in the device's profile (Profile.person).
        """
        with self.device.profile.person():
            return console.wait_enter(self.stdin)

    def manual(self, item: str) -> None:
        """Prints a check left to a person (``À LA MAIN : …``) and keeps it for the summary."""
        item = self.redact(item)
        self.manual_items.append(item)
        print(f"    {tr('À LA MAIN :', 'MANUAL:')} {item}", flush=True)

    def require_config(self, key: str, why: str) -> str:
        """The configuration value of key; raises ScenarioSkipped naming the file when unset."""
        value = self.config.get(key, "")
        if not value:
            where = self.config.get("_path") or "private/mobile/uiautomator.env"
            raise ScenarioSkipped(
                tr(
                    f"{key} non défini ({where} ou variable d'environnement) — {why}",
                    f"{key} not set ({where} or environment variable) — {why}",
                )
            )
        return value

    def check(self, name: str, fn: Callable[[], None]) -> CheckResult:
        """Runs one check, records and prints its outcome, and never raises.

        AssertionError (UiError included) and AdbError make it FAIL with
        evidence saved; ScenarioSkipped makes it SKIP; any other exception
        is a FAIL with its traceback, as a bug of the scenario. The detail is
        recorded with the run's secrets masked; the device's secret_typed is
        cleared first, so only a check that types a secret loses its PNG.

        The device's profile starts over with the check and is read as soon
        as fn ends, so the evidence a failure saves is not counted; its line
        follows the status line and the captures.
        """
        print(f"  ▸ {name}", flush=True)
        self.device.secret_typed = False
        self.device.profile.reset()
        try:
            fn()
            result = CheckResult(self.scenario, name, PASS)
        except ScenarioSkipped as exc:
            result = CheckResult(self.scenario, name, SKIP, str(exc))
        except (AssertionError, AdbError) as exc:
            result = CheckResult(self.scenario, name, FAIL, str(exc) or exc.__class__.__name__)
        except Exception as exc:  # noqa: BLE001 — reported, not hidden
            detail = f"{exc.__class__.__name__}: {exc}"
            if self.verbose:
                detail += "\n" + traceback.format_exc()
            result = CheckResult(self.scenario, name, FAIL, detail)
        timing = summary_line(self.device.profile.summary())
        result.detail = self.redact(result.detail)
        if result.status == FAIL:
            try:
                awake, locked = self.device.screen_state()
            except AdbError:
                awake, locked = True, False
            if locked or not awake:
                result.detail += tr(
                    " (écran verrouillé ou éteint pendant le test)", " (screen locked or off during the run)"
                )
            files = self.device.save_failure(f"{self.scenario}_{name}")
            result.evidence = [str(f) for f in files]
        self.results.append(result)
        line = f"    {status_label(result.status)} {name}"
        if result.detail:
            line += f" — {result.detail}"
        print(line, flush=True)
        for path in result.evidence:
            print(f"      capture: {path}", flush=True)
        if timing:
            print(f"    {timing}", flush=True)
        return result
