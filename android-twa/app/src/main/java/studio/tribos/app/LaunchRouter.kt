package studio.tribos.app

import android.net.Uri

enum class LaunchDestination {
    TWA,
    OFFLINE,
}

object LaunchRouter {
    const val DEFAULT_URL = "https://www.tribos.studio/today"
    private val ALLOWED_HOSTS = setOf("www.tribos.studio", "tribos.studio")

    fun resolveLaunchUri(incoming: Uri?): Uri {
        if (incoming == null) return Uri.parse(DEFAULT_URL)
        val scheme = incoming.scheme?.lowercase()
        val host = incoming.host?.lowercase()
        if (scheme == "https" && host != null && host in ALLOWED_HOSTS) {
            return if (host == "tribos.studio") {
                incoming.buildUpon().authority("www.tribos.studio").build()
            } else {
                incoming
            }
        }
        return Uri.parse(DEFAULT_URL)
    }

    fun decideDestination(isOnline: Boolean): LaunchDestination {
        return if (isOnline) LaunchDestination.TWA else LaunchDestination.OFFLINE
    }
}
