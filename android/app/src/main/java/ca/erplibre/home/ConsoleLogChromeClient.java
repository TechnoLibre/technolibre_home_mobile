package ca.erplibre.home;

import android.util.Log;
import android.webkit.ConsoleMessage;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

/**
 * Capacitor's chrome client, except that the web console reaches logcat
 * through android.util.Log instead of Capacitor's Logger.
 *
 * capacitor.config.json sets android.loggingBehavior to "none". That one
 * flag gates every Capacitor Logger line: the per-call "methodData" dump
 * (whole Filesystem payloads, SecureStorage values), the bridge's JS echo
 * of each call and result, and the forwarding of console.* to logcat.
 * This client puts the last one back, under the same tag and format, so
 * the app's own console messages and errors stay in logcat while plugin
 * payloads do not. MainActivity installs it on debuggable builds only,
 * which is when Capacitor's default behaviour logged at all.
 */
public class ConsoleLogChromeClient extends BridgeWebChromeClient {

    static final String TAG = "Capacitor/Console";

    public ConsoleLogChromeClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
        String message = consoleMessage.message();
        if (message == null || !isValidMsg(message)) {
            return true;
        }
        String line = String.format(
            "File: %s - Line %d - Msg: %s",
            consoleMessage.sourceId(),
            consoleMessage.lineNumber(),
            message
        );
        switch (consoleMessage.messageLevel()) {
            case ERROR:
                Log.e(TAG, line);
                break;
            case WARNING:
                Log.w(TAG, line);
                break;
            case TIP:
                Log.d(TAG, line);
                break;
            default:
                Log.i(TAG, line);
        }
        return true;
    }
}
