package ca.erplibre.home.media;

/**
 * The permission aliases of the « All phone media » source, by Android
 * version. No Android type.
 *
 * From Android 13 (API 33) the audio files and the video files are read
 * under two permissions of two permission groups, READ_MEDIA_AUDIO
 * (alias AUDIO) and READ_MEDIA_VIDEO (alias VIDEO): Android shows two
 * dialogs and each can be refused alone. Below, READ_EXTERNAL_STORAGE
 * (alias STORAGE) covers both kinds, in one dialog.
 *
 * The « Reçus » source reads the songs of its folder: from Android 10 only
 * the MediaStore rows the app owns (MediaStoreQuery.receivedSelection),
 * which need no permission; below, the files sit in shared storage, where
 * any app with the storage permission may add one, and need
 * READ_EXTERNAL_STORAGE or the WRITE_EXTERNAL_STORAGE grant the NFC
 * reception asks before saving.
 */
final class MediaAccess {

    static final String AUDIO = "audio";
    static final String VIDEO = "video";
    static final String STORAGE = "storage";

    /** First API level with READ_MEDIA_AUDIO and READ_MEDIA_VIDEO. */
    private static final int SPLIT_SDK = 33;

    /** First API level where the app reads its own MediaStore rows without a permission. */
    private static final int OWN_ROWS_SDK = 29;

    private MediaAccess() {}

    /** The alias whose permission reads the audio files on sdk. */
    static String audioAlias(int sdk) {
        return sdk >= SPLIT_SDK ? AUDIO : STORAGE;
    }

    /** The alias whose permission reads the video files on sdk. */
    static String videoAlias(int sdk) {
        return sdk >= SPLIT_SDK ? VIDEO : STORAGE;
    }

    /** Whether the « Reçus » source can be read on sdk with the storage grants given. */
    static boolean receivedReadable(int sdk, boolean readGranted, boolean writeGranted) {
        return sdk >= OWN_ROWS_SDK || readGranted || writeGranted;
    }

    /**
     * Whether the plugin may open MediaStore audio items on sdk: with the
     * audio permission, or wherever the « Reçus » source is readable, so
     * its songs get tags and covers. From Android 10 a caller without the
     * permission is answered its own rows only: another app's item still
     * fails at the provider when it is opened.
     */
    static boolean audioItemsOpen(int sdk, boolean audioGranted, boolean readGranted, boolean writeGranted) {
        return audioGranted || receivedReadable(sdk, readGranted, writeGranted);
    }

    /** The distinct aliases one request asks on sdk: {AUDIO, VIDEO}, or {STORAGE}. */
    static String[] aliasesFor(int sdk) {
        String audio = audioAlias(sdk);
        String video = videoAlias(sdk);
        return audio.equals(video) ? new String[] {audio} : new String[] {audio, video};
    }
}
