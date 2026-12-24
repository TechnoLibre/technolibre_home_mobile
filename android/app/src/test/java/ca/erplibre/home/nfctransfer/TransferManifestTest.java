package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import javax.xml.parsers.DocumentBuilderFactory;

import org.junit.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/**
 * The manifest declarations of the card emulation service: bound by the
 * NFC service only, routed by the protocol's AID in the « other » category
 * behind an unlocked screen, HCE not required to install, and removed from
 * a -PnoNfcTransfer build by the manifest that build stacks. The share
 * entry takes a picture or a sound only, never a video, and goes with it,
 * as do the two Wi-Fi Direct permissions (nearby devices never used to
 * locate).
 */
public class TransferManifestTest {

    /** Unit tests run from the module directory. */
    private static final File MANIFEST = new File("src/main/AndroidManifest.xml");
    private static final File APDU_XML = new File("src/main/res/xml/nfc_transfer_apdu_service.xml");
    private static final File REMOVAL = new File("src/nonfctransfer/AndroidManifest.xml");
    private static final File STRINGS_FR = new File("src/main/res/values/strings.xml");
    private static final File STRINGS_EN = new File("src/main/res/values-en/strings.xml");
    private static final File GRADLE = new File("build.gradle");
    private static final String NAMESPACE = "ca.erplibre.home";
    private static final String SERVICE = NAMESPACE + ".nfctransfer.TransferHceService";
    private static final String SHARE = NAMESPACE + ".nfctransfer.TransferShareActivity";

    private static Document parse(File file) throws Exception {
        assertTrue(file.getAbsolutePath(), file.isFile());
        return DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file);
    }

    /** Direct children of {@code parent} named {@code tag}. */
    private static List<Element> children(Element parent, String tag) {
        List<Element> out = new ArrayList<>();
        for (Node n = parent.getFirstChild(); n != null; n = n.getNextSibling()) {
            if (n instanceof Element && tag.equals(n.getNodeName())) out.add((Element) n);
        }
        return out;
    }

    /** The class name of android:name, a leading dot resolved against the namespace. */
    private static String className(Element e) {
        String name = e.getAttribute("android:name");
        return name.startsWith(".") ? NAMESPACE + name : name;
    }

    /** Every {@code tag} element whose android:name names {@code cls}. */
    private static List<Element> components(Document doc, String tag, String cls) {
        List<Element> out = new ArrayList<>();
        NodeList nodes = doc.getElementsByTagName(tag);
        for (int i = 0; i < nodes.getLength(); i++) {
            Element e = (Element) nodes.item(i);
            if (cls.equals(className(e))) out.add(e);
        }
        return out;
    }

    private static Element only(List<Element> list, String what) {
        assertEquals(what, 1, list.size());
        return list.get(0);
    }

    @Test
    public void service_is_bound_by_nfc_only() throws Exception {
        Element service = only(components(parse(MANIFEST), "service", SERVICE), "HCE service");
        assertEquals("true", service.getAttribute("android:exported"));
        assertEquals("android.permission.BIND_NFC_SERVICE", service.getAttribute("android:permission"));
        Element filter = only(children(service, "intent-filter"), "intent filters");
        Element action = only(children(filter, "action"), "actions");
        assertEquals("android.nfc.cardemulation.action.HOST_APDU_SERVICE", action.getAttribute("android:name"));
        assertTrue("no category nor data", children(filter, "category").isEmpty() && children(filter, "data").isEmpty());
        Element meta = only(children(service, "meta-data"), "meta-data");
        assertEquals("android.nfc.cardemulation.host_apdu_service", meta.getAttribute("android:name"));
        assertEquals("@xml/nfc_transfer_apdu_service", meta.getAttribute("android:resource"));
    }

    @Test
    public void aid_matches_the_protocol() throws Exception {
        Element root = parse(APDU_XML).getDocumentElement();
        assertEquals("host-apdu-service", root.getNodeName());
        assertEquals("true", root.getAttribute("android:requireDeviceUnlock"));
        Element group = only(children(root, "aid-group"), "AID groups");
        assertEquals("other", group.getAttribute("android:category"));
        Element filter = only(children(group, "aid-filter"), "AID filters");
        assertEquals(TransferProtocol.AID_HEX, filter.getAttribute("android:name"));
        assertEquals(TransferProtocol.AID_HEX, hex(TransferProtocol.aid()));
    }

    @Test
    public void service_labels_exist_in_both_languages() throws Exception {
        Element root = parse(APDU_XML).getDocumentElement();
        String service = root.getAttribute("android:description");
        String group = only(children(root, "aid-group"), "AID groups").getAttribute("android:description");
        for (File strings : new File[] {STRINGS_FR, STRINGS_EN}) {
            Document doc = parse(strings);
            for (String ref : new String[] {service, group}) {
                assertTrue(ref, ref.startsWith("@string/"));
                assertNotNull(strings + " " + ref, string(doc, ref.substring("@string/".length())));
            }
        }
        assertEquals("ERPLibre file transfer", string(parse(STRINGS_EN), "nfc_transfer_service"));
        assertEquals("Transfert de fichier ERPLibre", string(parse(STRINGS_FR), "nfc_transfer_service"));
    }

    @Test
    public void hce_feature_not_required() throws Exception {
        NodeList features = parse(MANIFEST).getElementsByTagName("uses-feature");
        int found = 0;
        for (int i = 0; i < features.getLength(); i++) {
            Element f = (Element) features.item(i);
            if (!"android.hardware.nfc.hce".equals(f.getAttribute("android:name"))) continue;
            found++;
            assertEquals("false", f.getAttribute("android:required"));
        }
        assertEquals(1, found);
    }

    @Test
    public void removal_manifest_removes_the_service() throws Exception {
        Element service = only(components(parse(REMOVAL), "service", SERVICE), "removed HCE service");
        assertEquals("remove", service.getAttribute("tools:node"));
    }

    @Test
    public void share_activity_filters() throws Exception {
        Element activity = only(components(parse(MANIFEST), "activity", SHARE), "share activity");
        assertEquals("true", activity.getAttribute("android:exported"));
        assertEquals("@string/nfc_transfer_share_label", activity.getAttribute("android:label"));
        assertEquals("@android:style/Theme.Translucent.NoTitleBar", activity.getAttribute("android:theme"));
        assertEquals("true", activity.getAttribute("android:excludeFromRecents"));
        assertEquals("true", activity.getAttribute("android:noHistory"));
        assertTrue("own task affinity", activity.hasAttribute("android:taskAffinity"));
        assertEquals("", activity.getAttribute("android:taskAffinity"));
        Element filter = only(children(activity, "intent-filter"), "intent filters");
        Element action = only(children(filter, "action"), "actions");
        assertEquals("android.intent.action.SEND", action.getAttribute("android:name"));
        Element category = only(children(filter, "category"), "categories");
        assertEquals("android.intent.category.DEFAULT", category.getAttribute("android:name"));
        List<String> types = new ArrayList<>();
        for (Element data : children(filter, "data")) {
            assertEquals("a MIME type only", 1, data.getAttributes().getLength());
            types.add(data.getAttribute("android:mimeType"));
        }
        assertEquals(Arrays.asList("image/*", "audio/*"), types);
        assertFalse("no video", types.contains("video/*"));
    }

    @Test
    public void share_label_exists_in_both_languages() throws Exception {
        assertEquals("ERPLibre — envoyer par NFC", string(parse(STRINGS_FR), "nfc_transfer_share_label"));
        assertEquals("ERPLibre — send by NFC", string(parse(STRINGS_EN), "nfc_transfer_share_label"));
        assertNotNull(string(parse(STRINGS_FR), "nfc_transfer_share_refused"));
        assertNotNull(string(parse(STRINGS_EN), "nfc_transfer_share_refused"));
    }

    @Test
    public void removal_manifest_removes_the_share_activity() throws Exception {
        Element activity = only(components(parse(REMOVAL), "activity", SHARE), "removed share activity");
        assertEquals("remove", activity.getAttribute("tools:node"));
    }

    @Test
    public void wifi_direct_permissions() throws Exception {
        Element nearby = only(permissions(parse(MANIFEST), "android.permission.NEARBY_WIFI_DEVICES"), "nearby");
        assertEquals("neverForLocation", nearby.getAttribute("android:usesPermissionFlags"));
        assertEquals("33", nearby.getAttribute("tools:targetApi"));
        only(permissions(parse(MANIFEST), "android.permission.CHANGE_WIFI_STATE"), "change Wi-Fi state");
    }

    @Test
    public void removal_manifest_removes_the_wifi_permissions() throws Exception {
        Document removal = parse(REMOVAL);
        for (String p : new String[] {"android.permission.CHANGE_WIFI_STATE", "android.permission.NEARBY_WIFI_DEVICES"}) {
            assertEquals(p, "remove", only(permissions(removal, p), p).getAttribute("tools:node"));
        }
        assertEquals(2, removal.getElementsByTagName("uses-permission").getLength());
    }

    private static List<Element> permissions(Document doc, String name) {
        List<Element> out = new ArrayList<>();
        NodeList nodes = doc.getElementsByTagName("uses-permission");
        for (int i = 0; i < nodes.getLength(); i++) {
            Element e = (Element) nodes.item(i);
            if (name.equals(e.getAttribute("android:name"))) out.add(e);
        }
        return out;
    }

    @Test
    public void build_switch_swaps_the_sources_and_the_manifest() throws Exception {
        String gradle = new String(Files.readAllBytes(GRADLE.toPath()), StandardCharsets.UTF_8);
        assertTrue(gradle.contains("def nfcTransfer = !project.hasProperty('noNfcTransfer')"));
        assertTrue(gradle.contains("buildConfigField \"boolean\", \"NFC_TRANSFER\", \"${nfcTransfer}\""));
        assertTrue(gradle.contains("nfcTransfer ? 'src/nfctransfer/java' : 'src/nonfctransfer/java'"));
        assertTrue(gradle.contains("addStaticManifestFile('src/nonfctransfer/AndroidManifest.xml')"));
    }

    private static String string(Document doc, String name) {
        NodeList nodes = doc.getElementsByTagName("string");
        for (int i = 0; i < nodes.getLength(); i++) {
            Element e = (Element) nodes.item(i);
            if (name.equals(e.getAttribute("name"))) return e.getTextContent();
        }
        return null;
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) sb.append(String.format("%02X", b & 0xFF));
        return sb.toString();
    }
}
