package coil.compose

import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale

/**
 * Stands in for a photo that has loaded: it has a photo's own size (1200×630,
 * the og image the fixtures point at) and takes whatever room the renderer
 * gives it, as Coil's AsyncImage does once the bytes arrive. An empty stand-in
 * took no room at all, so a layout that only goes wrong once a photo arrives
 * (the photo's size leaking into the layout) could never show in a render.
 */
private object LoadedPhoto : Painter() {
    override val intrinsicSize = Size(1200f, 630f)
    override fun DrawScope.onDraw() {
        drawRect(Color(0xFF8A9A8E))
        drawLine(Color(0xFF6F7F73), Offset.Zero, Offset(size.width, size.height), strokeWidth = 2f)
        drawLine(Color(0xFF6F7F73), Offset(size.width, 0f), Offset(0f, size.height), strokeWidth = 2f)
    }
}

@Composable
fun AsyncImage(model: Any?, contentDescription: String?, contentScale: ContentScale = ContentScale.Fit, modifier: Modifier = Modifier) {
    Image(LoadedPhoto, contentDescription, modifier, contentScale = contentScale)
}
