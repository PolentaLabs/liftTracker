// SPDX-License-Identifier: AGPL-3.0-or-later
package io.github.lifttracker.core.sync

import java.net.URI
import java.net.URLDecoder
import java.util.Base64

/** The pairing code of docs/api.md, "Access": 8 Crockford base32 characters. */
object PairingCode {
    private const val LENGTH = 8
    private const val GROUP = 4
    private const val ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

    /** Drops spaces and dashes, any case, O is 0, I and L are 1; null when it is not a code. */
    fun normalize(raw: String): String? {
        val code =
            raw
                .filterNot { it.isWhitespace() || it == '-' }
                .uppercase()
                .replace('O', '0')
                .replace('I', '1')
                .replace('L', '1')
        return code.takeIf { it.length == LENGTH && it.all { c -> c in ALPHABET } }
    }

    /** `ABCD-EFGH`, from a normalised code. */
    fun display(code: String): String = code.chunked(GROUP).joinToString("-")
}

/** What a link that connects a device asks for. */
data class PairingLink(
    val server: String,
    val code: String,
) {
    // The default data-class text would print the code.
    override fun toString(): String = "PairingLink(server=$server, code=***)"

    companion object {
        private const val MAX_LENGTH = 2048

        /** The same question on the public page (docs/app-host.md, "Links that open the app"). */
        private const val PUBLIC_PAGE = "https://polentalabs.github.io/liftTracker/app/#/pair/"

        /** `XXXX-XXXX-<server in base64url without padding>`. */
        private val PUBLIC_DATA = Regex("([A-Za-z0-9_]{4}-[A-Za-z0-9_]{4})-([A-Za-z0-9_-]+)")

        /**
         * `lifttracker://pair?server=<percent-encoded address>&code=<code>`, or `<code>-<server>` of the public page;
         * null for anything malformed.
         */
        fun parse(text: String): PairingLink? =
            when {
                text.length > MAX_LENGTH -> null
                text.startsWith(PUBLIC_PAGE) -> ofPublicPage(text.removePrefix(PUBLIC_PAGE))
                else -> ofAppLink(text)
            }

        private fun ofAppLink(text: String): PairingLink? {
            val uri = runCatching { URI(text) }.getOrNull()
            val isPair =
                uri != null &&
                    uri.scheme.equals("lifttracker", ignoreCase = true) &&
                    uri.rawAuthority.equals("pair", ignoreCase = true) &&
                    uri.rawPath.orEmpty() in setOf("", "/") &&
                    uri.rawFragment == null
            val query = if (isPair) parameters(uri.rawQuery.orEmpty()) else null
            return of(query?.get("server"), query?.get("code"))
        }

        private fun ofPublicPage(data: String): PairingLink? {
            val match = PUBLIC_DATA.matchEntire(data) ?: return null
            val (code, encoded) = match.destructured
            // Bytes that are not UTF-8 are refused, not replaced.
            val address =
                runCatching { Base64.getUrlDecoder().decode(encoded).decodeToString(throwOnInvalidSequence = true) }
            return of(address.getOrNull(), code)
        }

        private fun of(
            address: String?,
            rawCode: String?,
        ): PairingLink? {
            val server = address?.let(::serverOf)
            val code = rawCode?.let(PairingCode::normalize)
            return if (server != null && code != null) PairingLink(server, code) else null
        }

        /** The decoded parameters; null when one is repeated or badly encoded. */
        private fun parameters(rawQuery: String): Map<String, String>? {
            val pairs =
                rawQuery.split('&').map { part ->
                    // A plus sign is a plus sign in an address, not a space.
                    val value = part.substringAfter('=', "").replace("+", "%2B")
                    val decoded = runCatching { URLDecoder.decode(value, "UTF-8") }.getOrNull() ?: return null
                    part.substringBefore('=') to decoded
                }
            return pairs.toMap().takeIf { it.size == pairs.size }
        }

        /** A name before `@` could make another host look like the user's own, so it is refused. */
        private fun serverOf(address: String): String? =
            ServerUrl.normalize(address)?.takeIf { runCatching { URI(it).rawUserInfo }.getOrNull() == null }
    }
}

/** What the code field of the server settings holds. */
sealed interface Credential {
    data class Token(
        val token: String,
    ) : Credential {
        override fun toString(): String = "Token(***)"
    }

    data class Code(
        val code: String,
    ) : Credential {
        override fun toString(): String = "Code(***)"
    }

    companion object {
        private const val TOKEN_PREFIX = "lt_"

        fun isToken(text: String): Boolean = text.startsWith(TOKEN_PREFIX)

        fun read(text: String): Credential? {
            val trimmed = text.trim()
            if (isToken(trimmed)) return Token(trimmed)
            return PairingCode.normalize(trimmed)?.let(::Code)
        }
    }
}
