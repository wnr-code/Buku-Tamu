package id.bukutamu.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** User-directed file access for encrypted local backups; Android Storage Access Framework handles Drive. */
@CapacitorPlugin(name = "LocalBackup")
public class LocalBackupPlugin extends Plugin {
    private static final int MAX_BACKUP_BYTES = 32 * 1024 * 1024;
    private static final String TEMP_FILE_ARGUMENT = "temporaryBackupFile";

    @PluginMethod
    public void saveFile(PluginCall call) {
        String fileName = call.getString("fileName");
        String contents = call.getString("contents");
        if (fileName == null || fileName.trim().isEmpty() || contents == null || contents.isEmpty()) {
            call.reject("BACKUP_FILE_INVALID");
            return;
        }
        byte[] bytes = contents.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BACKUP_BYTES) {
            call.reject("BACKUP_FILE_TOO_LARGE");
            return;
        }

        File temporaryFile = new File(getContext().getCacheDir(), "bukutamu-backup-" + UUID.randomUUID() + ".json");
        try (FileOutputStream output = new FileOutputStream(temporaryFile, false)) {
            output.write(bytes);
            output.flush();
            output.getFD().sync();
        } catch (Exception ignored) {
            temporaryFile.delete();
            call.reject("BACKUP_SAVE_FAILED");
            return;
        }

        // Keep the pending Capacitor call small while the user chooses a document provider.
        call.getData().remove("contents");
        call.getData().put(TEMP_FILE_ARGUMENT, temporaryFile.getName());
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, safeFileName(fileName));
        startActivityForResult(call, intent, "handleSaveFileResult");
    }

    @ActivityCallback
    private void handleSaveFileResult(PluginCall call, androidx.activity.result.ActivityResult result) {
        File temporaryFile = getTemporaryBackupFile(call);
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            if (temporaryFile != null) temporaryFile.delete();
            JSObject response = new JSObject();
            response.put("cancelled", true);
            call.resolve(response);
            return;
        }
        if (temporaryFile == null || !temporaryFile.isFile() || temporaryFile.length() > MAX_BACKUP_BYTES) {
            if (temporaryFile != null) temporaryFile.delete();
            call.reject("BACKUP_FILE_INVALID");
            return;
        }

        Uri uri = result.getData().getData();
        try {
            try (InputStream input = new FileInputStream(temporaryFile);
                 OutputStream output = getContext().getContentResolver().openOutputStream(uri, "w")) {
                if (output == null) throw new IllegalStateException("NO_OUTPUT_STREAM");
                copyBounded(input, output);
                output.flush();
            }
            JSObject response = new JSObject();
            response.put("saved", true);
            call.resolve(response);
        } catch (Exception ignored) {
            call.reject("BACKUP_SAVE_FAILED");
        } finally {
            temporaryFile.delete();
        }
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/json", "text/plain" });
        startActivityForResult(call, intent, "handleOpenFileResult");
    }

    @ActivityCallback
    private void handleOpenFileResult(PluginCall call, androidx.activity.result.ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject response = new JSObject();
            response.put("cancelled", true);
            call.resolve(response);
            return;
        }
        Uri uri = result.getData().getData();
        try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IllegalStateException("NO_INPUT_STREAM");
            byte[] bytes = readBounded(input);
            JSObject response = new JSObject();
            response.put("contents", new String(bytes, StandardCharsets.UTF_8));
            response.put("cancelled", false);
            call.resolve(response);
        } catch (FileTooLargeException ignored) {
            call.reject("BACKUP_FILE_TOO_LARGE");
        } catch (Exception ignored) {
            call.reject("BACKUP_OPEN_FAILED");
        }
    }

    private File getTemporaryBackupFile(PluginCall call) {
        String name = call.getString(TEMP_FILE_ARGUMENT);
        if (name == null || !name.matches("bukutamu-backup-[a-fA-F0-9-]{36}\\.json")) return null;
        File cacheDirectory = getContext().getCacheDir();
        File file = new File(cacheDirectory, name);
        try {
            if (!file.getCanonicalFile().getParentFile().equals(cacheDirectory.getCanonicalFile())) return null;
        } catch (Exception ignored) {
            return null;
        }
        return file;
    }

    private static void copyBounded(InputStream input, OutputStream output) throws Exception {
        byte[] buffer = new byte[8192];
        int total = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (total + count > MAX_BACKUP_BYTES) throw new FileTooLargeException();
            output.write(buffer, 0, count);
            total += count;
        }
    }

    private static byte[] readBounded(InputStream input) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        copyBounded(input, output);
        return output.toByteArray();
    }

    private static String safeFileName(String value) {
        String clean = value.replaceAll("[^A-Za-z0-9._-]", "-");
        if (clean.isEmpty()) clean = "bukutamu-backup";
        if (!clean.toLowerCase().endsWith(".json")) {
            clean = clean.substring(0, Math.min(115, clean.length())) + ".json";
        } else if (clean.length() > 120) {
            clean = clean.substring(0, 115) + ".json";
        }
        return clean;
    }

    private static final class FileTooLargeException extends Exception {
        private static final long serialVersionUID = 1L;
    }
}
