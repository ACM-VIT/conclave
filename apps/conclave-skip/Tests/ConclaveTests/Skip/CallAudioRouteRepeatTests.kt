package conclave.module

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.AudioDeviceInfoBuilder
import org.robolectric.shadows.ShadowAudioManager

@Implements(AudioManager::class)
class CountingAudioManager : ShadowAudioManager() {
    val requested = mutableListOf<Int>()
    var refused: AudioDeviceInfo? = null
    var refusalMillis = 0L
    var saysNoAtOnce = false
    var landingMillis = 0L
    val landings = mutableListOf<AudioDeviceInfo>()
    var now: AudioDeviceInfo? = null
        private set

    private val watching = mutableListOf<AudioDeviceCallback>()

    fun startOn(device: AudioDeviceInfo) {
        now = device
    }

    fun listAgain(vararg devices: AudioDeviceInfo) = watching.forEach { it.onAudioDevicesAdded(devices) }

    @Implementation
    override fun registerAudioDeviceCallback(callback: AudioDeviceCallback, handler: Handler?) {
        watching += callback
        super.registerAudioDeviceCallback(callback, handler)
    }

    @Implementation
    override fun setCommunicationDevice(device: AudioDeviceInfo): Boolean {
        requested.add(device.id)
        if (device === refused) {
            if (saysNoAtOnce) return false
            val before = now
            Handler(Looper.getMainLooper()).postDelayed({ callOnCommunicationDeviceChangedListeners(before) }, refusalMillis)
        } else if (landingMillis > 0 && now !== device) {
            val order = requested.size
            Handler(Looper.getMainLooper()).postDelayed({ if (order == requested.size) land(device) }, landingMillis)
        } else if (now !== device) {
            land(device)
        }
        return true
    }

    private fun land(device: AudioDeviceInfo) {
        now = device
        landings.add(device)
        callOnCommunicationDeviceChangedListeners(device)
    }

    @Implementation
    override fun getCommunicationDevice(): AudioDeviceInfo? = now
}

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [33], shadows = [CountingAudioManager::class])
class CallAudioRouteRepeatTests {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val audio: CountingAudioManager
        get() = Shadow.extract(context.getSystemService(AudioManager::class.java))
    private val speaker = device(2, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
    private val phone = device(1, AudioDeviceInfo.TYPE_BUILTIN_EARPIECE)
    private val headset = device(12, AudioDeviceInfo.TYPE_BLUETOOTH_SCO)
    private val watch = device(13, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP)
    private lateinit var media: WebRTCClient

    private fun device(id: Int, type: Int): AudioDeviceInfo {
        val made = AudioDeviceInfoBuilder.newBuilder().setType(type).build()
        val port = AudioDeviceInfo::class.java.getDeclaredField("mPort").apply { isAccessible = true }.get(made)
        val handle = Class.forName("android.media.AudioHandle").getDeclaredConstructor(Int::class.javaPrimitiveType)
            .apply { isAccessible = true }.newInstance(id)
        portField("mHandle").set(port, handle)
        portField("mRole").setInt(port, ROLE_SINK)
        return made
    }

    private fun portField(name: String) =
        Class.forName("android.media.AudioPort").getDeclaredField(name).apply { isAccessible = true }

    private fun field(name: String) = WebRTCClient::class.java.getDeclaredField(name).apply { isAccessible = true }

    private fun pass(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))

    private fun join(vararg devices: AudioDeviceInfo) {
        audio.setOutputDevices(devices.toList())
        audio.setAvailableCommunicationDevices(devices.toList())
        media = WebRTCClient()
        media.callAudioLane = CallAudioLane(Handler(Looper.getMainLooper()))
        media.routeOwnerOverride = AudioRouteOwner()
        media.onCallAudioRouteChanged = { media.activateCallAudioSession() }
        field("localAudioTargetEnabled").setBoolean(media, true)
        field("localAudioEnabled").setBoolean(media, true)
        media.activateCallAudioSession()
        pass(seconds = 10)
    }

    @Before
    fun allowBluetooth() {
        useThisTestsContext()
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(android.Manifest.permission.BLUETOOTH_CONNECT)
    }

    @After
    fun leave() {
        WebRTCClient::class.java.getDeclaredMethod("releaseCallAudioMode").apply { isAccessible = true }.invoke(media)
    }

    @Test
    fun aRouteTheAppSetItselfIsNotSetAgain() {
        audio.startOn(phone)
        join(speaker, phone)
        val afterJoin = audio.requested.size

        media.selectAudioOutput("out:1")
        pass(seconds = 60)

        assertEquals(1, afterJoin)
        assertEquals(1, audio.requested.size - afterJoin)
    }

    @Test
    fun theSpeakerPickedRightAfterAHeadsetStays() = assertTheSpeakerStays(waitMillis = 0)

    @Test
    fun theSpeakerPickedWhileTheHeadsetIsConnectingStays() = assertTheSpeakerStays(waitMillis = 100)

    private fun assertTheSpeakerStays(waitMillis: Long) {
        audio.startOn(speaker)
        join(speaker, phone)
        audio.landingMillis = 500
        audio.landings.clear()
        media.selectAudioOutput("out:1")
        if (waitMillis > 0) shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(waitMillis))
        media.selectAudioOutput("out:2")
        pass(seconds = 60)

        assertTrue(audio.landings.none { it === phone })
        assertTrue(audio.now === speaker)
        assertEquals("out:2", field("selectedAudioOutputDeviceId").get(media))
    }

    @Test
    fun aHeadsetThatRefusesTheCallIsNotAskedForEver() {
        audio.startOn(speaker)
        audio.refused = headset
        audio.refusalMillis = 2_000
        join(headset, speaker, phone)
        pass(seconds = 60)
        val minute = audio.requested.size
        pass(seconds = 60)

        assertEquals(minute, audio.requested.size)
        assertTrue(minute <= 4)
    }

    @Test
    fun aHeadsetThatRefusesIsNotAskedAgainWhenTheSameDevicesAreListedAgain() {
        audio.startOn(speaker)
        audio.refused = headset
        audio.refusalMillis = 2_000
        join(headset, speaker, phone)
        repeat(30) {
            audio.listAgain(headset, speaker, phone)
            pass(seconds = 2)
        }

        assertEquals(3, audio.requested.count { it == headset.id })
    }

    @Test
    fun aHeadsetThatStoppedAnsweringIsAskedAgainOnceTheDevicesChange() {
        audio.refusalMillis = 2_000
        assertTheHeadsetIsUsedOnceTheOtherDeviceIsGone()
    }

    @Test
    fun aHeadsetThatWasTurnedDownIsAskedAgainOnceTheDevicesChange() {
        audio.saysNoAtOnce = true
        assertTheHeadsetIsUsedOnceTheOtherDeviceIsGone()
    }

    private fun assertTheHeadsetIsUsedOnceTheOtherDeviceIsGone() {
        audio.startOn(speaker)
        audio.refused = headset
        join(headset, watch, speaker, phone)
        pass(seconds = 60)
        assertTrue(audio.now !== headset)

        audio.refused = null
        audio.setAvailableCommunicationDevices(listOf(headset, speaker, phone))
        audio.removeOutputDevice(watch, true)
        pass(seconds = 10)

        assertTrue(audio.now === headset)
    }

    @Test
    fun aHeadsetThatIsStillAnsweringIsNotAskedTwiceWhenAnotherDeviceArrives() {
        audio.startOn(speaker)
        join(speaker, phone)
        audio.refused = headset
        audio.refusalMillis = 60_000
        audio.setAvailableCommunicationDevices(listOf(headset, speaker, phone))
        audio.addOutputDevice(headset, true)
        fun asks() = audio.requested.count { it == headset.id }
        var waited = 0
        while (asks() == 0 && waited++ < 100) shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
        assertEquals(1, asks())

        audio.addOutputDevice(watch, true)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1_200))

        assertEquals(1, asks())
    }

    private companion object {
        const val ROLE_SINK = 2
    }
}
