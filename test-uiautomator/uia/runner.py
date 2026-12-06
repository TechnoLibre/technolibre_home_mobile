"""What a scenario receives (Context) and how its checks are counted.

A scenario module exposes ``NAME``, ``TITLE`` (French / English), and
``run(ctx)``. Inside run, each independent check goes through
``ctx.check(name, fn)``: a failing check is recorded with its screenshot
and dump, and the next check still runs. A scenario that calls no check
is counted as one check, run by the runner itself.
"""

from __future__ import annotations

import traceback
from dataclasses import dataclass, field
from typing import Callable

from .device import Device
from .errors import AdbError, ScenarioSkipped

PASS, FAIL, SKIP = "OK", "ÉCHEC / FAIL", "IGNORÉ / SKIP"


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

    def log(self, message: str) -> None:
        """Prints one progress line, indented under the scenario."""
        print(f"    {message}", flush=True)

    def manual(self, item: str) -> None:
        """Prints a check left to a person (``MANUAL: …``) and keeps it for the summary."""
        self.manual_items.append(item)
        print(f"    MANUAL: {item}", flush=True)

    def require_config(self, key: str, why: str) -> str:
        """The configuration value of key; raises ScenarioSkipped naming the file when unset."""
        value = self.config.get(key, "")
        if not value:
            where = self.config.get("_path") or "private/mobile/uiautomator.env"
            raise ScenarioSkipped(f"{key} non défini / not set ({where} ou variable d'environnement) — {why}")
        return value

    def check(self, name: str, fn: Callable[[], None]) -> CheckResult:
        """Runs one check, records and prints its outcome, and never raises.

        AssertionError (UiError included) and AdbError make it FAIL with
        evidence saved; ScenarioSkipped makes it SKIP; any other exception
        is a FAIL with its traceback, as a bug of the scenario.
        """
        print(f"  ▸ {name}", flush=True)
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
        if result.status == FAIL:
            try:
                awake, locked = self.device.screen_state()
            except AdbError:
                awake, locked = True, False
            if locked or not awake:
                result.detail += " (écran verrouillé ou éteint pendant le test / screen locked or off during the run)"
            files = self.device.save_failure(f"{self.scenario}_{name}")
            result.evidence = [str(f) for f in files]
        self.results.append(result)
        line = f"    [{result.status}] {name}"
        if result.detail:
            line += f" — {result.detail}"
        print(line, flush=True)
        for path in result.evidence:
            print(f"      capture: {path}", flush=True)
        return result
