"""Drives the ERPLibre Home app from the PC through adb and uiautomator.

Standard library only: nothing is installed on the PC beyond python3 and
adb, nothing on the phone. ``nodes`` parses a uiautomator dump, ``textinput``
prepares text for ``input text``, ``device`` talks to adb, ``app`` holds the
app's screens and labels, ``config`` reads the private configuration.
"""

from .errors import ScenarioSkipped, UiError, UiTimeout
from .nodes import Node, find_all, parse_bounds, parse_dump

__all__ = [
    "Node",
    "ScenarioSkipped",
    "UiError",
    "UiTimeout",
    "find_all",
    "parse_bounds",
    "parse_dump",
]
