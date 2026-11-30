package io.github.paikku.opicjam.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** 세션 JSON (docs/requirements.md 6장) 의 최상위 구조. */
@Serializable
data class SessionFile(
    @SerialName("schema_version") val schemaVersion: Int,
    val session: SessionInfo,
    val sentences: List<SentenceDto> = emptyList(),
    val mistakes: List<MistakeDto> = emptyList(),
    @SerialName("new_theme") val newTheme: NewThemeDto? = null,
    val coverage: List<CoverageDto> = emptyList(),
)

@Serializable
data class SessionInfo(
    val no: Int,
    val date: String,
    val topics: List<String> = emptyList(),
    @SerialName("next_start") val nextStart: String? = null,
)

@Serializable
data class SentenceDto(
    val id: String,
    val ko: String,
    val en: String,
    val topic: String,
    @SerialName("combo_type") val comboType: String,
    val chunks: List<ChunkDto> = emptyList(),
    @SerialName("order_split") val orderSplit: List<String>? = null,
    val note: String? = null,
    @SerialName("mistake_ids") val mistakeIds: List<String> = emptyList(),
    val replaces: String? = null,
)

@Serializable
data class ChunkDto(
    val text: String,
    val reusable: Boolean = false,
)

@Serializable
data class MistakeDto(
    val id: String,
    val category: String,
    /** "1" "2" "3" "watch" "graduated". JSON에서 숫자 1로 와도 문자열로 읽는다. */
    val rank: String,
    val wrong: String,
    val right: String,
    @SerialName("error_token") val errorToken: String? = null,
    val cloze: ClozeDto? = null,
    val note: String? = null,
    @SerialName("seen_sessions") val seenSessions: List<Int> = emptyList(),
)

@Serializable
data class ClozeDto(
    val text: String,
    val answer: String,
    val options: List<String>,
)

@Serializable
data class NewThemeDto(
    val topic: String,
    @SerialName("title_ko") val titleKo: String,
    @SerialName("combo_type") val comboType: String,
    @SerialName("new_word_count") val newWordCount: Int? = null,
    val expressions: List<ExpressionDto> = emptyList(),
    val sentences: List<SentenceDto> = emptyList(),
)

@Serializable
data class ExpressionDto(
    val id: String,
    val chunk: String,
    val ko: String,
    @SerialName("example_en") val exampleEn: String? = null,
    @SerialName("example_ko") val exampleKo: String? = null,
)

@Serializable
data class CoverageDto(
    val topic: String,
    @SerialName("combo_type") val comboType: String,
    val status: String,
)
