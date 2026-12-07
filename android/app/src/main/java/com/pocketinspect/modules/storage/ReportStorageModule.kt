package com.pocketinspect.modules.storage

import android.content.Intent
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.pocketinspect.specs.NativeReportStorageSpec
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * @brief 沙箱命名空间原子读写、报告 FIFO 与系统分享。
 */
class ReportStorageModule(context: ReactApplicationContext) : NativeReportStorageSpec(context) {
    private val root = context.filesDir
    private val namespaces = setOf("reports", "sessions", "memory", "config")

    /**
     * @brief 原子保存报告并淘汰超出上限的最旧记录。
     */
    override fun saveReport(summary: ReadableMap, reportJson: String, maxKeepCount: Double, promise: Promise) {
        try {
            val id = summary.getString("id") ?: return promise.reject("ERR_STORAGE_IO", "缺少报告标识")
            writeAtomic(dir("reports"), "$id.json", reportJson)
            val index = readIndex()
            val item = JSONObject()
            listOf("id", "source", "title", "createdAtIso", "deviceModel", "osSummary", "overallStatus").forEach { key ->
                item.put(key, summary.getString(key))
            }
            item.put("schemaVersion", summary.getDouble("schemaVersion").toInt())
            item.put("passCount", summary.getDouble("passCount").toInt())
            item.put("warnCount", summary.getDouble("warnCount").toInt())
            item.put("failCount", summary.getDouble("failCount").toInt())
            item.put("skipCount", summary.getDouble("skipCount").toInt())
            item.put("durationMs", summary.getDouble("durationMs").toInt())
            val kept = JSONArray()
            val rows = mutableListOf<JSONObject>()
            for (i in 0 until index.length()) {
                val row = index.getJSONObject(i)
                if (row.getString("id") != id) rows.add(row)
            }
            rows.add(item)
            rows.sortBy { it.getString("createdAtIso") }
            while (rows.size > maxKeepCount.toInt()) {
                val removed = rows.removeAt(0)
                File(dir("reports"), removed.getString("id") + ".json").delete()
            }
            rows.forEach { kept.put(it) }
            writeAtomic(dir("reports"), "index.json", kept.toString())
            promise.resolve(id)
        } catch (error: Throwable) {
            promise.reject("ERR_STORAGE_IO", error.message, error)
        }
    }

    /**
     * @brief 返回报告索引。
     */
    override fun getReportIndex(promise: Promise) {
        val array = Arguments.createArray()
        val index = readIndex()
        for (i in 0 until index.length()) {
            val row = index.getJSONObject(i)
            val map = Arguments.createMap()
            fillIndex(map, row)
            array.pushMap(map)
        }
        promise.resolve(array)
    }

    /**
     * @brief 索引里的计数保持数字，避免界面把耗时当成字符串。
     * @param map 要返回的一行。
     * @param row 磁盘上的索引对象。
     */
    private fun fillIndex(map: com.facebook.react.bridge.WritableMap, row: JSONObject) {
        val stringKeys = listOf("id", "source", "title", "createdAtIso", "deviceModel", "osSummary", "overallStatus")
        stringKeys.forEach { key -> if (row.has(key)) map.putString(key, row.optString(key)) }
        val numberKeys = listOf("schemaVersion", "passCount", "warnCount", "failCount", "skipCount", "durationMs")
        numberKeys.forEach { key -> if (row.has(key)) map.putDouble(key, row.optDouble(key)) }
    }

    /**
     * @brief 读取报告正文。
     */
    override fun getReportDetailJson(reportId: String, promise: Promise) {
        val file = File(dir("reports"), "$reportId.json")
        promise.resolve(if (file.exists()) file.readText() else null)
    }

    /**
     * @brief 删除报告。
     */
    override fun deleteReport(reportId: String, promise: Promise) {
        val removed = File(dir("reports"), "$reportId.json").delete()
        val kept = JSONArray()
        val index = readIndex()
        for (i in 0 until index.length()) {
            val row = index.getJSONObject(i)
            if (row.getString("id") != reportId) kept.put(row)
        }
        writeAtomic(dir("reports"), "index.json", kept.toString())
        promise.resolve(removed)
    }

    /**
     * @brief 清空报告。
     */
    override fun clearAllReports(promise: Promise) {
        dir("reports").listFiles()?.forEach { it.delete() }
        promise.resolve(null)
    }

    /**
     * @brief 通过 FileProvider 分享 json 或 markdown。
     */
    override fun exportReportFile(reportId: String, format: String, markdownContent: String?, promise: Promise) {
        try {
            val source = if (format == "md") markdownContent ?: return promise.resolve(false) else File(dir("reports"), "$reportId.json").readText()
            val ext = if (format == "md") "md" else "json"
            val file = File(dir("reports"), "$reportId.$ext")
            writeAtomic(dir("reports"), file.name, source)
            val uri = FileProvider.getUriForFile(reactApplicationContext, reactApplicationContext.packageName + ".fileprovider", file)
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = if (format == "md") "text/markdown" else "application/json"
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactApplicationContext.startActivity(Intent.createChooser(intent, "导出诊断报告").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            promise.resolve(true)
        } catch (error: Throwable) {
            promise.reject("ERR_STORAGE_IO", error.message, error)
        }
    }

    /**
     * @brief 写入受控命名空间文档。
     */
    override fun writeJsonDocument(namespace: String, docKey: String, jsonContent: String, promise: Promise) {
        if (!namespaces.contains(namespace) || namespace == "reports") return promise.resolve(false)
        if (docKey.contains("..") || docKey.contains("/")) return promise.resolve(false)
        writeAtomic(dir(namespace), docKey, jsonContent)
        promise.resolve(true)
    }

    /**
     * @brief 读取文档。
     */
    override fun readJsonDocument(namespace: String, docKey: String, promise: Promise) {
        if (!namespaces.contains(namespace)) return promise.resolve(null)
        val file = File(dir(namespace), docKey)
        promise.resolve(if (file.exists()) file.readText() else null)
    }

    /**
     * @brief 删除文档。
     */
    override fun deleteJsonDocument(namespace: String, docKey: String, promise: Promise) {
        if (!namespaces.contains(namespace)) return promise.resolve(false)
        promise.resolve(File(dir(namespace), docKey).delete())
    }

    /**
     * @brief 列出文档键。
     */
    override fun listDocumentKeys(namespace: String, promise: Promise) {
        val array = Arguments.createArray()
        if (namespaces.contains(namespace)) {
            dir(namespace).listFiles()?.map { it.name }?.sorted()?.forEach { array.pushString(it) }
        }
        promise.resolve(array)
    }

    /**
     * @brief 取得命名空间目录。
     */
    private fun dir(namespace: String): File = File(root, namespace).apply { mkdirs() }

    /**
     * @brief 先写临时文件再替换，避免读到半截 JSON。
     */
    private fun writeAtomic(directory: File, name: String, content: String) {
        val target = File(directory, name)
        val temp = File(directory, "$name.tmp")
        temp.writeText(content)
        if (!temp.renameTo(target)) {
            target.writeText(content)
            temp.delete()
        }
    }

    /**
     * @brief 读取索引，损坏时返回空数组。
     */
    private fun readIndex(): JSONArray {
        val file = File(dir("reports"), "index.json")
        if (!file.exists()) return JSONArray()
        return try {
            JSONArray(file.readText())
        } catch (_: Throwable) {
            JSONArray()
        }
    }
}
