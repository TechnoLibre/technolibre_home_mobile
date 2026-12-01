package ca.erplibre.home.streamdeck;

import static org.junit.Assert.*;
import org.junit.Test;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

import javax.xml.parsers.DocumentBuilderFactory;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/**
 * The manifest declarations that let Android hand a plugged Stream Deck to
 * the app: USB host support that does not exclude phones without it, and
 * an activity that answers USB_DEVICE_ATTACHED with the device filter
 * UsbDeviceFilterTest checks against DeckRegistry.
 */
public class AndroidManifestUsbTest {

    /** Unit tests run from the module directory. */
    private static final File MANIFEST = new File("src/main/AndroidManifest.xml");
    private static final String ATTACHED = "android.hardware.usb.action.USB_DEVICE_ATTACHED";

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

    private static boolean filtersAttached(Element activity) {
        for (Element filter : children(activity, "intent-filter")) {
            for (Element action : children(filter, "action")) {
                if (ATTACHED.equals(action.getAttribute("android:name"))) return true;
            }
        }
        return false;
    }

    @Test
    public void usb_host_is_used_but_not_required() throws Exception {
        NodeList features = manifest().getElementsByTagName("uses-feature");
        Element host = null;
        for (int i = 0; i < features.getLength(); i++) {
            Element e = (Element) features.item(i);
            if ("android.hardware.usb.host".equals(e.getAttribute("android:name"))) host = e;
        }
        assertNotNull("uses-feature android.hardware.usb.host", host);
        assertEquals("false", host.getAttribute("android:required"));
    }

    @Test
    public void an_activity_answers_usb_attach_with_the_deck_filter() throws Exception {
        NodeList activities = manifest().getElementsByTagName("activity");
        Element answering = null;
        for (int i = 0; i < activities.getLength(); i++) {
            Element a = (Element) activities.item(i);
            if (filtersAttached(a)) {
                assertNull("a single activity answers USB_DEVICE_ATTACHED", answering);
                answering = a;
            }
        }
        assertNotNull("intent-filter on USB_DEVICE_ATTACHED", answering);

        Element filterMeta = null;
        for (Element meta : children(answering, "meta-data")) {
            if (ATTACHED.equals(meta.getAttribute("android:name"))) filterMeta = meta;
        }
        assertNotNull("meta-data USB_DEVICE_ATTACHED next to the intent-filter", filterMeta);
        assertEquals("@xml/streamdeck_devices", filterMeta.getAttribute("android:resource"));
    }
}
