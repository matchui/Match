package android.content

/** For a plain JVM: [assets] is a folder. */
class Context(private val folder: java.io.File) {
    inner class Assets { fun open(name: String): java.io.InputStream = java.io.File(folder, name).inputStream() }
    val assets = Assets()
}
