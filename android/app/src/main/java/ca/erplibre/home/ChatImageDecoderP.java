package ca.erplibre.home;

import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.os.Build;

import androidx.annotation.RequiresApi;

import java.io.File;
import java.io.IOException;

/**
 * The Android 9+ (API 28) decoding of ChatFilePlugin.toJpeg, kept out of the
 * plugin class. Capacitor lists a plugin's declared methods by reflection
 * when it registers it, which resolves every parameter type, the synthetic
 * lambda methods' included: an ImageDecoder type in a ChatFilePlugin method
 * throws NoClassDefFoundError below API 28 and stops the app at launch, even
 * behind an SDK_INT check. This class is loaded only when the check passes.
 */
@RequiresApi(Build.VERSION_CODES.P)
final class ChatImageDecoderP {

    private ChatImageDecoderP() {}

    /**
     * The image at source decoded by ImageDecoder (HEIC/HEIF included),
     * upright from its EXIF orientation, into a software bitmap whose long
     * side is fitted to maxPx (ChatImageSize.fit).
     */
    static Bitmap decode(File source, int maxPx) throws IOException {
        return ImageDecoder.decodeBitmap(ImageDecoder.createSource(source), (decoder, info, src) -> {
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            int[] fit = ChatImageSize.fit(info.getSize().getWidth(), info.getSize().getHeight(), maxPx);
            decoder.setTargetSize(fit[0], fit[1]);
        });
    }
}
