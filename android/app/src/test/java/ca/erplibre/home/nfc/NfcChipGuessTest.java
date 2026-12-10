package ca.erplibre.home.nfc;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * The chip name shown for a tag: NTAG21x from the storage-size byte of the
 * GET_VERSION response, otherwise the family named by the tag's techs.
 */
public class NfcChipGuessTest {

    private static final String[] ULTRALIGHT = {"NfcA", "MifareUltralight", "Ndef"};

    private static byte[] version(int storageSize) {
        return new byte[] {0x00, 0x04, 0x04, 0x02, 0x01, 0x00, (byte) storageSize, 0x03};
    }

    @Test
    public void storage_size_0x11_is_ntag215() {
        assertEquals("NTAG215", NfcChipGuess.guess(ULTRALIGHT, version(0x11), (short) 0));
    }

    @Test
    public void storage_size_0x0f_is_ntag213() {
        assertEquals("NTAG213", NfcChipGuess.guess(ULTRALIGHT, version(0x0F), (short) 0));
    }

    @Test
    public void storage_size_0x13_is_ntag216() {
        assertEquals("NTAG216", NfcChipGuess.guess(ULTRALIGHT, version(0x13), (short) 0));
    }

    @Test
    public void ultralight_without_version_is_mifare_ultralight() {
        assertEquals("MIFARE Ultralight", NfcChipGuess.guess(ULTRALIGHT, null, (short) 0));
    }

    @Test
    public void mifare_classic_tech_is_mifare_classic() {
        assertEquals("MIFARE Classic",
            NfcChipGuess.guess(new String[] {"NfcA", "MifareClassic"}, null, (short) 0x08));
    }

    @Test
    public void nfcv_tech_is_iso_15693() {
        assertEquals("ISO 15693", NfcChipGuess.guess(new String[] {"NfcV"}, null, (short) 0));
    }

    @Test
    public void other_techs_are_unknown() {
        assertEquals("unknown", NfcChipGuess.guess(new String[] {"IsoDep"}, null, (short) 0));
    }
}
