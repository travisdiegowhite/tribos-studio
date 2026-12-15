package studio.tribos.app

import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class LaunchRouterTest {

    @Test
    fun `defaults to today URL when incoming URI is null`() {
        assertEquals(LaunchRouter.DEFAULT_URL, LaunchRouter.resolveLaunchUri(null).toString())
    }

    @Test
    fun `preserves deep links on www tribos studio`() {
        val uri = Uri.parse("https://www.tribos.studio/r/abc-123?foo=1")
        assertEquals("https://www.tribos.studio/r/abc-123?foo=1", LaunchRouter.resolveLaunchUri(uri).toString())
    }

    @Test
    fun `canonicalizes apex tribos studio links to www`() {
        val uri = Uri.parse("https://tribos.studio/ride/new")
        assertEquals("https://www.tribos.studio/ride/new", LaunchRouter.resolveLaunchUri(uri).toString())
    }

    @Test
    fun `rejects non-tribos or non-https links back to default URL`() {
        assertEquals(
            LaunchRouter.DEFAULT_URL,
            LaunchRouter.resolveLaunchUri(Uri.parse("https://evil.example.com/phish")).toString(),
        )
        assertEquals(
            LaunchRouter.DEFAULT_URL,
            LaunchRouter.resolveLaunchUri(Uri.parse("http://www.tribos.studio/today")).toString(),
        )
    }

    @Test
    fun `routes online launches to TWA and offline launches to OFFLINE`() {
        assertEquals(LaunchDestination.TWA, LaunchRouter.decideDestination(isOnline = true))
        assertEquals(LaunchDestination.OFFLINE, LaunchRouter.decideDestination(isOnline = false))
    }
}
