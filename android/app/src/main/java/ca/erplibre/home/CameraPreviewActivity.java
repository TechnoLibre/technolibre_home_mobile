package ca.erplibre.home;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.camera2.interop.Camera2CameraInfo;
import androidx.camera.camera2.interop.ExperimentalCamera2Interop;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraInfo;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.CameraState;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.google.common.util.concurrent.ListenableFuture;

import java.util.ArrayList;
import java.util.List;

/**
 * Full-screen live preview of one camera, chosen by its Camera2 id
 * (EXTRA_CAMERA_ID). Only a CameraX Preview is bound, to this activity's
 * lifecycle: CameraX closes the camera when the screen stops (the app goes
 * to the background) and when it finishes, so the camera is never held by
 * a screen nobody sees. No frame is analysed, stored or sent. The screen
 * needs the CAMERA permission, which HardwarePlugin asks before starting it.
 *
 * Results, read by HardwarePlugin.openCameraPreview:
 *   RESULT_OK             the back button or Back
 *   RESULT_UNAVAILABLE    no id, an id CameraX does not list (a depth-only
 *                         or physical camera), a binding failure, or a
 *                         critical error while opening (camera disabled by
 *                         a policy, stream configuration refused, fatal
 *                         error); EXTRA_ERROR says which
 *   RESULT_NO_PERMISSION  started without the CAMERA permission
 *
 * The preview fills the screen under the system bars; only the title and
 * the back button are moved clear of them. The labels come from the caller
 * in the app's language (EXTRA_LABEL_*), English when absent.
 */
public class CameraPreviewActivity extends AppCompatActivity {

    static final String EXTRA_CAMERA_ID = "cameraId";
    static final String EXTRA_LABEL_TITLE = "labelTitle";
    static final String EXTRA_LABEL_BACK = "labelBack";
    static final String EXTRA_ERROR = "error";

    static final int RESULT_UNAVAILABLE = RESULT_FIRST_USER;
    static final int RESULT_NO_PERMISSION = RESULT_FIRST_USER + 1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_camera_preview);
        // Back, like the back button, closes the preview normally.
        setResult(RESULT_OK);

        View title = findViewById(R.id.camera_preview_title);
        View buttons = findViewById(R.id.camera_preview_buttons);
        ViewGroup.MarginLayoutParams titleParams = (ViewGroup.MarginLayoutParams) title.getLayoutParams();
        int titleTop = titleParams.topMargin;
        int padLeft = buttons.getPaddingLeft();
        int padTop = buttons.getPaddingTop();
        int padRight = buttons.getPaddingRight();
        int padBottom = buttons.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.camera_preview_root), (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            titleParams.topMargin = titleTop + bars.top;
            title.setLayoutParams(titleParams);
            buttons.setPadding(padLeft + bars.left, padTop, padRight + bars.right, padBottom + bars.bottom);
            return insets;
        });

        Intent intent = getIntent();
        String cameraId = intent.getStringExtra(EXTRA_CAMERA_ID);
        ((TextView) title).setText(label(intent, EXTRA_LABEL_TITLE, "Camera " + cameraId));
        Button back = findViewById(R.id.camera_preview_back);
        back.setText(label(intent, EXTRA_LABEL_BACK, "Back"));
        back.setOnClickListener(v -> {
            setResult(RESULT_OK);
            finish();
        });

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            setResult(RESULT_NO_PERMISSION);
            finish();
            return;
        }
        if (cameraId == null || cameraId.isEmpty()) {
            unavailable("no camera id");
            return;
        }
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            if (isFinishing() || isDestroyed()) return;
            try {
                bind(future.get(), cameraId);
            } catch (Exception e) {
                unavailable("camera could not start: " + e.getClass().getSimpleName());
            }
        }, ContextCompat.getMainExecutor(this));
    }

    /** The extra {@code key} when non-empty, {@code fallback} otherwise. */
    private static String label(Intent intent, String key, String fallback) {
        String value = intent.getStringExtra(key);
        return value == null || value.isEmpty() ? fallback : value;
    }

    /**
     * Binds a Preview of the camera whose Camera2 id is {@code cameraId} to
     * this activity's lifecycle. CameraX lists only the cameras it can open,
     * so an id it does not list leaves the screen as unavailable. The camera
     * opens after this returns: a CRITICAL error in its state leaves the
     * screen as unavailable too, while a RECOVERABLE one (camera held by
     * another app, too many cameras open) is retried by CameraX itself.
     */
    @OptIn(markerClass = ExperimentalCamera2Interop.class)
    private void bind(ProcessCameraProvider provider, String cameraId) throws Exception {
        CameraSelector selector = new CameraSelector.Builder()
                .addCameraFilter(infos -> {
                    List<CameraInfo> kept = new ArrayList<>();
                    for (CameraInfo info : infos) {
                        if (cameraId.equals(Camera2CameraInfo.from(info).getCameraId())) kept.add(info);
                    }
                    return kept;
                })
                .build();
        if (!provider.hasCamera(selector)) {
            unavailable("camera not available to CameraX");
            return;
        }

        PreviewView previewView = findViewById(R.id.camera_preview_view);
        Preview preview = new Preview.Builder().build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());

        provider.unbindAll();
        Camera camera = provider.bindToLifecycle(this, selector, preview);
        camera.getCameraInfo().getCameraState().observe(this, state -> {
            CameraState.StateError error = state.getError();
            if (error != null && error.getType() == CameraState.ErrorType.CRITICAL) {
                unavailable("camera error " + error.getCode());
            }
        });
    }

    /** Leaves with RESULT_UNAVAILABLE and {@code reason}, unless already leaving. */
    private void unavailable(String reason) {
        if (isFinishing()) return;
        Intent data = new Intent();
        data.putExtra(EXTRA_ERROR, reason);
        setResult(RESULT_UNAVAILABLE, data);
        finish();
    }
}
