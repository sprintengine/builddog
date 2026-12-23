package ai.sprintengine.keyboardinset

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowInsets
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.max

// The keyboard's height on Android 11 and later, each time it changes
// (mobile/src/components/keyboardHeight.ts).
//
// React Native reports the keyboard there only when it becomes visible or
// hidden (`checkForKeyboardEvents` in ReactRootView.java). It sends the height
// that it reads at that moment, and says nothing when the height changes
// afterwards: when the person switches to emoji or to another keyboard, when a
// row of suggestions appears, or when the window hears that the keyboard is
// visible before it hears how tall it is.
//
//   onHeightChange   { height }: how far the keyboard reaches above the system
//                    bars, in dp, and 0 while it is away. This is the measure
//                    that React Native's own event uses.
//
// The window lays out again whenever its insets change, so the height is read
// after each layout, as React Native does, and sent only when it is a new one.
class KeyboardInsetModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val onLayout = ViewTreeObserver.OnGlobalLayoutListener { read() }

  // These are used on the main thread alone.
  private var observing = false
  private var window: View? = null
  private var sent = 0

  override fun definition() = ModuleDefinition {
    Name("BuildDogKeyboardInset")

    Events("onHeightChange")

    OnStartObserving {
      main.post {
        observing = true
        watch()
      }
    }

    OnStopObserving {
      main.post {
        observing = false
        unwatch()
      }
    }

    // The activity may be a new one, with a window of its own.
    OnActivityEntersForeground {
      main.post { if (observing) watch() }
    }

    OnDestroy {
      main.post {
        observing = false
        unwatch()
      }
    }
  }

  private fun watch() {
    val current = appContext.currentActivity?.window?.decorView ?: return
    if (current !== window) {
      unwatch()
      window = current
      current.viewTreeObserver.addOnGlobalLayoutListener(onLayout)
    }
    read()
  }

  private fun unwatch() {
    window?.viewTreeObserver?.removeOnGlobalLayoutListener(onLayout)
    window = null
  }

  private fun read() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    val view = window ?: return
    val insets = view.rootWindowInsets ?: return
    val height =
      if (insets.isVisible(WindowInsets.Type.ime())) {
        val keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom
        val bars = insets.getInsets(WindowInsets.Type.systemBars()).bottom
        max(0, keyboard - bars)
      } else {
        0
      }
    if (height == sent) return
    sent = height
    val density = view.resources.displayMetrics.density.toDouble()
    sendEvent("onHeightChange", mapOf("height" to height / density))
  }
}
