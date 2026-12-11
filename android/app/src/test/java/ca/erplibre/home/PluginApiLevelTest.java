package ca.erplibre.home;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.Plugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

import javax.xml.parsers.SAXParserFactory;

import org.junit.Assume;
import org.junit.BeforeClass;
import org.junit.Test;
import org.xml.sax.Attributes;
import org.xml.sax.helpers.DefaultHandler;

/**
 * No Capacitor plugin of the app names, in a member's signature, an Android
 * class that appears after minSdk.
 *
 * Capacitor's Plugin.initializeActivityLaunchers calls getDeclaredMethods on
 * the plugin class and each superclass when the plugin is registered, which
 * resolves every parameter and return type, those of private and synthetic
 * lambda methods included. Below the class's API level that throws
 * NoClassDefFoundError and the app stops at launch, whatever SDK_INT check
 * guards the call. The test finds every Plugin subclass of ca.erplibre.home
 * (registered statically or by name in MainActivity alike) and walks its
 * declared methods, constructors, fields and supertypes up to the first
 * class outside the app. The level of each Android class comes from the
 * compile platform's api-versions.xml and minSdk from the build, both passed
 * by app/build.gradle; without them the test is skipped.
 */
public class PluginApiLevelTest {

    private static final String PACKAGE = "ca.erplibre.home";

    /** Android class name (Class.getName form) → API level it appears in. */
    private static Map<String, Integer> since;
    private static int minSdk;

    @BeforeClass
    public static void readApiVersions() throws Exception {
        String xml = System.getProperty("erplibre.apiVersionsXml");
        String min = System.getProperty("erplibre.minSdk");
        Assume.assumeTrue("erplibre.apiVersionsXml / erplibre.minSdk not set (run through Gradle)",
            xml != null && min != null);
        File file = new File(xml);
        // Run through Gradle, a missing file is a broken setup, not a reason to skip
        assertTrue("api-versions.xml absent: " + file, file.isFile());
        minSdk = Integer.parseInt(min);
        since = new HashMap<>();
        try (InputStream in = new FileInputStream(file)) {
            SAXParserFactory.newInstance().newSAXParser().parse(in, new DefaultHandler() {
                @Override
                public void startElement(String uri, String local, String qName, Attributes a) {
                    if (!"class".equals(qName)) return;
                    String level = a.getValue("since");
                    since.put(a.getValue("name").replace('/', '.'),
                        level == null ? 1 : Integer.parseInt(level));
                }
            });
        }
    }

    @Test
    public void findsThePlugins() throws Exception {
        List<Class<?>> plugins = plugins();
        assertTrue(plugins.contains(ChatFilePlugin.class));
        assertTrue(plugins.contains(ca.erplibre.home.share.NoteSharePlugin.class));
        assertTrue("plugins found: " + plugins.size(), plugins.size() >= 10);
    }

    @Test
    public void flagsAnApiLevelAboveMinSdk() {
        List<String> hits = new ArrayList<>();
        check(TooNew.class, hits);
        assertFalse("ImageDecoder (API 28) must be flagged", hits.isEmpty());
    }

    @Test
    public void pluginSignaturesNameNoClassAboveMinSdk() throws Exception {
        List<String> hits = new ArrayList<>();
        for (Class<?> plugin : plugins()) {
            for (Class<?> c = plugin; c != null && c.getName().startsWith(PACKAGE + "."); c = c.getSuperclass()) {
                check(c, hits);
            }
        }
        assertTrue("Android types above minSdk " + minSdk + " in plugin signatures"
            + " (Capacitor's getDeclaredMethods throws NoClassDefFoundError at launch;"
            + " move the code to a separate class):\n" + String.join("\n", hits),
            hits.isEmpty());
    }

    /** Adds to hits a line per member or supertype of c that names a class above minSdk. */
    private static void check(Class<?> c, List<String> hits) {
        flag(c, "extends", c.getSuperclass(), hits);
        for (Class<?> i : c.getInterfaces()) flag(c, "implements", i, hits);
        for (Method m : c.getDeclaredMethods()) {
            flag(c, m.toString(), m.getReturnType(), hits);
            for (Class<?> t : m.getParameterTypes()) flag(c, m.toString(), t, hits);
            for (Class<?> t : m.getExceptionTypes()) flag(c, m.toString(), t, hits);
        }
        for (Constructor<?> k : c.getDeclaredConstructors()) {
            for (Class<?> t : k.getParameterTypes()) flag(c, k.toString(), t, hits);
        }
        for (Field f : c.getDeclaredFields()) flag(c, f.toString(), f.getType(), hits);
    }

    private static void flag(Class<?> owner, String member, Class<?> type, List<String> hits) {
        if (type == null) return;
        while (type.isArray()) type = type.getComponentType();
        Integer level = since.get(type.getName());
        if (level != null && level > minSdk) {
            hits.add(owner.getName() + " | " + member + " | " + type.getName() + " | API " + level);
        }
    }

    /** Every concrete or abstract Plugin subclass compiled in ca.erplibre.home and its subpackages. */
    private static List<Class<?>> plugins() throws Exception {
        URL root = ChatFilePlugin.class.getProtectionDomain().getCodeSource().getLocation();
        File location = new File(root.toURI());
        TreeSet<String> names = new TreeSet<>();
        String prefix = PACKAGE.replace('.', '/') + "/";
        if (location.isDirectory()) {
            collect(new File(location, prefix), PACKAGE, names);
        } else {
            try (JarFile jar = new JarFile(location)) {
                for (JarEntry e : Collections.list(jar.entries())) {
                    String n = e.getName();
                    if (n.startsWith(prefix) && n.endsWith(".class")) {
                        names.add(n.substring(0, n.length() - 6).replace('/', '.'));
                    }
                }
            }
        }
        List<Class<?>> plugins = new ArrayList<>();
        for (String name : names) {
            Class<?> c = Class.forName(name, false, loader());
            if (Plugin.class.isAssignableFrom(c)) plugins.add(c);
        }
        assertFalse("no plugin class found under " + location, plugins.isEmpty());
        return plugins;
    }

    private static void collect(File dir, String pkg, TreeSet<String> names) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            String n = f.getName();
            if (f.isDirectory()) collect(f, pkg + "." + n, names);
            else if (n.endsWith(".class")) names.add(pkg + "." + n.substring(0, n.length() - 6));
        }
    }

    private static ClassLoader loader() {
        return PluginApiLevelTest.class.getClassLoader();
    }

    /** A member naming an API 28 class: the case the check must flag. */
    @SuppressWarnings("unused")
    private static final class TooNew {
        private static void decode(android.graphics.ImageDecoder.Source source) {}
    }
}
