package match

import kotlinx.serialization.json.*
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFails

class MatchTrustTest {
    /** The cases packages/server signs and checks, and MatchUIKitTests.swift. */
    @Test
    fun agreesWithTheSharedVectors() {
        val file = File("../server/test/signing.vectors.json")
        fun texts(e: JsonElement?) = e!!.jsonArray.map { it.jsonPrimitive.content }
        for (c in Json.parseToJsonElement(file.readText()).jsonObject["cases"]!!.jsonArray.map { it.jsonObject }) {
            MatchTrust.keys(*texts(c["keys"]).toTypedArray())
            val accepted = MatchTrust.accepts(c["id"]!!.jsonPrimitive.content, c["sha256"]!!.jsonPrimitive.content, texts(c["sigs"]))
            assertEquals(c["ok"]!!.jsonPrimitive.boolean, accepted, c["name"].toString())
        }
    }

    @Test
    fun aKeyThatCannotBeReadIsAnErrorAtLaunch() {
        assertFails { MatchTrust.keys() }
        assertFails { MatchTrust.keys("nonsense!") }
        assertFails { MatchTrust.keys("AAAA") }
    }
}
