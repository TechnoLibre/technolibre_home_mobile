package ca.erplibre.home;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import com.google.android.gms.tasks.Task;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import org.json.JSONObject;

import java.io.File;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Capacitor plugin reading one QR code through the app's own scan screen,
 * QrScanActivity: a CameraX preview decoded by the ML Kit barcode model
 * bundled in the APK. Nothing is downloaded, Google Play is not involved,
 * and the scan works offline. The screen needs the CAMERA permission
 * (alias "camera"), asked by scan() when it is not granted. decodeImage()
 * reads a QR code from an image file with the same bundled model, on the
 * plugin's own worker thread, without the camera.
 *
 * JavaScript surface:
 *   scan({ labels? }) → { value }   raw text of the first QR code read;
 *       labels { hint, cancel, torchOn, torchOff } are the screen's texts
 *       in the app's language
 *   openAppSettings()               this app's page of the system settings,
 *       where a camera permission refused for good is granted again
 *   decodeImage({ path }) → { text }  text of the first QR code in the image
 *       at path (a file path, or a file: or content: URI), null when it
 *       holds none; rejects "decodeImage failed", never with the cause
 *
 * scan() rejections:
 *   "CANCELLED"      the user left the scan screen
 *   "CAMERA_DENIED"  the permission was refused; the next scan asks again
 *   "CAMERA_BLOCKED" the permission was refused and Android no longer asks:
 *                    only the system settings grant it
 *   "UNAVAILABLE"    no camera, or the camera could not start
 *
 * The scanned or decoded value is never logged: it may carry a pairing token.
 */
@CapacitorPlugin(
        name = "QrScan",
        permissions = {
                @Permission(alias = QrScanPlugin.CAMERA, strings = { Manifest.permission.CAMERA }),
        })
public class QrScanPlugin extends Plugin {

    /** Permission alias of CAMERA. */
    static final String CAMERA = "camera";

    /** Key of the call data holding the camera permission state before the request. */
    private static final String STATE_BEFORE = "_cameraStateBefore";

    /** Worker of decodeImage: reading and decoding a file stays off the Capacitor thread. */
    private final ExecutorService work = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        work.shutdown();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void scan(PluginCall call) {
        PermissionState before = getPermissionState(CAMERA);
        if (before == PermissionState.GRANTED) {
            launch(call);
            return;
        }
        call.getData().put(STATE_BEFORE, before.toString());
        requestPermissionForAlias(CAMERA, call, "cameraPermission");
    }

    /** Follows the permission request: granted starts the scan screen. */
    @PermissionCallback
    private void cameraPermission(PluginCall call) {
        PermissionState state = getPermissionState(CAMERA);
        if (state == PermissionState.GRANTED) {
            launch(call);
            return;
        }
        PermissionState before = PermissionState.byState(call.getString(STATE_BEFORE, "prompt"));
        call.reject("camera permission refused", refusalCode(before, state));
    }

    /**
     * Rejection code of a refused request, from the states before and after
     * it. Capacitor reports DENIED whenever Android shows no rationale after
     * a refusal, which is also the case of a first request whose dialog is
     * dismissed without an answer. Android never blocks on the first request
     * (the "don't ask again" choice comes with the second one), so DENIED
     * after a request made from PROMPT, the state of a permission never
     * asked, still means the next scan asks again.
     */
    static String refusalCode(PermissionState before, PermissionState after) {
        return after == PermissionState.DENIED && before != PermissionState.PROMPT
                ? "CAMERA_BLOCKED"
                : "CAMERA_DENIED";
    }

    /** Starts the scan screen with the caller's labels; a phone without camera rejects UNAVAILABLE. */
    private void launch(PluginCall call) {
        if (!getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            call.reject("no camera", "UNAVAILABLE");
            return;
        }
        Intent intent = new Intent(getContext(), QrScanActivity.class);
        JSObject labels = call.getObject("labels", new JSObject());
        intent.putExtra(QrScanActivity.EXTRA_LABEL_HINT, labels.optString("hint", ""));
        intent.putExtra(QrScanActivity.EXTRA_LABEL_CANCEL, labels.optString("cancel", ""));
        intent.putExtra(QrScanActivity.EXTRA_LABEL_TORCH_ON, labels.optString("torchOn", ""));
        intent.putExtra(QrScanActivity.EXTRA_LABEL_TORCH_OFF, labels.optString("torchOff", ""));
        try {
            startActivityForResult(call, intent, "scanned");
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject("scan screen missing", "UNAVAILABLE");
        }
    }

    /** Turns the scan screen's result into the resolution or rejection of scan(). */
    @ActivityCallback
    private void scanned(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        switch (result.getResultCode()) {
            case Activity.RESULT_OK: {
                String value = data == null ? null : data.getStringExtra(QrScanActivity.EXTRA_VALUE);
                if (value == null || value.isEmpty()) {
                    call.reject("no value", "UNAVAILABLE");
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("value", value);
                call.resolve(ret);
                return;
            }
            case QrScanActivity.RESULT_UNAVAILABLE: {
                String reason = data == null ? null : data.getStringExtra(QrScanActivity.EXTRA_ERROR);
                call.reject(reason != null ? reason : "QR scanner unavailable", "UNAVAILABLE");
                return;
            }
            case QrScanActivity.RESULT_NO_PERMISSION:
                call.reject("camera permission refused", "CAMERA_DENIED");
                return;
            default:
                call.reject("cancelled", "CANCELLED");
        }
    }

    /**
     * Opens this app's page of the system settings; rejects
     * {@code no_settings} without that screen.
     */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no_activity");
            return;
        }
        Intent details = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", activity.getPackageName(), null));
        try {
            activity.startActivity(details);
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("no_settings");
        }
    }

    /**
     * The text of the first QR code in the image at path (a file path, or a
     * file: or content: URI), or null when there is none. The scanner is
     * closed on every path; any failure, an Error such as OutOfMemoryError on
     * a large picture included, rejects "decodeImage failed" and leaves the
     * worker running.
     */
    @PluginMethod
    public void decodeImage(PluginCall call) {
        work.execute(() -> {
            try {
                String path = call.getString("path");
                if (path == null || path.isEmpty()) throw new IllegalArgumentException("path");
                Uri uri = path.startsWith("content:") || path.startsWith("file:")
                        ? Uri.parse(path) : Uri.fromFile(new File(path));
                InputImage image = InputImage.fromFilePath(getContext(), uri);
                final BarcodeScanner scanner = BarcodeScanning.getClient(new BarcodeScannerOptions.Builder()
                        .setBarcodeFormats(Barcode.FORMAT_QR_CODE).build());
                Task<List<Barcode>> task;
                try {
                    task = scanner.process(image);
                } catch (Throwable t) {
                    scanner.close();
                    throw t;
                }
                task.addOnSuccessListener((List<Barcode> codes) -> {
                    String text = null;
                    for (Barcode b : codes) {
                        if (b.getRawValue() != null) {
                            text = b.getRawValue();
                            break;
                        }
                    }
                    JSObject out = new JSObject();
                    out.put("text", text == null ? JSONObject.NULL : text);
                    call.resolve(out);
                    scanner.close();
                }).addOnFailureListener(e -> {
                    call.reject("decodeImage failed");
                    scanner.close();
                });
            } catch (Throwable t) {
                call.reject("decodeImage failed");
            }
        });
    }
}
