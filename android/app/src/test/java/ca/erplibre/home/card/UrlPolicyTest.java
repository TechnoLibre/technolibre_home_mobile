package ca.erplibre.home.card;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class UrlPolicyTest {

    @Test
    public void allowsTheFourSchemesInAnyCase() {
        for (String u : new String[] {
                "https://example.org", "HTTP://example.org", "mailto:a@example.org", "tel:+15145550100",
                "http:"}) {
            assertTrue(u, UrlPolicy.allowed(u));
        }
    }

    @Test
    public void refusesEveryOtherScheme() {
        for (String u : new String[] {
                "intent://x#Intent;end", "javascript:alert(1)", "file:///sdcard/x", "content://x/y",
                "geo:1,2", "", "example.org", "JAVASCRIPT:x", "data:text/html,x"}) {
            assertFalse(u, UrlPolicy.allowed(u));
        }
    }

    @Test
    public void refusesNull() {
        assertFalse(UrlPolicy.allowed(null));
    }

    @Test
    public void refusesTextBeforeTheColonThatIsNotAScheme() {
        // Uri.parse reads the text before the first ':' as the scheme: " https", "/https", …
        for (String u : new String[] {
                " https://example.org", "\thttps://x", "/https://example.org", "?https:x", "#tel:1",
                ":https", "https"}) {
            assertFalse(u, UrlPolicy.allowed(u));
        }
    }
}
