package ca.erplibre.home.nfctransfer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;

import org.junit.Test;

public class SafeNameTest {

    private static int utf8(String s) {
        return s.getBytes(StandardCharsets.UTF_8).length;
    }

    private static String repeat(String s, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(s);
        return b.toString();
    }

    private static boolean validUtf16(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (Character.isHighSurrogate(c)) {
                if (i + 1 >= s.length() || !Character.isLowSurrogate(s.charAt(i + 1))) return false;
                i++;
            } else if (Character.isLowSurrogate(c)) {
                return false;
            }
        }
        return true;
    }

    @Test
    public void removes_path_and_controls() {
        assertEquals("etcpasswd", SafeName.display("../../etc/passwd"));
        assertEquals("ab", SafeName.display("a\u0000b"));
        assertEquals("photogpj.exe", SafeName.display("photo\u202Egpj.exe"));
        assertEquals("abcdefghij", SafeName.display("a/b\\c:d*e?f\"g<h>i|j"));
        assertEquals("ab", SafeName.display("a\u007Fb\u0085\u009F"));
        assertEquals("abc", SafeName.display("\u200Ea\u200Fb\u2066\u2069c\uFEFF"));
        assertEquals("a b", SafeName.display("a\u202A\u202D b"));
        assertEquals("CWindows", SafeName.display("C:\\Windows"));
        // A lone surrogate is not a character: it is removed too.
        assertEquals("ab", SafeName.display("a\uD800b"));
    }

    @Test
    public void collapses_and_trims() {
        assertEquals("Chanson Exemple.mp3", SafeName.display("  Chanson \u00A0  Exemple.mp3 . "));
        assertEquals("x", SafeName.display("...x..."));
        assertEquals("", SafeName.display(" . . "));
        assertEquals("", SafeName.display(null));
        // A tab and a newline are control characters: removed, not turned into spaces.
        assertEquals("ab", SafeName.display("a\t\nb"));
    }

    @Test
    public void cuts_on_code_points() {
        String raw = repeat("a", 95) + "\uD83D\uDE00";
        String s = SafeName.display(raw);
        assertEquals(repeat("a", 95), s);
        assertTrue(utf8(s) <= TransferProtocol.MAX_NAME_BYTES);
        assertTrue(validUtf16(s));
        // cut never splits a pair, and keeps whole code points up to the bound.
        String emojis = repeat("\uD83D\uDE00", 30);
        String c = SafeName.cut(emojis, 10);
        assertEquals(repeat("\uD83D\uDE00", 2), c);
        assertTrue(validUtf16(c));
        assertEquals("é", SafeName.cut("éé", 3));
        assertEquals("", SafeName.cut("é", 1));
        assertEquals("abc", SafeName.cut("abc", 3));
    }

    @Test
    public void display_keeps_the_extension_when_cut() {
        String raw = repeat("b", 120) + ".flac";
        String s = SafeName.display(raw);
        assertTrue(s.endsWith(".flac"));
        assertEquals(TransferProtocol.MAX_NAME_BYTES, utf8(s));
        // A cut that ends on spaces or dots trims them before the extension.
        String spaced = repeat("c", 91) + " dddd.mp3";
        String t = SafeName.display(spaced);
        assertEquals(repeat("c", 91) + ".mp3", t);
    }

    @Test
    public void for_save_replaces_extension() {
        assertEquals("Chanson Exemple.m4a", SafeName.forSave("Chanson Exemple.mp4", ".m4a"));
        assertEquals("archive.tar.jpg", SafeName.forSave("archive.tar.gz", ".jpg"));
        assertEquals("fichier-recu.jpg", SafeName.forSave("", ".jpg"));
        assertEquals("fichier-recu.png", SafeName.forSave("...", ".png"));
        assertEquals("photo.jpg", SafeName.forSave("photo", ".jpg"));
        assertEquals("Photo Exemple.jpg", SafeName.forSave("Photo Exemple .jpeg", ".jpg"));
        // More than 10 characters after the dot is not an extension.
        assertEquals("notes.abcdefghijk.png", SafeName.forSave("notes.abcdefghijk", ".png"));
        // An extension is letters and digits only.
        assertEquals("v1.2 final.mp3", SafeName.forSave("v1.2 final", ".mp3"));
        String longName = SafeName.forSave(repeat("é", 70) + ".mp3", ".flac");
        assertTrue(longName.endsWith(".flac"));
        assertTrue(utf8(longName) <= TransferProtocol.MAX_NAME_BYTES);
        assertTrue(validUtf16(longName));
        assertFalse(SafeName.forSave("../x.exe", ".png").contains("/"));
    }

    @Test
    public void nfc_normalised() {
        String s = SafeName.display("e\u0301");
        assertEquals("é", s);
        assertEquals(1, s.codePointCount(0, s.length()));
        assertEquals("\u00E9t\u00E9.mp3", SafeName.forSave("e\u0301te\u0301.wav", ".mp3"));
    }

    @Test
    public void device_bound() {
        assertEquals(repeat("x", 40), SafeName.device(repeat("x", 41)));
        assertEquals("", SafeName.device(""));
        assertEquals("", SafeName.device(null));
        assertEquals("Téléphone Exemple", SafeName.device(" Téléphone\u202E  Exemple\u0000 "));
        assertTrue(utf8(SafeName.device(repeat("é", 30))) <= TransferProtocol.MAX_DEVICE_BYTES);
    }
}
