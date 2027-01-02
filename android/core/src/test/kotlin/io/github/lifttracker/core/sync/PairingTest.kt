// SPDX-License-Identifier: AGPL-3.0-or-later
package io.github.lifttracker.core.sync

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test
import java.net.URLEncoder
import java.util.Base64

private fun base64(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

class PairingTest {
    @Test
    fun codesAreReadAsTheServerReadsThem() {
        assertEquals("ABCD2345", PairingCode.normalize(" abcd-2345 "))
        assertEquals("ABCD2345", PairingCode.normalize("AB CD 23 45"))
        assertEquals("01110000", PairingCode.normalize("oIlL0000"))
        assertEquals("ABCD-2345", PairingCode.display("ABCD2345"))
    }

    @Test
    fun otherTextIsNoCode() {
        listOf("", "ABCD234", "ABCD23456", "ABCD234U", "ABCD_234", "lt_abcdef", "ÀBCD2345").forEach {
            assertNull(PairingCode.normalize(it), it)
        }
    }

    @Test
    fun aLinkGivesServerAndCode() {
        assertEquals(
            PairingLink("http://192.168.1.10:8000", "ABCD2345"),
            PairingLink.parse("lifttracker://pair?server=http%3A%2F%2F192.168.1.10%3A8000%2F&code=abcd-2345"),
        )
        assertEquals(
            PairingLink("https://home.example/lift+tracker", "ABCD2345"),
            PairingLink.parse("lifttracker://pair/?code=ABCD2345&server=https%3A%2F%2Fhome.example%2Flift+tracker"),
        )
    }

    @Test
    fun malformedLinksGiveNothing() {
        val server = "server=http%3A%2F%2Fhome.local"
        listOf(
            "",
            "lifttracker://pair",
            "lifttracker://pair?$server",
            "lifttracker://pair?code=ABCD2345",
            "lifttracker://pair?$server&code=ABC",
            "lifttracker://other?$server&code=ABCD2345",
            "https://pair?$server&code=ABCD2345",
            "lifttracker://pair?server=ftp%3A%2F%2Fhome.local&code=ABCD2345",
            "lifttracker://pair?server=home.local&code=ABCD2345",
            "lifttracker://pair?server=http%3A%2F%2Fhome.local%40other.example&code=ABCD2345",
            "lifttracker://pair?server=%zz&code=ABCD2345",
            "lifttracker://pair?$server&$server&code=ABCD2345",
            "lifttracker://pair?$server&code=ABCD2345#x",
        ).forEach { assertNull(PairingLink.parse(it), it) }
    }

    @Test
    fun aLinkOfThePublicPageGivesTheSame() {
        val addresses =
            listOf("http://192.168.1.10:8000/", "https://home.example/lift+tracker", "https://casa.example/città/~sam")
        addresses.forEach {
            val encoded = URLEncoder.encode(it, "UTF-8")
            assertEquals(
                PairingLink.parse("lifttracker://pair?server=$encoded&code=abcd-2345"),
                PairingLink.parse("${PAGE}abcd-2345-${base64(it.toByteArray())}"),
                it,
            )
        }
        assertEquals(
            PairingLink("http://192.168.1.10:8000", "ABCD2345"),
            PairingLink.parse("${PAGE}abcd-2345-${base64("http://192.168.1.10:8000/".toByteArray())}"),
        )
    }

    @Test
    fun malformedLinksOfThePublicPageGiveNothing() {
        val server = base64("http://home.local".toByteArray())
        val good = "${PAGE}ABCD-2345-$server"
        assertEquals(PairingLink("http://home.local", "ABCD2345"), PairingLink.parse(good))
        val badServers =
            listOf("ftp://home.local", "home.local", "http://home.local@other.example", "http://home.local#x")
                .map { base64(it.toByteArray()) }
        val refused =
            badServers.map { "${PAGE}ABCD-2345-$it" } +
                listOf(
                    PAGE,
                    "${PAGE}ABCD-2345",
                    "${PAGE}ABCD-2345-",
                    "${PAGE}ABCD2345-$server",
                    "${PAGE}ABC-D2345-$server",
                    "${PAGE}ABCD-234U-$server",
                    "${PAGE}ABCD_2345-$server",
                    "${PAGE}ABCD-2345-a",
                    "${PAGE}ABCD-2345-$server=",
                    "${PAGE}ABCD-2345-ab+/",
                    "${PAGE}ABCD-2345-${base64(byteArrayOf(-1, -2, -3))}",
                    "${PAGE}ABCD-2345-" + base64("http://home.local/".toByteArray() + byteArrayOf(-61)),
                    "${PAGE}ABCD-2345-" + base64(("http://home.local/" + "a".repeat(2_000)).toByteArray()),
                    "$good/",
                    "$good?x=1",
                    "$good#x",
                    "$good\n",
                    good.replace("https://", "http://"),
                    good.replace("polentalabs.github.io", "example.org"),
                    good.replace("polentalabs.github.io", "polentalabs.github.io.example.org"),
                    good.replace("#/pair/", "#/join/"),
                )
        refused.forEach { assertNull(PairingLink.parse(it), it) }
    }

    @Test
    fun theCodeFieldTakesACodeOrAToken() {
        assertEquals(Credential.Token("lt_abc"), Credential.read(" lt_abc "))
        assertEquals(Credential.Code("ABCD2345"), Credential.read("abcd-2345"))
        assertNull(Credential.read("something"))
    }

    @Test
    fun secretsAreNotPrinted() {
        val texts =
            listOf(
                PairingLink("http://home.local", "ABCD2345"),
                Credential.Code("ABCD2345"),
                Credential.Token("lt_secret"),
                ClaimResult.Connected("lt_secret", "Sam"),
            ).joinToString()
        assertFalse("ABCD2345" in texts)
        assertFalse("lt_secret" in texts)
    }

    @Test
    fun answersOfTheClaimAreToldApart() {
        val ok = """{"token":"lt_x","user":{"id":"1","name":"Sam"}}"""
        assertEquals(ClaimResult.Connected("lt_x", "Sam"), PairingClaim.read(200, ok))
        assertEquals(ClaimResult.WrongCode, PairingClaim.read(404, """{"error":"wrong_code","message":"m"}"""))
        assertEquals(ClaimResult.ServerTooOld, PairingClaim.read(404, """{"error":"http_error"}"""))
        assertEquals(ClaimResult.ServerTooOld, PairingClaim.read(404, "<html>"))
        assertEquals(ClaimResult.ServerTooOld, PairingClaim.read(405, null))
        assertEquals(ClaimResult.TooManyAttempts, PairingClaim.read(429, null))
        assertEquals(ClaimResult.Unreachable, PairingClaim.read(null, null))
        assertEquals(ClaimResult.Unexpected(500), PairingClaim.read(500, null))
        assertEquals(ClaimResult.Unexpected(200), PairingClaim.read(200, "<html>"))
    }

    @Test
    fun theLabelFitsTheServer() {
        assertEquals("Android", PairingClaim.label("  "))
        assertEquals(60, PairingClaim.label("x".repeat(80)).length)
        assertEquals("""{"code":"ABCD2345","label":"Phone"}""", PairingClaim.requestBody("ABCD2345", "Phone"))
    }

    private companion object {
        const val PAGE = "https://polentalabs.github.io/liftTracker/app/#/pair/"
    }
}
