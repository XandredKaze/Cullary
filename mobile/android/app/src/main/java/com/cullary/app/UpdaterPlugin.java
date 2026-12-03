package com.cullary.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Scanner;
import org.json.JSONArray;
import org.json.JSONObject;

// Aggiornamenti senza Play Store: check() legge l'ultima release su GitHub, install() scarica Cullary.apk
// e apre direttamente l'installatore di Android (ACTION_INSTALL_PACKAGE: niente scelta "Apri con") (l'utente tocca "Installa"). Gli APK devono essere firmati con la stessa chiave.
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private static final String LATEST = "https://api.github.com/repos/XandredKaze/Cullary/releases/latest";

    @PluginMethod
    public void check(PluginCall call) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(call.getString("feed", LATEST)).openConnection();
            c.setRequestProperty("Accept", "application/vnd.github+json");
            c.setConnectTimeout(10000); c.setReadTimeout(10000);
            String body;
            try (InputStream in = c.getInputStream(); Scanner s = new Scanner(in, "UTF-8").useDelimiter("\\A")) { body = s.hasNext() ? s.next() : ""; }
            JSONObject rel = new JSONObject(body);
            String url = null;
            JSONArray assets = rel.getJSONArray("assets");
            for (int i = 0; i < assets.length(); i++) {
                JSONObject a = assets.getJSONObject(i);
                if ("Cullary.apk".equals(a.getString("name"))) url = a.getString("browser_download_url");
            }
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject r = new JSObject();
            r.put("current", pi.versionName);
            r.put("latest", rel.getString("tag_name").replaceFirst("^v", ""));
            r.put("url", url);
            call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void install(PluginCall call) {
        try {
            // la prima volta Android chiede di consentire a Cullary di installare app
            if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName())));
                call.reject("permesso");
                return;
            }
            File dir = new File(getContext().getCacheDir(), "update");
            dir.mkdirs();
            File apk = new File(dir, "Cullary.apk");
            HttpURLConnection c = (HttpURLConnection) new URL(call.getString("url")).openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15000); c.setReadTimeout(30000);
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
            getActivity().startActivity(new Intent(Intent.ACTION_INSTALL_PACKAGE).setData(uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }
}
