package ca.erplibre.home.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

/**
 * openGeo hands the system only a {@code geo:} URI in the form geoUri
 * writes, {@code geo:<lat>,<lon>?q=<lat>,<lon>} with an optional
 * percent-encoded label in parentheses, of bounded length; any other form
 * or scheme is refused.
 */
public class NfcGeoTest {

    @Test
    public void point_as_geoUri_writes_it_is_accepted() {
        assertTrue(NfcGeo.isGeoUri("geo:45.500000,-73.500000?q=45.500000,-73.500000"));
        assertTrue(NfcGeo.isGeoUri("geo:0.000000,0.000000?q=0.000000,0.000000"));
    }

    @Test
    public void point_with_an_encoded_label_is_accepted() {
        assertTrue(NfcGeo.isGeoUri("geo:45.5,-73.5?q=45.5,-73.5(Le%20Bureau%20%28Nord%29)"));
        assertTrue(NfcGeo.isGeoUri("geo:1,2?q=1,2(a-z_A.Z!~*'09)"));
    }

    @Test
    public void null_and_empty_are_refused() {
        assertFalse(NfcGeo.isGeoUri(null));
        assertFalse(NfcGeo.isGeoUri(""));
        assertFalse(NfcGeo.isGeoUri("geo:"));
    }

    @Test
    public void other_schemes_are_refused() {
        assertFalse(NfcGeo.isGeoUri("https://example.org"));
        assertFalse(NfcGeo.isGeoUri("intent:#Intent;end"));
        assertFalse(NfcGeo.isGeoUri("javascript:alert(1)"));
        assertFalse(NfcGeo.isGeoUri("GEO:1,2?q=1,2"));
    }

    @Test
    public void a_point_without_its_q_pair_is_refused() {
        assertFalse(NfcGeo.isGeoUri("geo:45.5,-73.5"));
        assertFalse(NfcGeo.isGeoUri("geo:45.5,-73.5?q="));
    }

    @Test
    public void a_free_text_query_is_refused() {
        assertFalse(NfcGeo.isGeoUri("geo:45.5,-73.5?q=Une+autre+adresse"));
        assertFalse(NfcGeo.isGeoUri("geo:0,0?q=Main%20Street"));
    }

    @Test
    public void a_q_pair_other_than_the_point_is_refused() {
        assertFalse(NfcGeo.isGeoUri("geo:45.5,-73.5?q=48.8,2.3"));
        assertFalse(NfcGeo.isGeoUri("geo:0,0?q=1,2(x)"));
    }

    @Test
    public void extra_parameters_are_refused() {
        assertFalse(NfcGeo.isGeoUri("geo:1,2;u=10?q=1,2"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2,30?q=1,2"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2?z=3&q=1,2"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2?q=1,2&z=3"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2?q=1,2(x)&z=3"));
    }

    @Test
    public void a_label_not_percent_encoded_is_refused() {
        assertFalse(NfcGeo.isGeoUri("geo:1,2?q=1,2()"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2?q=1,2(a(b)"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2?q=1,2(a b)"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2?q=1,2(a&z=3)"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2?q=1,2(%2)"));
        assertFalse(NfcGeo.isGeoUri("geo:1,2?q=1,2(x)\n"));
    }

    @Test
    public void numbers_other_than_plain_decimals_are_refused() {
        assertFalse(NfcGeo.isGeoUri("geo:1e5,2?q=1e5,2"));
        assertFalse(NfcGeo.isGeoUri("geo:+1,2?q=+1,2"));
        assertFalse(NfcGeo.isGeoUri("geo:1.,2?q=1.,2"));
        assertFalse(NfcGeo.isGeoUri("geo:1, 2?q=1, 2"));
    }

    @Test
    public void uri_up_to_the_maximum_length_is_accepted_and_longer_refused() {
        String head = "geo:1,2?q=1,2(";
        int fill = NfcGeo.MAX_LENGTH - head.length() - 1;
        assertTrue(NfcGeo.isGeoUri(head + "a".repeat(fill) + ")"));
        assertFalse(NfcGeo.isGeoUri(head + "a".repeat(fill + 1) + ")"));
        assertTrue(NfcGeo.isGeoUri(head + "%41".repeat(fill / 3) + ")"));
    }

    /** The web layer drops a label whose URI would pass GEO_URI_MAX
     *  (geo.ts), so that bound is the one isGeoUri applies. */
    @Test
    public void the_web_layer_bound_is_max_length() throws Exception {
        File geoTs = new File("../../src/services/nfc/geo.ts");
        assertTrue(geoTs.getAbsolutePath(), geoTs.isFile());
        String source = new String(Files.readAllBytes(geoTs.toPath()), StandardCharsets.UTF_8);
        Matcher m = Pattern.compile("export const GEO_URI_MAX = (\\d+);").matcher(source);
        assertTrue("GEO_URI_MAX in geo.ts", m.find());
        assertEquals(NfcGeo.MAX_LENGTH, Integer.parseInt(m.group(1)));
    }
}
