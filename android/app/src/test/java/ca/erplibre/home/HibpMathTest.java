package ca.erplibre.home;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * The prefix rule of the leaked password check, and source checks of what
 * only a device runs: which source set names the third-party service, the
 * -PnoHibp flag, and the order of the plugin's refusals.
 */
public class HibpMathTest {

    private static String read(String path) throws IOException {
        return new String(Files.readAllBytes(Paths.get(path)), StandardCharsets.UTF_8);
    }

    private static List<Path> javaFiles(String dir) throws IOException {
        try (Stream<Path> walk = Files.walk(Paths.get(dir))) {
            return walk.filter(p -> p.toString().endsWith(".java")).collect(Collectors.toList());
        }
    }

    @Test
    public void prefix_is_five_uppercase_hex() {
        assertTrue(HibpMath.validPrefix("5BAA6"));
        assertTrue(HibpMath.validPrefix("00000"));
        assertFalse(HibpMath.validPrefix("5baa6"));
        assertFalse(HibpMath.validPrefix("5BAA"));
        assertFalse(HibpMath.validPrefix("5BAA61"));
        assertFalse(HibpMath.validPrefix("5BAG6"));
        assertFalse(HibpMath.validPrefix(""));
        assertFalse(HibpMath.validPrefix(null));
        assertFalse(HibpMath.validPrefix("5BAA6\n"));
    }

    @Test
    public void only_the_hibp_source_set_names_the_service() throws IOException {
        for (String dir : new String[] {"src/main/java", "src/nohibp/java"}) {
            for (Path p : javaFiles(dir)) {
                assertFalse(p.toString(), read(p.toString()).contains("pwnedpasswords"));
            }
        }
        String real = read("src/hibp/java/ca/erplibre/home/HibpRanges.java");
        assertTrue(real.contains("https://api.pwnedpasswords.com/range/"));
        assertTrue(real.contains("\"Add-Padding\", \"true\""));
        String stub = read("src/nohibp/java/ca/erplibre/home/HibpRanges.java");
        assertFalse(stub.contains("okhttp"));
        assertFalse(stub.contains("URL("));
        assertFalse(stub.contains("Socket"));
    }

    @Test
    public void no_hibp_flag_swaps_the_source_set() throws IOException {
        String gradle = read("build.gradle");
        assertTrue(gradle.contains("def hibp = !project.hasProperty('noHibp')"));
        assertTrue(gradle.contains("buildConfigField \"boolean\", \"HIBP\", \"${hibp}\""));
        assertTrue(gradle.contains("addStaticSourceDirectory(hibp ? 'src/hibp/java' : 'src/nohibp/java')"));
    }

    @Test
    public void plugin_enforces_build_and_option() throws IOException {
        String plugin = read("src/main/java/ca/erplibre/home/SecurityPlugin.java");
        int start = plugin.indexOf("public void pwnedRange(");
        assertTrue("pwnedRange exists", start > 0);
        String body = plugin.substring(start, plugin.indexOf("\n    }\n", start));
        int build = body.indexOf("BuildConfig.HIBP");
        int option = body.indexOf("HibpMath.optionOn(");
        int prefix = body.indexOf("HibpMath.validPrefix(");
        int fetch = body.indexOf("HibpRanges.fetch(");
        assertTrue(build > 0);
        assertTrue(option > build);
        assertTrue(prefix > option);
        assertTrue(fetch > prefix);
        assertFalse(body.contains("Log."));
    }
}
