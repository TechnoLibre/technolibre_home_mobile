package ca.erplibre.home.nfc;

/**
 * Names the chip of a tag from facts Android reports, without Android
 * types so it runs under JUnit.
 *
 * <p>An NTAG21x answers the GET_VERSION command (0x60) with 8 bytes whose
 * byte at index 6 is the storage size: 0x0F for NTAG213, 0x11 for
 * NTAG215, 0x13 for NTAG216. A MifareUltralight tag without that answer
 * stays "MIFARE Ultralight". Other families come from the tech list.
 */
public final class NfcChipGuess {

    public static final String UNKNOWN = "unknown";

    private static final int STORAGE_SIZE_INDEX = 6;

    private NfcChipGuess() {}

    /**
     * @param techs simple class names of {@code Tag.getTechList()}
     * @param getVersionResponse the GET_VERSION answer, or null when the
     *     command was not sent or failed
     * @param sak the NfcA SAK byte; accepted for callers, the tech list
     *     already separates the families named here
     * @return the chip name, or {@link #UNKNOWN}
     */
    public static String guess(String[] techs, byte[] getVersionResponse, short sak) {
        if (getVersionResponse != null && getVersionResponse.length > STORAGE_SIZE_INDEX) {
            switch (getVersionResponse[STORAGE_SIZE_INDEX]) {
                case 0x0F:
                    return "NTAG213";
                case 0x11:
                    return "NTAG215";
                case 0x13:
                    return "NTAG216";
                default:
                    break;
            }
        }
        if (has(techs, "MifareUltralight")) return "MIFARE Ultralight";
        if (has(techs, "MifareClassic")) return "MIFARE Classic";
        if (has(techs, "NfcV")) return "ISO 15693";
        return UNKNOWN;
    }

    private static boolean has(String[] techs, String name) {
        if (techs == null) return false;
        for (String t : techs) {
            if (name.equals(t)) return true;
        }
        return false;
    }
}
