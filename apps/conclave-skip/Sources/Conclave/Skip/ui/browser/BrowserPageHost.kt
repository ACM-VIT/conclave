package conclave.module

import android.annotation.SuppressLint
import android.content.ClipboardManager
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Rect
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.ActionMode
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.Menu
import android.view.MenuItem
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputMethodManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.CompletableFuture
import okhttp3.Cache
import okhttp3.OkHttpClient
import okhttp3.Request

@SuppressLint("ViewConstructor")
internal class BrowserPageHost(
    private val activityContext: MutableContextWrapper,
    private val page: BrowserPagePresenter,
    private val stageArgb: Int,
) : FrameLayout(activityContext), BrowserPageSurface {
    private val field = BrowserKeyboardField(activityContext, page)
    private var web: WebView? = null
    private var assets: BrowserPageAssets? = null
    private var editMenu: ActionMode? = null
    private var key = ""

    init {
        setBackgroundColor(stageArgb)
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        addView(field, LayoutParams(1, 1))
        page.onHeld = { performHapticFeedback(HapticFeedbackConstants.LONG_PRESS) }
        page.onMenu = { x, y -> openMenu(x, y) }
        page.onCopied = { text -> ClipboardHelper.copyToClipboard(text, "") }
    }

    fun show(context: Context, model: BrowserPageModel, isTyping: Boolean) {
        activityContext.baseContext = context
        if (model.pageKey != key) {
            key = model.pageKey
            removeWeb()
            if (key.isNotEmpty()) showWeb(model)
        }
        assets?.sfuURL = model.assetsURL
        if (field.setShown(isTyping)) editMenu?.finish()
    }

    override fun close() {
        field.setShown(false)
        removeWeb()
        (parent as? FrameLayout)?.removeView(this)
    }

    private fun removeWeb() {
        editMenu?.finish()
        val old = web ?: return
        web = null
        assets = null
        removeView(old)
        old.stopLoading()
        old.destroy()
    }

    private fun showWeb(model: BrowserPageModel) {
        val pageKey = key
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            post { page.pageEnded(key = pageKey) }
            return
        }
        val source = BrowserPageAssets(activityContext.applicationContext, page.frames, pageKey, model.assetsURL)
        assets = source
        val next = makeWeb(pageKey, source)
        val origins = setOf(BrowserPageAddress.androidOrigin)
        WebViewCompat.addWebMessageListener(next, BrowserPageAddress.pagePort, origins) { _, message, _, _, reply ->
            val text = message.data ?: return@addWebMessageListener
            if (BrowserPageNews.read(text)?.type == "ready") {
                page.pageStarted(key = pageKey) { order -> reply.postMessage(order) }
            } else {
                page.heard(text, key = pageKey)
            }
        }
        WebViewCompat.addWebMessageListener(next, BrowserPageAddress.inputPort, origins) { _, message, _, _, _ ->
            message.data?.let { page.heardInput(it, key = pageKey) }
        }
        web = next
        addView(next, 0, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        next.loadUrl(BrowserPageAddress.page(origin = BrowserPageAddress.androidOrigin, renderer = model.renderer))
    }

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    private fun makeWeb(pageKey: String, assets: BrowserPageAssets): WebView {
        val next = WebView(activityContext)
        next.setBackgroundColor(stageArgb)
        next.isVerticalScrollBarEnabled = false
        next.isHorizontalScrollBarEnabled = false
        next.overScrollMode = OVER_SCROLL_NEVER
        next.isHapticFeedbackEnabled = false
        next.isFocusable = false
        next.isFocusableInTouchMode = false
        next.setOnLongClickListener { true }
        next.setOnTouchListener { view, event ->
            if (event.actionMasked == MotionEvent.ACTION_DOWN) editMenu?.finish()
            view.parent?.requestDisallowInterceptTouchEvent(true)
            false
        }
        with(next.settings) {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            setSupportMultipleWindows(false)
            setGeolocationEnabled(false)
        }
        next.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse = assets.answer(request)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) page.pageEnded(key = pageKey)
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                page.pageEnded(key = pageKey)
                return true
            }
        }
        return next
    }

    private fun openMenu(x: Double, y: Double) {
        val density = resources.displayMetrics.density
        val left = (x * density).toInt()
        val top = (y * density).toInt()
        editMenu?.finish()
        editMenu = startActionMode(object : ActionMode.Callback2() {
            override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean {
                if (page.isTyping) menu.add(Menu.NONE, android.R.id.cut, 0, android.R.string.cut)
                menu.add(Menu.NONE, android.R.id.copy, 1, android.R.string.copy)
                if (context.clipboard()?.hasPrimaryClip() == true) menu.add(Menu.NONE, android.R.id.paste, 2, android.R.string.paste)
                menu.add(Menu.NONE, android.R.id.selectAll, 3, android.R.string.selectAll)
                return true
            }

            override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean = false

            override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean {
                page.edit(item.itemId, context)
                mode.finish()
                return true
            }

            override fun onDestroyActionMode(mode: ActionMode) {
                if (editMenu === mode) editMenu = null
            }

            override fun onGetContentRect(mode: ActionMode, view: View, outRect: Rect) {
                outRect.set(left, top, left + 1, top + 1)
            }
        }, ActionMode.TYPE_FLOATING)
    }

    fun pasteClipboard() {
        page.edit(android.R.id.paste, context)
    }
}

private fun Context.clipboard(): ClipboardManager? = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager

private fun BrowserPagePresenter.edit(action: Int, context: Context): Boolean {
    when (action) {
        android.R.id.cut -> cut()
        android.R.id.copy -> copy()
        android.R.id.paste -> {
            val copied = context.clipboard()?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)
            if (copied != null) paste(copied.toString())
        }
        android.R.id.selectAll -> send(skip.lib.arrayOf(BrowserPageOrder.selectAll()))
        else -> return false
    }
    return true
}

@SuppressLint("AppCompatCustomView", "ViewConstructor")
internal class BrowserKeyboardField(context: Context, private val page: BrowserPagePresenter) : EditText(context), TextWatcher {
    private var sent = BrowserTyping.guardText
    private var isShown = false
    private var isRestarting = false

    init {
        alpha = 0f
        background = null
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN or
            EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        addTextChangedListener(this)
        setOnEditorActionListener { _, _, event ->
            if (event != null && event.action != KeyEvent.ACTION_DOWN) return@setOnEditorActionListener true
            press(BrowserPageOrder.key(BrowserPageKey.enter))
            true
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        val arrow = arrowKey(keyCode) ?: return super.onKeyDown(keyCode, event)
        val reach = when {
            event.isCtrlPressed -> BrowserKeyReach.word
            event.isAltPressed -> BrowserKeyReach.line
            else -> BrowserKeyReach.character
        }
        press(BrowserPageOrder.key(arrow, reach = reach, isExtending = event.isShiftPressed))
        return true
    }

    override fun onKeyShortcut(keyCode: Int, event: KeyEvent): Boolean {
        val action = if (event.hasModifiers(KeyEvent.META_CTRL_ON)) shortcutAction(keyCode) else null
        return if (action == null) super.onKeyShortcut(keyCode, event) else onTextContextMenuItem(action)
    }

    override fun onTextContextMenuItem(id: Int): Boolean {
        sendTyped()
        if (!page.edit(id, context)) return super.onTextContextMenuItem(id)
        startAgain()
        return true
    }

    private fun press(key: BrowserPageOrder) {
        sendTyped()
        page.send(skip.lib.arrayOf(key))
        startAgain()
    }

    fun setShown(show: Boolean): Boolean {
        if (show == isShown) return false
        isShown = show
        val keyboard = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager ?: return true
        if (show) {
            isFocusable = true
            isFocusableInTouchMode = true
            startAgain()
            requestFocus()
            post { keyboard.showSoftInput(this, InputMethodManager.SHOW_IMPLICIT) }
        } else {
            keyboard.hideSoftInputFromWindow(windowToken, 0)
            clearFocus()
            isFocusable = false
        }
        return true
    }

    override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) {}

    override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) {}

    override fun afterTextChanged(text: Editable?) {
        if (!isRestarting && !(text != null && isComposing(text) && writesWithCandidates())) sendTyped()
    }

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val connection = super.onCreateInputConnection(outAttrs) ?: return null
        return object : InputConnectionWrapper(connection, true) {
            override fun finishComposingText(): Boolean = super.finishComposingText().also { sendTyped() }
        }
    }

    override fun onDetachedFromWindow() {
        setShown(false)
        super.onDetachedFromWindow()
    }

    private fun isComposing(text: Editable) = BaseInputConnection.getComposingSpanStart(text) >= 0

    private fun writesWithCandidates(): Boolean {
        val keyboard = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        val language = keyboard?.currentInputMethodSubtype?.let { it.languageTag.ifEmpty { it.locale } } ?: return false
        return language.take(2).lowercase() in COMPOSED_LANGUAGES
    }

    private fun sendTyped() {
        if (isRestarting || !isShown) return
        val typed = text.toString()
        page.send(BrowserTyping.orders(BrowserTyping.change(from = sent, to = typed)))
        sent = typed
        if (!typed.startsWith(BrowserTyping.guardText) || typed.length > LONGEST_KEPT) startAgain()
    }

    private fun startAgain() {
        isRestarting = true
        sent = BrowserTyping.guardText
        setText(sent)
        setSelection(sent.length)
        isRestarting = false
    }

    private companion object {
        const val LONGEST_KEPT = 400
        val COMPOSED_LANGUAGES = setOf("zh", "ja", "ko")

        fun arrowKey(keyCode: Int): BrowserPageKey? = when (keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT -> BrowserPageKey.arrowLeft
            KeyEvent.KEYCODE_DPAD_UP -> BrowserPageKey.arrowUp
            KeyEvent.KEYCODE_DPAD_RIGHT -> BrowserPageKey.arrowRight
            KeyEvent.KEYCODE_DPAD_DOWN -> BrowserPageKey.arrowDown
            else -> null
        }

        fun shortcutAction(keyCode: Int): Int? = when (keyCode) {
            KeyEvent.KEYCODE_A -> android.R.id.selectAll
            KeyEvent.KEYCODE_C -> android.R.id.copy
            KeyEvent.KEYCODE_V -> android.R.id.paste
            KeyEvent.KEYCODE_X -> android.R.id.cut
            else -> null
        }
    }
}

internal class BrowserPageAssets(private val context: Context, private val frames: BrowserFrameQueue, private val pageKey: String, @Volatile var sfuURL: String) {
    fun answer(request: WebResourceRequest): WebResourceResponse {
        val url = request.url
        if (url.scheme + "://" + url.host != BrowserPageAddress.androidOrigin) return refused()
        return when (val wanted = BrowserPageAddress.request(path = url.path ?: "")) {
            is BrowserPageRequest.PageCase -> body("text/html", context.assets.open(BrowserPageAddress.resource + ".html"))
            is BrowserPageRequest.NextFrameCase -> body("application/octet-stream", NextFrameStream(frames, pageKey))
            is BrowserPageRequest.AssetCase -> {
                val source = BrowserPageAddress.assetURL(sfuURL = sfuURL, path = wanted.associated0) ?: return refused()
                body(BrowserPageAddress.mimeType(path = wanted.associated0), AssetStream(client(context), source))
            }
            is BrowserPageRequest.RefusedCase -> refused()
        }
    }

    private fun body(mimeType: String, stream: InputStream): WebResourceResponse =
        WebResourceResponse(mimeType, "utf-8", 200, "OK", mapOf("Cache-Control" to "no-store"), stream)

    private fun refused(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private companion object {
        const val CACHE_BYTES = 384L * 1024 * 1024
        private var shared: OkHttpClient? = null

        @Synchronized
        fun client(context: Context): OkHttpClient = shared ?: OkHttpClient.Builder()
            .cache(Cache(File(context.cacheDir, "shared-browser"), CACHE_BYTES))
            .followRedirects(false)
            .build()
            .also { shared = it }
    }
}

private abstract class LateStream : InputStream() {
    private var opened: InputStream? = null

    abstract fun open(): InputStream

    private fun source(): InputStream = opened ?: open().also { opened = it }

    override fun read(): Int = source().read()

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int = source().read(buffer, offset, length)

    override fun close() {
        opened?.close()
    }
}

private class NextFrameStream(private val frames: BrowserFrameQueue, pageKey: String) : LateStream() {
    private val frame = CompletableFuture<ByteArray>()
    private val ticket = frames.next(for_ = pageKey) { next -> frame.complete(next?.body?.platformValue ?: ByteArray(0)) }

    override fun open(): InputStream = ByteArrayInputStream(frame.get())

    override fun close() {
        frames.cancel(ticket)
        frame.complete(ByteArray(0))
        super.close()
    }
}

private class AssetStream(private val client: OkHttpClient, private val address: String) : LateStream() {
    override fun open(): InputStream {
        for (pause in RETRY_AFTER_MS) {
            load()?.let { return it }
            Thread.sleep(pause)
        }
        return load() ?: throw IOException("A part of the shared browser did not load")
    }

    private fun load(): InputStream? {
        val response = runCatching { client.newCall(Request.Builder().url(address).build()).execute() }.getOrNull() ?: return null
        if (response.code == 200) return response.body.byteStream()
        response.close()
        return null
    }

    private companion object {
        val RETRY_AFTER_MS = longArrayOf(500, 2_000)
    }
}
