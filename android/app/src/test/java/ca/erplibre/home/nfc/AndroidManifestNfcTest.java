package ca.erplibre.home.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.xml.parsers.DocumentBuilderFactory;

import org.junit.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/**
 * The manifest declarations that hand an NFC card to the app: the ERPLibre
 * JSON type and the open-app marker on MainActivity, text, vCard and geo:
 * on the alias that NfcCardAlias drives, enabled by default like the NFC
 * tool setting, and the media type on MediaTagActivity alone.
 */
public class AndroidManifestNfcTest {

    /** Unit tests run from the module directory. */
    private static final File MANIFEST = new File("src/main/AndroidManifest.xml");
    private static final String NDEF = "android.nfc.action.NDEF_DISCOVERED";
    private static final String DEFAULT = "android.intent.category.DEFAULT";
    private static final String NAMESPACE = "ca.erplibre.home";
    /** The web layer's NDEF codec, which writes the open-app marker. */
    private static final File NDEF_TS = new File("../../src/services/nfc/ndef.ts");
    /** The data a filter needs for the external type {@code erplibre.ca:open}:
     *  Android dispatches it as {@code vnd.android.nfc://ext/erplibre.ca:open}. */
    private static final String OPEN_APP =
        "scheme:vnd.android.nfc host:ext path:/erplibre.ca:open";
    /** The web layer's media tag format, which names the media external type. */
    private static final File MEDIA_TAG_TS = new File("../../src/services/media/mediaTag.ts");
    /** The data of the filter for the external type {@code erplibre.ca:media}. */
    private static final String MEDIA =
        "scheme:vnd.android.nfc host:ext path:/erplibre.ca:media";

    private static Document manifest() throws Exception {
        assertTrue(MANIFEST.getAbsolutePath(), MANIFEST.isFile());
        return DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(MANIFEST);
    }

    /** Direct children of {@code parent} named {@code tag}. */
    private static List<Element> children(Element parent, String tag) {
        List<Element> out = new ArrayList<>();
        for (Node n = parent.getFirstChild(); n != null; n = n.getNextSibling()) {
            if (n instanceof Element && tag.equals(n.getNodeName())) out.add((Element) n);
        }
        return out;
    }

    /** The element named {@code tag} whose android:name is {@code name}. */
    private static Element named(Document doc, String tag, String name) {
        NodeList nodes = doc.getElementsByTagName(tag);
        for (int i = 0; i < nodes.getLength(); i++) {
            Element e = (Element) nodes.item(i);
            if (name.equals(e.getAttribute("android:name"))) return e;
        }
        return null;
    }

    /**
     * MIME types ("mime:…") and URIs ("scheme:… host:… pathPrefix:…", the
     * attributes a data element holds, in that order) of the component's
     * NDEF_DISCOVERED filters; each such filter must carry DEFAULT.
     */
    private static Set<String> ndefData(Element component) {
        Set<String> out = new TreeSet<>();
        for (Element filter : children(component, "intent-filter")) {
            boolean ndef = false;
            for (Element action : children(filter, "action")) {
                if (NDEF.equals(action.getAttribute("android:name"))) ndef = true;
            }
            if (!ndef) continue;
            boolean hasDefault = false;
            for (Element category : children(filter, "category")) {
                if (DEFAULT.equals(category.getAttribute("android:name"))) hasDefault = true;
            }
            assertTrue("NDEF_DISCOVERED filter without category DEFAULT", hasDefault);
            for (Element data : children(filter, "data")) {
                if (data.hasAttribute("android:mimeType")) out.add("mime:" + data.getAttribute("android:mimeType"));
                if (!data.hasAttribute("android:scheme")) continue;
                StringBuilder uri = new StringBuilder("scheme:" + data.getAttribute("android:scheme"));
                for (String part : new String[] {"host", "path", "pathPrefix", "pathPattern"}) {
                    if (data.hasAttribute("android:" + part)) {
                        uri.append(' ').append(part).append(':').append(data.getAttribute("android:" + part));
                    }
                }
                out.add(uri.toString());
            }
        }
        return out;
    }

    @Test
    public void main_activity_claims_only_the_erplibre_json_type_and_the_open_app_marker() throws Exception {
        Element main = named(manifest(), "activity", ".MainActivity");
        assertNotNull(".MainActivity", main);
        assertEquals(Set.of("mime:application/vnd.erplibre+json", OPEN_APP), ndefData(main));
    }

    /** The marker filtered here is the one the write screen puts on a card;
     *  Android's ext URI is the type as written, and the filter's path is
     *  exact and case-sensitive, so the type must be lowercase and a
     *  longer type does not open the app. */
    @Test
    public void the_open_app_filter_names_the_type_the_app_writes() throws Exception {
        assertTrue(NDEF_TS.getAbsolutePath(), NDEF_TS.isFile());
        String source = new String(Files.readAllBytes(NDEF_TS.toPath()), StandardCharsets.UTF_8);
        Matcher m = Pattern.compile("export const OPEN_APP_TYPE = \"([^\"]+)\";").matcher(source);
        assertTrue("OPEN_APP_TYPE in ndef.ts", m.find());
        String type = m.group(1);
        assertEquals(type.toLowerCase(java.util.Locale.ROOT), type);
        assertTrue(OPEN_APP.endsWith(" path:/" + type));
    }

    @Test
    public void the_alias_claims_text_vcard_and_geo_for_main_activity() throws Exception {
        String name = NfcCardAlias.CLASS_NAME.substring(NAMESPACE.length());
        Element alias = named(manifest(), "activity-alias", name);
        assertNotNull("activity-alias " + name, alias);
        assertEquals(".MainActivity", alias.getAttribute("android:targetActivity"));
        assertEquals("true", alias.getAttribute("android:exported"));
        assertEquals(
            Set.of("mime:text/plain", "mime:text/vcard", "mime:text/x-vcard", "scheme:geo"),
            ndefData(alias));
    }

    @Test
    public void the_alias_is_enabled_by_default_like_the_tool_setting() throws Exception {
        Element alias = named(manifest(), "activity-alias",
            NfcCardAlias.CLASS_NAME.substring(NAMESPACE.length()));
        assertNotNull(alias);
        assertEquals("true", alias.getAttribute("android:enabled"));
    }

    /** The number of NDEF_DISCOVERED filters of the component. */
    private static int ndefFilters(Element component) {
        int n = 0;
        for (Element filter : children(component, "intent-filter")) {
            for (Element action : children(filter, "action")) {
                if (NDEF.equals(action.getAttribute("android:name"))) n++;
            }
        }
        return n;
    }

    /** A media tag opens the translucent media activity in a task of its
     *  own, and never MainActivity (biometric unlock, web layer, « card
     *  received »); the path is the type mediaTag.ts writes. */
    @Test
    public void media_tags_reach_the_media_activity_and_not_main() throws Exception {
        Document doc = manifest();
        Element media = named(doc, "activity", ".media.MediaTagActivity");
        assertNotNull(".media.MediaTagActivity", media);
        assertEquals("true", media.getAttribute("android:exported"));
        assertTrue(media.hasAttribute("android:taskAffinity"));
        assertEquals("", media.getAttribute("android:taskAffinity"));
        assertEquals("true", media.getAttribute("android:noHistory"));
        assertEquals("true", media.getAttribute("android:excludeFromRecents"));
        assertEquals("@style/AppTheme.MediaTag", media.getAttribute("android:theme"));
        assertEquals(1, ndefFilters(media));
        assertEquals(Set.of(MEDIA), ndefData(media));

        assertTrue(MEDIA_TAG_TS.getAbsolutePath(), MEDIA_TAG_TS.isFile());
        String source = new String(Files.readAllBytes(MEDIA_TAG_TS.toPath()), StandardCharsets.UTF_8);
        Matcher m = Pattern.compile("export const MEDIA_TAG_TYPE = \"([^\"]+)\";").matcher(source);
        assertTrue("MEDIA_TAG_TYPE in mediaTag.ts", m.find());
        assertTrue(MEDIA.endsWith(" path:/" + m.group(1)));

        Element main = named(doc, "activity", ".MainActivity");
        Element alias = named(doc, "activity-alias", NfcCardAlias.CLASS_NAME.substring(NAMESPACE.length()));
        for (Element other : new Element[] {main, alias}) {
            for (String data : ndefData(other)) assertFalse(data, data.contains("erplibre.ca:media"));
        }
    }
}
