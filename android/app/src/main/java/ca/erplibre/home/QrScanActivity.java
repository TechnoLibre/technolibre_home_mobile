package ca.erplibre.home;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.Image;
import android.os.Bundle;
import android.util.Size;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ExperimentalGetImage;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.core.TorchState;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Full-screen QR scan: a CameraX preview and an image analysis whose frames
 * go to the ML Kit barcode decoder bundled in the APK, limited to QR codes.
 * Nothing is downloaded and no network is used; the screen needs the CAMERA
 * permission, which QrScanPlugin asks for before starting it.
 *
 * Results, read by QrScanPlugin:
 *   RESULT_OK             EXTRA_VALUE holds the raw text of the first QR
 *                         code read with a non-empty value
 *   RESULT_CANCELED       Cancel or Back
 *   RESULT_UNAVAILABLE    no camera, or the camera could not be bound;
 *                         EXTRA_ERROR says which, without any scanned data
 *   RESULT_NO_PERMISSION  started without the CAMERA permission
 *
 * The analysis keeps only the latest frame and hands one frame at a time to
 * the decoder; QrScanGate lets a single value through, so frames still in
 * flight once a code is read change nothing. The torch button shows only
 * when the camera has a flash unit, and its label follows the torch state
 * CameraX reports, which turns off whenever the camera closes. The preview
 * fills the screen under the system bars; only the hint and the buttons are
 * moved clear of them. The labels come from the caller in the
 * app's language (EXTRA_LABEL_*), English when absent. The scanned value is
 * never logged: it may carry a pairing token.
 */
public class QrScanActivity extends AppCompatActivity {

    static final String EXTRA_VALUE = "value";
    static final String EXTRA_ERROR = "error";
    static final String EXTRA_LABEL_HINT = "labelHint";
    static final String EXTRA_LABEL_CANCEL = "labelCancel";
    static final String EXTRA_LABEL_TORCH_ON = "labelTorchOn";
    static final String EXTRA_LABEL_TORCH_OFF = "labelTorchOff";

    static final int RESULT_UNAVAILABLE = RESULT_FIRST_USER;
    static final int RESULT_NO_PERMISSION = RESULT_FIRST_USER + 1;

    /** Bound of the analysed frame size; a QR code filling the frame needs no more. */
    private static final Size ANALYSIS_SIZE = new Size(1280, 720);

    private final QrScanGate gate = new QrScanGate();
    private final ExecutorService analysisExecutor = Executors.newSingleThreadExecutor();
    private final BarcodeScanner scanner = BarcodeScanning.getClient(
            new BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build());

    private ImageAnalysis analysis;
    private Camera camera;
    private String labelTorchOn;
    private String labelTorchOff;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_qr_scan);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        View hint = findViewById(R.id.qr_scan_hint);
        View buttons = findViewById(R.id.qr_scan_buttons);
        ViewGroup.MarginLayoutParams hintParams = (ViewGroup.MarginLayoutParams) hint.getLayoutParams();
        int hintTop = hintParams.topMargin;
        int padLeft = buttons.getPaddingLeft();
        int padTop = buttons.getPaddingTop();
        int padRight = buttons.getPaddingRight();
        int padBottom = buttons.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.qr_scan_root), (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            hintParams.topMargin = hintTop + bars.top;
            hint.setLayoutParams(hintParams);
            buttons.setPadding(padLeft + bars.left, padTop, padRight + bars.right, padBottom + bars.bottom);
            return insets;
        });

        Intent intent = getIntent();
        ((TextView) hint).setText(label(intent, EXTRA_LABEL_HINT, "Place the QR code inside the frame"));
        Button cancel = findViewById(R.id.qr_scan_cancel);
        cancel.setText(label(intent, EXTRA_LABEL_CANCEL, "Cancel"));
        cancel.setOnClickListener(v -> {
            gate.close();
            setResult(RESULT_CANCELED);
            finish();
        });
        labelTorchOn = label(intent, EXTRA_LABEL_TORCH_ON, "Turn on the light");
        labelTorchOff = label(intent, EXTRA_LABEL_TORCH_OFF, "Turn off the light");

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            gate.close();
            setResult(RESULT_NO_PERMISSION);
            finish();
            return;
        }
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            if (isFinishing() || isDestroyed()) return;
            try {
                bind(future.get());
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
     * Binds the preview and the analysis to this activity's lifecycle, on
     * the back camera or else the front one; the binding ends with the
     * activity. A phone with neither camera leaves as unavailable.
     */
    private void bind(ProcessCameraProvider provider) throws Exception {
        CameraSelector selector;
        if (provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) {
            selector = CameraSelector.DEFAULT_BACK_CAMERA;
        } else if (provider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA)) {
            selector = CameraSelector.DEFAULT_FRONT_CAMERA;
        } else {
            unavailable("no camera");
            return;
        }

        PreviewView previewView = findViewById(R.id.qr_scan_preview);
        Preview preview = new Preview.Builder().build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());

        analysis = new ImageAnalysis.Builder()
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .setResolutionSelector(new ResolutionSelector.Builder()
                        .setResolutionStrategy(new ResolutionStrategy(ANALYSIS_SIZE,
                                ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                        .build())
                .build();
        analysis.setAnalyzer(analysisExecutor, this::analyze);

        provider.unbindAll();
        camera = provider.bindToLifecycle(this, selector, preview, analysis);
        if (camera.getCameraInfo().hasFlashUnit()) {
            Button torch = findViewById(R.id.qr_scan_torch);
            torch.setVisibility(View.VISIBLE);
            camera.getCameraInfo().getTorchState().observe(this, state ->
                    torch.setText(isTorchOn(state) ? labelTorchOff : labelTorchOn));
            torch.setOnClickListener(v -> camera.getCameraControl()
                    .enableTorch(!isTorchOn(camera.getCameraInfo().getTorchState().getValue())));
        }
    }

    private static boolean isTorchOn(Integer state) {
        return state != null && state == TorchState.ON;
    }

    /**
     * Decodes one frame on the analysis thread. The frame stays open until
     * the decoder is done with it, so KEEP_ONLY_LATEST drops the frames that
     * arrive meanwhile. The decoder's listeners run on the main thread.
     */
    @OptIn(markerClass = ExperimentalGetImage.class)
    private void analyze(ImageProxy proxy) {
        Image media = proxy.getImage();
        if (media == null || gate.isDone()) {
            proxy.close();
            return;
        }
        InputImage image = InputImage.fromMediaImage(media, proxy.getImageInfo().getRotationDegrees());
        try {
            scanner.process(image)
                    .addOnSuccessListener(this::onCodes)
                    .addOnCompleteListener(task -> proxy.close());
        } catch (RuntimeException e) {
            // The decoder was closed while the screen was leaving.
            proxy.close();
        }
    }

    /** Delivers the first code whose value passes the gate, and leaves. */
    private void onCodes(List<Barcode> codes) {
        for (Barcode code : codes) {
            String raw = code.getRawValue();
            if (gate.offer(raw)) {
                Intent data = new Intent();
                data.putExtra(EXTRA_VALUE, raw);
                setResult(RESULT_OK, data);
                finish();
                return;
            }
        }
    }

    /** Leaves with RESULT_UNAVAILABLE and {@code reason}, unless a result is already set. */
    private void unavailable(String reason) {
        if (!gate.offer(reason)) return;
        Intent data = new Intent();
        data.putExtra(EXTRA_ERROR, reason);
        setResult(RESULT_UNAVAILABLE, data);
        finish();
    }

    @Override
    protected void onDestroy() {
        gate.close();
        if (analysis != null) analysis.clearAnalyzer();
        scanner.close();
        analysisExecutor.shutdown();
        super.onDestroy();
    }
}
