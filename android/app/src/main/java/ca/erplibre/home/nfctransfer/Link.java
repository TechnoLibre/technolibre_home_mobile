package ca.erplibre.home.nfctransfer;

import java.io.IOException;

/**
 * One contact between the receiver and a card: reader mode's IsoDep on the
 * phone, a fake over the real sender in JUnit. Any IOException means the
 * contact is over (TagLostException is one); the session it carried waits
 * for the next contact.
 */
public interface Link {

    /**
     * Selects the ERPLibre AID and chooses this contact's frame size (a
     * PROBE in an extended APDU when the reader supports it). A card that
     * answers with anything but an ERPLibre SELECT answer is reported, not
     * thrown: SelectInfo.erplibre is then false.
     */
    SelectInfo select() throws IOException;

    /** The frame size chosen by select: SHORT_FRAME or LARGE_FRAME. */
    int maxFrame();

    /** Sends one frame in one EXCHANGE APDU and answers the frame that came back (status 90 00 stripped). */
    byte[] exchange(byte[] frame) throws IOException;
}
