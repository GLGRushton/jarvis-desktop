"""Prepare a fresh, throwaway Home Assistant for the D-0 spike.

Runs with the Python inside the Home Assistant image (it needs aiohttp), for example:

    docker exec -i -e D0_ADMIN_PASSWORD=... -e D0_USER_PASSWORD=... <container> \
        python3 - --url http://127.0.0.1:8123 < spikes/d0/setup_testhouse.py

It onboards an owner, adds a non-admin user "spike" (the shape of a household member), adds the
d0_fakes integration and makes two pipelines on it. Passwords come from the environment and are
test values; nothing here is real. Prints the pipeline ids as JSON.
"""

import argparse
import asyncio
import json
import os

import aiohttp


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    args = parser.parse_args()
    base = args.url.rstrip("/")
    client_id = f"{base}/"
    admin_pw = os.environ["D0_ADMIN_PASSWORD"]
    user_pw = os.environ["D0_USER_PASSWORD"]

    async with aiohttp.ClientSession() as http:

        async def post(path, body, *, form=False, token=None):
            headers = {"Authorization": f"Bearer {token}"} if token else {}
            kw = {"data": body} if form else {"json": body}
            async with http.post(base + path, headers=headers, **kw) as resp:
                resp.raise_for_status()
                return await resp.json(content_type=None)

        user = await post(
            "/api/onboarding/users",
            {
                "client_id": client_id,
                "name": "Spike Owner",
                "username": "owner",
                "password": admin_pw,
                "language": "en",
            },
        )
        tokens = await post(
            "/auth/token",
            {"grant_type": "authorization_code", "code": user["auth_code"], "client_id": client_id},
            form=True,
        )
        access = tokens["access_token"]
        await post("/api/onboarding/core_config", {}, token=access)
        await post("/api/onboarding/analytics", {}, token=access)
        await post(
            "/api/onboarding/integration",
            {"client_id": client_id, "redirect_uri": client_id},
            token=access,
        )

        async with http.ws_connect(base + "/api/websocket") as ws:
            await ws.receive_json()
            await ws.send_json({"type": "auth", "access_token": access})
            assert (await ws.receive_json())["type"] == "auth_ok"
            next_id = 0

            async def cmd(kind, **fields):
                nonlocal next_id
                next_id += 1
                await ws.send_json({"id": next_id, "type": kind, **fields})
                while True:
                    msg = await ws.receive_json()
                    if msg.get("id") == next_id and msg["type"] == "result":
                        if not msg["success"]:
                            raise RuntimeError(f"{kind}: {msg['error']}")
                        return msg["result"]

            created = await cmd("config/auth/create", name="Spike User", group_ids=["system-users"])
            await cmd(
                "config/auth_provider/homeassistant/create",
                user_id=created["user"]["id"],
                username="spike",
                password=user_pw,
            )

            flow = await post(
                "/api/config/config_entries/flow", {"handler": "d0_fakes"}, token=access
            )
            if flow.get("type") != "create_entry":
                flow = await post(
                    f"/api/config/config_entries/flow/{flow['flow_id']}", {}, token=access
                )
            await asyncio.sleep(3)

            pipelines = {}
            for name, tts_engine in (
                ("D0 streaming", "tts.d0_streaming_tts"),
                ("D0 plain", "tts.d0_plain_tts"),
            ):
                made = await cmd(
                    "assist_pipeline/pipeline/create",
                    name=name,
                    language="en",
                    conversation_engine="conversation.d0_fake_agent",
                    conversation_language="en",
                    stt_engine="stt.d0_fake_stt",
                    stt_language="en",
                    tts_engine=tts_engine,
                    tts_language="en",
                    tts_voice=None,
                    wake_word_entity=None,
                    wake_word_id=None,
                )
                pipelines[name] = made["id"]
    print(json.dumps(pipelines))


asyncio.run(main())
