package ca.erplibre.home;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ModelImportTest {

    private static final String[] NAMES = {
        "encoder.onnx", "decoder.onnx", "source.spm", "target.spm",
    };

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static byte[] utf8(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static void write(File f, String content) throws IOException {
        //noinspection ResultOfMethodCallIgnored
        f.getParentFile().mkdirs();
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(utf8(content));
        }
    }

    private static String read(File f) throws IOException {
        return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
    }

    /** A zip holding each (path, content) pair, in order. */
    private static byte[] zip(String... pathsAndContents) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream out = new ZipOutputStream(bytes)) {
            for (int i = 0; i < pathsAndContents.length; i += 2) {
                out.putNextEntry(new ZipEntry(pathsAndContents[i]));
                out.write(utf8(pathsAndContents[i + 1]));
                out.closeEntry();
            }
        }
        return bytes.toByteArray();
    }

    private static File staging(File f) {
        return new File(f.getPath() + ".import");
    }

    /** Every regular file under root. */
    private static List<File> filesUnder(File root) {
        List<File> out = new ArrayList<>();
        File[] children = root.listFiles();
        if (children == null) return out;
        for (File c : children) {
            if (c.isDirectory()) out.addAll(filesUnder(c));
            else out.add(c);
        }
        return out;
    }

    // ── Whisper ──────────────────────────────────────────────────────────────

    @Test
    public void aWhisperFileWithTheMagicBecomesTheModel() throws Exception {
        byte[] model = new byte[20];
        model[0] = 0x6c; model[1] = 0x6d; model[2] = 0x67; model[3] = 0x67;
        for (int i = 4; i < model.length; i++) model[i] = (byte) i;
        File target = new File(tmp.getRoot(), "whisper/ggml-base.bin");

        ModelImport.importWhisper(new ByteArrayInputStream(model), target);

        assertArrayEquals(model, Files.readAllBytes(target.toPath()));
        assertFalse(staging(target).exists());
        assertFalse(new File(staging(target).getPath() + ".part").exists());
    }

    @Test
    public void wrongMagicIsRefusedAndLeavesTheOldModel() throws Exception {
        File target = new File(tmp.getRoot(), "whisper/ggml-base.bin");
        write(target, "old");

        try {
            ModelImport.importWhisper(new ByteArrayInputStream(utf8("<html>")), target);
            fail("expected IOException");
        } catch (IOException e) {
            assertEquals("not a whisper.cpp model", e.getMessage());
        }

        assertEquals("old", read(target));
        assertFalse(staging(target).exists());
        assertFalse(new File(staging(target).getPath() + ".part").exists());
    }

    @Test
    public void aFileShorterThanTheMagicIsRefused() throws Exception {
        File target = new File(tmp.getRoot(), "whisper/ggml-tiny.bin");

        try {
            ModelImport.importWhisper(new ByteArrayInputStream(new byte[] {0x6c, 0x6d}), target);
            fail("expected IOException");
        } catch (IOException e) {
            assertEquals("not a whisper.cpp model", e.getMessage());
        }

        assertFalse(target.exists());
        assertFalse(staging(target).exists());
    }

    // ── MarianMT ─────────────────────────────────────────────────────────────

    @Test
    public void aZipWithTheFourNamesInASubfolderBecomesTheModel() throws Exception {
        File dir = new File(tmp.getRoot(), "marian/fr-en-tiny");
        byte[] z = zip(
            "opus/encoder.onnx", "enc",
            "opus/decoder.onnx", "dec",
            "opus/source.spm", "src",
            "opus/target.spm", "tgt",
            "README.md", "readme");

        ModelImport.importMarianZip(new ByteArrayInputStream(z), dir, NAMES);

        assertEquals("enc", read(new File(dir, "encoder.onnx")));
        assertEquals("dec", read(new File(dir, "decoder.onnx")));
        assertEquals("src", read(new File(dir, "source.spm")));
        assertEquals("tgt", read(new File(dir, "target.spm")));
        assertFalse(new File(dir, "README.md").exists());
        String[] listed = dir.list();
        assertTrue(listed != null);
        Arrays.sort(listed);
        assertArrayEquals(new String[] {"decoder.onnx", "encoder.onnx", "source.spm", "target.spm"}, listed);
        assertFalse(staging(dir).exists());
    }

    @Test
    public void aNewZipReplacesTheOldModel() throws Exception {
        File dir = new File(tmp.getRoot(), "marian/fr-en-tiny");
        write(new File(dir, "encoder.onnx"), "old");
        write(new File(dir, "encoder.onnx.partial"), "half");
        byte[] z = zip(
            "encoder.onnx", "enc",
            "decoder.onnx", "dec",
            "source.spm", "src",
            "target.spm", "tgt");

        ModelImport.importMarianZip(new ByteArrayInputStream(z), dir, NAMES);

        assertEquals("enc", read(new File(dir, "encoder.onnx")));
        assertFalse(new File(dir, "encoder.onnx.partial").exists());
        assertFalse(staging(dir).exists());
    }

    @Test
    public void aZipWithoutTargetSpmIsRefusedAndLeavesTheOldModel() throws Exception {
        File dir = new File(tmp.getRoot(), "marian/fr-en-tiny");
        write(new File(dir, "encoder.onnx"), "old");
        byte[] z = zip(
            "opus/encoder.onnx", "enc",
            "opus/decoder.onnx", "dec",
            "opus/source.spm", "src");

        try {
            ModelImport.importMarianZip(new ByteArrayInputStream(z), dir, NAMES);
            fail("expected IOException");
        } catch (IOException e) {
            assertEquals("missing target.spm", e.getMessage());
        }

        assertEquals("old", read(new File(dir, "encoder.onnx")));
        assertFalse(staging(dir).exists());
    }

    @Test
    public void anEntryPathNeverEscapesTheFolder() throws Exception {
        File dir = new File(tmp.getRoot(), "a/b/fr-en-tiny");
        byte[] z = zip(
            "../../encoder.onnx", "enc",
            "..\\..\\decoder.onnx", "dec",
            "source.spm", "src",
            "target.spm", "tgt");

        ModelImport.importMarianZip(new ByteArrayInputStream(z), dir, NAMES);

        assertEquals("enc", read(new File(dir, "encoder.onnx")));
        assertEquals("dec", read(new File(dir, "decoder.onnx")));
        String dirPath = dir.getCanonicalPath() + File.separator;
        for (File f : filesUnder(tmp.getRoot())) {
            assertTrue("written outside the model folder: " + f,
                f.getCanonicalPath().startsWith(dirPath));
        }
        assertFalse(staging(dir).exists());
    }

    @Test
    public void aNamePresentTwiceIsRefused() throws Exception {
        File dir = new File(tmp.getRoot(), "marian/fr-en-tiny");
        write(new File(dir, "encoder.onnx"), "old");
        byte[] z = zip(
            "a/encoder.onnx", "enc1",
            "b/encoder.onnx", "enc2",
            "decoder.onnx", "dec",
            "source.spm", "src",
            "target.spm", "tgt");

        try {
            ModelImport.importMarianZip(new ByteArrayInputStream(z), dir, NAMES);
            fail("expected IOException");
        } catch (IOException e) {
            assertEquals("duplicate encoder.onnx", e.getMessage());
        }

        assertEquals("old", read(new File(dir, "encoder.onnx")));
        assertFalse(staging(dir).exists());
    }
}
