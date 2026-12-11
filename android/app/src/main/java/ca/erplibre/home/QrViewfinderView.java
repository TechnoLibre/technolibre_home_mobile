package ca.erplibre.home;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.util.AttributeSet;
import android.util.TypedValue;
import android.view.View;

/**
 * Overlay of the QR scan screen: dims the camera preview outside a centred
 * square and outlines that square. The square's side is 70 % of the view's
 * shorter side. It only guides the aim: the decoder reads the whole frame.
 */
public class QrViewfinderView extends View {

    private static final float FRAME_RATIO = 0.7f;

    private final Paint dim = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path mask = new Path();
    private final RectF frame = new RectF();
    private final float radius;

    public QrViewfinderView(Context context) {
        this(context, null);
    }

    public QrViewfinderView(Context context, AttributeSet attrs) {
        super(context, attrs);
        float density = getResources().getDisplayMetrics().density;
        radius = 16 * density;
        dim.setColor(0x99000000);
        dim.setStyle(Paint.Style.FILL);
        stroke.setColor(0xFFFFFFFF);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, 3, getResources().getDisplayMetrics()));
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        float side = Math.min(w, h) * FRAME_RATIO;
        float left = (w - side) / 2f;
        float top = (h - side) / 2f;
        frame.set(left, top, left + side, top + side);
        mask.reset();
        mask.setFillType(Path.FillType.EVEN_ODD);
        mask.addRect(0, 0, w, h, Path.Direction.CW);
        mask.addRoundRect(frame, radius, radius, Path.Direction.CW);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        canvas.drawPath(mask, dim);
        canvas.drawRoundRect(frame, radius, radius, stroke);
    }
}
