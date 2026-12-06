package coil.request

class ImageRequest {
    class Builder(@Suppress("UNUSED_PARAMETER") context: Any?) {
        fun data(@Suppress("UNUSED_PARAMETER") d: Any?) = this
        fun crossfade(@Suppress("UNUSED_PARAMETER") b: Boolean) = this
        fun build() = ImageRequest()
    }
}
