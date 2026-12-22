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
 */
final class MediaAccess {

    static final String AUDIO = "audio";
    static final String VIDEO = "video";
    static final String STORAGE = "storage";

    /** First API level with READ_MEDIA_AUDIO and READ_MEDIA_VIDEO. */
    private static final int SPLIT_SDK = 33;

    private MediaAccess() {}

    /** The alias whose permission reads the audio files on sdk. */
    static String audioAlias(int sdk) {
        return sdk >= SPLIT_SDK ? AUDIO : STORAGE;
    }

    /** The alias whose permission reads the video files on sdk. */
    static String videoAlias(int sdk) {
        return sdk >= SPLIT_SDK ? VIDEO : STORAGE;
    }

    /** The distinct aliases one request asks on sdk: {AUDIO, VIDEO}, or {STORAGE}. */
    static String[] aliasesFor(int sdk) {
        String audio = audioAlias(sdk);
        String video = videoAlias(sdk);
        return audio.equals(video) ? new String[] {audio} : new String[] {audio, video};
    }
}
