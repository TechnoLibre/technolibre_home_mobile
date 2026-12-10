"""Parsing and searching of a ``uiautomator dump`` XML.

A dump is a tree of ``<node>`` elements. The WebView of the app exposes its
DOM through accessibility: an element's text goes to ``text``, its
``aria-label`` to ``content-desc`` and its HTML ``id`` to ``resource-id``
(without a package prefix), and a ``<button>`` becomes ``android.widget.Button``.
Native dialogs (Capacitor ``Dialog.alert``) keep the usual Android ids such
as ``android:id/message`` and ``android:id/button1``.

The XML comes from the phone under test, read with the standard library
(no pip); expat neither fetches external entities nor expands nested ones
without bound in the Python versions this targets.

parse_dump flattens the tree in document order: ``Node.index`` is that order,
which find_all keeps, so "the first match" is the one highest in the page.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass

from .lang import tr

_BOUNDS_RE = re.compile(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]")


def parse_bounds(value: str) -> tuple[int, int, int, int]:
    """Turns ``"[x1,y1][x2,y2]"`` into ``(x1, y1, x2, y2)``.

    Raises ValueError on any other shape, an empty string included.
    """
    m = _BOUNDS_RE.fullmatch(value.strip())
    if not m:
        raise ValueError(tr(f"bounds illisibles : {value!r}", f"unreadable bounds: {value!r}"))
    return tuple(int(g) for g in m.groups())  # type: ignore[return-value]


def _flag(value: str | None) -> bool:
    return value == "true"


@dataclass(frozen=True)
class Node:
    """One ``<node>`` of a dump, its attributes typed.

    ``depth`` is 0 for the children of ``<hierarchy>``; ``index`` is the
    position in document order across the whole dump.
    """

    index: int
    depth: int
    text: str
    content_desc: str
    resource_id: str
    class_name: str
    package: str
    clickable: bool
    long_clickable: bool
    checkable: bool
    checked: bool
    enabled: bool
    focused: bool
    scrollable: bool
    bounds: tuple[int, int, int, int]

    @property
    def center(self) -> tuple[int, int]:
        """Middle of the bounds, in screen pixels: where tap() touches."""
        x1, y1, x2, y2 = self.bounds
        return ((x1 + x2) // 2, (y1 + y2) // 2)

    @property
    def label(self) -> str:
        """The text when there is one, else the content-desc."""
        return self.text or self.content_desc

    @property
    def visible(self) -> bool:
        """Whether the node has an area on screen (zero-size nodes are hidden)."""
        x1, y1, x2, y2 = self.bounds
        return x2 > x1 and y2 > y1

    def short(self) -> str:
        """A one-line description for logs and error messages."""
        parts = [self.class_name.rsplit(".", 1)[-1]]
        if self.resource_id:
            parts.append(f"id={self.resource_id}")
        if self.text:
            parts.append(f"text={self.text[:60]!r}")
        if self.content_desc:
            parts.append(f"desc={self.content_desc[:60]!r}")
        if self.checkable:
            parts.append(f"checked={self.checked}")
        if not self.enabled:
            parts.append("disabled")
        return " ".join(parts)


def parse_dump(xml_text: str | bytes) -> list[Node]:
    """Parses a dump into its nodes, in document order.

    Text before ``<?xml`` (some adb versions print a status line on the same
    stream) is dropped. Raises ValueError when no XML is found.
    """
    if isinstance(xml_text, bytes):
        xml_text = xml_text.decode("utf-8", errors="replace")
    start = xml_text.find("<?xml")
    if start < 0:
        start = xml_text.find("<hierarchy")
    if start < 0:
        raise ValueError(tr("pas de XML uiautomator dans le dump", "no uiautomator XML in the dump"))
    end = xml_text.rfind(">")
    root = ET.fromstring(xml_text[start : end + 1])
    nodes: list[Node] = []

    def walk(element: ET.Element, depth: int) -> None:
        for child in element:
            if child.tag != "node":
                continue
            a = child.attrib
            try:
                bounds = parse_bounds(a.get("bounds", ""))
            except ValueError:
                bounds = (0, 0, 0, 0)
            nodes.append(
                Node(
                    index=len(nodes),
                    depth=depth,
                    text=a.get("text", ""),
                    content_desc=a.get("content-desc", ""),
                    resource_id=a.get("resource-id", ""),
                    class_name=a.get("class", ""),
                    package=a.get("package", ""),
                    clickable=_flag(a.get("clickable")),
                    long_clickable=_flag(a.get("long-clickable")),
                    checkable=_flag(a.get("checkable")),
                    checked=_flag(a.get("checked")),
                    enabled=a.get("enabled", "true") == "true",
                    focused=_flag(a.get("focused")),
                    scrollable=_flag(a.get("scrollable")),
                    bounds=bounds,
                )
            )
            walk(child, depth + 1)

    walk(root, 0)
    return nodes


def matches(
    node: Node,
    *,
    text: str | None = None,
    desc: str | None = None,
    contains: str | None = None,
    regex: str | re.Pattern[str] | None = None,
    resource_id: str | None = None,
    class_name: str | None = None,
    checkable: bool | None = None,
    enabled: bool | None = None,
) -> bool:
    """Whether a node meets every criterion given (None = not checked).

    text and desc compare exactly against text and content-desc; contains
    and regex look in both, regex with ``re.search``. class_name matches the
    full class or its last segment (``"Button"``). resource_id matches the
    full id or the part after ``:id/``.
    """
    if text is not None and node.text != text:
        return False
    if desc is not None and node.content_desc != desc:
        return False
    if contains is not None and contains not in node.text and contains not in node.content_desc:
        return False
    if regex is not None:
        pattern = re.compile(regex) if isinstance(regex, str) else regex
        if not (pattern.search(node.text) or pattern.search(node.content_desc)):
            return False
    if resource_id is not None:
        rid = node.resource_id
        if rid != resource_id and rid.split(":id/", 1)[-1] != resource_id:
            return False
    if class_name is not None:
        if node.class_name != class_name and node.class_name.rsplit(".", 1)[-1] != class_name:
            return False
    if checkable is not None and node.checkable != checkable:
        return False
    if enabled is not None and node.enabled != enabled:
        return False
    return True


def find_all(nodes: list[Node], **criteria) -> list[Node]:
    """The nodes meeting the criteria of matches(), in document order.

    Raises TypeError when no criterion is given: an empty search would
    return the whole screen and hide a typo in a scenario.
    """
    if not any(v is not None for v in criteria.values()):
        raise TypeError(tr("find_all : au moins un critère", "find_all: at least one criterion"))
    return [n for n in nodes if matches(n, **criteria)]


def describe(criteria: dict) -> str:
    """The criteria given, as ``key='value'`` pairs for an error message."""
    return ", ".join(f"{k}={v!r}" for k, v in criteria.items() if v is not None)
