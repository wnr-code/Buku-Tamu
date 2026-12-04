package id.bukutamu.app;

import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        installCrashCapture();
        registerPlugin(NativeErrorReporterPlugin.class);
        registerPlugin(LocalBackupPlugin.class);
        super.onCreate(savedInstanceState);
        configureSecureReadableWebView();
    }

    private void configureSecureReadableWebView() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        getWindow().setStatusBarColor(Color.parseColor("#08295F"));
        getWindow().setNavigationBarColor(Color.WHITE);
        WindowInsetsControllerCompat insets = new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        insets.setAppearanceLightStatusBars(false);
        insets.setAppearanceLightNavigationBars(true);
        WebSettings settings = getBridge().getWebView().getSettings();
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(true);
        // Do not force textZoom: Android system font accessibility remains effective.
    }

    private void installCrashCapture() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            String version = "unknown";
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (info.versionName != null) version = info.versionName;
            } catch (Exception ignored) { }
            NativeErrorReporterPlugin.saveCrash(getFilesDir(), error, version);
            if (previous != null) previous.uncaughtException(thread, error);
            else {
                android.os.Process.killProcess(android.os.Process.myPid());
                System.exit(10);
            }
        });
    }
}
