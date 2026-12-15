package studio.tribos.app

import android.content.Intent
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows

@RunWith(RobolectricTestRunner::class)
class TribosLauncherActivityTest {

    @Test
    fun `routes to OfflineActivity with preserved target URL when device is offline`() {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://www.tribos.studio/ride/new"))
        val controller = Robolectric.buildActivity(TribosLauncherActivity::class.java, intent)
        val activity = controller.get()
        activity.connectivityCheckerFactory = { object : ConnectivityChecker { override fun isOnline() = false } }
        controller.create()

        val nextIntent = Shadows.shadowOf(activity).nextStartedActivity
        assertNotNull(nextIntent)
        assertEquals(OfflineActivity::class.java.name, nextIntent.component?.className)
        assertEquals("https://www.tribos.studio/ride/new", nextIntent.getStringExtra(OfflineActivity.EXTRA_TARGET_URL))
        assertTrue(activity.isFinishing)
    }
}
