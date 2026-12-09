package com.onlytrails.ui.i18n

import com.onlytrails.i18n.I18nFormat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

object I18n {
    var code: String = "en"
    val locale: java.util.Locale get() = java.util.Locale.forLanguageTag(code)
    val isRtl: Boolean get() = code in setOf("ar", "he", "fa", "ur")
    private var strings: JsonObject = JsonObject(emptyMap())

    fun load(catalog: File) {
        strings = Json.parseToJsonElement(catalog.readText()).jsonObject["strings"]!!.jsonObject
    }

    private fun template(key: String): String {
        val e = strings[key]?.jsonObject ?: return key
        val t = e["translations"]?.jsonObject?.get(code)?.jsonPrimitive?.content
        return t ?: e["source"]?.jsonPrimitive?.content ?: key
    }

    fun tr(key: String, vararg args: Any): String = I18nFormat.format(template(key), args)
    fun has(key: String): Boolean = strings[key] != null
    fun format(template: String, vararg args: Any): String = I18nFormat.format(template, args)
}

fun tr(key: String, vararg args: Any): String = I18n.tr(key, *args)
