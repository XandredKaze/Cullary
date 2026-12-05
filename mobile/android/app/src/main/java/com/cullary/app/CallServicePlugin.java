package com.cullary.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// start() all'ingresso in chiamata, stop() all'uscita, message() per i nuovi messaggi (vedi mobile/mobile.js)
@CapacitorPlugin(name = "CallService")
public class CallServicePlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        askNotifications();
        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), CallService.class));
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), CallService.class));
        call.resolve();
    }

    // nuovo messaggio mentre l'app non è davanti: due canali di notifica, con e senza suono (Android li fissa alla creazione)
    private int nextId = 100;

    @PluginMethod
    public void message(PluginCall call) {
        if (askNotifications()) { call.resolve(); return; }
        Context ctx = getContext();
        boolean sound = Boolean.TRUE.equals(call.getBoolean("sound", true));
        String channel = sound ? "messages" : "messages_silent";
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(channel, sound ? "Messaggi" : "Messaggi senza suono",
                sound ? NotificationManager.IMPORTANCE_DEFAULT : NotificationManager.IMPORTANCE_LOW));
        }
        PendingIntent open = PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        nm.notify(nextId++, new NotificationCompat.Builder(ctx, channel)
            .setContentTitle(call.getString("title", "Cullary")).setContentText(call.getString("body", ""))
            .setSmallIcon(R.mipmap.ic_launcher).setAutoCancel(true).setContentIntent(open).build());
        call.resolve();
    }

    // true se il permesso per le notifiche manca (e lo chiede)
    private boolean askNotifications() {
        if (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return false;
        getActivity().requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        return true;
    }
}
