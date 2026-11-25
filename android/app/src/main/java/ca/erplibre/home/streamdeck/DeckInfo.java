package ca.erplibre.home.streamdeck;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

/**
 * The description of an open deck that JS receives from listDecks,
 * getDeckInfo and deckConnected. Built from the spec and what open() read,
 * without the session, so JUnit covers it with org.json on its classpath.
 *
 * lcd {w, h} appears only on a deck with an LCD, infoBars {w, h, count}
 * only on a deck with an info screen; keyImage.format is jpeg,
 * bmp_bgr_rot180 or bmp_bgr_rot270.
 */
final class DeckInfo {

    private DeckInfo() {}

    static JSObject of(DeckSpec spec, String serial, String firmware, boolean controlPipeOk) {
        JSObject o = new JSObject();
        o.put("deckId", serial);
        o.put("model", spec.model);
        o.put("productId", spec.productId);
        o.put("rows", spec.rows);
        o.put("cols", spec.cols);
        o.put("keyCount", spec.keyCount);
        JSObject keyImg = new JSObject();
        keyImg.put("w", spec.keyImageW);
        keyImg.put("h", spec.keyImageH);
        keyImg.put("format", formatName(spec.keyImageFormat));
        keyImg.put("rotation", spec.keyImageRotation);
        o.put("keyImage", keyImg);
        o.put("dialCount", spec.dialCount);
        if (spec.lcdW > 0) {
            JSObject lcd = new JSObject();
            lcd.put("w", spec.lcdW);
            lcd.put("h", spec.lcdH);
            o.put("lcd", lcd);
        }
        if (spec.infoBarCount > 0) {
            JSObject ib = new JSObject();
            ib.put("w", spec.infoBarW);
            ib.put("h", spec.infoBarH);
            ib.put("count", spec.infoBarCount);
            o.put("infoBars", ib);
        }
        o.put("touchPoints", spec.touchPoints);
        o.put("firmwareVersion", firmware);
        o.put("controlPipeOk", controlPipeOk);
        JSArray caps = new JSArray();
        for (String c : spec.capabilities) caps.put(c);
        o.put("capabilities", caps);
        return o;
    }

    private static String formatName(DeckSpec.ImageFormat f) {
        switch (f) {
            case JPEG:           return "jpeg";
            case BMP_BGR_ROT180: return "bmp_bgr_rot180";
            case BMP_BGR_ROT270: return "bmp_bgr_rot270";
            default: throw new IllegalStateException("unknown format " + f);
        }
    }
}
