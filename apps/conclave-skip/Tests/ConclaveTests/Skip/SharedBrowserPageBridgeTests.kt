package conclave.module

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.view.KeyEvent
import android.webkit.WebResourceRequest
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import skip.foundation.Data
import skip.foundation.JSONDecoder

private const val FRAME_PAGE = "renderer#0"

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class SharedBrowserPageBridgeTests {
    private val renderer = "a".repeat(64)

    private fun page(status: SharedBrowserStatus = SharedBrowserStatus.live, access: SharedBrowserAccess = SharedBrowserAccess.everyone) =
        SharedBrowserPageState(status = status, title = "Example", loading = false, canGoBack = true, canGoForward = false, access = access,
            renderer = renderer)

    private fun inputs(connected: Boolean = true, host: Boolean = false, sharing: Boolean = false, page: SharedBrowserPageState = page(),
        pointers: skip.lib.Array<BrowserPointer> = skip.lib.arrayOf()) =
        BrowserPageInputs(callSession = 1, isActive = true, isConnected = connected, isHost = host, isObserver = false,
            address = "https://www.example.com/docs", sharerName = "Avery", isYouSharing = sharing, page = page,
            pointers = pointers, assetsURL = "https://sfu.example")

    private fun request(url: String): WebResourceRequest = object : WebResourceRequest {
        override fun getUrl(): Uri = Uri.parse(url)
        override fun isForMainFrame() = false
        override fun isRedirect() = false
        override fun hasGesture() = false
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = emptyMap<String, String>()
    }

    private fun assets(frames: BrowserFrameQueue = BrowserFrameQueue(), sfuURL: String = "") =
        BrowserPageAssets(RuntimeEnvironment.getApplication(), frames, FRAME_PAGE, sfuURL)

    private fun openFrames() = BrowserFrameQueue().also { it.open(for_ = FRAME_PAGE) }

    private fun bytes(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }

    @Test fun theServersStateIsRead() {
        val json = "{\"active\":true,\"url\":\"https://example.com/\",\"controllerUserId\":\"person_1\",\"provider\":\"kitesurf\"," +
            "\"roomId\":\"r\",\"page\":{\"status\":\"reconnecting\",\"title\":\"Example Domain\",\"loading\":true,\"canGoBack\":true," +
            "\"canGoForward\":false,\"access\":\"sharer\",\"renderer\":\"$renderer\"}}"
        val state = JSONDecoder().decode(BrowserStateNotification::class, from = Data(platformValue = json.toByteArray(Charsets.UTF_8)))
        assertNull(state.noVncUrl)
        assertEquals(SharedBrowserPageState(status = SharedBrowserStatus.reconnecting, title = "Example Domain", loading = true,
            canGoBack = true, canGoForward = false, access = SharedBrowserAccess.sharer, renderer = renderer), state.page)
    }

    @Test fun aFrameReachesTheWebViewWithItsNumberInFrontAndItsBytesUntouched() {
        val frames = openFrames()
        val response = assets(frames).answer(request("https://appassets.androidplatform.net/frames/next"))
        val read = CompletableFuture<ByteArray>()
        thread { read.complete(response.data.readBytes()) }
        Thread.sleep(50)
        assertFalse("the web view waits for the next frame", read.isDone)
        var answer: Boolean? = null
        frames.offer(Data(platformValue = bytes(75, 0, 1, 255, 10, 13, 0))) { answer = it }
        assertArrayEquals(bytes(0, 0, 0, 1, 75, 0, 1, 255, 10, 13, 0), read.get(5, TimeUnit.SECONDS))
        assertNull("nothing is acknowledged before it is drawn", answer)
        frames.drawn(id = 1, isDrawn = true)
        assertEquals(true, answer)
    }

    @Test fun closingTheStreamReleasesTheWaitingRequest() {
        val frames = openFrames()
        val response = assets(frames).answer(request("https://appassets.androidplatform.net/frames/next"))
        val read = CompletableFuture<ByteArray>()
        thread { read.complete(response.data.readBytes()) }
        frames.clear()
        assertEquals(0, read.get(5, TimeUnit.SECONDS).size)
    }

    @Test fun aRequestTheWebViewDroppedLeavesTheFrameForTheNextOne() {
        val frames = openFrames()
        val source = assets(frames)
        source.answer(request("https://appassets.androidplatform.net/frames/next")).data.close()
        frames.offer(Data(platformValue = bytes(7))) { }
        val next = source.answer(request("https://appassets.androidplatform.net/frames/next"))
        assertArrayEquals(bytes(0, 0, 0, 1, 7), next.data.readBytes())
    }

    @Test fun thePageGetsTheRendererFromTheServerAndNothingElse() {
        ServerSocket(0, 5, InetAddress.getLoopbackAddress()).use { server ->
            val asked = CompletableFuture<String>()
            thread {
                server.accept().use { socket ->
                    asked.complete(socket.getInputStream().bufferedReader().readLine())
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc".toByteArray())
                }
            }
            val assets = assets(sfuURL = "http://127.0.0.1:${server.localPort}/?token=secret")
            val wasm = assets.answer(request("https://appassets.androidplatform.net/browser/renderer/$renderer.wasm"))
            assertEquals("application/wasm", wasm.mimeType)
            assertArrayEquals("abc".toByteArray(), wasm.data.readBytes())
            assertEquals("GET /browser/renderer/$renderer.wasm HTTP/1.1", asked.get(5, TimeUnit.SECONDS))
            for (url in listOf("https://appassets.androidplatform.net/health", "https://example.com/frames/next",
                "http://appassets.androidplatform.net/frames/next", "https://appassets.androidplatform.net/browser/fonts/%2e%2e%2fstate")) {
                assertEquals(url, 404, assets.answer(request(url)).statusCode)
            }
        }
    }

    @Test fun whatTheKeyboardDidBecomesTextAndKeys() {
        val start = BrowserTyping.guardText
        fun typed(before: String, after: String): List<BrowserPageOrder> =
            BrowserTyping.orders(BrowserTyping.change(from = before, to = after)).toList()
        val backspace = BrowserPageOrder.key(BrowserPageKey.backspace)
        assertEquals(listOf(BrowserPageOrder.text("h")), typed(start, start + "h"))
        assertEquals(listOf(backspace, backspace, BrowserPageOrder.text("he ")), typed(start + "teh", start + "the "))
        assertEquals(listOf(backspace), typed(start, ""))
        assertEquals(listOf(BrowserPageOrder.text("one"), BrowserPageOrder.key(BrowserPageKey.enter), BrowserPageOrder.text("two")),
            typed(start, start + "one\ntwo"))
        assertEquals("one emoji is one key", listOf(backspace), typed(start + "a\uD83D\uDC4D", start + "a"))
        assertEquals(listOf(BrowserPageOrder.text("\uD83D\uDC4D\u00E9")), typed(start + "a", start + "a\uD83D\uDC4D\u00E9"))
    }

    @Test fun arrowKeysOfARealKeyboardReachThePageBetweenTheLetters() {
        val presenter = BrowserPagePresenter()
        val told = mutableListOf<String>()
        presenter.apply(inputs())
        presenter.setOnScreen(true)
        presenter.pageStarted(key = presenter.model.pageKey) { told.add(it) }
        presenter.heard("{\"type\":\"shown\"}", key = presenter.model.pageKey)
        val field = BrowserKeyboardField(RuntimeEnvironment.getApplication(), presenter)
        field.setShown(true)
        told.clear()
        field.append("ab")
        for (code in listOf(KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_DOWN)) {
            assertTrue(field.onKeyDown(code, KeyEvent(KeyEvent.ACTION_DOWN, code)))
        }
        field.append("c")
        assertEquals(listOf("ab", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "c"),
            told.map { JSONObject(it) }.map { it.optString("text").ifEmpty { it.optString("key") } })
    }

    @Test fun keysHeldWithAnArrowReachThePage() {
        val presenter = BrowserPagePresenter()
        val told = mutableListOf<JSONObject>()
        presenter.apply(inputs())
        presenter.setOnScreen(true)
        presenter.pageStarted(key = presenter.model.pageKey) { told.add(JSONObject(it)) }
        presenter.heard("{\"type\":\"shown\"}", key = presenter.model.pageKey)
        val field = BrowserKeyboardField(RuntimeEnvironment.getApplication(), presenter)
        field.setShown(true)
        told.clear()
        val shift = KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
        val control = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        val alt = KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON
        for (held in listOf(0, shift, control, control or shift, alt, alt or shift)) {
            val code = KeyEvent.KEYCODE_DPAD_LEFT
            assertTrue(field.onKeyDown(code, KeyEvent(0L, 0L, KeyEvent.ACTION_DOWN, code, 0, held)))
        }
        assertEquals(listOf("" to false, "" to true, "word" to false, "word" to true, "line" to false, "line" to true),
            told.map { it.optString("reach") to it.optBoolean("isExtending") })
        assertTrue(told.all { it.getString("key") == "ArrowLeft" })
    }

    @Test fun shortcutsOfARealKeyboardReachThePageAndNotTheHiddenField() {
        val context = RuntimeEnvironment.getApplication()
        val presenter = BrowserPagePresenter()
        val told = mutableListOf<JSONObject>()
        val copies = mutableListOf<BrowserPageCommand>()
        presenter.apply(inputs())
        presenter.setOnScreen(true)
        presenter.pageStarted(key = presenter.model.pageKey) { told.add(JSONObject(it)) }
        presenter.onCommand = { copies.add(it) }
        val field = BrowserKeyboardField(context, presenter)
        field.setShown(true)
        (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("", "one\ntwo"))
        told.clear()
        fun press(code: Int) =
            field.onKeyShortcut(code, KeyEvent(0L, 0L, KeyEvent.ACTION_DOWN, code, 0, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON))
        for (code in listOf(KeyEvent.KEYCODE_A, KeyEvent.KEYCODE_C, KeyEvent.KEYCODE_X, KeyEvent.KEYCODE_V)) assertTrue(press(code))
        assertEquals(listOf("selectAll", "text"), told.map { it.getString("type") })
        assertEquals("one\ntwo", told.last().getString("text"))
        assertEquals(listOf(BrowserPageCommand.copy(isCut = false, browser = 1), BrowserPageCommand.copy(isCut = true, browser = 1)), copies)
        assertEquals("nothing is selected in the hidden field", field.selectionStart, field.selectionEnd)
    }

    @Test fun onlyMeLeavesOthersWithoutControlsAndTheHostWithTheMenu() {
        val presenter = BrowserPagePresenter()
        val commands = mutableListOf<BrowserPageCommand>()
        presenter.onCommand = { commands.add(it) }
        presenter.setOnScreen(true)
        presenter.apply(inputs(host = true, page = page(access = SharedBrowserAccess.sharer)))
        assertEquals(1, commands.size)
        assertTrue(commands.first() is BrowserPageCommand.WatchCase)
        assertFalse(presenter.model.canUse || presenter.model.canGoBack || presenter.open("example.org"))
        presenter.setAccess(SharedBrowserAccess.everyone)
        assertEquals(BrowserPageCommand.setAccess(SharedBrowserAccess.everyone), commands.last())
        presenter.apply(inputs(sharing = true, page = page(access = SharedBrowserAccess.sharer)))
        assertTrue(presenter.model.canUse && presenter.open("example.org"))
        assertEquals(BrowserPageCommand.navigate("https://example.org", browser = 1), commands.last())
        assertEquals("example.org", presenter.model.site)
    }

    @Test fun cursorsReachThePageWithNamesAndColoursOfTheTiles() {
        val list = JSONObject("{\"owners\":[{\"key\":7,\"userId\":\"person_maya\"}]}").toString()
        val owner = JSONDecoder().decode(SharedBrowserCursorOwners::class, from = Data(platformValue = list.toByteArray(Charsets.UTF_8))).owners[0]
        assertEquals(SharedBrowserCursorOwner(key = 7, userId = "person_maya"), owner)
        val pointer = BrowserPointer.make(key = owner.key, name = "Maya", userId = owner.userId)
        val tile = ConclaveAvatarIdentity.make(name = "Maya", id = "person_maya").fill
        assertEquals("rgb(${(tile shr 16) and 255}, ${(tile shr 8) and 255}, ${tile and 255})", pointer.color)

        val presenter = BrowserPagePresenter()
        val orders = mutableListOf<JSONObject>()
        presenter.setOnScreen(true)
        presenter.apply(inputs(pointers = skip.lib.arrayOf(pointer)))
        presenter.pageStarted(key = presenter.model.pageKey) { orders.add(JSONObject(it)) }
        val told = orders.first { it.getString("type") == "cursorOwners" }.getJSONArray("owners").getJSONObject(0)
        assertEquals("Maya", told.getString("name"))
        assertEquals(7, told.getInt("key"))
        presenter.showCursors("[[7,640,480,1,0]]")
        assertEquals(640, orders.last().getJSONArray("cursors").getJSONArray(0).getInt(1))
        presenter.cut()
        presenter.copyAnswered("from an earlier browser", isCut = true, browser = 0)
        assertTrue(orders.none { it.getString("type") == "cut" })
        presenter.copyAnswered("a \"word\"", isCut = true, browser = 1)
        assertEquals("a \"word\"", orders.last { it.getString("type") == "cut" }.getString("text"))
    }

    @Test fun eachStateHasItsWords() {
        val presenter = BrowserPagePresenter()
        presenter.setOnScreen(true)
        presenter.apply(inputs())
        assertEquals("br_opening", browserPageNoticeResource(presenter.model.notice))
        presenter.heard("{\"type\":\"shown\"}", key = presenter.model.pageKey)
        assertNull(browserPageNoticeResource(presenter.model.notice))
        assertEquals("br_copied", browserPageChipResource(presenter.model, BrowserPageNote.copied))
        assertFalse(presenter.open("two words"))
        assertEquals("br_err_spaces", browserPageChipResource(presenter.model, BrowserPageNote.copied))
        presenter.clearProblem()
        presenter.apply(inputs(page = page(SharedBrowserStatus.failed)))
        assertEquals("br_unreachable", browserPageNoticeResource(presenter.model.notice))
    }
}
