package ca.erplibre.home.media;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * NaturalOrder sorts the shared fixture exactly as naturalOrder.ts does:
 * the native queue plays the order the album shows. Each list of the
 * fixture is already sorted; its reverse and a rotation must sort back to it.
 */
public class NaturalOrderTest {

    /** The fixture the TS tests read, from the module directory. */
    private static final String FIXTURE = "../../src/__tests__/fixtures/mediaNaturalOrder.json";

    private static List<String> fixture(String key) throws IOException, JSONException {
        String json = new String(Files.readAllBytes(Paths.get(FIXTURE)), StandardCharsets.UTF_8);
        JSONArray array = new JSONObject(json).getJSONArray(key);
        List<String> out = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) out.add(array.getString(i));
        return out;
    }

    /** list reversed and list rotated by 7 both sort back to list. */
    private static void assertSortsBack(List<String> list, Comparator<String> order) {
        List<String> reversed = new ArrayList<>(list);
        Collections.reverse(reversed);
        reversed.sort(order);
        assertEquals(list, reversed);
        List<String> rotated = new ArrayList<>(list.subList(7, list.size()));
        rotated.addAll(list.subList(0, 7));
        rotated.sort(order);
        assertEquals(list, rotated);
    }

    @Test
    public void files_match_the_shared_fixture() throws IOException, JSONException {
        assertSortsBack(fixture("files"), NaturalOrder::compareFiles);
    }

    @Test
    public void texts_match_the_shared_fixture() throws IOException, JSONException {
        assertSortsBack(fixture("texts"), NaturalOrder::compareText);
    }

    @Test
    public void two_before_ten() {
        assertTrue(NaturalOrder.compareFiles("2 - Deux.mp3", "10 - Dix.mp3") < 0);
        assertTrue(NaturalOrder.compareFiles("01 x.mp3", "1 x.mp3") < 0);
        assertEquals(0, NaturalOrder.compareText("a", "a"));
    }

    @Test
    public void long_digit_runs_do_not_overflow() {
        assertTrue(NaturalOrder.compareFiles("99999999999999999999.mp3", "00000000000000000000123.mp3") > 0);
    }

    @Test
    public void accents_fold_like_the_ts_side() {
        assertTrue(NaturalOrder.compareText("Été", "Europe") < 0);
        assertTrue(NaturalOrder.compareText("Été", "zebra") < 0);
        assertTrue(NaturalOrder.compareFiles("eclair.mp3", "Éclair.mp3") < 0);
        assertTrue(NaturalOrder.compareFiles("Éclair.mp3", "Intro.MP3") < 0);
    }
}
