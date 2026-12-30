package com.mol4ik.music

/**
 * Thin JNI surface to the Rust core (`libmol4ik_jni.so`).
 *
 * Calls are blocking; [WebBridge] invokes them from a single background
 * executor so the UI thread never waits for the network.
 */
object NativeBridge {
    init {
        System.loadLibrary("mol4ik_jni")
    }

    external fun nativeRequest(op: String, argsJson: String): String
    external fun nativeVersion(): String
}
