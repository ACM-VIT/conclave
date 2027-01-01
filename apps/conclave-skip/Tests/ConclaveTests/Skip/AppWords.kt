package conclave.module

import android.content.Context
import android.content.ContextWrapper
import android.content.res.Resources
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.w3c.dom.Element

internal class AppWords(base: Context) : ContextWrapper(base) {
    private val shipped = ShippedResources(base.resources)

    override fun getResources(): Resources = shipped

    companion object {
        val strings: Map<String, String> by lazy { elements("string").associate { name(it) to plain(it.textContent) } }

        val plurals: Map<String, Map<String, String>> by lazy {
            elements("plurals").associate { plural ->
                val items = plural.getElementsByTagName("item")
                name(plural) to (0 until items.length).map { items.item(it) as Element }
                    .associate { it.getAttribute("quantity") to plain(it.textContent) }
            }
        }

        private fun elements(tag: String): List<Element> {
            val file = generateSequence(File(System.getProperty("user.dir")!!).canonicalFile) { it.parentFile }
                .flatMap { sequenceOf(it, File(it, "apps/conclave-skip")) }
                .map { File(it, "Android/app/src/main/res/values/strings.xml") }.first { it.isFile }
            val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName(tag)
            return (0 until nodes.length).map { nodes.item(it) as Element }
        }

        private fun name(element: Element): String = element.getAttribute("name")

        private fun plain(text: String): String = Regex("\\\\(u[0-9a-fA-F]{4}|.)").replace(text) { match ->
            val code = match.groupValues[1]
            when {
                code.length == 5 -> code.drop(1).toInt(16).toChar().toString()
                code == "n" -> "\n"
                else -> code
            }
        }
    }
}

@Suppress("DEPRECATION")
private class ShippedResources(base: Resources) : Resources(base.assets, base.displayMetrics, base.configuration) {
    private val names = AppWords.strings.keys.toList() + AppWords.plurals.keys

    override fun getIdentifier(name: String, defType: String?, defPackage: String?): Int {
        if (defType != "string" && defType != "plurals") return super.getIdentifier(name, defType, defPackage)
        val index = names.indexOf(name)
        check(index >= 0) { "The app has no words for $name" }
        return FIRST_ID + index
    }

    override fun getText(id: Int): CharSequence =
        if (id in ids) AppWords.strings.getValue(names[id - FIRST_ID]) else super.getText(id)

    override fun getQuantityText(id: Int, quantity: Int): CharSequence {
        if (id !in ids) return super.getQuantityText(id, quantity)
        val forms = AppWords.plurals.getValue(names[id - FIRST_ID])
        return (if (quantity == 1) forms["one"] else null) ?: forms.getValue("other")
    }

    private val ids: IntRange get() = FIRST_ID until FIRST_ID + names.size

    private companion object {
        const val FIRST_ID = 0x6E000000
    }
}
