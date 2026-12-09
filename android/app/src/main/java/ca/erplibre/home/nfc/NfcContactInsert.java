package ca.erplibre.home.nfc;

import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.ContactsContract.Intents.Insert;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Maps the fields of a vCard read from a card to the extras of the
 * {@code ACTION_INSERT} intent that {@code NfcPlugin.addToContacts} starts,
 * with no Android type in a signature so it runs under JUnit; the
 * {@link Insert} and {@link Phone} constants it reads are compile-time
 * strings and ints, inlined by the compiler.
 *
 * <p>The keys are those of the web layer's vCard view: {@code fn},
 * {@code org}, {@code title}, {@code tel}, {@code cell}, {@code email},
 * {@code url}, {@code street}, {@code city}, {@code region}, {@code zip},
 * {@code country}; any other key is ignored. Values are trimmed and blank
 * ones dropped. The intent only opens the Contacts app's editor, prefilled:
 * nothing is saved until the user saves it there.
 */
public final class NfcContactInsert {

    private NfcContactInsert() {}

    /** Extras of the insert intent: text extras, then phone type extras. */
    public static final class Extras {
        public final Map<String, String> text;
        public final Map<String, Integer> types;

        Extras(Map<String, String> text, Map<String, Integer> types) {
            this.text = Collections.unmodifiableMap(text);
            this.types = Collections.unmodifiableMap(types);
        }
    }

    /**
     * @param fields vCard view fields by key; null or blank values are absent
     * @return {@code fn} as NAME; {@code tel} as PHONE typed work and
     *     {@code cell} typed mobile, the cell number as SECONDARY_PHONE when
     *     both are present; EMAIL; {@code org} as COMPANY; {@code title} as
     *     JOB_TITLE; the address as POSTAL, one line for the street, one for
     *     "city region zip", one for the country, blank parts skipped; the
     *     website as NOTES, since the insert intent has no website extra
     */
    public static Extras extras(Map<String, String> fields) {
        Map<String, String> text = new LinkedHashMap<>();
        Map<String, Integer> types = new LinkedHashMap<>();
        putIf(text, Insert.NAME, get(fields, "fn"));
        String tel = get(fields, "tel");
        String cell = get(fields, "cell");
        if (tel != null) {
            text.put(Insert.PHONE, tel);
            types.put(Insert.PHONE_TYPE, Phone.TYPE_WORK);
            if (cell != null) {
                text.put(Insert.SECONDARY_PHONE, cell);
                types.put(Insert.SECONDARY_PHONE_TYPE, Phone.TYPE_MOBILE);
            }
        } else if (cell != null) {
            text.put(Insert.PHONE, cell);
            types.put(Insert.PHONE_TYPE, Phone.TYPE_MOBILE);
        }
        putIf(text, Insert.EMAIL, get(fields, "email"));
        putIf(text, Insert.COMPANY, get(fields, "org"));
        putIf(text, Insert.JOB_TITLE, get(fields, "title"));
        putIf(text, Insert.POSTAL, postal(fields));
        putIf(text, Insert.NOTES, get(fields, "url"));
        return new Extras(text, types);
    }

    private static String postal(Map<String, String> fields) {
        List<String> lines = new ArrayList<>();
        addIf(lines, get(fields, "street"));
        List<String> locality = new ArrayList<>();
        addIf(locality, get(fields, "city"));
        addIf(locality, get(fields, "region"));
        addIf(locality, get(fields, "zip"));
        if (!locality.isEmpty()) lines.add(String.join(" ", locality));
        addIf(lines, get(fields, "country"));
        return lines.isEmpty() ? null : String.join("\n", lines);
    }

    /** The trimmed value of {@code key}, or null when absent or blank. */
    private static String get(Map<String, String> fields, String key) {
        if (fields == null) return null;
        String value = fields.get(key);
        if (value == null) return null;
        value = value.trim();
        return value.isEmpty() ? null : value;
    }

    private static void putIf(Map<String, String> map, String key, String value) {
        if (value != null) map.put(key, value);
    }

    private static void addIf(List<String> list, String value) {
        if (value != null) list.add(value);
    }
}
