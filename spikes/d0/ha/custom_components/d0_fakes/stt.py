"""A speech-to-text engine that reports how much audio it was given."""

from homeassistant.components import stt


async def async_setup_entry(hass, entry, async_add_entities):
    """Add the engine."""
    async_add_entities([FakeStt()])


class FakeStt(stt.SpeechToTextEntity):
    """16 kHz mono 16-bit PCM in, a fixed sentence with the audio length out."""

    _attr_name = "D0 fake stt"
    _attr_unique_id = "d0_fake_stt"

    supported_languages = ["en"]
    supported_formats = [stt.AudioFormats.WAV]
    supported_codecs = [stt.AudioCodecs.PCM]
    supported_bit_rates = [stt.AudioBitRates.BITRATE_16]
    supported_sample_rates = [stt.AudioSampleRates.SAMPLERATE_16000]
    supported_channels = [stt.AudioChannels.CHANNEL_MONO]

    async def async_process_audio_stream(self, metadata, stream):
        """Count the bytes until the stream ends."""
        total = 0
        async for chunk in stream:
            total += len(chunk)
        ms = total // 32
        return stt.SpeechResult(
            f"spike transcript of {ms} ms, please give a long answer",
            stt.SpeechResultState.SUCCESS,
        )
