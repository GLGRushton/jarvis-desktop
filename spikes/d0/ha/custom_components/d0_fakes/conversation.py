"""A conversation agent that streams its reply into the chat log, word by word."""

import asyncio

from homeassistant.components import conversation
from homeassistant.const import MATCH_ALL

SHORT = "Done."
LONG = (
    "This is a deliberately long reply from the spike agent, written so that it passes the "
    "sixty character threshold. It goes on for a second sentence. And a third one, to be sure."
)


async def async_setup_entry(hass, entry, async_add_entities):
    """Add the agent."""
    async_add_entities([FakeAgent()])


class FakeAgent(conversation.ConversationEntity):
    """Answers SHORT, or LONG when the input contains the word 'long'."""

    _attr_name = "D0 fake agent"
    _attr_unique_id = "d0_fake_agent"
    _attr_supports_streaming = True

    @property
    def supported_languages(self):
        """Any language."""
        return MATCH_ALL

    async def _async_handle_message(self, user_input, chat_log):
        """Stream the reply into the chat log, then build the result from it."""
        text = LONG if "long" in user_input.text.lower() else SHORT

        async def deltas():
            yield {"role": "assistant"}
            for word in text.split(" "):
                await asyncio.sleep(0.05)
                yield {"content": word + " "}

        async for _ in chat_log.async_add_delta_content_stream(self.entity_id, deltas()):
            pass
        return conversation.async_get_result_from_chat_log(user_input, chat_log)
