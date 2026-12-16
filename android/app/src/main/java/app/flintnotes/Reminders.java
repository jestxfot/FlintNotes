package app.flintnotes;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * A reminder as the phone shows it: the words of the task as the title, its time and note below, and what can be done with it
 * without opening the app — «Выполнено» ticks the task in its note on the server, «Через 10 мин» and «Через час» bring the same
 * notification back later (the phone keeps that alarm itself). A touch opens the note the reminder is in.
 *
 * What a reminder is travels in a Bundle (the notification's buttons and the alarm of «later» carry it), so it can be shown again.
 */
final class Reminders {
    static final String CHANNEL = "reminders";
    private static final int ACCENT = 0xFF7C5CFF;

    private Reminders() {}

    /** The reminder of one message of the server's stream. Older servers send only a title and a body: shown as they are. */
    static Bundle of(JSONObject message) {
        Bundle item = new Bundle();
        String body = message.optString("body", "");
        String words = message.optString("words", "");
        item.putString("title", words.isEmpty() ? message.optString("title", "FlintNotes") : words);
        // The first line of the body is the words again; below the title only the time and the note are left.
        int cut = body.indexOf('\n');
        item.putString("text", !words.isEmpty() && cut >= 0 ? body.substring(cut + 1) : body);
        item.putLong("at", message.optLong("at", 0));
        JSONObject task = message.optJSONObject("task");
        if (task != null) {
            item.putString("vault", task.optString("vault"));
            item.putString("path", task.optString("path"));
            item.putInt("line", task.optInt("line", -1));
            item.putString("raw", task.optString("raw"));
            item.putBoolean("plain", task.optBoolean("plain", true));
        }
        return item;
    }

    /** Shows (or shows again) the reminder; `problem`, when there is one, says why «Выполнено» did not go through. */
    static void show(Context context, int id, Bundle item, String problem) {
        String text = item.getString("text", "");
        if (problem != null) text = problem + "\n" + text;
        Notification.Builder builder = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_bell)
                .setContentTitle(item.getString("title", "FlintNotes"))
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setCategory(Notification.CATEGORY_REMINDER)
                .setColor(ACCENT)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setContentIntent(openNote(context, id, item));
        long at = item.getLong("at", 0);
        if (at > 0) builder.setWhen(at).setShowWhen(true);
        if (item.containsKey("path") && !item.getBoolean("plain", true)) builder.addAction(action(context, id, item, "done", "✓ Выполнено"));
        builder.addAction(action(context, id, item, "later:10", "Через 10 мин"));
        builder.addAction(action(context, id, item, "later:60", "Через час"));
        context.getSystemService(NotificationManager.class).notify(id, builder.build());
    }

    /** The address of the note in the page (as the page's router writes it: /<vault>/<folder>/<note> without .md). */
    static String noteAddress(Bundle item) {
        String vault = item.getString("vault", "");
        String path = item.getString("path", "");
        if (vault.isEmpty() || path.isEmpty()) return null;
        StringBuilder address = new StringBuilder("/").append(Uri.encode(vault));
        String shown = path.toLowerCase().endsWith(".md") ? path.substring(0, path.length() - 3) : path;
        for (String part : shown.split("/")) address.append('/').append(Uri.encode(part));
        return address.toString();
    }

    private static PendingIntent openNote(Context context, int id, Bundle item) {
        Intent intent = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        String address = noteAddress(item);
        if (address != null) intent.putExtra("open", address);
        return PendingIntent.getActivity(context, 10_000 + id % 1_000_000, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static Notification.Action action(Context context, int id, Bundle item, String act, String label) {
        Intent intent = new Intent(context, ReminderActions.class).putExtra("act", act).putExtra("id", id).putExtra("item", item);
        int code = id % 1_000_000 * 4 + ("done".equals(act) ? 1 : "later:10".equals(act) ? 2 : 3);
        PendingIntent pending = PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(null, label, pending).build();
    }

    /** Brings the reminder back in `minutes`: an alarm of the phone, exact where the system allows it. */
    static void later(Context context, int id, Bundle item, int minutes) {
        context.getSystemService(NotificationManager.class).cancel(id);
        Intent intent = new Intent(context, ReminderActions.class).putExtra("act", "show").putExtra("id", id).putExtra("item", item);
        PendingIntent pending = PendingIntent.getBroadcast(context, id % 1_000_000 * 4, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        long when = System.currentTimeMillis() + minutes * 60_000L;
        if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pending);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pending);
    }

    /** Ticks the task in its note on the server. Null when it is done; otherwise what to tell the person. */
    static String markDone(Context context, Bundle item) {
        Link link = Link.saved(context);
        if (link == null) return "Сервер не настроен";
        HttpURLConnection connection = null;
        try {
            JSONObject body = new JSONObject()
                    .put("vault", item.getString("vault", ""))
                    .put("path", item.getString("path", ""))
                    .put("line", item.getInt("line", -1))
                    .put("raw", item.getString("raw", ""));
            connection = (HttpURLConnection) new URL(link.origin + "/api/reminders/done").openConnection();
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(15_000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            // Either key, as the server tells which it is (as the stream of reminders does).
            connection.setRequestProperty("Cookie", "flint-key=" + link.key + "; flint-shell=" + link.key);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            if (status == 200) return null;
            if (status == 401) return "Ключ не подошёл: откройте приложение";
            String said = read(connection.getErrorStream()).trim();
            return said.isEmpty() || said.length() > 200 ? "Не получилось отметить (" + status + ")" : said;
        } catch (Exception e) {
            return "Нет связи с сервером: не отмечено";
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String read(InputStream in) throws java.io.IOException {
        if (in == null) return "";
        try (InputStream stream = in) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            for (int n; (n = stream.read(chunk)) > 0; ) bytes.write(chunk, 0, n);
            return bytes.toString("UTF-8");
        }
    }
}
