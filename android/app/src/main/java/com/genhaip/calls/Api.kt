package com.genhaip.calls

import android.content.ContentResolver
import android.net.Uri
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import okio.source
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

data class Resp(val code: Int, val body: String) {
    fun json(): JSONObject = try { JSONObject(body) } catch (e: Exception) { JSONObject() }

    /** The server's plain-sentence error, else the status. */
    fun detail(): String = json().opt("detail")?.let { if (it is String) it else it.toString() }?.takeIf { it.isNotBlank() } ?: "HTTP $code"
}

/** The device API (docs/CALLS_APP_API.md). Blocking calls: run them off the main thread. Network failure = IOException. */
object Api {
    val base: String = BuildConfig.HAIP_BASE_URL.trimEnd('/')
    private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
    // Never follow redirects: across hosts OkHttp drops the Authorization header, HAIP would answer 401 and the app would
    // unlink itself. A redirect is an error to retry (and a sign that HAIP_BASE_URL is the wrong host).
    private val http = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(300, TimeUnit.SECONDS) // a long recording is converted before the server answers
        .writeTimeout(600, TimeUnit.SECONDS) // a large recording on a slow connection
        .build()

    @Throws(IOException::class)
    private fun send(req: Request): Resp = http.newCall(req).execute().use { Resp(it.code, it.body?.string() ?: "") }

    private fun v1(path: String) = "$base/api/v1$path"

    data class Release(val versionCode: Int, val versionName: String, val notes: String, val url: String)

    /** Latest published version of this app (calls | yaad), or null when none is published. Public endpoint. */
    fun latestVersion(flavor: String): Release? {
        val r = send(Request.Builder().url(v1("/app/android/version?flavor=$flavor")).get().build())
        val j = r.json()
        if (r.code != 200 || !j.optBoolean("available")) return null
        return Release(j.optInt("version_code"), j.optString("version_name"), j.optString("notes"), j.optString("url"))
    }

    /** NextAuth session of the WebView's login: contains accessToken (the backend JWT) when signed in. */
    fun session(cookies: String): Resp =
        send(Request.Builder().url("$base/api/auth/session").header("Cookie", cookies).get().build())

    fun register(accessToken: String, body: JSONObject): Resp = send(
        Request.Builder().url(v1("/devices/register")).header("Authorization", "Bearer $accessToken")
            .post(body.toString().toRequestBody(JSON_TYPE)).build()
    )

    fun putSettings(token: String, body: JSONObject): Resp = send(
        Request.Builder().url(v1("/devices/settings")).header("Authorization", "Bearer $token")
            .put(body.toString().toRequestBody(JSON_TYPE)).build()
    )

    /** Yaad: phone notifications since the last check (GET /devices/updates). */
    fun updates(token: String, since: String?): Resp {
        val q = if (since.isNullOrBlank()) "" else "?since=" + Uri.encode(since)
        return send(Request.Builder().url(v1("/devices/updates$q")).header("Authorization", "Bearer $token").get().build())
    }

    fun postCalls(token: String, body: JSONObject): Resp = send(
        Request.Builder().url(v1("/device-calls")).header("Authorization", "Bearer $token")
            .post(body.toString().toRequestBody(JSON_TYPE)).build()
    )

    /** Yaad: saved contact names of numbers already sent (POST /device-calls/names). */
    fun postNames(token: String, body: JSONObject): Resp = send(
        Request.Builder().url(v1("/device-calls/names")).header("Authorization", "Bearer $token")
            .post(body.toString().toRequestBody(JSON_TYPE)).build()
    )

    /** Dual-SIM: delete calls this phone sent from a SIM since unticked (POST /device-calls/forget, up to 500 ids). */
    fun postForget(token: String, body: JSONObject): Resp = send(
        Request.Builder().url(v1("/device-calls/forget")).header("Authorization", "Bearer $token")
            .post(body.toString().toRequestBody(JSON_TYPE)).build()
    )

    /** Streams the file; its known length gives the request a Content-Length (the server requires one). */
    fun uploadRecording(token: String, deviceCallId: String, resolver: ContentResolver, uri: Uri, ext: String, length: Long): Resp {
        val file = object : RequestBody() {
            override fun contentType(): MediaType = "application/octet-stream".toMediaType()
            override fun contentLength(): Long = length
            override fun writeTo(sink: BufferedSink) {
                val input = resolver.openInputStream(uri) ?: throw IOException("Cannot open the recording")
                input.use { sink.writeAll(it.source()) }
            }
        }
        // The server ignores the file name (type comes from the bytes); a plain ASCII name keeps the part header valid.
        val form = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("file", "recording.$ext", file).build()
        return send(
            Request.Builder().url(v1("/device-calls/${Uri.encode(deviceCallId)}/recording"))
                .header("Authorization", "Bearer $token").post(form).build()
        )
    }
}
