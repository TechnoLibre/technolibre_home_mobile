"""The scenarios, in the order run.py runs them when none is named.

A module with ``SEMI_AUTOMATIC = True`` needs a person during the run
(nfc_card: a card held to the phone): run.py runs it only when it is
named (DEFAULT leaves it out).

graphic stays last: it switches the app's theme, accent and font and puts
them back in a ``finally``, so a put-back that fails changes no screen a
later scenario of the run reads. A new scenario goes before it.
"""

from . import (
    bench_setup,
    charger_test,
    chat_push,
    create_and_sync,
    data_map,
    graphic,
    hardware,
    hardware_report,
    home_custom,
    keep_awake,
    maps,
    media_library,
    media_nfc,
    media_player,
    migration_history,
    nfc_card,
    nfc_read_actions,
    nfc_transfer_ui,
    nfc_ui,
    note_share,
    options,
    pull_visible,
    qr_generate,
    resources,
    screen_test,
    security,
    speaker_test,
    sync_stars,
)

SCENARIOS = {
    module.NAME: module
    for module in (
        bench_setup,
        migration_history,
        create_and_sync,
        pull_visible,
        sync_stars,
        chat_push,
        nfc_ui,
        nfc_transfer_ui,
        maps,
        nfc_card,
        nfc_read_actions,
        qr_generate,
        note_share,
        options,
        data_map,
        resources,
        hardware,
        speaker_test,
        screen_test,
        charger_test,
        hardware_report,
        keep_awake,
        home_custom,
        media_library,
        media_player,
        media_nfc,
        security,
        graphic,
    )
}

#: The scenarios a run without names runs, in order: every one but the semi-automatic.
DEFAULT = [name for name, module in SCENARIOS.items() if not getattr(module, "SEMI_AUTOMATIC", False)]
