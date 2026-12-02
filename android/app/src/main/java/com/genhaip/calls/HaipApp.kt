package com.genhaip.calls

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class HaipApp : Application() {
    override fun onCreate() {
        super.onCreate()
        // WorkManager keeps the periodic sync across reboots; this re-schedules it after an app update (KEEP = no duplicate).
        if (Prefs(this).deviceToken != null) SyncWorker.schedule(this)
        afterUpdate(this)
    }

    companion object {
        /** First run of a new version: re-check the recordings an older version gave up on (they stay eligible for 7 days)
         *  and sync now in the background instead of waiting for the next 15-minute run. Runs once per version. */
        fun afterUpdate(context: Context) {
            val prefs = Prefs(context)
            if (prefs.seenVersion == BuildConfig.VERSION_CODE) return
            prefs.seenVersion = BuildConfig.VERSION_CODE
            prefs.saveSkipped(emptySet())
            if (prefs.deviceToken != null && !prefs.paused) SyncWorker.syncNow(context)
        }
    }
}

/** Android starts the app right after it is updated (MY_PACKAGE_REPLACED), so the catch-up sync runs without opening it. */
class UpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) HaipApp.afterUpdate(context)
    }
}
