package io.github.paikku.opicjam.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SessionJsonTest {

    private val sample = """
        {
          "schema_version": 1,
          "session": { "no": 35, "date": "2026-11-30", "topics": ["bank"], "next_start": "gym routine" },
          "sentences": [
            {
              "id": "bank-desc-01",
              "ko": "저는 한 달에 한 번은 은행에 가기로 했어요.",
              "en": "I made a rule to go to the bank once a month.",
              "topic": "bank",
              "combo_type": "description",
              "chunks": [ { "text": "made a rule to", "reusable": true }, { "text": "once a month" } ],
              "order_split": ["I made a rule to", "go to the bank", "once a month."],
              "note": "rule 앞에 a"
            }
          ],
          "mistakes": [
            {
              "id": "article.an_umbrella",
              "category": "article",
              "rank": 1,
              "wrong": "I didn't have umbrella.",
              "right": "I didn't have an umbrella.",
              "cloze": { "text": "I didn't have ___ umbrella.", "answer": "an", "options": ["a", "an", "the", "(없음)"] },
              "seen_sessions": [12, 35]
            }
          ],
          "new_theme": {
            "topic": "gym", "title_ko": "헬스·운동", "combo_type": "routine", "new_word_count": 6,
            "expressions": [
              { "id": "gym-ex-01", "chunk": "work out", "ko": "운동하다",
                "example_en": "I usually work out after work.", "example_ko": "보통 퇴근하고 운동해요." }
            ],
            "sentences": []
          },
          "coverage": [ { "topic": "cafe", "combo_type": "comparison", "status": "done" } ],
          "future_field": "모르는 키는 무시한다"
        }
    """.trimIndent()

    @Test
    fun `문서 6장 형식의 세션 JSON을 읽는다`() {
        val file = assertIs<SessionJson.Result.Ok>(SessionJson.parse(sample)).file

        assertEquals(35, file.session.no)
        assertEquals("2026-11-30", file.session.date)

        val sentence = file.sentences.single()
        assertEquals("bank-desc-01", sentence.id)
        assertEquals(listOf(true, false), sentence.chunks.map { it.reusable })
        assertEquals(sentence.en, sentence.orderSplit!!.joinToString(" "))
        assertNull(sentence.replaces)

        val mistake = file.mistakes.single()
        assertEquals("1", mistake.rank, "숫자 1로 와도 문자열 순위로 읽는다")
        assertEquals("an", mistake.cloze?.answer)
        assertEquals(listOf(12, 35), mistake.seenSessions)

        assertEquals("work out", file.newTheme?.expressions?.single()?.chunk)
        assertEquals("done", file.coverage.single().status)
    }

    @Test
    fun `선택 항목이 없어도 읽는다`() {
        val minimal = """{ "schema_version": 1, "session": { "no": 0, "date": "2026-11-30", "topics": [] } }"""
        val file = assertIs<SessionJson.Result.Ok>(SessionJson.parse(minimal)).file
        assertTrue(file.sentences.isEmpty() && file.mistakes.isEmpty() && file.coverage.isEmpty())
        assertNull(file.newTheme)
    }

    @Test
    fun `모르는 schema_version은 이유와 함께 거부한다`() {
        val rejected = assertIs<SessionJson.Result.Rejected>(
            SessionJson.parse("""{ "schema_version": 2, "session": { "no": 1, "date": "2026-11-30", "topics": [] } }""")
        )
        assertTrue("schema_version 2" in rejected.reason, rejected.reason)
    }

    @Test
    fun `JSON이 아니거나 필수 값이 빠지면 거부한다`() {
        assertIs<SessionJson.Result.Rejected>(SessionJson.parse("안녕하세요"))
        assertIs<SessionJson.Result.Rejected>(SessionJson.parse("""{ "session": {} }"""))
        assertIs<SessionJson.Result.Rejected>(SessionJson.parse("""{ "schema_version": 1, "session": { "no": 1 } }"""))
    }
}
