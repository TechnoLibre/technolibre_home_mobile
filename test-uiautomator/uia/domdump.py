"""The screen read from the WebView's DOM, shaped as a ``uiautomator dump``.

A ``uiautomator dump`` round trip costs about two seconds; one
``Runtime.evaluate`` over a DevTools websocket left open costs about a
tenth, most of it the SETTLE_MS pause that tells a still screen.
DomReader keeps that websocket open (one ``adb forward`` per Device,
removed by close() or at interpreter exit) and sends SNAPSHOT_EXPRESSION,
a fixed expression that only reads the DOM and returns it as JSON: each
rendered element with its tag, the attributes accessibility reads, its
computed display, its box and its form state, each text node with its box
and its case as text-transform shows it.

dom_dump() turns that snapshot into the XML uiautomator would print for
the same screen, then parses it with nodes.parse_dump, so Device.dump
returns the same list[Node] either way and Device.last_xml stays an XML
dump, its ``<hierarchy>`` marked ``source="dom"`` (from_dom). The native
part of the tree (the window, ``action_bar_root``, ``android:id/content``,
the outer WebView) is the one of the latest real dump: the DOM tree
replaces the children of that dump's WebView, whose bounds give the page's
origin on the screen.

The mapping copies what Chromium's accessibility bridge exposes, as the
dumps of tests/fixtures show it:

- An element appears when it has a role of its own (a control, a link, a
  heading, a paragraph, a list, a list item, a label, a landmark, a
  section, a dialog…), an id, an ``aria-*`` attribute or a title, when it
  is focusable or has a click listener of its own, positioned or makes a
  layer (transform, opacity, overflow) around some content, or when it is
  a block holding only inline content.
  A plain ``<span>`` and a flex or grid container without any of these
  never appear: their children take their place. ``aria-hidden`` and
  ``display: none`` subtrees are absent; a ``visibility: hidden`` element
  is absent, its visible children are not.
- A ``<label>`` holding one checkbox or radio and otherwise only bare
  text is replaced by that box alone: the text names the box and shows
  nowhere in the dump.
- Each text node is a ``TextView`` of its own. An element whose children
  are only text nodes keeps none of them: its text is their concatenation,
  without separators (« Place utilisée50 / 868 octets »). A link keeps
  its children and takes its name as content-desc.
- A list item whose list-style shows a symbol or a string has its marker
  as first child: a ``View`` of the marker's text, a disc reading "• "
  (MARKER_SYMBOLS). Its bounds are an estimate, as the DOM gives a marker
  no box. A counter marker (decimal…) is left out.
- A button, a tab, a checkbox, a radio, a field, a select or an image
  keeps no child, unless a focusable element is among its descendants
  (a list row of role button holding its delete button): it then keeps
  its children, its name in ``content-desc`` as a link's. A leaf's name
  goes to ``content-desc`` when it comes from
  ``aria-label`` or ``aria-labelledby``, to ``text`` when it comes from
  its content; that content is joined with a space around every
  descendant that is not inline (« Texte Texte brut ; une app NFC
  l'affiche »). A rendered whitespace node at either end of that content
  stays, one space (« <span aria-hidden>…</span> Label » reads " Label").
  A button with ``aria-haspopup`` reads its content as text
  and no content-desc. A field (a text ``<input>`` of role combobox
  included) reads its value; a password field reads one bullet per
  character, wherever its value names another node. A container's own
  name is never shown.
- A checkbox, a radio or a switch is checkable, and checked as the DOM
  holds it, even where the WebView's own accessibility dumps every box as
  ``checkable="false"``.
- class: CLASS_OF by role; the root is an ``android.webkit.WebView``; an
  element without a role that keeps no child reads as a ``TextView``,
  whether its text joins its text children's or it appears empty for its
  id. resource-id is the bare HTML id.
- While the focus is inside an ``aria-modal`` dialog, that dialog is the
  root's only child, as the rest of the page leaves the accessibility
  tree.
- bounds are CSS pixels times devicePixelRatio, from the WebView's origin.
  The viewport clips them, scroll containers do not: a node that crosses
  the viewport keeps the part inside it, a node wholly below or beside it
  reads ``[0,0][0,0]``, a node wholly above it stays in the tree collapsed
  onto the top edge (``[x1,top][x2,top]``), as a header scrolled away
  does in a uiautomator dump. An element that clips its content to
  nothing (a ``.sr-only`` text, a zero-width ``overflow: hidden`` drawer)
  reads ``[0,0][0,0]``, its whole subtree too.
- Characters XML cannot carry (control characters) are left out.

DomReader.read() answers only while the page is visible, holds the focus
(``document.hasFocus()``) and the focused window is the app's activity
window (Device.app_window_focused): Android's app chooser, the
notification shade, another app or the lock screen take the page's
focus, while a native dialog of the app itself, a window of its own,
leaves ``document.hasFocus()`` true and is told by the window's type.
Only uiautomator sees any of them. It also gives way while the
screen moves: the snapshot waits SETTLE_MS and compares the scroll
offsets, and a CSS transition or a finite animation under way counts as
moving, where uiautomator waits for an idle screen. Any other doubt (no
DevTools socket, a failed evaluate, an origin that no longer fits the
page or a template too old) makes it answer None or NEED_ORIGIN, and
Device.dump takes the uiautomator path.

diff_dumps() lists what differs between a uiautomator dump and a DOM dump
of the same screen, for ``run.py --compare-dump``.
"""

from __future__ import annotations

import atexit
import difflib
import json
import re
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field, replace

from .device import PACKAGE
from .errors import AdbError
from .lang import tr
from .nodes import Node, parse_bounds, parse_dump
from .webview import (
    WebSocket,
    _get_json,
    choose_target,
    devtools_socket,
    evaluate_result,
    parse_forward_port,
    parse_pids,
)

WEBVIEW_CLASS = "android.webkit.WebView"
VIEW = "android.view.View"
TEXT_VIEW = "android.widget.TextView"
XML_HEADER = "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>"
EVAL_TIMEOUT = 5.0  # seconds for one evaluate, and for the connection steps
RETRY_CONNECT = 10.0  # seconds before a failed connection is tried again
ORIGIN_TOLERANCE = 4  # pixels between the WebView's size on screen and the viewport's
BOUNDS_TOLERANCE = 6  # pixels two bounds may differ by before diff_dumps reports them
SNAPSHOT_TIMEOUT = 2.0  # seconds for one snapshot: past it, uiautomator reads the screen
TEMPLATE_MAX_AGE = 30.0  # seconds a uiautomator dump serves as template before another is taken
DOM_SOURCE = 'source="dom"'  # the attribute dom_dump puts on the <hierarchy> it builds


class _NeedOrigin:
    """The answer of DomReader.read when the page's origin on the screen must come from a uiautomator dump."""

    def __repr__(self) -> str:
        return "NEED_ORIGIN"


NEED_ORIGIN = _NeedOrigin()

# Reads the DOM and returns a promise of it as a JSON string; never writes to
# the page. Per element: t tag, a the attributes listed in ATTRS and every
# aria-*, r its box [left, top, width, height] in CSS pixels, d its computed
# display, hid when its visibility is not visible, pos its position when not
# static, ly when it makes a layer (position, transform, opacity, overflow,
# filter, clip-path), sc when it scrolls (overflow auto or scroll with more
# content than room), z when it clips its content to nothing (overflow, clip
# or clip-path on a box at most 1 CSS pixel wide or tall), fo when focusable,
# fd when focused, dis when disabled, ce at the root of a contenteditable, ck
# when it has a click, mousedown or mouseup listener of its own
# (getEventListeners, from the command line API the evaluate includes), lm
# the marker of a list item without list-style-image (k its list-style-type,
# x its ::marker content string, fs its font size in CSS pixels, ins when the
# marker is inside), mo on the aria-modal dialog holding the focus, val the
# value of a field or the text of a select's chosen option, chk the checked
# state of a box or radio, lb the text aria-labelledby points to, c the
# children. A text child is {x: text, r: box}, its whitespace collapsed
# unless the element preserves it, its case changed as text-transform shows
# it; s marks a rendered whitespace between inline siblings. ::before and
# ::after content strings come as text children with the element's box.
# Fields, selects, images, SVG and canvases are sent without children. Top
# level: v visibilityState, f document.hasFocus(), dpr, w and h the visual
# viewport in CSS pixels (fractional, unlike innerWidth), rs when the document
# scrolls, af when no element holds the focus, tr when a subtree deeper than
# 400 levels was cut, mv when the screen moves, b the <body>. mv is read
# SETTLE_MS after the walk, on a visible and focused page only: a scroll
# offset of the document or of a scroller changed meanwhile, or a finite
# animation or CSS transition runs before or after that pause (an endless
# spinner does not count).
SETTLE_MS = 80
SNAPSHOT_EXPRESSION = (
    "(async () => {"
    " const ATTRS = ['id', 'role', 'title', 'alt', 'href', 'type', 'tabindex', 'contenteditable'];"
    " const SKIP = new Set(['script', 'style', 'template', 'noscript', 'head', 'meta', 'link', 'title', 'iframe',"
    " 'object', 'embed']);"
    " const BARE = new Set(['input', 'textarea', 'select', 'img', 'svg', 'canvas', 'video', 'audio']);"
    " const CLICKS = ['click', 'mousedown', 'mouseup'];"
    " const listens = typeof getEventListeners === 'function';"
    " const ws = (s) => s.replace(/[ \\t\\n\\r\\f]+/g, ' ');"
    " const num = (v) => +v.toFixed(2);"
    " const box = (r) => [num(r.left), num(r.top), num(r.width), num(r.height)];"
    " const cased = (s, how) => how === 'uppercase' ? s.toUpperCase() : how === 'lowercase' ? s.toLowerCase()"
    " : how === 'capitalize' ? s.replace(/(^|\\s)(\\S)/g, (m, sp, ch) => sp + ch.toUpperCase()) : s;"
    " const active = document.activeElement;"
    " let modal = null;"
    " let cut = false;"
    " const scrollers = [];"
    " if (active && active.closest) {"
    " const m = active.closest('[aria-modal=true]');"
    " if (m && /^(alert)?dialog$/.test((m.getAttribute('role') || '').trim())) modal = m;"
    " }"
    " const pseudo = (el, which) => {"
    " const c = getComputedStyle(el, which).content;"
    " if (!c || c[0] !== '\"') return '';"
    " try { return JSON.parse(c); } catch (e) { return ''; }"
    " };"
    " const layer = (cs) => cs.position !== 'static' || cs.transform !== 'none' || parseFloat(cs.opacity) < 1"
    " || cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.filter !== 'none' || cs.clipPath !== 'none';"
    " const scrolls = (el, cs) => ((cs.overflowY === 'auto' || cs.overflowY === 'scroll')"
    " && el.scrollHeight > el.clientHeight + 1) || ((cs.overflowX === 'auto' || cs.overflowX === 'scroll')"
    " && el.scrollWidth > el.clientWidth + 1);"
    " const nothing = (r, cs) => (r.width <= 1 && cs.overflowX !== 'visible') || (r.height <= 1"
    " && cs.overflowY !== 'visible') || ((r.width <= 1 || r.height <= 1) && (cs.clip !== 'auto'"
    " || cs.clipPath !== 'none'));"
    " const walk = (el, depth) => {"
    " const tag = el.tagName.toLowerCase();"
    " if (SKIP.has(tag)) return null;"
    " if (depth > 400) { cut = true; return null; }"
    " const cs = getComputedStyle(el);"
    " if (cs.display === 'none' || el.getAttribute('aria-hidden') === 'true') return null;"
    " const rect = el.getBoundingClientRect();"
    " const n = { t: tag, r: box(rect), d: cs.display };"
    " const a = {};"
    " for (const at of Array.from(el.attributes)) {"
    " if (ATTRS.includes(at.name) || at.name.startsWith('aria-')) a[at.name] = at.value;"
    " }"
    " if (Object.keys(a).length) n.a = a;"
    " if (cs.visibility !== 'visible') n.hid = 1;"
    " if (cs.position !== 'static') n.pos = cs.position;"
    " if (layer(cs)) n.ly = 1;"
    " if (scrolls(el, cs)) { n.sc = 1; scrollers.push(el); }"
    " if (nothing(rect, cs)) n.z = 1;"
    " const pre = cs.whiteSpace.startsWith('pre') || cs.whiteSpace === 'break-spaces';"
    " if (el === active) n.fd = 1;"
    " if (el === modal) n.mo = 1;"
    " if (el.matches(':disabled')) n.dis = 1;"
    " if (el.tabIndex >= 0 && !n.dis && tag !== 'body') n.fo = 1;"
    " if (el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)) n.ce = 1;"
    " if (listens) { const ls = getEventListeners(el); if (CLICKS.some((k) => ls[k] && ls[k].length)) n.ck = 1; }"
    " if (cs.display === 'list-item' && cs.listStyleImage === 'none') {"
    " const mk = { k: cs.listStyleType, x: pseudo(el, '::marker'), fs: parseFloat(cs.fontSize),"
    " ins: cs.listStylePosition === 'inside' ? 1 : 0 };"
    " if (mk.k !== 'none' || mk.x) n.lm = mk;"
    " }"
    " if (tag === 'input' || tag === 'textarea') {"
    " n.val = el.value;"
    " if (el.type === 'checkbox' || el.type === 'radio') n.chk = el.checked ? 1 : 0;"
    " }"
    " if (tag === 'select') { const o = el.selectedOptions && el.selectedOptions[0]; n.val = o ? o.text : ''; }"
    " if (a['aria-labelledby']) {"
    " n.lb = ws(a['aria-labelledby'].split(/\\s+/).map((id) => {"
    " const e = id ? document.getElementById(id) : null; return e ? e.textContent : ''; }).join(' ')).trim();"
    " }"
    " if (BARE.has(tag)) return n;"
    " const kids = [];"
    " const before = pseudo(el, '::before');"
    " if (before) kids.push({ x: before, r: n.r });"
    " for (const c of Array.from(el.childNodes)) {"
    " if (c.nodeType === 1) { const k = walk(c, depth + 1); if (k) kids.push(k); continue; }"
    " if (c.nodeType !== 3 || n.hid) continue;"
    " const text = cased(pre ? c.data : ws(c.data), cs.textTransform);"
    " if (!text) continue;"
    " const range = document.createRange();"
    " range.selectNodeContents(c);"
    " if (!pre && !text.trim()) { if (range.getClientRects().length) kids.push({ x: ' ', s: 1 }); continue; }"
    " kids.push({ x: text, r: box(range.getBoundingClientRect()) });"
    " }"
    " const after = pseudo(el, '::after');"
    " if (after) kids.push({ x: after, r: n.r });"
    " if (kids.length) n.c = kids;"
    " return n;"
    " };"
    " const se = document.scrollingElement || document.documentElement;"
    " const offsets = () => [se].concat(scrollers).map((e) => e.scrollTop + ',' + e.scrollLeft).join(';');"
    " const moving = () => (document.getAnimations ? document.getAnimations() : []).some((an) =>"
    " an.playState === 'running' && an.effect && isFinite(an.effect.getComputedTiming().endTime));"
    " const vv = window.visualViewport;"
    " const data = {"
    " v: document.visibilityState, f: document.hasFocus(), dpr: devicePixelRatio,"
    " w: vv ? vv.width : innerWidth, h: vv ? vv.height : innerHeight,"
    " rs: se.scrollHeight > se.clientHeight + 1 ? 1 : 0,"
    " af: (!active || active === document.body) ? 1 : 0,"
    " b: document.body ? walk(document.body, 0) : null"
    " };"
    " if (cut) data.tr = 1;"
    " if (data.v === 'visible' && data.f && data.b) {"
    " const at = offsets();"
    " const busy = moving();"
    f" await new Promise((done) => setTimeout(done, {SETTLE_MS}));"
    " if (busy || moving() || offsets() !== at) data.mv = 1;"
    " }"
    " return JSON.stringify(data);"
    " })()"
)

# ── Roles ────────────────────────────────────────────────────────────────

TAG_ROLES = {
    "button": "button",
    "h1": "heading",
    "h2": "heading",
    "h3": "heading",
    "h4": "heading",
    "h5": "heading",
    "h6": "heading",
    "p": "paragraph",
    "ul": "list",
    "ol": "list",
    "menu": "list",
    "dl": "list",
    "li": "listitem",
    "nav": "navigation",
    "main": "main",
    "aside": "complementary",
    "header": "header",
    "footer": "footer",
    "section": "section",
    "article": "article",
    "form": "form",
    "label": "label",
    "fieldset": "group",
    "textarea": "textbox",
    "select": "combobox",
    "img": "img",
    "svg": "img",
    "canvas": "img",
    "dialog": "dialog",
    "table": "table",
    "tr": "row",
    "td": "cell",
    "th": "cell",
    "hr": "separator",
    "progress": "progressbar",
    "meter": "meter",
    "summary": "button",
    "details": "group",
    "figure": "figure",
    "blockquote": "blockquote",
}
INPUT_ROLES = {
    "checkbox": "checkbox",
    "radio": "radio",
    "button": "button",
    "submit": "button",
    "reset": "button",
    "image": "button",
    "range": "slider",
    "search": "searchbox",
    "number": "spinbutton",
    "color": "combobox",
    "date": "combobox",
    "datetime-local": "combobox",
    "month": "combobox",
    "time": "combobox",
    "week": "combobox",
    "file": "button",
}

CLASS_OF = {
    "button": "android.widget.Button",
    "popupbutton": "android.widget.Button",
    "togglebutton": "android.widget.ToggleButton",
    "checkbox": "android.widget.CheckBox",
    "switch": "android.widget.CheckBox",
    "radio": "android.widget.RadioButton",
    "radiogroup": "android.widget.RadioGroup",
    "textbox": "android.widget.EditText",
    "searchbox": "android.widget.EditText",
    "spinbutton": "android.widget.EditText",
    "slider": "android.widget.SeekBar",
    "progressbar": "android.widget.ProgressBar",
    "meter": "android.widget.ProgressBar",
    "img": "android.widget.Image",
    "heading": TEXT_VIEW,
    "paragraph": TEXT_VIEW,
    "list": "android.widget.ListView",
    "listbox": "android.widget.ListView",
    "tablist": "android.view.ViewGroup",
    "navigation": "com.google.android.material.navigation.NavigationView",
    "dialog": "android.app.AlertDialog",
    "alertdialog": "android.app.AlertDialog",
    "table": "android.widget.GridView",
    "grid": "android.widget.GridView",
    "treegrid": "android.widget.GridView",
    "menuitem": "android.view.MenuItem",
    "menuitemcheckbox": "android.view.MenuItem",
    "menuitemradio": "android.view.MenuItem",
}

# Roles whose children are presentational: the node keeps none and reads a name.
LEAF_ROLES = frozenset(
    {
        "button",
        "popupbutton",
        "togglebutton",
        "checkbox",
        "switch",
        "radio",
        "tab",
        "img",
        "progressbar",
        "meter",
        "slider",
        "separator",
        "scrollbar",
        "menuitem",
        "menuitemcheckbox",
        "menuitemradio",
        "option",
        "textbox",
        "searchbox",
        "spinbutton",
        "combobox",
    }
)
CLICKABLE_ROLES = frozenset(
    {
        "button",
        "popupbutton",
        "togglebutton",
        "checkbox",
        "switch",
        "radio",
        "tab",
        "link",
        "menuitem",
        "menuitemcheckbox",
        "menuitemradio",
        "option",
        "textbox",
        "searchbox",
        "spinbutton",
        "combobox",
        "slider",
    }
)
CHECKABLE_ROLES = frozenset({"checkbox", "switch", "radio", "menuitemcheckbox", "menuitemradio"})
FIELD_ROLES = frozenset({"textbox", "searchbox", "spinbutton"})
# Block containers whose content may be inline: kept when that content is (see _included)
BLOCK_FLOW = frozenset({"block", "inline-block", "list-item", "flow-root", "table-cell", "table-caption"})
# Classes uiautomator never marks NAF (not accessibility-friendly)
NAF_EXCLUDED = frozenset(
    {"android.widget.GridView", "android.widget.GridLayout", "android.widget.ListView", "android.widget.TableLayout"}
)
BULLET = "•"
# The text Chromium gives the marker of a list item, by list-style-type: the symbol and a space
MARKER_SYMBOLS = {
    "disc": "• ",
    "circle": "◦ ",
    "square": "▪ ",
    "disclosure-open": "▾ ",
    "disclosure-closed": "▸ ",
}
# The box of an outside marker, in ems of the item's font, from the item's left and top edges: the DOM
# has no box for a ::marker, so these place it in the gutter where Chromium lays out a symbol marker
MARKER_GAP = 0.375  # between the marker's right edge and the item's left edge
MARKER_WIDTH = 0.43
MARKER_TOP = 0.34  # below the item's top edge
MARKER_HEIGHT = 1.42


def _collapse(text: str) -> str:
    """text with runs of HTML whitespace collapsed to one space and the ends trimmed; NBSP stays."""
    return re.sub(r"[ \t\n\r\f]+", " ", text).strip(" ")


def _attrs(n: dict) -> dict:
    a = n.get("a")
    return a if isinstance(a, dict) else {}


def role_of(n: dict) -> str:
    """The role Chromium gives element n of a snapshot: its first known explicit role, else its tag's.

    "none" for role presentation or none on an element that cannot take
    the focus, "generic" for an element without semantics (div, span…).
    A button with aria-pressed is a "togglebutton", one with aria-haspopup
    (but "false") a "popupbutton"; a link is an <a> with href.
    """
    a = _attrs(n)
    tag = n.get("t", "")
    for token in (a.get("role") or "").split():
        if token in ("presentation", "none"):
            if n.get("fo"):
                continue
            return "none"
        if token != "generic":
            role = token
            break
    else:
        if tag == "a":
            role = "link" if "href" in a else "generic"
        elif tag == "input":
            kind = (a.get("type") or "text").lower()
            role = INPUT_ROLES.get(kind, "textbox")
            if kind == "hidden":
                role = "none"
        elif tag == "img" and a.get("alt") == "" and not a.get("aria-label"):
            role = "none"
        elif tag == "section" and not (a.get("aria-label") or a.get("aria-labelledby")):
            role = "section"
        else:
            role = TAG_ROLES.get(tag, "generic")
    if role == "button":
        if (a.get("aria-pressed") or "").lower() in ("true", "false", "mixed"):
            return "togglebutton"
        if (a.get("aria-haspopup") or "false").lower() != "false":
            return "popupbutton"
    return role


def _block_with_inline_content(n: dict) -> bool:
    """Whether n is a block whose children are all inline and hold something: text or an inline element."""
    if n.get("d") not in BLOCK_FLOW:
        return False
    kids = [c for c in n.get("c", []) if "t" in c or (c.get("x") or "").strip()]
    if not kids:
        return False
    return all("t" not in c or str(c.get("d", "")).startswith("inline") for c in kids)


def _included(n: dict, role: str) -> bool:
    """Whether element n appears as a node of its own; when not, its children take its place.

    Every role but "generic" and "none" appears. A generic element appears
    when it is <body>, focusable or contenteditable, has a click listener
    of its own (ck: Chromium keeps such an element, the clickable ancestor
    of its content), carries an id, a title or an aria-* attribute; else a
    <span> never does, and any other appears when it is positioned or makes
    a layer and holds content (_has_content: a progress bar's empty track
    does not), or when it is a block holding only inline content.
    """
    if n.get("hid") or role == "none":
        return False
    if role != "generic":
        return True
    tag = n.get("t", "")
    a = _attrs(n)
    if tag == "body" or n.get("fo") or n.get("ce") or n.get("ck"):
        return True
    if a.get("id") or a.get("title") or any(k.startswith("aria-") for k in a):
        return True
    if tag == "span":
        return False
    if (n.get("pos") or n.get("ly")) and _has_content(n):
        return True
    return _block_with_inline_content(n)


def _has_content(n: dict) -> bool:
    """Whether n holds a text, or an element with a role of its own, at any depth."""
    for c in n.get("c", []):
        if "t" not in c:
            if (c.get("x") or "").strip() and not c.get("s"):
                return True
        elif role_of(c) not in ("generic", "none") or _has_content(c):
            return True
    return False


def _content_text(n: dict) -> str:
    """The name n's content gives (before collapsing): its text, a space around each non-inline descendant.

    A descendant's own aria-labelledby or aria-label stands for its
    content, an image gives its alt, a field its value.
    """
    parts: list[str] = []
    for c in n.get("c", []):
        if "t" not in c:
            parts.append(" " if c.get("s") else str(c.get("x", "")))
            continue
        piece = None if c.get("hid") else _own_name(c)
        if piece is None:
            piece = _content_text(c)
        inline = str(c.get("d", "inline")).startswith("inline")
        parts.append(piece if inline else f" {piece} ")
    return "".join(parts)


def _name_from_content(n: dict) -> str:
    """The name n's content gives: _content_text collapsed, a rendered whitespace node at either end kept.

    A whitespace node (snapshot flag s) renders only beside rendered inline
    content, so one that opens the name follows content the name leaves out,
    and Chromium keeps it: « <span aria-hidden>💬</span> <t/> » reads
    " Chat", its space first. The edge whitespace of a text node is
    trimmed, as nothing tells whether it renders.
    """
    name = _collapse(_content_text(n))
    if not name:
        return ""
    lead = " " if _edge_space(n, last=False) else ""
    trail = " " if _edge_space(n, last=True) else ""
    return lead + name + trail


def _edge_space(n: dict, last: bool) -> bool | None:
    """Whether the first (last: the final) piece of n's content name is a rendered whitespace node.

    None when n's content gives nothing; pieces that give nothing (an
    image of empty alt, an empty element) are passed over.
    """
    kids = n.get("c", [])
    for c in reversed(kids) if last else kids:
        if not isinstance(c, dict):
            continue
        if "t" not in c:
            if c.get("s"):
                return True
            if _collapse(str(c.get("x", ""))):
                return False
            continue
        own = None if c.get("hid") else _own_name(c)
        if own is not None:
            if _collapse(own):
                return False
            continue
        found = _edge_space(c, last)
        if found is not None:
            return found
    return None


def marker_text(marker: dict) -> str | None:
    """The text of a list item's marker (snapshot entry lm), or None when it shows none or is a counter.

    A ::marker content string wins, then a string list-style-type, then a
    symbol of MARKER_SYMBOLS. A counter (decimal, roman…) is None: its
    value is not in the snapshot.
    """
    content = str(marker.get("x") or "")
    if content:
        return content
    kind = str(marker.get("k") or "")
    if kind.startswith('"'):
        try:
            value = json.loads(kind)
        except ValueError:
            return None
        return value if isinstance(value, str) and value else None
    return MARKER_SYMBOLS.get(kind)


def _own_name(n: dict) -> str | None:
    """The name n carries itself (aria-labelledby, aria-label, alt, a field's value); None to read its content.

    A password field's value reads as one bullet per character, as its own node does.
    """
    a = _attrs(n)
    if n.get("lb"):
        return n["lb"]
    if (a.get("aria-label") or "").strip():
        return a["aria-label"]
    tag = n.get("t")
    if tag == "img":
        return a.get("alt", "")
    if tag in ("input", "textarea", "select"):
        kind = (a.get("type") or "").lower()
        if kind in ("checkbox", "radio"):
            return ""
        value = str(n.get("val", ""))
        return BULLET * len(value) if kind == "password" else value
    return None


# ── The tree ─────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Viewport:
    """The page's viewport on the screen, in pixels, and the CSS pixel ratio.

    clipped marks the viewport of a subtree whose ancestor clips its
    content to nothing (snapshot flag z): every box in it reads
    ``[0,0][0,0]``, but under a ``position: fixed`` descendant, which the
    ancestor's overflow does not clip.
    """

    left: int
    top: int
    right: int
    bottom: int
    dpr: float
    clipped: bool = False

    def place(self, rect) -> tuple[int, int, int, int]:
        """Screen bounds of a CSS box [left, top, width, height], clipped by the viewport only.

        Inside or across the viewport: the part inside it; an empty box on
        its bottom edge counts as inside. Wholly above it: collapsed onto
        its top edge, x clipped. Wholly below or beside it, or in a clipped
        viewport: (0, 0, 0, 0).
        """
        raw = None if self.clipped else self._raw(rect)
        if raw is None:
            return (0, 0, 0, 0)
        x1, y1, x2, y2 = raw
        if y1 > self.bottom or (y1 == self.bottom and y2 > y1) or x1 >= self.right or x2 < self.left:
            return (0, 0, 0, 0)
        cx1, cx2 = max(x1, self.left), min(x2, self.right)
        if y2 <= self.top:
            return (cx1, self.top, cx2, self.top)
        return (cx1, max(y1, self.top), cx2, min(y2, self.bottom))

    def _raw(self, rect) -> tuple[int, int, int, int] | None:
        """A CSS box [left, top, width, height] in screen pixels, unclipped; None when unreadable."""
        try:
            x, y, w, h = (float(v) for v in rect)
        except (TypeError, ValueError):
            return None
        return (
            self.left + round(x * self.dpr),
            self.top + round(y * self.dpr),
            self.left + round((x + max(w, 0)) * self.dpr),
            self.top + round((y + max(h, 0)) * self.dpr),
        )


@dataclass
class Item:
    """One node to write: the attributes of a uiautomator ``<node>``, and its children."""

    cls: str
    text: str = ""
    desc: str = ""
    rid: str = ""
    bounds: tuple[int, int, int, int] = (0, 0, 0, 0)
    clickable: bool = False
    focusable: bool = False
    focused: bool = False
    enabled: bool = True
    scrollable: bool = False
    checkable: bool = False
    checked: bool = False
    selected: bool = False
    password: bool = False
    # a text node's text before trimming, with the rendered whitespace nodes beside it; None for an element
    raw: str | None = None
    children: list[Item] = field(default_factory=list)


def _marker_item(n: dict, vp: Viewport) -> Item | None:
    """The marker of list item n as a View, or None; its box is an estimate (MARKER_GAP and following).

    An outside marker lies in the gutter left of the item, an inside one
    at its left edge; both one line tall, near the item's top.
    """
    marker = n.get("lm")
    if not isinstance(marker, dict) or n.get("hid"):
        return None
    text = marker_text(marker)
    rect = n.get("r")
    if text is None or not isinstance(rect, list) or len(rect) != 4:
        return None
    try:
        size = float(marker.get("fs") or 16)
        left, top = float(rect[0]), float(rect[1])
    except (TypeError, ValueError):
        return None
    x1 = left if marker.get("ins") else left - (MARKER_GAP + MARKER_WIDTH) * size
    box = [x1, top + MARKER_TOP * size, MARKER_WIDTH * size, MARKER_HEIGHT * size]
    return Item(cls=VIEW, text=text, bounds=vp.place(box))


def _expose(n: dict, vp: Viewport) -> list[Item]:
    """The items snapshot entry n contributes: itself, or the items of its children when it does not appear."""
    if "t" not in n:
        if n.get("s"):
            return []
        raw = re.sub(r"[ \t\n\r\f]+", " ", str(n.get("x", "")))
        text = raw.strip(" ")
        if not text:
            return []
        rect = n.get("r")
        return [Item(cls=TEXT_VIEW, text=text, bounds=vp.place(rect), raw=raw)]
    if n.get("z") and not vp.clipped:
        vp = replace(vp, clipped=True)
    elif vp.clipped and n.get("pos") == "fixed":
        vp = replace(vp, clipped=False)  # a fixed box escapes its ancestors' overflow
    role = role_of(n)
    box = _redundant_label_box(n, role)
    if box is not None:
        return _expose(box, vp)
    leaf = _is_leaf(n, role)
    kids: list[Item] = []
    if not (leaf and _included(n, role)):
        marker = _marker_item(n, vp)
        if marker is not None:
            kids.append(marker)
        space = False  # a rendered whitespace node waits for the next text
        for c in n.get("c", []):
            if isinstance(c, dict) and "t" not in c and c.get("s"):
                if kids and kids[-1].raw is not None:
                    kids[-1].raw += " "
                else:
                    space = True
                continue
            if isinstance(c, dict) and ("t" in c or not n.get("hid")):
                got = _expose(c, vp)
                if got and space and got[0].raw is not None:
                    got[0].raw = " " + got[0].raw
                space = space and not got
                kids.extend(got)
    if not _included(n, role):
        return kids
    return [_item(n, role, kids, vp)]


def _is_leaf(n: dict, role: str) -> bool:
    """Whether element n keeps no child: a role of LEAF_ROLES without a focusable descendant.

    A button holding another button (a list row of role button with its
    delete button) keeps its children, as Chromium never hides a focusable
    node inside a leaf; an option does not count.
    """
    return role in LEAF_ROLES and not _has_focusable_descendant(n)


def _has_focusable_descendant(n: dict) -> bool:
    """Whether an element under n, at any depth, is focusable and shown (not an option)."""
    for c in n.get("c", []):
        if not isinstance(c, dict) or "t" not in c:
            continue
        if c.get("fo") and not c.get("hid") and role_of(c) != "option":
            return True
        if _has_focusable_descendant(c):
            return True
    return False


def _redundant_label_box(n: dict, role: str) -> dict | None:
    """The checkbox or radio of a redundant <label>, else None.

    A label holding one checkbox or radio (not named by aria-label nor
    aria-labelledby) and otherwise only text lends that text to the box
    as its name: neither the label nor its text appears, the box takes
    their place. A label that wraps its text in an element is not
    redundant and stays, its text as a TextView.
    """
    if role != "label":
        return None
    elements = [c for c in n.get("c", []) if "t" in c]
    if len(elements) != 1:
        return None
    box = elements[0]
    a = _attrs(box)
    if box.get("t") != "input" or (a.get("type") or "").lower() not in ("checkbox", "radio") or box.get("hid"):
        return None
    if a.get("aria-label") or a.get("aria-labelledby"):
        return None
    return box


def _item(n: dict, role: str, kids: list[Item], vp: Viewport) -> Item:
    """The item of element n, of role role; kids are its exposed children (empty for a leaf role)."""
    a = _attrs(n)
    tag = n.get("t", "")
    leaf = _is_leaf(n, role)
    checked = bool(n.get("chk")) or (a.get("aria-checked") or "").lower() == "true"
    item = Item(
        cls=CLASS_OF.get(role, VIEW),
        rid=a.get("id", ""),
        bounds=vp.place(n.get("r")),
        clickable=role in CLICKABLE_ROLES,
        focusable=bool(n.get("fo") or n.get("ce")),
        focused=bool(n.get("fd")),
        enabled=not n.get("dis") and (a.get("aria-disabled") or "").lower() != "true",
        scrollable=bool(n.get("sc")),
        checkable=role in CHECKABLE_ROLES,
        checked=role in CHECKABLE_ROLES and checked,
        selected=(a.get("aria-selected") or "").lower() == "true",
        password=tag == "input" and (a.get("type") or "").lower() == "password",
    )
    attribute_name = _collapse(n.get("lb") or a.get("aria-label") or "")
    title = _collapse(a.get("title") or "")
    if _editable(n, role):
        value = str(n.get("val", "")) if tag in ("input", "textarea") else _collapse(_content_text(n))
        item.text = BULLET * len(value) if item.password else value
        item.cls = CLASS_OF["textbox"]
        item.clickable = True
    elif role == "combobox":
        own = str(n.get("val", "")) if tag in ("select", "input") else _content_text(n)
        item.text = _collapse(own)
    elif role == "img":
        item.desc = attribute_name or _collapse(a.get("alt") or "") or title
    elif role == "popupbutton":
        item.text = _name_from_content(n) or attribute_name or title
    elif leaf:
        if tag == "input" and (a.get("type") or "").lower() in ("checkbox", "radio"):
            item.desc = attribute_name
        elif attribute_name:
            item.desc = attribute_name
        else:
            item.text = _collapse(str(n.get("val", ""))) if tag == "input" else _name_from_content(n)
            if not item.text:
                item.desc = title
    elif role == "link" or role in LEAF_ROLES:
        item.desc = attribute_name or _name_from_content(n) or title
        item.children = kids
    elif kids and all(k.raw is not None for k in kids):
        item.text = _collapse("".join(k.raw or "" for k in kids))
        if role == "generic":
            item.cls = TEXT_VIEW
    else:
        item.children = kids
        if not kids:
            item.desc = attribute_name
            if role == "generic" and a.get("id"):
                item.cls = TEXT_VIEW
    return item


def _editable(n: dict, role: str) -> bool:
    """Whether element n is a text field: a field role, a contenteditable root, or a text <input> of role combobox.

    A text input that a role or a datalist turns into a combobox still
    takes typed text: it reads as an EditText, its value masked like any
    field's in a failure's evidence (redact.mask_fields).
    """
    if role in FIELD_ROLES or (n.get("ce") and role == "generic"):
        return True
    kind = (_attrs(n).get("type") or "text").lower()
    return role == "combobox" and n.get("t") == "input" and INPUT_ROLES.get(kind, "textbox") in FIELD_ROLES


def _find_modal(n: dict) -> dict | None:
    """The snapshot entry marked as the aria-modal dialog holding the focus, or None."""
    if not isinstance(n, dict) or "t" not in n:
        return None
    if n.get("mo"):
        return n
    for c in n.get("c", []):
        found = _find_modal(c)
        if found is not None:
            return found
    return None


def build_root(snapshot: dict, vp: Viewport) -> Item:
    """The root item of a snapshot: an android.webkit.WebView over the viewport, <body> (or the modal) under it."""
    body = snapshot.get("b")
    root = Item(
        cls=WEBVIEW_CLASS,
        bounds=(vp.left, vp.top, vp.right, vp.bottom),
        focusable=True,
        focused=bool(snapshot.get("af")),
        scrollable=bool(snapshot.get("rs")),
    )
    if isinstance(body, dict):
        modal = _find_modal(body)
        root.children = _expose(modal if modal is not None else body, vp)
    return root


def _has_label(item: Item) -> bool:
    """Whether item or a descendant carries a text or a content-desc."""
    return bool(item.text or item.desc) or any(_has_label(c) for c in item.children)


def _flag(value: bool) -> str:
    return "true" if value else "false"


# Characters XML 1.0 cannot carry (C0 controls but tab and line ends, lone surrogates, U+FFFE, U+FFFF)
_NOT_XML = re.compile(r"[^\t\n\r\x20-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]")


def _xml_text(value: str) -> str:
    """value without the characters XML cannot carry, which uiautomator leaves out too."""
    return _NOT_XML.sub("", value)


def to_element(item: Item, index: int = 0) -> ET.Element:
    """item as a uiautomator ``<node>``: same attributes, same order; NAF on a clickable node with no label."""
    attrs: dict[str, str] = {}
    if item.clickable and item.enabled and not _has_label(item) and item.cls not in NAF_EXCLUDED:
        attrs["NAF"] = "true"
    x1, y1, x2, y2 = item.bounds
    attrs.update(
        {
            "index": str(index),
            "text": _xml_text(item.text),
            "resource-id": _xml_text(item.rid),
            "class": item.cls,
            "package": PACKAGE,
            "content-desc": _xml_text(item.desc),
            "checkable": _flag(item.checkable),
            "checked": _flag(item.checked),
            "clickable": _flag(item.clickable),
            "enabled": _flag(item.enabled),
            "focusable": _flag(item.focusable),
            "focused": _flag(item.focused),
            "scrollable": _flag(item.scrollable),
            "long-clickable": "false",
            "password": _flag(item.password),
            "selected": _flag(item.selected),
            "bounds": f"[{x1},{y1}][{x2},{y2}]",
        }
    )
    element = ET.Element("node", attrs)
    for i, child in enumerate(item.children):
        element.append(to_element(child, i))
    return element


def _xml_root(xml_text: str) -> ET.Element:
    """The <hierarchy> of a dump's text, whatever adb printed before it."""
    start = xml_text.find("<hierarchy")
    if start < 0:
        raise ValueError(tr("pas de <hierarchy> dans le dump", "no <hierarchy> in the dump"))
    return ET.fromstring(xml_text[start : xml_text.rfind(">") + 1])


def _webview_element(root: ET.Element) -> ET.Element | None:
    """The app's outer WebView element in a dump: the first android.webkit.WebView of PACKAGE."""
    for element in root.iter("node"):
        if element.get("class") == WEBVIEW_CLASS and element.get("package") == PACKAGE:
            return element
    return None


def webview_node(nodes: list[Node]) -> Node | None:
    """The app's outer WebView among a dump's nodes, or None (another window in front, no page)."""
    for n in nodes:
        if n.class_name == WEBVIEW_CLASS and n.package == PACKAGE:
            return n
    return None


def viewport_of(bounds: tuple[int, int, int, int], snapshot: dict) -> Viewport | None:
    """The viewport, from the WebView's bounds and the snapshot; None when their sizes disagree.

    The viewport's width and height times devicePixelRatio must match the
    WebView's within ORIGIN_TOLERANCE pixels: a keyboard that resized the
    page, or a rotation, leaves a stale origin, read again from uiautomator.
    """
    try:
        dpr = float(snapshot["dpr"])
        width, height = float(snapshot["w"]) * dpr, float(snapshot["h"]) * dpr
    except (KeyError, TypeError, ValueError):
        return None
    x1, y1, x2, y2 = bounds
    if dpr <= 0 or abs((x2 - x1) - width) > ORIGIN_TOLERANCE or abs((y2 - y1) - height) > ORIGIN_TOLERANCE:
        return None
    return Viewport(x1, y1, x2, y2, dpr)


def trustworthy(snapshot: object) -> bool:
    """Whether a snapshot may stand for the screen: the page visible, its window focused, a body read.

    A screen that moves (mv: a scroll or a transition under way) or a tree
    cut at its depth limit (tr) is not: uiautomator, which waits for an idle
    screen, reads it instead.
    """
    return (
        isinstance(snapshot, dict)
        and snapshot.get("v") == "visible"
        and snapshot.get("f") is True
        and isinstance(snapshot.get("b"), dict)
        and not snapshot.get("mv")
        and not snapshot.get("tr")
    )


def from_dom(xml: str) -> bool:
    """Whether a dump's XML was built from the DOM (dom_dump marks its <hierarchy> with DOM_SOURCE)."""
    start = xml.find("<hierarchy")
    return start >= 0 and DOM_SOURCE in xml[start : xml.find(">", start)]


def dom_dump(snapshot: dict, template_xml: str) -> tuple[str, list[Node]] | None:
    """(xml, nodes) of the screen a snapshot describes, inside the native tree of template_xml.

    template_xml is a uiautomator dump holding the app's WebView: its
    children are replaced by the snapshot's tree and its bounds give the
    origin. None when the template has no WebView or its size does not fit
    the snapshot's viewport (viewport_of).
    """
    root = _xml_root(template_xml)
    outer = _webview_element(root)
    if outer is None:
        return None
    try:
        bounds = parse_bounds(outer.get("bounds", ""))
    except ValueError:
        return None
    vp = viewport_of(bounds, snapshot)
    if vp is None:
        return None
    for child in list(outer):
        outer.remove(child)
    outer.append(to_element(build_root(snapshot, vp)))
    root.set("source", "dom")
    xml = XML_HEADER + ET.tostring(root, encoding="unicode")
    return xml, parse_dump(xml)


# ── Comparison ───────────────────────────────────────────────────────────


def _short_class(n: Node) -> str:
    return n.class_name.rsplit(".", 1)[-1]


def _key(n: Node) -> tuple[str, str, str, str]:
    return (_short_class(n), n.text, n.content_desc, n.resource_id)


def _shown(n: Node) -> str:
    x1, y1, x2, y2 = n.bounds
    return f"{n.short()} [{x1},{y1}][{x2},{y2}]"


def _pair_lines(ui: Node, dom: Node, tolerance: int) -> list[str]:
    """What differs between two nodes taken as the same one: the fields helpers match on, then the bounds."""
    fields = (
        ("class", ui.class_name, dom.class_name),
        ("text", ui.text, dom.text),
        ("desc", ui.content_desc, dom.content_desc),
        ("id", ui.resource_id, dom.resource_id),
        ("clickable", ui.clickable, dom.clickable),
        ("scrollable", ui.scrollable, dom.scrollable),
    )
    found = [f"{name} {a!r} ≠ {b!r}" for name, a, b in fields if a != b]
    if any(abs(a - b) > tolerance for a, b in zip(ui.bounds, dom.bounds, strict=True)):
        found.append(tr(f"bornes {ui.bounds} ≠ {dom.bounds}", f"bounds {ui.bounds} ≠ {dom.bounds}"))
    if not found:
        return []
    return [tr(f"≠ {_shown(ui)} : ", f"≠ {_shown(ui)}: ") + ", ".join(found)]


def diff_dumps(ui_nodes: list[Node], dom_nodes: list[Node], tolerance: int = BOUNDS_TOLERANCE) -> list[str]:
    """The differences that matter to the helpers between a uiautomator dump and a DOM dump of one screen.

    Nodes are aligned in document order on (class, text, content-desc,
    resource-id). Aligned nodes are compared on clickable, scrollable and
    their bounds (off by more than tolerance pixels on a side); a run of
    unaligned nodes on both sides is compared pairwise in order, the
    surplus reported as present in one dump only. One line per difference,
    in document order; empty when the dumps agree.
    """
    lines: list[str] = []
    matcher = difflib.SequenceMatcher(None, [_key(n) for n in ui_nodes], [_key(n) for n in dom_nodes], autojunk=False)
    for op, i1, i2, j1, j2 in matcher.get_opcodes():
        ui, dom = ui_nodes[i1:i2], dom_nodes[j1:j2]
        for a, b in zip(ui, dom, strict=False):
            lines.extend(_pair_lines(a, b, tolerance))
        if op == "equal":
            continue
        for a in ui[len(dom) :]:
            lines.append(tr(f"uiautomator seulement : {_shown(a)}", f"uiautomator only: {_shown(a)}"))
        for b in dom[len(ui) :]:
            lines.append(tr(f"DOM seulement : {_shown(b)}", f"DOM only: {_shown(b)}"))
    return lines


# ── The live connection ──────────────────────────────────────────────────


class DomReader:
    """One open DevTools websocket to the app's page, through one ``adb forward``, for a Device.

    connect() finds the page as webview._read_page does (pidof, the
    abstract socket in /proc/net/unix, ``adb forward tcp:0``, /json) but
    keeps the forward and the websocket for the following reads. Any
    failure, of the connection or of an evaluate, closes both, and no
    connection is tried again before RETRY_CONNECT seconds: a release
    build costs two adb calls per period, not per read, and a page that
    stops answering (a JavaScript confirm() blocks it) costs one
    SNAPSHOT_TIMEOUT, not one per read. A restarted app (new pid, new
    socket) breaks the websocket: the next connection finds the new one.
    close() removes the forward, and runs at interpreter exit while one
    is open.

    note_uiautomator() keeps the latest uiautomator dump that shows the
    app's WebView: the native tree and the origin of the next DOM dumps.
    That template serves TEMPLATE_MAX_AGE seconds at most, so a native
    view that appeared or left beside the WebView, or a WebView moved
    without changing size, is seen again from a fresh uiautomator dump.
    served counts the reads the DOM answered; the first is announced in
    verbose mode. So is, once, an app that runs yet opens no DevTools
    socket (a release build): every read then goes through uiautomator,
    with no failure to count (see Device.read_screen).
    """

    def __init__(self, device):
        self.device = device
        self.port: int | None = None
        self.ws: WebSocket | None = None
        self.next_id = 0
        self.retry_at = 0.0
        self.template: str | None = None
        self.webview: tuple[int, int, int, int] | None = None
        self.template_at = 0.0
        self.served = 0
        self.said_no_devtools = False

    @property
    def connected(self) -> bool:
        return self.ws is not None

    def may_answer(self) -> bool:
        """Whether a read may reach the page now: connected, or no failed connection held back (RETRY_CONNECT)."""
        return self.connected or time.monotonic() >= self.retry_at

    def note_uiautomator(self, xml: str, nodes: list[Node]) -> None:
        """Keeps xml as the template when it shows the app's WebView; a dump without one changes nothing."""
        outer = webview_node(nodes)
        if outer is not None and outer.visible:
            self.template, self.webview = xml, outer.bounds
            self.template_at = time.monotonic()

    def read(self):
        """(xml, nodes) of the screen from the DOM; NEED_ORIGIN when a uiautomator dump must come first; None otherwise.

        None while the page is hidden or its window has lost the focus,
        while another window has the focus (a native dialog of the app
        included, see Device.app_window_focused), and on any failure: the
        caller reads the screen with uiautomator then. The window is asked
        after a trustworthy snapshot only, so a build without DevTools costs
        no adb command more.
        """
        snapshot = self.snapshot()
        if not trustworthy(snapshot):
            return None
        if not self.device.app_window_focused():
            return None
        stale = time.monotonic() - self.template_at > TEMPLATE_MAX_AGE
        if self.template is None or self.webview is None or stale or viewport_of(self.webview, snapshot) is None:
            return NEED_ORIGIN
        built = dom_dump(snapshot, self.template)
        if built is not None:
            self.served += 1
            if self.served == 1 and self.device.verbose:
                print(tr("    ⚡ écran lu par le DOM (DevTools)", "    ⚡ screen read from the DOM (DevTools)"))
        return built

    def snapshot(self) -> dict | None:
        """The page's snapshot (SNAPSHOT_EXPRESSION), decoded; None when it cannot be read."""
        reply = self.evaluate(SNAPSHOT_EXPRESSION, SNAPSHOT_TIMEOUT, command_line=True)
        value = evaluate_result(reply) if reply is not None else None
        if not isinstance(value, str):
            return None
        try:
            data = json.loads(value)
        except ValueError:
            return None
        return data if isinstance(data, dict) else None

    def evaluate(self, expression: str, timeout: float = EVAL_TIMEOUT, command_line: bool = False) -> dict | None:
        """The raw reply to one Runtime.evaluate of expression (returnByValue, awaitPromise); None on any failure.

        command_line adds DevTools' command line API (includeCommandLineAPI:
        getEventListeners) to the expression's scope. Connects first when
        needed. Messages other than the reply to this request's id are
        skipped; a failure closes the connection and holds the next one back
        RETRY_CONNECT seconds.
        """
        if self.ws is None and not self.connect():
            return None
        ws = self.ws
        self.next_id += 1
        request = {
            "id": self.next_id,
            "method": "Runtime.evaluate",
            "params": {"expression": expression, "returnByValue": True, "awaitPromise": True},
        }
        if command_line:
            request["params"]["includeCommandLineAPI"] = True
        try:
            ws.sock.settimeout(timeout)
            ws.send_text(json.dumps(request))
            for _ in range(100):
                reply = json.loads(ws.recv_text())
                if isinstance(reply, dict) and reply.get("id") == self.next_id:
                    return reply
        except (OSError, ValueError, UnicodeDecodeError):
            pass
        self.close()
        self.retry_at = time.monotonic() + RETRY_CONNECT
        return None

    def connect(self) -> bool:
        """Opens the forward and the websocket to the app's page; False (both closed) when any step fails."""
        if time.monotonic() < self.retry_at:
            return False
        try:
            self._open()
        except (AdbError, OSError, ValueError, UnicodeDecodeError):
            self.close()
            self.retry_at = time.monotonic() + RETRY_CONNECT
            return False
        return True

    def _open(self) -> None:
        """pidof, the DevTools socket, the forward, /json, the websocket; raises ValueError for a missing step."""
        d = self.device
        pids = parse_pids(d.shell("pidof", PACKAGE, check=False))
        name = devtools_socket(d.shell("cat", "/proc/net/unix", check=False), pids) if pids else None
        if name is None:
            if pids and d.verbose and not self.said_no_devtools:
                self.said_no_devtools = True
                print(
                    tr(
                        "    ℹ l'app n'ouvre pas DevTools (APK de release ?) : "
                        "lecture DOM indisponible, uiautomator seul",
                        "    ℹ the app opens no DevTools (release APK?): DOM read unavailable, uiautomator only",
                    )
                )
            raise ValueError("no DevTools socket")
        self.port = parse_forward_port(d.adb("forward", "tcp:0", f"localabstract:{name}").decode("ascii", "replace"))
        if self.port is None:
            raise ValueError("no forward")
        atexit.register(self.close)
        targets = _get_json(self.port, "/json", EVAL_TIMEOUT)
        path = choose_target(targets if isinstance(targets, list) else [])
        if path is None:
            raise ValueError("no page target")
        self.ws = WebSocket("127.0.0.1", self.port, path, timeout=EVAL_TIMEOUT)

    def close(self) -> None:
        """Closes the websocket and removes the forward; safe to call twice."""
        ws, self.ws = self.ws, None
        if ws is not None:
            try:
                ws.close()
            except OSError:
                pass
        port, self.port = self.port, None
        if port is not None:
            atexit.unregister(self.close)
            try:
                self.device.adb("forward", "--remove", f"tcp:{port}", check=False)
            except AdbError:
                pass


def compare(device) -> tuple[str, str | None, list[str]]:
    """(uiautomator xml, DOM xml or None, lines) for the current screen, read once each way; read-only.

    lines are diff_dumps' differences, or the one reason the DOM could not
    be read. The uiautomator dump comes first, so it gives the origin; it
    makes no round trip by the home screen (recover_unreadable off), so an
    unreadable window raises AdbError and nothing is touched.
    """
    reader = device.dom_reader()
    recover, device.recover_unreadable = device.recover_unreadable, False
    try:
        ui_nodes = device.uiautomator_dump()
    finally:
        device.recover_unreadable = recover
    ui_xml = device.last_xml
    snapshot = reader.snapshot()
    built = None
    if snapshot is None:
        reason = tr("DOM illisible : pas de DevTools (APK de débogage ?)", "DOM unreadable: no DevTools (debug APK?)")
    elif not trustworthy(snapshot):
        state = (
            f"visibilityState={snapshot.get('v')!r}, hasFocus={snapshot.get('f')!r}, "
            f"mv={snapshot.get('mv', 0)}, tr={snapshot.get('tr', 0)}"
        )
        reason = tr(
            f"page cachée, sans le focus, en mouvement ou tronquée : {state}",
            f"page hidden, not focused, moving or cut: {state}",
        )
    elif reader.template is None:
        reason = tr("aucune WebView de l'app dans le dump uiautomator", "no app WebView in the uiautomator dump")
    else:
        try:
            built = dom_dump(snapshot, reader.template)
            reason = tr("taille de la WebView ≠ viewport du DOM", "WebView size ≠ DOM viewport")
        except (ValueError, ET.ParseError) as exc:  # ParseError is a SyntaxError, not a ValueError
            reason = tr(f"dump DOM illisible : {exc}", f"DOM dump unreadable: {exc}")
    if built is None:
        return ui_xml, None, [reason]
    dom_xml, dom_nodes = built
    return ui_xml, dom_xml, diff_dumps(ui_nodes, dom_nodes)
