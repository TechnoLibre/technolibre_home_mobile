#!/usr/bin/env python3
"""Runs the uiautomator scenarios against the phone plugged in over adb.

    python3 run.py [scenario ...] [--serial S] [--list] [--verbose]

Without a scenario name, all run in the order of scenarios.SCENARIOS,
each from the app's home screen (start_from_home). Exit code: 0 when
nothing failed (skipped checks do not fail), 1 when a check failed, 2 when
the run could not start (unknown scenario, no phone).
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from scenarios import SCENARIOS  # noqa: E402
from uia import app  # noqa: E402
from uia.config import load_config  # noqa: E402
from uia.device import Device  # noqa: E402
from uia.errors import AdbError  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context  # noqa: E402


def first_line(text: str | None) -> str:
    return (text or "").strip().splitlines()[0] if text else ""


def start_from_home(device: Device) -> None:
    """Brings the app to its home screen before a scenario (app.reset_to_home).

    The screen a scenario leaves (an editor, the keyboard up) is no
    business of the next one. A failure is printed and the scenario runs
    anyway: its own first step reaches home or fails with evidence.
    """
    try:
        app.reset_to_home(device)
    except (AdbError, AssertionError) as exc:
        print(f"    accueil non atteint / home not reached: {device.redact(str(exc))}", flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Tests UI de l'app ERPLibre Home par adb + uiautomator / UI tests over adb + uiautomator"
    )
    parser.add_argument(
        "scenarios", nargs="*", help="scénarios à lancer / scenarios to run (défaut / default: tous / all)"
    )
    parser.add_argument("--serial", help="numéro adb du téléphone / adb serial of the phone")
    parser.add_argument("--list", action="store_true", help="lister les scénarios / list scenarios")
    parser.add_argument("--verbose", action="store_true", help="afficher les commandes adb / show adb commands")
    args = parser.parse_args(argv)

    if args.list:
        for name, module in SCENARIOS.items():
            print(f"{name:20} {module.TITLE}")
            print(f"{'':20} {first_line(module.__doc__)}")
        return 0

    unknown = [s for s in args.scenarios if s not in SCENARIOS]
    if unknown:
        print(f"Scénario inconnu / unknown scenario: {', '.join(unknown)} (--list)", file=sys.stderr)
        return 2

    config = load_config()
    device = Device(serial=args.serial or config.get("UIA_SERIAL") or None)
    device.verbose = args.verbose
    try:
        serial = device.ensure_connected()
        version, code = device.app_version()
    except (AdbError, AssertionError) as exc:
        print(f"Impossible de démarrer / cannot start: {exc}", file=sys.stderr)
        return 2
    if not device.wake_and_unlock():
        print(
            "Écran verrouillé : déverrouillez le téléphone puis relancez "
            "/ screen locked: unlock the phone and run again",
            file=sys.stderr,
        )
        return 2
    print(f"Téléphone / phone: {serial} — ca.erplibre.home {version} ({code})")
    print(
        f"Configuration: {config.get('_path') or 'aucun fichier / no file'}"
        f" — UIA_SYNC_SERVER {'défini / set' if config.get('UIA_SYNC_SERVER') else 'non défini / unset'}"
    )

    results = []
    manual_count = 0
    started = time.monotonic()
    for name in args.scenarios or list(SCENARIOS):
        module = SCENARIOS[name]
        print(f"\n== {name} — {module.TITLE}")
        ctx = Context(name, device, config, verbose=args.verbose)
        start_from_home(device)
        module.run(ctx)
        if not ctx.results:
            print("    (aucune vérification / no check ran)")
        results.extend(ctx.results)
        manual_count += len(ctx.manual_items)

    counts = {status: sum(1 for r in results if r.status == status) for status in (PASS, FAIL, SKIP)}
    print(f"\n== Résumé / Summary ({time.monotonic() - started:.0f}s)")
    for r in results:
        print(f"  [{r.status}] {r.scenario} › {r.name}")
    print(
        f"  {counts[PASS]} OK, {counts[FAIL]} échec(s) / failed, {counts[SKIP]} ignoré(s) / skipped"
        + (f", {manual_count} MANUAL" if manual_count else "")
    )
    if counts[FAIL]:
        print(f"  Captures: {device.out_dir}")
    return 1 if counts[FAIL] else 0


if __name__ == "__main__":
    sys.exit(main())
