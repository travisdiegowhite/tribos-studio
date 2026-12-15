package studio.tribos.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.TextView
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class OfflineActivity : AppCompatActivity() {

    internal var connectivityCheckerFactory: () -> ConnectivityChecker = {
        SystemConnectivityChecker(applicationContext)
    }

    private lateinit var statusText: TextView
    private lateinit var targetUrl: String

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_offline)

        targetUrl = intent?.getStringExtra(EXTRA_TARGET_URL) ?: LaunchRouter.DEFAULT_URL

        val root: View = findViewById(R.id.offline_root)
        val initialPaddingLeft = root.paddingLeft
        val initialPaddingTop = root.paddingTop
        val initialPaddingRight = root.paddingRight
        val initialPaddingBottom = root.paddingBottom

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(
                initialPaddingLeft + bars.left,
                initialPaddingTop + bars.top,
                initialPaddingRight + bars.right,
                initialPaddingBottom + bars.bottom,
            )
            insets
        }

        statusText = findViewById(R.id.offline_status)
        val retryButton: Button = findViewById(R.id.offline_retry_button)
        retryButton.setOnClickListener { handleRetry() }
    }

    internal fun handleRetry() {
        if (connectivityCheckerFactory().isOnline()) {
            val launchIntent = Intent(this, TribosLauncherActivity::class.java).apply {
                action = Intent.ACTION_VIEW
                data = LaunchRouter.resolveLaunchUri(Uri.parse(targetUrl))
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(launchIntent)
            finish()
        } else {
            statusText.setText(R.string.offline_still_disconnected)
            statusText.visibility = View.VISIBLE
        }
    }

    companion object {
        const val EXTRA_TARGET_URL = "studio.tribos.app.EXTRA_TARGET_URL"
    }
}
