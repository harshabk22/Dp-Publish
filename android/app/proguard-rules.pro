# Add project-specific ProGuard rules here if minifyEnabled is turned on.
-keepclassmembers class com.messmate.app.MessMateNativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
