"""Offline tests of the swipes that bring a node within reach (app.Approach): no phone, no adb.

ListPhone plays a note list longer than the screen: each swipe moves the
page by the distance swiped, without fling, within the page's limits, and
each read lists every row, the ones scrolled out of sight included, as the
WebView does: wholly below the viewport ``[0,0][0,0]``, wholly above it
collapsed onto its top edge. The titles are invented.
"""

from __future__ import annotations

import os
import sys
import unittest
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import RecordingDevice, dump, node  # noqa: E402

from uia import app, nfc  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

WIDTH, HEIGHT = 1440, 2712
TOP = 98  # the viewport's top edge, under the title bar
NAV_TOP = 2390  # the bottom navigation's top
ROW, FIRST = 305, 200  # a row's height, the first row's top in the page
ROWS = 33
PAGE = FIRST + ROWS * ROW + 100  # the page's height below TOP
VIEW = NAV_TOP - TOP  # what the page shows above the navigation
LIMIT = PAGE - VIEW  # the deepest scroll

# The swipes run in the page, from TOP to NAV_TOP: 75 % to 25 % of it (long), 60 % to 40 % (short)
LONG_UP = ("shell", "input", "swipe", "720", "1817", "720", "671", "400")
SHORT_UP = ("shell", "input", "swipe", "720", "1473", "720", "1014", "400")
LONG_DOWN = ("shell", "input", "swipe", "720", "671", "720", "1817", "400")
LONG = 1817 - 671  # the distance of a long swipe


def title(k: int) -> str:
    return f"essai {k:02d}"


def desc(k: int) -> str:
    return app.OPEN_NOTE_DESC.format(title=title(k))


class ListPhone(RecordingDevice):
    """A phone showing a list of ROWS notes, scrolled by offset pixels; swipes move it, up to limit."""

    def __init__(self, offset: int = 0, limit: int = LIMIT):
        super().__init__()
        self.offset = offset
        self.limit = limit

    def screen_size(self):
        return WIDTH, HEIGHT

    def adb(self, *args, timeout=30, check=True):
        if args[1:3] == ("input", "swipe"):
            y1, y2 = int(args[4]), int(args[6])
            self.offset = max(0, min(self.limit, self.offset + y1 - y2))
        return super().adb(*args, timeout=timeout, check=check)

    def row_bounds(self, k: int) -> str:
        top = TOP + FIRST + (k - 1) * ROW - self.offset
        bottom = top + ROW - 20
        if top >= HEIGHT:
            return "[0,0][0,0]"
        if bottom <= TOP:
            return f"[56,{TOP}][1386,{TOP}]"
        return f"[56,{max(top, TOP)}][1386,{min(bottom, HEIGHT)}]"

    def dump(self, retries=3):
        rows = [node(desc=desc(k), cls="android.widget.Button", bounds=self.row_bounds(k)) for k in range(1, ROWS + 1)]
        return parse_dump(
            dump(
                node(rid=app.CONTENT_ID, bounds=f"[0,{TOP}][1440,{NAV_TOP + 4}]", extra='scrollable="true"'),
                *rows,
                node(rid=app.NAV_ID, cls="android.widget.NavigationView", bounds=f"[0,{NAV_TOP}][1440,{HEIGHT}]"),
            )
        )

    def swipes(self):
        return [c for c in self.calls if c[1:3] == ("input", "swipe")]

    def taps(self):
        return [c for c in self.calls if c[1:3] == ("input", "tap")]


class FarRowTest(unittest.TestCase):
    def test_last_row_of_a_long_list_is_reached_and_tapped(self):
        d = ListPhone()
        tapped = app.tap_in_view(d, desc=desc(ROWS))
        self.assertEqual(tapped.content_desc, desc(ROWS))
        # Half a screen per swipe while the row lies below it: far more than max_swipes short swipes would cover
        self.assertEqual(d.swipes(), [LONG_UP] * 7)
        self.assertEqual(d.offset, 7 * LONG)
        self.assertEqual(len(d.taps()), 1)
        self.assertLess(int(d.taps()[0][4]), NAV_TOP)

    def test_far_reach_ignores_a_small_max_swipes(self):
        d = ListPhone()
        app.tap_in_view(d, max_swipes=2, desc=desc(ROWS))
        self.assertEqual(len(d.swipes()), 7)

    def test_swipes_turn_short_once_the_row_shows_under_the_navigation(self):
        # One long swipe brings row 33 on screen, its centre under the navigation: the next swipe is short
        d = ListPhone(offset=6354)
        app.tap_in_view(d, desc=desc(ROWS))
        self.assertEqual(d.swipes(), [LONG_UP, SHORT_UP])
        self.assertEqual(len(d.taps()), 1)

    def test_end_of_the_scroll_stops_the_search(self):
        # The page stops before row 33 shows: two swipes that change nothing end the search
        d = ListPhone(limit=3000)
        with self.assertRaises(UiError) as caught:
            app.tap_in_view(d, desc=desc(ROWS))
        self.assertIn("pas atteignable sans défiler davantage", str(caught.exception))
        self.assertEqual(len(d.swipes()), 3 + app.STILL_SWIPES)
        self.assertEqual(d.taps(), [])

    def test_absent_node_keeps_max_swipes(self):
        # Nothing in the dump names it: short swipes, max_swipes of them, even while the page still moves
        d = ListPhone()
        with self.assertRaises(UiError):
            app.tap_in_view(d, desc="Ouvrir la note : inventée")
        self.assertEqual(d.swipes(), [SHORT_UP] * 8)
        self.assertLess(d.offset, LIMIT)

    def test_row_scrolled_away_above_is_brought_down(self):
        d = ListPhone(offset=LIMIT)
        self.assertEqual(d.row_bounds(1), f"[56,{TOP}][1386,{TOP}]")
        tapped = app.tap_in_view(d, desc=desc(1))
        self.assertEqual(tapped.content_desc, desc(1))
        self.assertEqual(d.swipes(), [LONG_DOWN] * 7)
        self.assertEqual(d.offset, LIMIT - 7 * LONG)

    def test_hard_cap_bounds_a_screen_that_keeps_changing(self):
        # A screen that changes at every read (a clock, an animation) never stalls: FAR_SWIPES ends the search
        class Ticking(ListPhone):
            def dump(self, retries=3):
                self.ticks = getattr(self, "ticks", 0) + 1
                return super().dump() + parse_dump(dump(node(text=f"tick {self.ticks}", bounds="[0,0][10,10]")))

        d = Ticking(limit=3000)
        with self.assertRaises(UiError):
            app.tap_in_view(d, desc=desc(ROWS))
        self.assertEqual(len(d.swipes()), app.FAR_SWIPES)

    def test_target_listed_once_the_page_has_loaded_gets_the_far_reach(self):
        # Reads that show the same screen while the row is not yet listed do not count against it
        class Loading(ListPhone):
            def __init__(self):
                super().__init__(limit=0)
                self.reads = 0

            def dump(self, retries=3):
                self.reads += 1
                if self.reads >= 4:
                    self.limit = LIMIT
                nodes = super().dump()
                return nodes if self.reads >= 4 else [n for n in nodes if n.content_desc != desc(ROWS)]

        d = Loading()
        self.assertEqual(app.tap_in_view(d, desc=desc(ROWS)).content_desc, desc(ROWS))
        self.assertEqual(len(d.taps()), 1)


class TopEdgeTest(unittest.TestCase):
    """A row brought down from above shows first as a sliver under the page's top edge."""

    def test_sliver_under_the_top_edge_is_brought_down_before_the_tap(self):
        k = 5
        offset = FIRST + k * ROW - 20 - 2  # row 5 shows 2 px under TOP
        d = ListPhone(offset=offset)
        self.assertEqual(d.row_bounds(k), f"[56,{TOP}][1386,{TOP + 2}]")
        app.tap_in_view(d, desc=desc(k))
        self.assertEqual(len(d.swipes()), 1)
        self.assertGreater(int(d.taps()[0][4]), TOP + 10)

    def test_every_tap_from_above_clears_the_top_edge(self):
        for k in (1, 5, 8, 12, 16):
            for offset in range(0, LIMIT + 1, 37):
                d = ListPhone(offset=offset)
                app.tap_in_view(d, desc=desc(k))
                y = int(d.taps()[0][4])
                self.assertTrue(TOP + 10 < y < NAV_TOP - 10, (k, offset, y))

    def test_title_bar_node_above_the_page_is_tapped_as_is(self):
        class TitleBar(ListPhone):
            def dump(self, retries=3):
                bar = parse_dump(dump(node(text="Retour", cls="android.widget.Button", bounds=f"[0,10][200,{TOP}]")))
                return bar + super().dump()

        d = TitleBar()
        app.tap_in_view(d, text="Retour")
        self.assertEqual(d.swipes(), [])
        self.assertEqual(len(d.taps()), 1)


class TallBarTest(unittest.TestCase):
    def test_swipes_start_above_a_tall_bottom_bar(self):
        # A fixed bar over the lowest third of the screen: a swipe that starts on it moves nothing
        bar = 1800

        class TallBar(ListPhone):
            def adb(self, *args, timeout=30, check=True):
                if args[1:3] == ("input", "swipe") and int(args[4]) >= bar:
                    self.calls.append(args)
                    return b""
                return super().adb(*args, timeout=timeout, check=check)

            def dump(self, retries=3):
                nodes = super().dump()
                return [replace(n, bounds=(0, bar, WIDTH, HEIGHT)) if n.resource_id == app.NAV_ID else n for n in nodes]

        d = TallBar()
        app.tap_in_view(d, desc=desc(20))
        self.assertTrue(all(int(s[4]) < bar and int(s[6]) < bar for s in d.swipes()), d.swipes())
        self.assertLess(int(d.taps()[0][4]), bar - 10)


class ApproachTest(unittest.TestCase):
    def test_scrolled_above_reads_a_node_collapsed_onto_the_top_edge(self):
        d = ListPhone(offset=LIMIT)
        rows = {n.content_desc: n for n in d.dump()}
        self.assertTrue(app.scrolled_above(rows[desc(1)], HEIGHT))
        self.assertFalse(app.scrolled_above(rows[desc(ROWS)], HEIGHT))
        d = ListPhone()
        rows = {n.content_desc: n for n in d.dump()}
        self.assertFalse(app.scrolled_above(rows[desc(ROWS)], HEIGHT))  # [0,0][0,0]: below
        # A zero-height node on the screen's bottom edge is not above
        bottom_edge = parse_dump(dump(node(bounds=f"[0,{HEIGHT - 3}][1440,{HEIGHT - 3}]")))[0]
        self.assertFalse(app.scrolled_above(bottom_edge, HEIGHT))

    def test_a_reversal_turns_the_swipes_short(self):
        # A fling carried the row past the band: from then on, swipes are short both ways
        approach = app.Approach(8)
        below = parse_dump(dump(node(bounds="[0,0][0,0]")))[0]
        above = parse_dump(dump(node(bounds=f"[56,{TOP}][1386,{TOP}]")))[0]
        self.assertEqual(approach.span(0, 1000, below, False), (750, 250))
        self.assertEqual(approach.span(0, 1000, above, True), (400, 600))
        self.assertEqual(approach.span(0, 1000, below, False), (600, 400))


class BringIntoViewTest(unittest.TestCase):
    def test_scroll_into_view_reaches_the_last_row(self):
        d = ListPhone()
        found = nfc.scroll_into_view(d, title(ROWS), desc=desc(ROWS))
        self.assertEqual(found.content_desc, desc(ROWS))
        self.assertEqual(d.taps(), [])
        # The band runs from the page's top (98) to the navigation's top (2390)
        self.assertEqual(d.swipes()[0], ("shell", "input", "swipe", "720", "1817", "720", "671", "400"))

    def test_scroll_into_view_stops_at_the_end_of_the_scroll(self):
        d = ListPhone(limit=3000)
        with self.assertRaises(UiError) as caught:
            nfc.scroll_into_view(d, title(ROWS), desc=desc(ROWS))
        self.assertIn(f"pas atteignable : {title(ROWS)}", str(caught.exception))
        self.assertLess(len(d.swipes()), app.FAR_SWIPES)

    def test_scroll_into_view_keeps_max_swipes_for_an_absent_node(self):
        d = ListPhone()
        with self.assertRaises(UiError):
            nfc.scroll_into_view(d, "inventée", max_swipes=2, desc="Ouvrir la note : inventée")
        self.assertEqual(len(d.swipes()), 2)

    def test_scroll_into_view_brings_a_row_above_down(self):
        d = ListPhone(offset=LIMIT)
        self.assertEqual(nfc.scroll_into_view(d, title(1), desc=desc(1)).content_desc, desc(1))
        self.assertEqual(d.swipes()[0], ("shell", "input", "swipe", "720", "671", "720", "1817", "400"))


if __name__ == "__main__":
    unittest.main()
