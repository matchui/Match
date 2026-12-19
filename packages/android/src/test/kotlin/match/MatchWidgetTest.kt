package match

import match.widget.MatchWidgetFamily
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull

class MatchWidgetTest {
    @Test
    fun decodesWidgetMetaAndNodeLinkUrl() {
        val json = """
        {
          "v": 1,
          "fit": true,
          "bg": "#14161F,#1F2333",
          "scheme": "dark",
          "widget": {
            "url": "fang://today",
            "refreshMinutes": 30,
            "accent": "#F59E0B",
            "families": ["small", "medium"],
            "pad": 14,
            "family": "medium"
          },
          "body": [
            {
              "t": "stack",
              "gap": 6,
              "lu": "fang://episode/42",
              "c": [
                { "t": "text", "v": "Morning Thai", "s": "title", "ml": 2 },
                { "t": "button", "s": "chip", "href": "fang://play/42", "label": { "t": "text", "v": "Listen" } }
              ]
            }
          ]
        }
        """.trimIndent()

        val screen = MatchWireDecoder.decodeScreen(json)
        assertEquals(1, screen.v)
        assertEquals("#14161F,#1F2333", screen.bg)
        val meta = assertNotNull(screen.widget)
        assertEquals("fang://today", meta.url)
        assertEquals(30.0, meta.refreshMinutes)
        assertEquals("#F59E0B", meta.accent)
        assertEquals(listOf("small", "medium"), meta.families)
        assertEquals(14.0, meta.pad)
        assertEquals("medium", meta.family)

        assertEquals(1, screen.body.size)
        assertEquals("fang://episode/42", screen.body[0].linkUrl)
    }

    @Test
    fun classifiesAndroidDpBucketsIntoWidgetFamilies() {
        assertEquals(MatchWidgetFamily.SMALL, MatchWidgetFamily.fromDp(160, 160))
        assertEquals(MatchWidgetFamily.MEDIUM, MatchWidgetFamily.fromDp(320, 160))
        assertEquals(MatchWidgetFamily.LARGE, MatchWidgetFamily.fromDp(320, 320))
        assertEquals(MatchWidgetFamily.EXTRA_LARGE, MatchWidgetFamily.fromDp(520, 320))
    }
}
