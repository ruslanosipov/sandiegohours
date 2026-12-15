package com.sandiegohours.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebNavigationPolicyTest {

    @Test
    fun keepsSanDiegoHoursUrlsInApp() {
        assertEquals(NavigationAction.IN_APP, WebNavigationPolicy.classifyUrl("https://sandiegohours.com/"))
        assertEquals(NavigationAction.IN_APP, WebNavigationPolicy.classifyUrl("https://sandiegohours.com/happy-hours/north-park"))
        assertEquals(NavigationAction.IN_APP, WebNavigationPolicy.classifyUrl("https://www.sandiegohours.com/happy-hours/convoy?place=abc"))
    }

    @Test
    fun routesGoogleMapsAndGeoLinksToMaps() {
        assertEquals(
            NavigationAction.EXTERNAL_MAPS,
            WebNavigationPolicy.classifyUrl("https://maps.google.com/?cid=123456789")
        )
        assertEquals(
            NavigationAction.EXTERNAL_MAPS,
            WebNavigationPolicy.classifyUrl("https://www.google.com/maps/search/?api=1&query=North+Park")
        )
        assertEquals(
            NavigationAction.EXTERNAL_MAPS,
            WebNavigationPolicy.classifyUrl("https://maps.app.goo.gl/abc123")
        )
        assertEquals(
            NavigationAction.EXTERNAL_MAPS,
            WebNavigationPolicy.classifyUrl("geo:32.748,-117.129")
        )
    }

    @Test
    fun routesPhoneAndEmailLinksToNativeHandlers() {
        assertEquals(NavigationAction.DIAL, WebNavigationPolicy.classifyUrl("tel:+16195550100"))
        assertEquals(NavigationAction.MAIL, WebNavigationPolicy.classifyUrl("mailto:ruslan+happyhours@rosipov.com"))
    }

    @Test
    fun routesRestaurantWebsitesAndMenusToExternalBrowser() {
        assertEquals(
            NavigationAction.EXTERNAL_BROWSER,
            WebNavigationPolicy.classifyUrl("https://tributepizza.com/dinner-menu.pdf")
        )
        assertEquals(
            NavigationAction.EXTERNAL_BROWSER,
            WebNavigationPolicy.classifyUrl("https://takein.com/producer/encontronorthpark?spot_id=31202")
        )
    }

    @Test
    fun trustsGeolocationOnlyForHttpsSanDiegoHoursOrigin() {
        assertTrue(WebNavigationPolicy.isTrustedGeolocationOrigin("https://sandiegohours.com"))
        assertTrue(WebNavigationPolicy.isTrustedGeolocationOrigin("https://www.sandiegohours.com/"))
        assertFalse(WebNavigationPolicy.isTrustedGeolocationOrigin("http://sandiegohours.com"))
        assertFalse(WebNavigationPolicy.isTrustedGeolocationOrigin("https://evil-sandiegohours.com"))
        assertFalse(WebNavigationPolicy.isTrustedGeolocationOrigin(""))
    }
}
