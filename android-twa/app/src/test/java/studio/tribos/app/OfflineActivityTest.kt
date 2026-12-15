package studio.tribos.app

import android.content.Intent
import android.view.View
import android.widget.Button
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class OfflineActivityTest {

    @Test
    fun `shows offline status when still disconnected on retry`() {
        val intent = Intent().putExtra(OfflineActivity.EXTRA_TARGET_URL, "https://www.tribos.studio/ride/new")
        val controller = Robolectric.buildActivity(OfflineActivity::class.java, intent)
        val activity = controller.get()
        activity.connectivityCheckerFactory = { object : ConnectivityChecker { override fun isOnline() = false } }
        controller.setup()

        val status = activity.findViewById<TextView>(R.id.offline_status)
        val retry = activity.findViewById<Button>(R.id.offline_retry_button)

        assertEquals(View.GONE, status.visibility)
        retry.performClick()

        assertEquals(View.VISIBLE, status.visibility)
        assertFalse(activity.isFinishing)
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun `relaunches TribosLauncherActivity with target URL when back online on large screen`() {
        val intent = Intent().putExtra(OfflineActivity.EXTRA_TARGET_URL, "https://www.tribos.studio/ride/new")
        val controller = Robolectric.buildActivity(OfflineActivity::class.java, intent)
        val activity = controller.get()
        activity.connectivityCheckerFactory = { object : ConnectivityChecker { override fun isOnline() = true } }
        controller.setup()

        activity.findViewById<Button>(R.id.offline_retry_button).performClick()

        val nextIntent = Shadows.shadowOf(activity).nextStartedActivity
        assertNotNull(nextIntent)
        assertEquals(TribosLauncherActivity::class.java.name, nextIntent.component?.className)
        assertEquals("https://www.tribos.studio/ride/new", nextIntent.dataString)
        assertTrue(activity.isFinishing)
    }
}
