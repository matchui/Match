// The apps' own types, compiled as they are, reading samples of every answer the schema allows.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { showType, samplesOf } from './api-schema.mjs'
import { cached, compileKotlin, compileSwift, findJava, kotlinTools, run } from './toolchains.mjs'

const swiftMain = (types) => `import Foundation

func read<T: Decodable>(_ type: T.Type, _ data: Data) -> String {
    do { _ = try JSONDecoder().decode(type, from: data); return "" } catch { return "\\(error)" }
}

@main enum ReadSamples {
    static func main() throws {
        let list = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [[String]]
        let out = list.map { s -> String in
            let data = Data(s[1].utf8)
            switch s[0] {
${types.map((t) => `            case "${t}": return read(${t}.self, data)`).join('\n')}
            default: return "no such type"
            }
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: out))
    }
}
`

const kotlinMain = (types, imports, { coerceNulls = false }) => `${imports.map((p) => `import ${p}.*`).join('\n')}
import kotlinx.serialization.json.*
import kotlinx.serialization.serializer

val format = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = ${coerceNulls} }
inline fun <reified T> read(text: String): String = try { format.decodeFromString(serializer<T>(), text); "" } catch (e: Exception) { e.message ?: e.toString() }

fun main(args: Array<String>) {
    println(JsonArray(Json.parseToJsonElement(java.io.File(args[0]).readText()).jsonArray.map { e ->
        val (type, text) = e.jsonArray.map { it.jsonPrimitive.content }
        JsonPrimitive(when (type) {
${types.map((t) => `            "${t}" -> read<${t}>(text)`).join('\n')}
            else -> "no such type"
        })
    }))
}
`

/** `pairs`: `[{ type, client }]`, a schema type and the client type that reads it. */
export async function decodeSamples({ root, schema, language, config, pairs, cache }) {
  const files = config.compile.map((f) => path.resolve(root, f))
  const texts = files.map((f) => fs.readFileSync(f, 'utf8'))
  const types = [...new Set(pairs.map((p) => p.client))].sort()
  let command
  if (language === 'swift') {
    const swiftc = process.env.SWIFTC ?? 'swiftc'
    if ((await run(swiftc, ['--version'])).status) return { skipped: 'no Swift compiler here' }
    const main = swiftMain(types)
    const built = await cached(cache, 'api-swift', [texts, main], (dir) => {
      fs.writeFileSync(path.join(dir, 'ReadSamples.swift'), main)
      return compileSwift(swiftc, [...files, path.join(dir, 'ReadSamples.swift')], path.join(dir, 'read'))
    })
    if (built.error) return { issues: [`the Swift types do not compile on their own:\n${built.error}`] }
    command = [path.join(built.dir, 'read')]
  } else {
    const java = findJava(), tools = kotlinTools()
    if (!java || !tools) return { skipped: !java ? 'no Java 17 here' : 'no Kotlin compiler in the Gradle cache (build the Android app once)' }
    const main = kotlinMain(types, [...new Set(texts.map((t) => /^package\s+([\w.]+)/m.exec(t)?.[1]).filter(Boolean))], config)
    const built = await cached(cache, 'api-kotlin', [texts, main, tools.version], (dir) => {
      fs.writeFileSync(path.join(dir, 'Main.kt'), main)
      return compileKotlin(java, tools, [...files, path.join(dir, 'Main.kt')], path.join(dir, 'read.jar'))
    })
    if (built.error) return { issues: [`the Kotlin types do not compile on their own:\n${built.error}`] }
    command = [java, '-cp', [path.join(built.dir, 'read.jar'), ...tools.lib].join(path.delimiter), 'MainKt']
  }
  const list = pairs.flatMap((p) => samplesOf(schema, p.type).filter((s) => !schema.allow[`${language} ${s.future}`]).map((s) => ({ ...s, ...p })))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'match-api-'))
  try {
    const file = path.join(dir, 'samples.json')
    fs.writeFileSync(file, JSON.stringify(list.map((s) => [s.client, JSON.stringify(s.value)])))
    const r = await run(command[0], [...command.slice(1), file])
    if (r.status) return { issues: [`the ${language} reader stopped: ${(r.err || r.out).slice(-2000)}`] }
    const answers = JSON.parse(r.out), issues = new Map()
    list.forEach((s, i) => { if (answers[i]) issues.set(`${s.client} ${s.at}`, `${language}: ${s.client} (${showType(s.type)}) cannot be read when ${s.at}: ${answers[i].split('\n')[0].slice(0, 300)}`) })
    return { issues: [...issues.values()], count: list.length }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
