package ca.erplibre.home;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.MicrophoneInfo;
import android.os.Build;

import androidx.annotation.RequiresApi;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * The microphones of the phone, for the Micros card of Options ›
 * Ressources › Son et micros.
 *
 * list returns {@code {microphones, source}}. From API 28,
 * AudioManager.getMicrophones gives each microphone with its description,
 * type, address, location, position, orientation, directionality,
 * sensitivity and sound pressure bounds; source is then "microphones".
 * Below API 28, or when getMicrophones throws or lists nothing, the input
 * devices that carry a microphone stand in (HardwareMath.isMicInput) with
 * their type and product name only; source is then "devices". Each entry
 * has {@code deviceId}, the AudioDeviceInfo id MicMeter takes as its
 * preferred device: a MicrophoneInfo's id matches its device's when
 * Android tied them, else the device of the same type and address is
 * taken; null when none is found. {@code place} comes from
 * HardwareMath.micPlaces over the whole list. A value Android does not
 * give is null; a reading that throws drops its own entry only.
 *
 * MicrophoneInfo exists from API 28 only: it is named in {@link Api28}
 * alone, which nothing loads below that level.
 */
final class Microphones {

    private Microphones() {}

    /** The list as the bridge's MicrophonesResult; null without an AudioManager. */
    static JSObject list(AudioManager am) {
        if (am == null) return null;
        AudioDeviceInfo[] inputs = inputs(am);
        List<Entry> entries = null;
        String source = "microphones";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) entries = Api28.microphones(am, inputs);
        if (entries == null || entries.isEmpty()) {
            entries = fromDevices(inputs);
            source = "devices";
        }
        int n = entries.size();
        int[] locations = new int[n];
        float[][] positions = new float[n][];
        float[][] orientations = new float[n][];
        for (int i = 0; i < n; i++) {
            locations[i] = entries.get(i).location;
            positions[i] = entries.get(i).position;
            orientations[i] = entries.get(i).orientation;
        }
        String[] places = HardwareMath.micPlaces(locations, positions, orientations);
        JSArray mics = new JSArray();
        for (int i = 0; i < n; i++) mics.put(entries.get(i).toJson(places[i]));
        JSObject ret = new JSObject();
        ret.put("microphones", mics);
        ret.put("source", source);
        return ret;
    }

    /** The input devices, an empty array when Android refuses the list. */
    static AudioDeviceInfo[] inputs(AudioManager am) {
        try {
            AudioDeviceInfo[] all = am.getDevices(AudioManager.GET_DEVICES_INPUTS);
            return all == null ? new AudioDeviceInfo[0] : all;
        } catch (RuntimeException e) {
            return new AudioDeviceInfo[0];
        }
    }

    /** The input device of {@code id}; null when no input has it. */
    static AudioDeviceInfo input(AudioManager am, int id) {
        for (AudioDeviceInfo d : inputs(am)) {
            if (d.getId() == id) return d;
        }
        return null;
    }

    private static List<Entry> fromDevices(AudioDeviceInfo[] inputs) {
        List<Entry> entries = new ArrayList<>();
        for (AudioDeviceInfo d : inputs) {
            try {
                int type = d.getType();
                if (!HardwareMath.isMicInput(type)) continue;
                Entry e = new Entry();
                e.id = d.getId();
                e.deviceId = d.getId();
                e.type = type;
                CharSequence name = d.getProductName();
                e.description = name == null ? "" : name.toString();
                e.location = HardwareMath.deviceMicLocation(type);
                entries.add(e);
            } catch (RuntimeException ignored) {
                // a device that cannot be read is left out
            }
        }
        return entries;
    }

    /** One microphone as read, before its place is known. */
    static final class Entry {
        int id;
        Integer deviceId;
        int type;
        String description = "";
        String address;
        /** {@code MicrophoneInfo.LOCATION_*}, 0 when unknown. */
        int location;
        float[] position;
        float[] orientation;
        String directionality;
        Double sensitivityDb;
        Double maxSplDb;
        Double minSplDb;

        JSObject toJson(String place) {
            JSObject o = new JSObject();
            o.put("id", id);
            DeviceStatsPlugin.putOrNull(o, "deviceId", deviceId);
            o.put("type", type);
            o.put("kind", HardwareMath.audioKind(type));
            o.put("description", description);
            DeviceStatsPlugin.putOrNull(o, "address", address == null || address.isEmpty() ? null : address);
            DeviceStatsPlugin.putOrNull(o, "location", HardwareMath.micLocation(location));
            o.put("place", place);
            putPoint(o, "position", position);
            putPoint(o, "orientation", orientation);
            DeviceStatsPlugin.putOrNull(o, "directionality", directionality);
            DeviceStatsPlugin.putOrNull(o, "sensitivityDb", sensitivityDb);
            DeviceStatsPlugin.putOrNull(o, "maxSplDb", maxSplDb);
            DeviceStatsPlugin.putOrNull(o, "minSplDb", minSplDb);
            return o;
        }

        private static void putPoint(JSObject o, String key, float[] p) {
            if (p == null) {
                DeviceStatsPlugin.putOrNull(o, key, null);
                return;
            }
            JSObject point = new JSObject();
            point.put("x", Math.round(p[0] * 1000.0) / 1000.0);
            point.put("y", Math.round(p[1] * 1000.0) / 1000.0);
            point.put("z", Math.round(p[2] * 1000.0) / 1000.0);
            o.put(key, point);
        }
    }

    /** The reading through MicrophoneInfo, API 28 and later. */
    @RequiresApi(Build.VERSION_CODES.P)
    static final class Api28 {

        private Api28() {}

        /** The microphones getMicrophones lists; null when it throws. */
        static List<Entry> microphones(AudioManager am, AudioDeviceInfo[] inputs) {
            List<MicrophoneInfo> infos;
            try {
                infos = am.getMicrophones();
            } catch (IOException | RuntimeException e) {
                return null;
            }
            if (infos == null) return null;
            List<Entry> entries = new ArrayList<>();
            for (MicrophoneInfo m : infos) {
                try {
                    entries.add(entry(m, inputs));
                } catch (RuntimeException ignored) {
                    // a microphone that cannot be read is left out
                }
            }
            return entries;
        }

        private static Entry entry(MicrophoneInfo m, AudioDeviceInfo[] inputs) {
            Entry e = new Entry();
            e.id = m.getId();
            e.type = m.getType();
            e.description = m.getDescription() == null ? "" : m.getDescription();
            e.address = m.getAddress();
            e.location = m.getLocation();
            MicrophoneInfo.Coordinate3F p = m.getPosition();
            e.position = p == null ? null : HardwareMath.micPosition(p.x, p.y, p.z);
            MicrophoneInfo.Coordinate3F o = m.getOrientation();
            e.orientation = o == null ? null : HardwareMath.micOrientation(o.x, o.y, o.z);
            e.directionality = HardwareMath.micDirectionality(m.getDirectionality());
            e.sensitivityDb = HardwareMath.micLevel(m.getSensitivity());
            e.maxSplDb = HardwareMath.micLevel(m.getMaxSpl());
            e.minSplDb = HardwareMath.micLevel(m.getMinSpl());
            e.deviceId = deviceOf(m, inputs);
            return e;
        }

        /** The input device of the microphone: same id, else same type and address; null when none. */
        private static Integer deviceOf(MicrophoneInfo m, AudioDeviceInfo[] inputs) {
            for (AudioDeviceInfo d : inputs) {
                if (d.getId() == m.getId()) return d.getId();
            }
            String address = m.getAddress() == null ? "" : m.getAddress();
            for (AudioDeviceInfo d : inputs) {
                String other = d.getAddress() == null ? "" : d.getAddress();
                if (d.getType() == m.getType() && other.equals(address)) return d.getId();
            }
            return null;
        }
    }
}
