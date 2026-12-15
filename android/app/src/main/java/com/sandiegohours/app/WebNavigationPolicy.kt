package com.sandiegohours.app

import java.net.URI

enum class NavigationAction {
    IN_APP,
    DIAL,
    MAIL,
    EXTERNAL_MAPS,
    EXTERNAL_BROWSER,
}

object WebNavigationPolicy {
    const val HOME_URL = "https://sandiegohours.com/"

    private val INTERNAL_HOSTS = setOf(
        "sandiegohours.com",
        "www.sandiegohours.com",
    )

    private val MAPS_HOSTS = setOf(
        "maps.google.com",
        "maps.app.goo.gl",
        "goo.gl",
    )

    fun classifyUrl(rawUrl: String?): NavigationAction {
        val trimmed = rawUrl?.trim().orEmpty()
        if (trimmed.isEmpty()) return NavigationAction.IN_APP

        val lower = trimmed.lowercase()
        if (lower.startsWith("tel:")) return NavigationAction.DIAL
        if (lower.startsWith("mailto:")) return NavigationAction.MAIL
        if (lower.startsWith("geo:")) return NavigationAction.EXTERNAL_MAPS
        if (lower.startsWith("about:") || lower.startsWith("javascript:")) {
            return NavigationAction.IN_APP
        }

        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return NavigationAction.EXTERNAL_BROWSER
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme != "http" && scheme != "https") {
            return NavigationAction.EXTERNAL_BROWSER
        }

        val host = uri.host?.lowercase().orEmpty()
        if (host in INTERNAL_HOSTS) {
            return NavigationAction.IN_APP
        }

        val path = uri.path?.lowercase().orEmpty()
        if (host in MAPS_HOSTS || ((host == "google.com" || host == "www.google.com") && path.startsWith("/maps"))) {
            return NavigationAction.EXTERNAL_MAPS
        }

        return NavigationAction.EXTERNAL_BROWSER
    }

    fun isTrustedGeolocationOrigin(origin: String?): Boolean {
        val trimmed = origin?.trim().orEmpty()
        if (trimmed.isEmpty()) return false
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return false
        val host = uri.host?.lowercase().orEmpty()
        val scheme = uri.scheme?.lowercase().orEmpty()
        return scheme == "https" && host in INTERNAL_HOSTS
    }
}
