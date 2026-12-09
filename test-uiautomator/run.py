#!/usr/bin/env python3
"""Runs the uiautomator scenarios against the phone plugged in over adb.

    python3 run.py [scenario ...] [--serial S] [--list] [--verbose]
    python3 run.py --compare-dump --serial S

Without a scenario name, all run in the order of scenarios.SCENARIOS but
the semi-automatic ones (scenarios.DEFAULT), each from the app's home
screen (start_from_home); a semi-automatic scenario (nfc_card) runs only
when named. Its requests to the person are boxes printed on stdout,
followed by a countdown while it polls the screen: no terminal on stdin
is needed. Every message is in the language of UIA_LANG (see uia.lang),
French by default. Exit code: 0 when
nothing failed (skipped checks do not fail), 1 when a check failed, 2 when
the run could not start (unknown scenario, no phone).

The app's page is read from its DOM when it can (domdump), every other
screen by uiautomator; UIA_FAST_DUMP=0 leaves every read to uiautomator
(see uia.config). --compare-dump, the check to run when a screen reads
wrong, reads the current screen once with uiautomator and once from the
DOM, prints what differs for the helpers and writes both dumps under
out/; it touches nothing on the phone (no tap, no key, no wake-up, no
round trip by the home screen for an unreadable window). Its exit code:
0 when both agree, 1 when they differ, 2 when the DOM cannot be read.
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from uia import app, domdump, lang  # noqa: E402
from uia.config import fast_dump_enabled, fast_dump_unrecognised, load_config  # noqa: E402
from uia.device import Device  # noqa: E402
from uia.errors import AdbError  # noqa: E402
from uia.lang import tr  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context, status_label  # noqa: E402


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
        print(f"    {tr('accueil non atteint :', 'home not reached:')} {device.redact(str(exc))}", flush=True)


def compare_dump(device: Device) -> int:
    """Prints the differences between a uiautomator dump and a DOM dump of the current screen; read-only.

    Both XML dumps go to device.out_dir, secrets masked. Returns 0 when
    they agree, 1 when they differ, 2 when the DOM gives no dump.
    """
    ui_xml, dom_xml, lines = domdump.compare(device)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    device.out_dir.mkdir(parents=True, exist_ok=True)
    for suffix, xml in (("uiautomator", ui_xml), ("dom", dom_xml)):
        if xml:
            path = device.out_dir / f"{stamp}_compare_{suffix}.xml"
            path.write_text(device.redact(xml), encoding="utf-8")
            print(f"  {path}")
    if dom_xml is None:
        print(f"  ❌ {device.redact(lines[0])}")
        return 2
    if not lines:
        print("  ✅ " + tr("uiautomator et DOM concordent", "uiautomator and DOM agree"))
        return 0
    print("  " + tr(f"{len(lines)} différence(s) :", f"{len(lines)} difference(s):"))
    for line in lines:
        print(f"    {device.redact(line)}")
    return 1


def main(argv: list[str] | None = None) -> int:
    config = load_config()
    lang.set_lang(config.get("UIA_LANG"))
    parser = argparse.ArgumentParser(
        description=tr(
            "Tests UI de l'app ERPLibre Home par adb + uiautomator",
            "UI tests of the ERPLibre Home app over adb + uiautomator",
        )
    )
    parser.add_argument(
        "scenarios",
        nargs="*",
        help=tr(
            "scénarios à lancer (défaut : tous sauf les semi-automatiques)",
            "scenarios to run (default: all but the semi-automatic)",
        ),
    )
    parser.add_argument("--serial", help=tr("numéro adb du téléphone", "adb serial of the phone"))
    parser.add_argument("--list", action="store_true", help=tr("lister les scénarios", "list the scenarios"))
    parser.add_argument(
        "--verbose", action="store_true", help=tr("afficher les commandes adb", "show the adb commands")
    )
    parser.add_argument(
        "--compare-dump",
        action="store_true",
        help=tr(
            "comparer, sur l'écran actuel, le dump uiautomator et le dump DOM (lecture seule)",
            "compare, on the current screen, the uiautomator dump and the DOM dump (read-only)",
        ),
    )
    args = parser.parse_args(argv)

    if args.list:
        for name, module in SCENARIOS.items():
            semi = tr(" [semi-automatique, à nommer]", " [semi-automatic, run by name]") if name not in DEFAULT else ""
            print(f"{name:20} {tr(*module.TITLE)}{semi}")
            print(f"{'':20} {first_line(module.__doc__)}")
        return 0

    unknown = [s for s in args.scenarios if s not in SCENARIOS]
    if unknown:
        print(f"{tr('Scénario inconnu :', 'Unknown scenario:')} {', '.join(unknown)} (--list)", file=sys.stderr)
        return 2

    device = Device(serial=args.serial or config.get("UIA_SERIAL") or None)
    device.verbose = args.verbose
    device.fast_dump = fast_dump_enabled(config)
    if fast_dump_unrecognised(config):
        value = config["UIA_FAST_DUMP"]
        print(
            tr(
                f"⚠ UIA_FAST_DUMP={value!r} non reconnu : lecture DOM active (0, false, no, non, faux ou off la coupe)",
                f"⚠ UIA_FAST_DUMP={value!r} not recognised: DOM read on (0, false, no, non, faux or off turns it off)",
            ),
            file=sys.stderr,
        )
    try:
        return run_device(device, args, config)
    finally:
        device.close()


def run_device(device: Device, args: argparse.Namespace, config: dict[str, str]) -> int:
    """The run on device, once the arguments are read: --compare-dump, or the scenarios."""
    if args.compare_dump:
        try:
            serial = device.ensure_connected()
            print(f"{tr('Téléphone :', 'Phone:')} {serial}")
            return compare_dump(device)
        except AdbError as exc:
            print(f"{tr('Impossible de comparer :', 'Cannot compare:')} {exc}", file=sys.stderr)
            return 2
    try:
        serial = device.ensure_connected()
        version, code = device.app_version()
    except (AdbError, AssertionError) as exc:
        print(f"{tr('Impossible de démarrer :', 'Cannot start:')} {exc}", file=sys.stderr)
        return 2
    if not device.wake_and_unlock():
        print(
            tr(
                "Écran verrouillé : déverrouillez le téléphone puis relancez.",
                "Screen locked: unlock the phone and run again.",
            ),
            file=sys.stderr,
        )
        return 2
    print(f"{tr('Téléphone :', 'Phone:')} {serial} — ca.erplibre.home {version} ({code})")
    path = config.get("_path") or tr("aucun fichier", "no file")
    sync = tr("défini", "set") if config.get("UIA_SYNC_SERVER") else tr("non défini", "unset")
    print(f"{tr('Configuration :', 'Configuration:')} {path} — UIA_SYNC_SERVER {sync}")

    results = []
    manual_count = 0
    started = time.monotonic()
    for name in args.scenarios or DEFAULT:
        module = SCENARIOS[name]
        print(f"\n== {name} — {tr(*module.TITLE)}")
        ctx = Context(name, device, config, verbose=args.verbose)
        start_from_home(device)
        module.run(ctx)
        if not ctx.results:
            print(f"    ({tr('aucune vérification', 'no check ran')})")
        results.extend(ctx.results)
        manual_count += len(ctx.manual_items)

    counts = {status: sum(1 for r in results if r.status == status) for status in (PASS, FAIL, SKIP)}
    print(f"\n== {tr('Résumé', 'Summary')} ({time.monotonic() - started:.0f}s)")
    for r in results:
        print(f"  {status_label(r.status)} {r.scenario} › {r.name}")
    print(
        "  "
        + tr(
            f"{counts[PASS]} OK, {counts[FAIL]} échec(s), {counts[SKIP]} ignoré(s)",
            f"{counts[PASS]} OK, {counts[FAIL]} failed, {counts[SKIP]} skipped",
        )
        + (tr(f", {manual_count} à la main", f", {manual_count} manual") if manual_count else "")
    )
    if counts[FAIL]:
        print(f"  Captures: {device.out_dir}")
    return 1 if counts[FAIL] else 0


if __name__ == "__main__":
    sys.exit(main())
