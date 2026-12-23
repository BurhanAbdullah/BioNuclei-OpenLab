"""Uploads are refused before their body is read when the server cannot take them."""
from __future__ import annotations

import asyncio

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from webapp.security import UploadGateMiddleware, harden


def make_app(full: list[bool], reads: list[int]):
    app = FastAPI()

    @app.post("/analyze")
    async def analyze(request: Request):
        body = await request.body()
        reads.append(len(body))
        return {"ok": True}

    @app.post("/other")
    async def other(request: Request):
        await request.body()
        return {"ok": True}

    harden(app, max_body_bytes=10_000_000, upload_paths=("/analyze",), server_full=lambda: full[0])
    return app


def test_full_queue_answers_429_without_reading_the_upload():
    full, reads = [True], []
    client = TestClient(make_app(full, reads))
    r = client.post("/analyze", content=b"x" * 500_000)
    assert r.status_code == 429
    assert r.headers["retry-after"] == "60"
    assert r.headers.get("x-content-type-options") == "nosniff", "refusals carry the security headers"
    assert reads == [], "the body must not reach the app"


def test_uploads_pass_when_there_is_room_and_other_paths_are_untouched():
    full, reads = [False], []
    client = TestClient(make_app(full, reads))
    assert client.post("/analyze", content=b"abc").status_code == 200
    full[0] = True
    assert client.post("/other", content=b"abc").status_code == 200
    assert reads == [3]


def test_a_failing_capacity_check_keeps_the_gate_closed():
    def broken():
        raise RuntimeError("database locked")
    app = FastAPI()

    @app.post("/analyze")
    async def analyze():
        return {"ok": True}

    harden(app, max_body_bytes=1000, upload_paths=("/analyze",), server_full=broken)
    assert TestClient(app).post("/analyze", content=b"a").status_code == 429


def test_no_more_than_max_inflight_uploads_are_received_at_once():
    release = asyncio.Event()
    seen = {"max": 0, "now": 0}

    async def slow_app(scope, receive, send):
        seen["now"] += 1
        seen["max"] = max(seen["max"], seen["now"])
        await release.wait()
        seen["now"] -= 1
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    gate = UploadGateMiddleware(slow_app, paths=("/analyze",), max_inflight=3)

    async def call():
        sent = []
        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}
        async def send(msg):
            sent.append(msg)
        await gate({"type": "http", "method": "POST", "path": "/analyze", "headers": []}, receive, send)
        return sent[0]["status"]

    async def scenario():
        tasks = [asyncio.create_task(call()) for _ in range(10)]
        await asyncio.sleep(0.05)
        release.set()
        return await asyncio.gather(*tasks)

    statuses = asyncio.run(scenario())
    assert seen["max"] == 3
    assert statuses.count(200) == 3 and statuses.count(429) == 7
