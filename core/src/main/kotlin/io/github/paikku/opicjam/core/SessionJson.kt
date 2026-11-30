package io.github.paikku.opicjam.core

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

/** 세션 JSON 텍스트를 읽는다. 모르는 schema_version은 이유와 함께 거부한다 (6.7). */
object SessionJson {
    const val SUPPORTED_SCHEMA_VERSION = 1

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    sealed interface Result {
        data class Ok(val file: SessionFile) : Result
        data class Rejected(val reason: String) : Result
    }

    fun parse(text: String): Result {
        val root = try {
            json.parseToJsonElement(text.trim()) as? JsonObject
                ?: return Result.Rejected("JSON 객체가 아닙니다.")
        } catch (e: SerializationException) {
            return Result.Rejected("JSON 형식이 아닙니다: ${e.message?.lineSequence()?.firstOrNull()}")
        }

        val version = (root["schema_version"] as? JsonPrimitive)?.intOrNull
            ?: return Result.Rejected("schema_version이 없습니다.")
        if (version != SUPPORTED_SCHEMA_VERSION) {
            return Result.Rejected(
                "schema_version $version 은(는) 이 앱이 모르는 형식입니다. (지원: $SUPPORTED_SCHEMA_VERSION)"
            )
        }

        return try {
            Result.Ok(json.decodeFromJsonElement(SessionFile.serializer(), root))
        } catch (e: SerializationException) {
            Result.Rejected("필수 값이 빠졌거나 형식이 다릅니다: ${e.message?.lineSequence()?.firstOrNull()}")
        }
    }
}
