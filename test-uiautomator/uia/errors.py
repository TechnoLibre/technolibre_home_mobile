"""Exceptions shared by the helpers, the scenarios and the runner."""


class UiError(AssertionError):
    """A screen does not hold what a step expects.

    Subclasses AssertionError so the runner counts it as a failed check,
    not as a crash of the tooling.
    """


class UiTimeout(UiError):
    """wait_for or wait_gone ran out of time; the message names the criteria."""


class ScenarioSkipped(Exception):
    """The scenario cannot run here (missing configuration, adb over tcp…).

    The runner reports it as skipped, never as passed nor failed.
    """


class AdbError(RuntimeError):
    """adb exited non-zero or timed out; the message carries its stderr."""
