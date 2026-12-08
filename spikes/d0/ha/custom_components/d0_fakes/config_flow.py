"""One-step config flow so the fakes can be added through Home Assistant's API."""

from homeassistant.config_entries import ConfigFlow

from . import DOMAIN


class D0FakesFlow(ConfigFlow, domain=DOMAIN):
    """Create the single entry at once."""

    VERSION = 1

    async def async_step_user(self, user_input=None):
        """Create the entry."""
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title="D-0 fakes", data={})
