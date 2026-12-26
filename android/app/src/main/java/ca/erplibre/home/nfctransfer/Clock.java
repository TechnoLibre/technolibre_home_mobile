package ca.erplibre.home.nfctransfer;

/**
 * The time, in milliseconds, that the transfer's timeouts are measured
 * against: SYSTEM on the phone, a clock the test moves by hand in JUnit.
 */
public interface Clock {

    long now();

    Clock SYSTEM = System::currentTimeMillis;
}
