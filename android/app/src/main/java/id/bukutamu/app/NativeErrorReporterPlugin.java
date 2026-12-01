package id.bukutamu.app;

import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/** Stores only the latest sanitized native crash and releases it to the next app launch. */
@CapacitorPlugin(name = "NativeErrorReporter")
public class NativeErrorReporterPlugin extends Plugin {
    static final String CRASH_FILE = "pending-native-crash.json";

    static void saveCrash(File directory, Throwable error, String version) {
        try {
            String name = sanitize(error.getClass().getSimpleName(), 120);
            String message = sanitize(error.getMessage() == null ? name : error.getMessage(), 600);
            String stack = sanitize(Log.getStackTraceString(error), 5000);
            String json = "{\"errorName\":" + quote(name) + ",\"message\":" + quote(message)
                    + ",\"stack\":" + quote(stack) + ",\"appVersion\":" + quote(version) + "}";
            File output = new File(directory, CRASH_FILE);
            File temporary = new File(directory, CRASH_FILE + ".tmp");
            write(temporary, json);
            if (!temporary.renameTo(output)) {
                write(output, json);
                temporary.delete();
            }
        } catch (Exception ignored) {
            // Crash reporting must never replace the original Android crash handler.
        }
    }

    private static void write(File file, String value) throws Exception {
        FileOutputStream stream = new FileOutputStream(file, false);
        try {
            stream.write(value.getBytes(StandardCharsets.UTF_8));
            stream.flush();
            stream.getFD().sync();
        } finally {
            stream.close();
        }
    }

    private static String read(File file) throws Exception {
        FileInputStream stream = new FileInputStream(file);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[2048];
        int count;
        try {
            while ((count = stream.read(buffer)) != -1 && output.size() <= 12_000) output.write(buffer, 0, count);
        } finally {
            stream.close();
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String sanitize(String value, int maximum) {
        String clean = value.replaceAll("\\p{Cntrl}", " ")
                .replaceAll("eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}", "[redacted-token]")
                .replaceAll("(?i)((password|token|secret|authorization|api[_-]?key)\\s*[=:]\\s*)[^\\s,;]+", "$1[redacted]");
        return clean.substring(0, Math.min(maximum, clean.length()));
    }

    private static String quote(String value) {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"")
                .replace("\n", "\\n").replace("\r", "\\r") + "\"";
    }

    @PluginMethod
    public void consumeNativeCrash(PluginCall call) {
        JSObject result = new JSObject();
        File file = new File(getContext().getFilesDir(), CRASH_FILE);
        if (!file.exists()) {
            result.put("report", JSObject.NULL);
            call.resolve(result);
            return;
        }
        try {
            String content = read(file);
            if (content.length() > 12_000) throw new IllegalArgumentException("Oversized crash report");
            result.put("report", new JSObject(content));
            file.delete();
        } catch (Exception error) {
            file.delete();
            result.put("report", JSObject.NULL);
        }
        call.resolve(result);
    }
}
