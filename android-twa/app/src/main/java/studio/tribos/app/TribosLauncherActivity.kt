package studio.tribos.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import com.google.androidbrowserhelper.trusted.LauncherActivity

class TribosLauncherActivity : LauncherActivity() {

    internal var connectivityCheckerFactory: () -> ConnectivityChecker = {
        SystemConnectivityChecker(applicationContext)
    }

    private var onlineAtLaunch: Boolean? = null

    private fun checkOnline(): Boolean {
        return onlineAtLaunch ?: connectivityCheckerFactory().isOnline().also { onlineAtLaunch = it }
    }

    override fun shouldLaunchImmediately(): Boolean {
        return LaunchRouter.decideDestination(checkOnline()) == LaunchDestination.TWA
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (LaunchRouter.decideDestination(checkOnline()) == LaunchDestination.OFFLINE) {
            val targetUri = LaunchRouter.resolveLaunchUri(intent?.data)
            startActivity(
                Intent(this, OfflineActivity::class.java).apply {
                    putExtra(OfflineActivity.EXTRA_TARGET_URL, targetUri.toString())
                }
            )
            finish()
        }
    }

    override fun getLaunchingUrl(): Uri {
        return LaunchRouter.resolveLaunchUri(intent?.data)
    }
}
