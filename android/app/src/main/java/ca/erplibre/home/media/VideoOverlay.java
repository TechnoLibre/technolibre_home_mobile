package ca.erplibre.home.media;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageButton;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.core.view.ViewCompat;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import ca.erplibre.home.PipAspect;
import ca.erplibre.home.R;

import java.util.ArrayList;
import java.util.List;

/**
 * The video of the media player, in a native PlayerView above the WebView
 * (the WebView's own player cannot read large content:// files).
 *
 * One FrameLayout host is added to android.R.id.content, above the
 * WebView, and kept at the WebView's position and size by a layout
 * listener on the WebView, so nothing of it covers the system bars or the
 * cutout that the WebView's margins avoid; it clips its child and takes no
 * touch outside it. The host holds one frame, which holds the PlayerView
 * and, for the floating window, a close button and a reduce button in a
 * bar above the video, so no button covers the part that takes the drag
 * and the tap.
 *
 * Modes (apply): "none" hides the host; "inline" places the frame at the
 * page's video box (rectPx, host pixels), without controls; "full" fills
 * the host on black with the player's controls, and Back or the
 * controls' full-screen button returns to the mode before it, said to
 * the listener as by "exit_full"; "floating" is a window of
 * FloatSnap.size, at the top right at first (the bottom holds the page's
 * mini-player and navigation), that the finger drags by its video or its
 * bar and that snaps to the nearer side on release. A tap on it goes full screen
 * (by "tap"); its close button applies "none" (by "close"); its reduce
 * button switches between the two sizes. The listener hears only the
 * changes the overlay makes itself, never those of apply.
 *
 * The video track is disabled exactly while the mode is "none" or the
 * activity is stopped outside picture-in-picture, so a closed video plays
 * as sound only. In picture-in-picture (onPip) the frame fills the host,
 * which follows the WebView to the whole PiP window, with neither the
 * player's controls nor the window's buttons; the mode is kept, and
 * shows again when the PiP ends. A PiP window the person closes (PipExit:
 * the PiP ended and the activity stopped, in either order) applies "none"
 * and tells the listener by "close", like the close button. TalkBack
 * reads the floating PlayerView as video_window, with the actions
 * full_screen, move_left, move_right and reduce_video or enlarge_video;
 * the texts come from PlayerStrings. Inline, the native view is left out
 * of the accessibility tree: the page's labelled box and its full-screen
 * button say the same thing in the page's reading order. Full screen
 * hides the WebView's tree, so TalkBack does not reach the page under the
 * video; leaving full screen, release and a stop outside
 * picture-in-picture give the WebView back its own setting. Main looper
 * only.
 */
@OptIn(markerClass = UnstableApi.class)
final class VideoOverlay {

    /** What the overlay tells the plugin: a mode it entered by itself, and why (tap, close, exit_full). */
    interface Listener {
        void modeChanged(String mode, String by);
    }

    static final String NONE = "none";
    static final String INLINE = "inline";
    static final String FULL = "full";
    static final String FLOATING = "floating";

    private static final int MARGIN_DP = 16;
    private static final int BUTTON_DP = 48;
    /** The buttons' backdrop over the video: black at half opacity. */
    private static final int BUTTON_BACKDROP = 0x80000000;

    private final Activity activity;
    private final View webView;
    private final Player player;
    private final Listener listener;
    private PlayerStrings strings;

    private final ViewGroup content;
    private final FrameLayout host;
    private final FrameLayout frame;
    private final PlayerView view;
    private final ImageButton close;
    private final ImageButton reduce;
    private final OnBackPressedCallback back;
    private final View.OnLayoutChangeListener follow;
    private final Player.Listener sizes;
    private final int margin;
    /** The buttons' side, which is also the height of the floating window's bar. */
    private final int bar;
    private final int slop;
    /** The accessibility actions added to the PlayerView, removed before each new set. */
    private final List<Integer> actions = new ArrayList<>();

    private String mode = NONE;
    /** The mode that leaving full screen returns to. */
    private String beforeFull = NONE;
    /** The page's video box in host pixels {left, top, width, height}; null before the first inline. */
    private int[] rect;
    /** Whether the floating window has its smaller size. */
    private boolean reduced;
    /** Set while the activity is stopped outside picture-in-picture. */
    private boolean hostStopped;
    /** Set while the activity is stopped, in picture-in-picture or not. */
    private boolean activityStopped;
    /** Set while the activity is in picture-in-picture. */
    private boolean pip;
    /** Tells a closed PiP window from one expanded back to the app. */
    private final PipExit pipExit = new PipExit();
    /** False until the constructor ends, so making the overlay changes nothing of the player. */
    private boolean ready;
    /** Set by release: a layout posted before it does nothing. */
    private boolean released;
    /** The floating window's top-left corner in the host; placed is false until it first shows. */
    private int floatX;
    private int floatY;
    private boolean placed;
    /** The WebView's importance for accessibility while full screen hides it; -1 while it is shown. */
    private int pageImportance = -1;
    /** The drag under way: the finger's raw position and the window's corner at the touch. */
    private float downX;
    private float downY;
    private int startX;
    private int startY;

    VideoOverlay(Activity activity, View webView, Player player, PlayerStrings strings, Listener listener) {
        this.activity = activity;
        this.webView = webView;
        this.player = player;
        this.strings = strings;
        this.listener = listener;
        float density = activity.getResources().getDisplayMetrics().density;
        margin = Math.round(MARGIN_DP * density);
        bar = Math.round(BUTTON_DP * density);
        slop = ViewConfiguration.get(activity).getScaledTouchSlop();

        host = new FrameLayout(activity);
        host.setClipChildren(true);
        host.setVisibility(View.GONE);
        frame = new FrameLayout(activity);
        frame.setBackgroundColor(Color.BLACK);
        view = new PlayerView(activity);
        view.setPlayer(player);
        view.setUseController(false);
        view.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        view.setFullscreenButtonClickListener(isFullScreen -> leaveFull());
        view.setOnTouchListener(this::onTouch);
        frame.setOnTouchListener(this::onTouch);
        frame.addView(view, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        close = button(android.R.drawable.ic_menu_close_clear_cancel, bar, Gravity.TOP | Gravity.END);
        close.setOnClickListener(v -> closeWindow());
        reduce = button(R.drawable.ic_video_reduce, bar, Gravity.TOP | Gravity.START);
        reduce.setOnClickListener(v -> setReduced(!reduced));
        host.addView(frame, new FrameLayout.LayoutParams(0, 0, Gravity.TOP | Gravity.START));
        content = activity.findViewById(android.R.id.content);
        content.addView(host, new FrameLayout.LayoutParams(
            webView.getWidth(), webView.getHeight(), Gravity.TOP | Gravity.START));

        back = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                leaveFull();
            }
        };
        if (activity instanceof ComponentActivity) {
            ((ComponentActivity) activity).getOnBackPressedDispatcher().addCallback(back);
        }
        follow = (v, l, t, r, b, ol, ot, or, ob) -> host.post(this::fitHost);
        webView.addOnLayoutChangeListener(follow);
        sizes = new Player.Listener() {
            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                if (FLOATING.equals(mode)) layout();
            }
        };
        player.addListener(sizes);
        fitHost();
        label();
        ready = true;
    }

    /** The view that holds the overlay, for its location in the window. */
    View host() {
        return host;
    }

    /**
     * Whether the host is laid out over the WebView now, so its location in
     * the window is where it shows; a host just made, or hidden while the
     * WebView moved, is placed there at its next layout.
     */
    boolean overWebView() {
        return host.getVisibility() == View.VISIBLE && host.isLaidOut()
            && host.getWidth() == webView.getWidth() && host.getHeight() == webView.getHeight();
    }

    String mode() {
        return mode;
    }

    /** The video's aspect for a PiP window, 16:9 while its size is unknown. */
    PipAspect aspect() {
        return PipAspect.of(videoWidth(), videoHeight());
    }

    boolean reduced() {
        return reduced;
    }

    /** The floating window's size: the smaller one when r; the window stays within the bounds. */
    void setReduced(boolean r) {
        if (reduced == r) return;
        reduced = r;
        label();
        if (FLOATING.equals(mode)) layout();
    }

    /** The texts of the views, as the app last mirrored them. */
    void setStrings(PlayerStrings s) {
        strings = s;
        label();
    }

    /**
     * Shows the video in mode; rectPx is the page's box for "inline"
     * (kept for a later inline without one). Throws
     * IllegalArgumentException for another mode name.
     */
    void apply(String next, int[] rectPx) {
        if (!isMode(next)) throw new IllegalArgumentException("mode");
        if (FULL.equals(next) && !FULL.equals(mode)) beforeFull = mode;
        if (rectPx != null && INLINE.equals(next)) rect = rectPx.clone();
        mode = next;
        layout();
    }

    /**
     * The activity stopped: outside picture-in-picture the video track is
     * disabled and the host hidden, so the sound goes on alone; in PiP that
     * waits for the PiP's end (onPip). The stop that comes with a closed PiP
     * window applies "none" (closeIfDismissed).
     */
    void onHostStop(boolean inPip) {
        pipExit.stopped();
        activityStopped = true;
        if (!inPip) {
            hostStopped = true;
            layout();
        }
        closeIfDismissed();
    }

    /**
     * The activity is visible again: the mode shows as before. A start
     * undoes the stop before it for PipExit, as when the screen turns back
     * on under a PiP window.
     */
    void onHostStart() {
        pipExit.resumed();
        activityStopped = false;
        if (!hostStopped) return;
        hostStopped = false;
        layout();
    }

    /** The activity resumed: a PiP that ended before is an expanded one, not a closed one. */
    void onHostResume() {
        pipExit.resumed();
    }

    /**
     * The activity entered (active) or left picture-in-picture: the frame
     * fills the window, then the mode before shows again, unless the
     * person closed the PiP window. A PiP that ends after the activity
     * stopped leaves it stopped outside PiP: the host stays hidden and the
     * video track disabled, for this mode and any applied before
     * onHostStart.
     */
    void onPip(boolean active) {
        pipExit.pip(active);
        pip = active;
        if (!active) hostStopped = activityStopped;
        layout();
        if (!active) closeIfDismissed();
    }

    /** Takes the overlay out of the window; the player and its track selection stay as they are. */
    void release() {
        released = true;
        hidePage(false);
        player.removeListener(sizes);
        view.setPlayer(null);
        back.remove();
        webView.removeOnLayoutChangeListener(follow);
        content.removeView(host);
    }

    /** A closed PiP window: sound only for this item, said to the listener by "close". */
    private void closeIfDismissed() {
        if (pipExit.dismissed() && !NONE.equals(mode)) {
            apply(NONE, null);
            listener.modeChanged(NONE, "close");
        }
    }

    static boolean isMode(String m) {
        return NONE.equals(m) || INLINE.equals(m) || FULL.equals(m) || FLOATING.equals(m);
    }

    private ImageButton button(int icon, int size, int gravity) {
        ImageButton b = new ImageButton(activity);
        b.setImageResource(icon);
        b.setImageTintList(ColorStateList.valueOf(Color.WHITE));
        b.setBackgroundColor(BUTTON_BACKDROP);
        b.setMinimumWidth(size);
        b.setMinimumHeight(size);
        b.setVisibility(View.GONE);
        frame.addView(b, new FrameLayout.LayoutParams(size, size, gravity));
        return b;
    }

    /** Keeps the host at the WebView's position and size in the content view, then lays the mode out again. */
    private void fitHost() {
        if (released) return;
        int[] web = new int[2];
        webView.getLocationInWindow(web);
        int[] parent = new int[2];
        content.getLocationInWindow(parent);
        int[] at = OverlayRect.offset(web, parent);
        ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) host.getLayoutParams();
        if (lp.width == webView.getWidth() && lp.height == webView.getHeight()
            && lp.leftMargin == at[0] && lp.topMargin == at[1]) return;
        lp.width = webView.getWidth();
        lp.height = webView.getHeight();
        lp.leftMargin = at[0];
        lp.topMargin = at[1];
        host.setLayoutParams(lp);
        layout();
    }

    /** Lays the current mode out; sets the video track, Back, the page's accessibility tree and the actions. */
    private void layout() {
        if (!ready || released) return;
        boolean shown = !NONE.equals(mode) && !hostStopped && (pip || !INLINE.equals(mode) || rect != null);
        soundOnly(NONE.equals(mode) || hostStopped);
        back.setEnabled(FULL.equals(mode) && !hostStopped && !pip);
        hidePage(shown && FULL.equals(mode));
        boolean floating = FLOATING.equals(mode) && !pip;
        close.setVisibility(floating ? View.VISIBLE : View.GONE);
        reduce.setVisibility(floating ? View.VISIBLE : View.GONE);
        if (!shown) {
            host.setVisibility(View.GONE);
            view.setUseController(false);
            label();
            return;
        }
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) frame.getLayoutParams();
        FrameLayout.LayoutParams video = (FrameLayout.LayoutParams) view.getLayoutParams();
        video.topMargin = floating ? bar : 0;
        view.setLayoutParams(video);
        if (pip) {
            lp.width = ViewGroup.LayoutParams.MATCH_PARENT;
            lp.height = ViewGroup.LayoutParams.MATCH_PARENT;
            lp.leftMargin = 0;
            lp.topMargin = 0;
            view.setUseController(false);
        } else if (FULL.equals(mode)) {
            lp.width = ViewGroup.LayoutParams.MATCH_PARENT;
            lp.height = ViewGroup.LayoutParams.MATCH_PARENT;
            lp.leftMargin = 0;
            lp.topMargin = 0;
            view.setUseController(true);
            view.setFullscreenButtonState(true);
        } else if (INLINE.equals(mode)) {
            lp.width = rect[2];
            lp.height = rect[3];
            lp.leftMargin = rect[0];
            lp.topMargin = rect[1];
            view.setUseController(false);
        } else {
            int[] size = FloatSnap.size(boundsW(), boundsH(), videoWidth(), videoHeight(), bar, reduced);
            if (!placed) {
                floatX = boundsW() - size[0] - margin;
                floatY = margin;
                placed = true;
            }
            int[] at = FloatSnap.snap(floatX, floatY, size[0], size[1], boundsW(), boundsH(), margin);
            floatX = at[0];
            floatY = at[1];
            lp.width = size[0];
            lp.height = size[1];
            lp.leftMargin = floatX;
            lp.topMargin = floatY;
            view.setUseController(false);
        }
        frame.setLayoutParams(lp);
        host.setVisibility(View.VISIBLE);
        label();
    }

    /** Disables the video track when on, enables it when off; a change only when it differs. */
    private void soundOnly(boolean on) {
        if (!player.isCommandAvailable(Player.COMMAND_SET_TRACK_SELECTION_PARAMETERS)) return;
        TrackSelectionParameters params = player.getTrackSelectionParameters();
        if (params.disabledTrackTypes.contains(C.TRACK_TYPE_VIDEO) == on) return;
        TrackSelectionParameters.Builder b = params.buildUpon();
        if (on) b.setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, true);
        else b.setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, false);
        player.setTrackSelectionParameters(b.build());
    }

    /**
     * Hides the WebView's accessibility tree when hide, keeping its own
     * setting, and gives that setting back when not.
     */
    private void hidePage(boolean hide) {
        if (hide == (pageImportance >= 0)) return;
        if (hide) {
            pageImportance = webView.getImportantForAccessibility();
            webView.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        } else {
            webView.setImportantForAccessibility(pageImportance);
            pageImportance = -1;
        }
    }

    /** The views' descriptions and the PlayerView's accessibility actions for the current mode. */
    private void label() {
        view.setContentDescription(strings.get("video_window"));
        view.setImportantForAccessibility(INLINE.equals(mode)
            ? View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            : View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        close.setContentDescription(strings.get("close_video"));
        reduce.setContentDescription(reduced ? strings.get("enlarge_video") : strings.get("reduce_video"));
        reduce.setImageResource(reduced ? R.drawable.ic_video_enlarge : R.drawable.ic_video_reduce);
        for (int id : actions) ViewCompat.removeAccessibilityAction(view, id);
        actions.clear();
        if (!FLOATING.equals(mode) || pip) return;
        actions.add(ViewCompat.addAccessibilityAction(view, strings.get("full_screen"), (v, args) -> {
            tap();
            return true;
        }));
        actions.add(ViewCompat.addAccessibilityAction(view, strings.get("move_left"), (v, args) -> {
            moveToEdge(true);
            return true;
        }));
        actions.add(ViewCompat.addAccessibilityAction(view, strings.get("move_right"), (v, args) -> {
            moveToEdge(false);
            return true;
        }));
        actions.add(ViewCompat.addAccessibilityAction(view,
            reduced ? strings.get("enlarge_video") : strings.get("reduce_video"), (v, args) -> {
                setReduced(!reduced);
                return true;
            }));
    }

    /**
     * Drags the floating window by its video or by its bar between the
     * buttons; a tap goes full screen, a release snaps it. Other modes take
     * no touch.
     */
    private boolean onTouch(View v, MotionEvent e) {
        if (!FLOATING.equals(mode) || pip) return false;
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = e.getRawX();
                downY = e.getRawY();
                startX = floatX;
                startY = floatY;
                return true;
            case MotionEvent.ACTION_MOVE:
                moveTo(startX + Math.round(e.getRawX() - downX), startY + Math.round(e.getRawY() - downY));
                return true;
            case MotionEvent.ACTION_UP:
                if (FloatSnap.isTap(e.getRawX() - downX, e.getRawY() - downY, slop,
                    e.getEventTime() - e.getDownTime())) {
                    v.performClick();
                    tap();
                } else {
                    settle();
                }
                return true;
            case MotionEvent.ACTION_CANCEL:
                settle();
                return true;
            default:
                return true;
        }
    }

    /** Follows the finger, the window kept inside the host. */
    private void moveTo(int x, int y) {
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) frame.getLayoutParams();
        floatX = Math.max(0, Math.min(x, boundsW() - lp.width));
        floatY = Math.max(0, Math.min(y, boundsH() - lp.height));
        lp.leftMargin = floatX;
        lp.topMargin = floatY;
        frame.setLayoutParams(lp);
    }

    /** Snaps the window where the finger left it. */
    private void settle() {
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) frame.getLayoutParams();
        int[] at = FloatSnap.snap(floatX, floatY, lp.width, lp.height, boundsW(), boundsH(), margin);
        moveTo(at[0], at[1]);
    }

    /** TalkBack's move: the window against the side asked, at the same height. */
    private void moveToEdge(boolean left) {
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) frame.getLayoutParams();
        int[] at = FloatSnap.toEdge(left, floatY, lp.width, lp.height, boundsW(), boundsH(), margin);
        moveTo(at[0], at[1]);
    }

    /** A person's tap on the window (or TalkBack's full_screen): full screen, said to the listener. */
    private void tap() {
        if (!FLOATING.equals(mode)) return;
        apply(FULL, null);
        listener.modeChanged(FULL, "tap");
    }

    /** The close button: sound only, said to the listener. */
    private void closeWindow() {
        apply(NONE, null);
        listener.modeChanged(NONE, "close");
    }

    /** Back or the controls' full-screen button: the mode before full screen, said to the listener. */
    private void leaveFull() {
        if (!FULL.equals(mode)) return;
        String to = beforeFull;
        apply(to, null);
        listener.modeChanged(to, "exit_full");
    }

    private int boundsW() {
        return webView.getWidth();
    }

    private int boundsH() {
        return webView.getHeight();
    }

    /** The video's display width in pixels, null while unknown. */
    private Integer videoWidth() {
        VideoSize s = player.getVideoSize();
        return s.width > 0 ? Integer.valueOf(Math.round(s.width * s.pixelWidthHeightRatio)) : null;
    }

    private Integer videoHeight() {
        VideoSize s = player.getVideoSize();
        return s.height > 0 ? Integer.valueOf(s.height) : null;
    }
}
