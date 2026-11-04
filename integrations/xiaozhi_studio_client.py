"""Small, dependency-free event sender for a self-hosted XiaoZhi Python server.

Copy/import this helper from the XiaoZhi server and call `await send_events([...])`
from its async event callbacks. It intentionally fails quietly so a Studio outage
cannot interrupt the assistant's voice response.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Any, Iterable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

logger = logging.getLogger("xiaozhi.apex_studio")


def _post(payload: dict[str, Any], endpoint: str, token: str, timeout: float) -> bool:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(
        endpoint,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            response.read()
            return 200 <= response.status < 300
    except HTTPError as exc:
        logger.warning("APEX Studio ingest returned HTTP %s", exc.code)
    except (URLError, TimeoutError, OSError) as exc:
        logger.warning("APEX Studio ingest was unavailable: %s", type(exc).__name__)
    except Exception:
        logger.exception("Unexpected error while sending an event to APEX Studio")
    return False


async def send_events(
    events: Iterable[dict[str, Any]],
    *,
    device_id: str | None = None,
    device_name: str | None = None,
    timeout: float = 2.0,
) -> bool:
    """Send 1–50 normalized events to APEX Studio without blocking the voice loop.

    Required environment variables:
      APEX_STUDIO_INGEST_URL   Full URL ending in /api/ingest/events
      APEX_XIAOZHI_INGEST_TOKEN  Same random token configured in APEX Studio

    Returns False when configuration is missing or the delivery fails. The helper
    does not retry automatically, to avoid slowing audio responses or duplicating
    events. Add a durable retry queue in the XiaoZhi server if delivery guarantees
    are required.
    """
    endpoint = (os.getenv("APEX_STUDIO_INGEST_URL") or "").strip()
    token = (os.getenv("APEX_XIAOZHI_INGEST_TOKEN") or "").strip()
    if not endpoint or not token:
        logger.debug("APEX Studio ingest is not configured; skipping event mirror")
        return False

    event_list = list(events)
    if not event_list:
        return True
    if len(event_list) > 50:
        raise ValueError("send_events accepts at most 50 events per batch")

    payload: dict[str, Any] = {"events": event_list}
    resolved_device_id = device_id or os.getenv("XIAOZHI_DEVICE_ID")
    resolved_device_name = device_name or os.getenv("XIAOZHI_DEVICE_NAME")
    if resolved_device_id:
        payload["deviceId"] = resolved_device_id
    if resolved_device_name:
        payload["deviceName"] = resolved_device_name

    return await asyncio.to_thread(_post, payload, endpoint, token, timeout)
