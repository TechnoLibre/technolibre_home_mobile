package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The deck description JS receives from listDecks, getDeckInfo and
 * deckConnected. org.json comes from the test classpath: android.jar's
 * is a stub.
 */
public class DeckInfoTest {

    private static JSObject info(int pid) {
        return DeckInfo.of(DeckRegistry.lookup(pid), "SN1", "1.0.0", true);
    }

    @Test
    public void every_field_of_a_key_deck() throws JSONException {
        JSObject o = info(0x0080);   // mk2
        assertEquals("SN1", o.getString("deckId"));
        assertEquals("mk2", o.getString("model"));
        assertEquals(0x0080, o.getInt("productId"));
        assertEquals(3, o.getInt("rows"));
        assertEquals(5, o.getInt("cols"));
        assertEquals(15, o.getInt("keyCount"));
        JSONObject key = o.getJSONObject("keyImage");
        assertEquals(72, key.getInt("w"));
        assertEquals(72, key.getInt("h"));
        assertEquals("jpeg", key.getString("format"));
        assertEquals(180, key.getInt("rotation"));
        assertEquals(0, o.getInt("dialCount"));
        assertEquals(0, o.getInt("touchPoints"));
        assertEquals("1.0.0", o.getString("firmwareVersion"));
        assertTrue(o.getBoolean("controlPipeOk"));
        JSONArray caps = o.getJSONArray("capabilities");
        assertEquals(1, caps.length());
        assertEquals("keys", caps.getString(0));
    }

    @Test
    public void key_image_formats_name_themselves_on_the_wire() throws JSONException {
        assertEquals("bmp_bgr_rot180", info(0x0060).getJSONObject("keyImage").getString("format"));
        assertEquals("bmp_bgr_rot270", info(0x0063).getJSONObject("keyImage").getString("format"));
        assertEquals("jpeg", info(0x006c).getJSONObject("keyImage").getString("format"));
    }

    @Test
    public void lcd_only_on_the_plus() throws JSONException {
        for (int pid : DeckRegistry.productIds()) {
            JSObject o = info(pid);
            assertEquals(o.getString("model"), pid == 0x0084, o.has("lcd"));
        }
        JSONObject lcd = info(0x0084).getJSONObject("lcd");
        assertEquals(800, lcd.getInt("w"));
        assertEquals(100, lcd.getInt("h"));
        assertEquals(4, info(0x0084).getInt("dialCount"));
    }

    @Test
    public void info_bars_only_on_the_neo() throws JSONException {
        for (int pid : DeckRegistry.productIds()) {
            JSObject o = info(pid);
            assertEquals(o.getString("model"), pid == 0x009a, o.has("infoBars"));
        }
        JSONObject ib = info(0x009a).getJSONObject("infoBars");
        assertEquals(248, ib.getInt("w"));
        assertEquals(58, ib.getInt("h"));
        assertEquals(1, ib.getInt("count"));
        assertEquals(2, info(0x009a).getInt("touchPoints"));
    }

    @Test
    public void capabilities_list_the_spec_in_order() throws JSONException {
        JSONArray caps = info(0x0084).getJSONArray("capabilities");
        assertEquals(3, caps.length());
        assertEquals("keys", caps.getString(0));
        assertEquals("dials", caps.getString(1));
        assertEquals("lcd", caps.getString(2));
    }

    @Test
    public void a_down_control_pipe_and_unread_firmware_are_reported() throws JSONException {
        JSObject o = DeckInfo.of(DeckRegistry.lookup(0x0080), "SN2", "", false);
        assertFalse(o.getBoolean("controlPipeOk"));
        assertEquals("", o.getString("firmwareVersion"));
    }
}
