package app.flintnotes;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

/** The buttons of a reminder's notification, and the alarm of «later» that brings it back (see Reminders). */
public final class ReminderActions extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String act = intent.getStringExtra("act");
        int id = intent.getIntExtra("id", 0);
        Bundle item = intent.getBundleExtra("item");
        if (act == null || item == null) return;
        if ("show".equals(act)) {
            Reminders.show(context, id, item, null);
        } else if (act.startsWith("later:")) {
            int minutes = Integer.parseInt(act.substring(6));
            Reminders.later(context, id, item, minutes);
            Toast.makeText(context, minutes >= 60 ? "Напомню через час" : "Напомню через " + minutes + " мин", Toast.LENGTH_SHORT).show();
        } else if ("done".equals(act)) {
            // The server is asked off the main thread; the receiver is kept alive until it answers.
            PendingResult pending = goAsync();
            Context app = context.getApplicationContext();
            new Thread(() -> {
                try {
                    String problem = Reminders.markDone(app, item);
                    if (problem == null) {
                        app.getSystemService(NotificationManager.class).cancel(id);
                        new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(app, "Отмечено: " + item.getString("title", ""), Toast.LENGTH_SHORT).show());
                    } else {
                        Reminders.show(app, id, item, problem);
                    }
                } finally {
                    pending.finish();
                }
            }, "flint-done").start();
        }
    }
}
