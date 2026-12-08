"""Two text-to-speech engines that make a quiet tone, 40 ms per character.

d0_plain_tts takes the whole message at once. d0_streaming_tts accepts streamed input
(async_stream_tts_audio) and writes audio as each piece of text arrives, after a WAV header
that does not know its length, as streaming engines do."""

import io
import math
import struct
import wave

from homeassistant.components import tts

RATE = 16000


def _pcm(text: str) -> bytes:
    samples = RATE * 40 * max(len(text), 1) // 1000
    return b"".join(
        struct.pack("<h", int(800 * math.sin(2 * math.pi * 440 * i / RATE))) for i in range(samples)
    )


def _wav(text: str) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(_pcm(text))
    return buf.getvalue()


def _streaming_header() -> bytes:
    size = 0xFFFFFFFF - 36
    return (
        b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVE"
        + b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, RATE, RATE * 2, 2, 16)
        + b"data" + struct.pack("<I", size)
    )


async def async_setup_entry(hass, entry, async_add_entities):
    """Add both engines."""
    async_add_entities([PlainTts(), StreamingTts()])


class PlainTts(tts.TextToSpeechEntity):
    """Whole message in, whole WAV out."""

    _attr_name = "D0 plain tts"
    _attr_unique_id = "d0_plain_tts"
    _attr_supported_languages = ["en"]
    _attr_default_language = "en"

    async def async_get_tts_audio(self, message, language, options):
        """Make the tone."""
        return ("wav", _wav(message))


class StreamingTts(PlainTts):
    """Streamed text in, streamed WAV out."""

    _attr_name = "D0 streaming tts"
    _attr_unique_id = "d0_streaming_tts"

    async def async_stream_tts_audio(self, request):
        """Write a header, then audio for each piece of text as it arrives."""

        async def data():
            yield _streaming_header()
            async for chunk in request.message_gen:
                if chunk:
                    yield _pcm(chunk)

        return tts.TTSAudioResponse("wav", data())
