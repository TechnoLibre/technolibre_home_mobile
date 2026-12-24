package ca.erplibre.home.nfctransfer;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Parcelable;
import android.util.Log;
import android.widget.Toast;

import ca.erplibre.home.MainActivity;
import ca.erplibre.home.R;

import java.util.ArrayList;
import java.util.List;

/**
 * « ERPLibre — envoyer par NFC » in Android's share menu, for one picture
 * or one sound. It shows nothing: a share that ShareForward accepts goes
 * to MainActivity with ShareForward.ACTION, the URI as data and in the
 * ClipData, and the read grant passed on; NfcTransferPlugin keeps it as
 * the pending share and the web layer opens the send screen with it. Any
 * other intent is dropped, a refused share with a short notice. The
 * activity finishes in every case.
 *
 * The forwarded action is not ACTION_SEND, so the send-intent plugin,
 * which copies every ACTION_SEND stream of MainActivity into the app's
 * files, never sees it, and the share path of notes stays as it is. The
 * grant goes with the forwarded intent because a grant made to this
 * activity ends with it. A -PnoNfcTransfer build leaves it out
 * (src/nonfctransfer/AndroidManifest.xml removes its entry).
 */
public final class TransferShareActivity extends Activity {

    private static final String TAG = "TransferShareActivity";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            Intent in = getIntent();
            if (in != null && Intent.ACTION_SEND.equals(in.getAction()) && ShareForward.sendableType(in.getType())) {
                Uri stream = streamOf(in);
                if (stream != null && accepted(in, stream)) {
                    forward(stream);
                } else {
                    Toast.makeText(getApplicationContext(), R.string.nfc_transfer_share_refused, Toast.LENGTH_LONG)
                        .show();
                }
            }
        } catch (RuntimeException e) {
            // The extras come from the sending app: one that throws while unparcelled is dropped.
            Log.w(TAG, "share not forwarded: " + e);
        } finally {
            finish();
        }
    }

    /** ShareForward's checks on the sender's own intent: its grant, the scheme and the provider. */
    private boolean accepted(Intent in, Uri stream) {
        boolean covered = ShareForward.covered(stream.toString(), clipUris(in));
        return ShareForward.readable(stream.getScheme(), stream.getAuthority(), in.getFlags(), covered,
            getPackageName());
    }

    /** MainActivity, brought to the front in its own task, gets the URI with a read grant of its own. */
    private void forward(Uri stream) {
        Intent out = new Intent(ShareForward.ACTION);
        out.setClass(this, MainActivity.class);
        out.setData(stream);
        out.setClipData(ClipData.newRawUri("", stream));
        out.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(out);
    }

    /**
     * EXTRA_STREAM, else the first ClipData item's URI, else null, parsed
     * again from its string form: the checks and the forwarded intent see
     * the URI that MainActivity will open (see ShareForward).
     */
    @SuppressWarnings("deprecation")
    private static Uri streamOf(Intent intent) {
        Parcelable extra = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        Uri raw = null;
        if (extra instanceof Uri) {
            raw = (Uri) extra;
        } else {
            ClipData clip = intent.getClipData();
            if (clip != null && clip.getItemCount() > 0) raw = clip.getItemAt(0).getUri();
        }
        return raw == null ? null : Uri.parse(raw.toString());
    }

    /** The ClipData items' URIs as strings, null for an item without one. */
    private static List<String> clipUris(Intent intent) {
        List<String> out = new ArrayList<>();
        ClipData clip = intent.getClipData();
        for (int i = 0; clip != null && i < clip.getItemCount(); i++) {
            Uri uri = clip.getItemAt(i).getUri();
            out.add(uri == null ? null : uri.toString());
        }
        return out;
    }
}
