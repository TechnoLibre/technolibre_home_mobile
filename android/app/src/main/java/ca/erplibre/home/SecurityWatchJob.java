package ca.erplibre.home;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.util.Log;

/**
 * The daily security check, app closed: once a day, {@link DeviceWatch#check}
 * compares the phone's security settings with the last check, queues the
 * changes for the security log and posts « Alertes de sécurité » for the
 * risky ones. The app writes the queued changes in its log at its next
 * start or return.
 *
 * <p>A JobScheduler job like {@link NoteSyncJob}: persisted, so it comes
 * back after a reboot (RECEIVE_BOOT_COMPLETED), without network
 * constraint, since the check reads only the phone. The check runs on a
 * thread of its own, as it walks the installed packages.
 */
public class SecurityWatchJob extends JobService {

    private static final String TAG = "SecurityWatchJob";

    /** Stable: rescheduling never adds a second job. 4821 to 4825 belong to the other jobs. */
    static final int JOB_ID = 4826;

    static final long PERIOD_MS = 24L * 60 * 60 * 1000;

    /** Schedules the daily check; does nothing when it is already scheduled. */
    public static void schedule(Context c) {
        JobScheduler scheduler = c.getSystemService(JobScheduler.class);
        if (scheduler == null || scheduler.getPendingJob(JOB_ID) != null) return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(c, SecurityWatchJob.class))
            .setPeriodic(PERIOD_MS)
            .setPersisted(true)
            .build();
        try {
            scheduler.schedule(job);
        } catch (IllegalArgumentException | IllegalStateException e) {
            // A job quota reached: the check still runs at each start and return of the app
            Log.w(TAG, "daily check not scheduled: " + e.getClass().getSimpleName());
        }
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        final Context ctx = getApplicationContext();
        new Thread(() -> {
            try {
                DeviceWatch.check(ctx, System.currentTimeMillis());
            } catch (RuntimeException e) {
                Log.w(TAG, "check failed: " + e.getClass().getSimpleName());
            } finally {
                jobFinished(params, false);
            }
        }, "security-watch").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        // Stopped mid-check: run again, the next check reads the settings afresh
        return true;
    }
}
