package ca.erplibre.home.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.ContactsContract.Intents.Insert;

import java.util.HashMap;
import java.util.Map;

import org.junit.Test;

/**
 * addToContacts prefills the Contacts app's editor with the vCard fields a
 * card holds: each field goes to its insert extra, blanks and unknown keys
 * to none.
 */
public class NfcContactInsertTest {

    private static Map<String, String> fields(String... pairs) {
        Map<String, String> map = new HashMap<>();
        for (int i = 0; i < pairs.length; i += 2) map.put(pairs[i], pairs[i + 1]);
        return map;
    }

    @Test
    public void every_field_goes_to_its_extra() {
        NfcContactInsert.Extras e = NfcContactInsert.extras(fields(
            "fn", "Ana Exemple", "org", "Exemple inc.", "title", "Directrice",
            "tel", "+1 555 0100", "cell", "+1 555 0199", "email", "ana@example.org",
            "url", "https://example.org", "street", "1 rue Principale", "city", "Villeneuve",
            "region", "QC", "zip", "H0H 0H0", "country", "Canada"));
        assertEquals("Ana Exemple", e.text.get(Insert.NAME));
        assertEquals("Exemple inc.", e.text.get(Insert.COMPANY));
        assertEquals("Directrice", e.text.get(Insert.JOB_TITLE));
        assertEquals("+1 555 0100", e.text.get(Insert.PHONE));
        assertEquals(Integer.valueOf(Phone.TYPE_WORK), e.types.get(Insert.PHONE_TYPE));
        assertEquals("+1 555 0199", e.text.get(Insert.SECONDARY_PHONE));
        assertEquals(Integer.valueOf(Phone.TYPE_MOBILE), e.types.get(Insert.SECONDARY_PHONE_TYPE));
        assertEquals("ana@example.org", e.text.get(Insert.EMAIL));
        assertEquals("1 rue Principale\nVilleneuve QC H0H 0H0\nCanada", e.text.get(Insert.POSTAL));
        assertEquals("https://example.org", e.text.get(Insert.NOTES));
        assertEquals(8, e.text.size());
        assertEquals(2, e.types.size());
    }

    @Test
    public void a_cell_alone_is_the_mobile_phone() {
        NfcContactInsert.Extras e = NfcContactInsert.extras(fields("cell", "+1 555 0199"));
        assertEquals("+1 555 0199", e.text.get(Insert.PHONE));
        assertEquals(Integer.valueOf(Phone.TYPE_MOBILE), e.types.get(Insert.PHONE_TYPE));
        assertEquals(1, e.text.size());
        assertEquals(1, e.types.size());
    }

    @Test
    public void blanks_are_trimmed_or_dropped() {
        NfcContactInsert.Extras e = NfcContactInsert.extras(fields(
            "fn", "  Ana  ", "email", "   ", "tel", null, "city", " Villeneuve ", "country", ""));
        assertEquals("Ana", e.text.get(Insert.NAME));
        assertEquals("Villeneuve", e.text.get(Insert.POSTAL));
        assertEquals(2, e.text.size());
        assertTrue(e.types.isEmpty());
    }

    @Test
    public void unknown_keys_and_null_fields_give_nothing() {
        assertTrue(NfcContactInsert.extras(fields("phone", "1", "name", "x")).text.isEmpty());
        assertTrue(NfcContactInsert.extras(null).text.isEmpty());
    }
}
