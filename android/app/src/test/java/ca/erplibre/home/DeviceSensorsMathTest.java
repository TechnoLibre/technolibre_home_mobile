package ca.erplibre.home;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * DeviceSensorsMath turns raw Android readings (battery extras, Wi-Fi
 * RSSI and frequency, telephony network types, /sys GPU counters, sensor
 * types) into the values and labels DeviceStatsPlugin resolves, and paces
 * the live sensor events.
 */
public class DeviceSensorsMathTest {

    private static final double EPS = 1e-9;

    @Test
    public void battery_percent_scales_the_level_and_rejects_missing_extras() {
        assertEquals(Integer.valueOf(57), DeviceSensorsMath.batteryPercent(57, 100));
        assertEquals(Integer.valueOf(50), DeviceSensorsMath.batteryPercent(128, 256));
        assertEquals(Integer.valueOf(100), DeviceSensorsMath.batteryPercent(300, 255));
        assertNull(DeviceSensorsMath.batteryPercent(-1, 100));
        assertNull(DeviceSensorsMath.batteryPercent(50, 0));
    }

    @Test
    public void charging_covers_charging_and_full() {
        assertTrue(DeviceSensorsMath.isCharging(2));
        assertTrue(DeviceSensorsMath.isCharging(5));
        assertFalse(DeviceSensorsMath.isCharging(3));
        assertFalse(DeviceSensorsMath.isCharging(4));
        assertFalse(DeviceSensorsMath.isCharging(1));
    }

    @Test
    public void plugged_label_names_each_power_source() {
        assertEquals("none", DeviceSensorsMath.pluggedLabel(0));
        assertEquals("ac", DeviceSensorsMath.pluggedLabel(1));
        assertEquals("usb", DeviceSensorsMath.pluggedLabel(2));
        assertEquals("wireless", DeviceSensorsMath.pluggedLabel(4));
        assertEquals("dock", DeviceSensorsMath.pluggedLabel(8));
        assertEquals("unknown", DeviceSensorsMath.pluggedLabel(-1));
    }

    @Test
    public void health_label_names_each_battery_health() {
        assertEquals("unknown", DeviceSensorsMath.healthLabel(1));
        assertEquals("good", DeviceSensorsMath.healthLabel(2));
        assertEquals("overheat", DeviceSensorsMath.healthLabel(3));
        assertEquals("dead", DeviceSensorsMath.healthLabel(4));
        assertEquals("over_voltage", DeviceSensorsMath.healthLabel(5));
        assertEquals("failure", DeviceSensorsMath.healthLabel(6));
        assertEquals("cold", DeviceSensorsMath.healthLabel(7));
        assertEquals("unknown", DeviceSensorsMath.healthLabel(42));
    }

    @Test
    public void temperature_is_in_tenths_of_a_degree() {
        assertEquals(31.5, DeviceSensorsMath.celsiusFromTenths(315), EPS);
        assertEquals(-2.0, DeviceSensorsMath.celsiusFromTenths(-20), EPS);
        assertNull(DeviceSensorsMath.celsiusFromTenths(Integer.MIN_VALUE));
    }

    @Test
    public void voltage_in_volts_becomes_millivolts() {
        assertEquals(Integer.valueOf(4012), DeviceSensorsMath.millivolts(4012));
        assertEquals(Integer.valueOf(4000), DeviceSensorsMath.millivolts(4));
        assertNull(DeviceSensorsMath.millivolts(0));
        assertNull(DeviceSensorsMath.millivolts(-1));
    }

    @Test
    public void thermal_label_names_each_status() {
        String[] labels = {"none", "light", "moderate", "severe", "critical", "emergency", "shutdown"};
        for (int i = 0; i < labels.length; i++) {
            assertEquals(labels[i], DeviceSensorsMath.thermalLabel(i));
        }
        assertNull(DeviceSensorsMath.thermalLabel(-1));
        assertNull(DeviceSensorsMath.thermalLabel(7));
    }

    @Test
    public void wifi_level_maps_rssi_to_five_steps() {
        assertEquals(0, DeviceSensorsMath.wifiSignalLevel(-127));
        assertEquals(0, DeviceSensorsMath.wifiSignalLevel(-100));
        assertEquals(0, DeviceSensorsMath.wifiSignalLevel(-90));
        assertEquals(2, DeviceSensorsMath.wifiSignalLevel(-70));
        assertEquals(3, DeviceSensorsMath.wifiSignalLevel(-60));
        assertEquals(4, DeviceSensorsMath.wifiSignalLevel(-55));
        assertEquals(4, DeviceSensorsMath.wifiSignalLevel(-30));
    }

    @Test
    public void wifi_band_follows_the_frequency() {
        assertEquals("2.4 GHz", DeviceSensorsMath.wifiBand(2412));
        assertEquals("5 GHz", DeviceSensorsMath.wifiBand(5180));
        assertEquals("5 GHz", DeviceSensorsMath.wifiBand(5885));
        assertEquals("6 GHz", DeviceSensorsMath.wifiBand(5955));
        assertEquals("60 GHz", DeviceSensorsMath.wifiBand(60480));
        assertNull(DeviceSensorsMath.wifiBand(-1));
        assertNull(DeviceSensorsMath.wifiBand(0));
    }

    @Test
    public void ssid_loses_its_quotes_and_the_redacted_placeholder() {
        assertEquals("Home", DeviceSensorsMath.cleanSsid("\"Home\""));
        assertEquals("0a1b2c", DeviceSensorsMath.cleanSsid("0a1b2c"));
        assertNull(DeviceSensorsMath.cleanSsid("<unknown ssid>"));
        assertNull(DeviceSensorsMath.cleanSsid("\"\""));
        assertNull(DeviceSensorsMath.cleanSsid(""));
        assertNull(DeviceSensorsMath.cleanSsid(null));
    }

    @Test
    public void cell_network_type_gives_its_name_and_generation() {
        assertEquals("LTE", DeviceSensorsMath.cellTypeName(13));
        assertEquals("4G", DeviceSensorsMath.cellGeneration(13));
        assertEquals("NR", DeviceSensorsMath.cellTypeName(20));
        assertEquals("5G", DeviceSensorsMath.cellGeneration(20));
        assertEquals("HSPA+", DeviceSensorsMath.cellTypeName(15));
        assertEquals("3G", DeviceSensorsMath.cellGeneration(15));
        assertEquals("EDGE", DeviceSensorsMath.cellTypeName(2));
        assertEquals("2G", DeviceSensorsMath.cellGeneration(2));
        assertEquals("IWLAN", DeviceSensorsMath.cellTypeName(18));
        assertNull(DeviceSensorsMath.cellGeneration(18));
        assertNull(DeviceSensorsMath.cellTypeName(0));
        assertNull(DeviceSensorsMath.cellGeneration(0));
        assertNull(DeviceSensorsMath.cellTypeName(99));
    }

    @Test
    public void gpu_busy_reads_a_percentage_file() {
        assertEquals(37.0, DeviceSensorsMath.gpuBusyPercent("37 %\n"), EPS);
        assertEquals(12.0, DeviceSensorsMath.gpuBusyPercent("12"), EPS);
        assertEquals(100.0, DeviceSensorsMath.gpuBusyPercent("140"), EPS);
    }

    @Test
    public void gpu_busy_reads_a_busy_total_counter_pair() {
        assertEquals(25.0, DeviceSensorsMath.gpuBusyPercent("  250  1000\n"), EPS);
        assertEquals(33.3, DeviceSensorsMath.gpuBusyPercent("1 3"), EPS);
        assertEquals(0.0, DeviceSensorsMath.gpuBusyPercent("0 0"), EPS);
    }

    @Test
    public void gpu_busy_is_null_when_the_file_says_nothing_usable() {
        assertNull(DeviceSensorsMath.gpuBusyPercent(null));
        assertNull(DeviceSensorsMath.gpuBusyPercent(""));
        assertNull(DeviceSensorsMath.gpuBusyPercent("busy"));
        assertNull(DeviceSensorsMath.gpuBusyPercent("1 2 3"));
        assertNull(DeviceSensorsMath.gpuBusyPercent("-5"));
    }

    @Test
    public void sensor_unit_follows_the_type() {
        assertEquals("m/s²", DeviceSensorsMath.sensorUnit(1));
        assertEquals("µT", DeviceSensorsMath.sensorUnit(2));
        assertEquals("rad/s", DeviceSensorsMath.sensorUnit(4));
        assertEquals("lx", DeviceSensorsMath.sensorUnit(5));
        assertEquals("hPa", DeviceSensorsMath.sensorUnit(6));
        assertEquals("cm", DeviceSensorsMath.sensorUnit(8));
        assertEquals("%", DeviceSensorsMath.sensorUnit(12));
        assertEquals("°C", DeviceSensorsMath.sensorUnit(13));
        assertEquals("", DeviceSensorsMath.sensorUnit(11));
        assertEquals("", DeviceSensorsMath.sensorUnit(65536));
    }

    @Test
    public void sensor_interval_is_capped_at_five_per_second() {
        assertEquals(200, DeviceSensorsMath.sensorIntervalMs(5));
        assertEquals(200, DeviceSensorsMath.sensorIntervalMs(50));
        assertEquals(1000, DeviceSensorsMath.sensorIntervalMs(1));
        assertEquals(2000, DeviceSensorsMath.sensorIntervalMs(0.5));
        assertEquals(200, DeviceSensorsMath.sensorIntervalMs(0));
        assertEquals(200, DeviceSensorsMath.sensorIntervalMs(-3));
        assertEquals(200, DeviceSensorsMath.sensorIntervalMs(Double.NaN));
    }

    @Test
    public void due_lets_the_first_event_through_then_paces_the_next() {
        assertTrue(DeviceSensorsMath.due(-1, 1000, 200));
        assertFalse(DeviceSensorsMath.due(1000, 1199, 200));
        assertTrue(DeviceSensorsMath.due(1000, 1200, 200));
    }
}
