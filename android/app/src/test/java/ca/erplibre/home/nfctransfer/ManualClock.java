package ca.erplibre.home.nfctransfer;

/** A clock that moves only when the test calls advance. */
final class ManualClock implements Clock {

    private long now;

    ManualClock(long start) {
        now = start;
    }

    @Override
    public synchronized long now() {
        return now;
    }

    synchronized void advance(long ms) {
        now += ms;
    }
}
