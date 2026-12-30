"""Bodies are counted as they arrive: no Content-Length, no unlimited upload, and no endless slow upload."""
from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import FastAPI, File, UploadFile
from fastapi.testclient import TestClient

from webapp.security import BodySizeLimitMiddleware, BodyStreamGuardMiddleware, harden

LIMIT = 4096


def make_app(guard: bool = True):
    app = FastAPI()
    seen = {"bytes": 0}

    @app.post("/up")
    async def up(image: Annotated[UploadFile, File(...)]):
        data = await image.read()
        seen["bytes"] = len(data)
        return {"size": len(data)}

    if guard:
        harden(app, max_body_bytes=LIMIT)
    else:
        app.add_middleware(BodySizeLimitMiddleware, max_bytes=LIMIT)
    return app, seen


def chunked_multipart(size: int, chunk: int = 512):
    boundary = "b0undary"
    head = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"a.tif\"\r\n"
            "Content-Type: application/octet-stream\r\n\r\n").encode()
    tail = f"\r\n--{boundary}--\r\n".encode()

    def body():
        yield head
        left = size
        while left > 0:
            n = min(chunk, left)
            yield b"x" * n
            left -= n
        yield tail

    return body(), {"Content-Type": f"multipart/form-data; boundary={boundary}"}


def test_without_the_guard_a_chunked_upload_is_not_limited():
    """The gap this closes: Content-Length checks never see a chunked body."""
    app, seen = make_app(guard=False)
    body, headers = chunked_multipart(LIMIT * 5)
    r = TestClient(app).post("/up", content=body, headers=headers)
    assert r.status_code == 200 and seen["bytes"] == LIMIT * 5


def test_a_chunked_upload_over_the_limit_is_refused_while_it_arrives():
    app, seen = make_app()
    body, headers = chunked_multipart(LIMIT * 5)
    r = TestClient(app).post("/up", content=body, headers=headers)
    assert r.status_code == 413 and "larger than this server accepts" in r.json()["detail"]
    assert seen["bytes"] == 0, "the handler never ran"


def test_normal_uploads_still_work_with_and_without_content_length():
    app, _ = make_app()
    c = TestClient(app)
    assert c.post("/up", files={"image": ("a.tif", b"y" * 1000)}).json() == {"size": 1000}
    body, headers = chunked_multipart(1000)
    assert c.post("/up", content=body, headers=headers).json() == {"size": 1000}
    assert c.get("/docs").status_code == 200


def test_a_body_that_arrives_too_slowly_gets_408():
    async def app(scope, receive, send):
        while True:
            m = await receive()
            if not m.get("more_body"):
                break
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    guard = BodyStreamGuardMiddleware(app, max_bytes=LIMIT, deadline_s=0.3)
    sent = []

    async def receive():
        if not sent and not getattr(receive, "first", False):
            receive.first = True
            return {"type": "http.request", "body": b"x" * 10, "more_body": True}
        await asyncio.sleep(5)  # the client stalls
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(m):
        sent.append(m)

    asyncio.run(asyncio.wait_for(guard({"type": "http", "method": "POST", "path": "/up", "headers": []}, receive, send), 3))
    assert sent[0]["status"] == 408
    assert b"did not arrive within" in sent[1]["body"]


def test_the_analysis_server_refuses_an_oversized_chunked_upload(monkeypatch, tmp_path):
    monkeypatch.setenv("BIONUCLEI_JOB_DIR", str(tmp_path))
    from webapp import community_app

    limit = community_app.MAX_UPLOAD_BYTES + 1024 * 1024
    body, headers = chunked_multipart(limit + 64 * 1024, chunk=256 * 1024)
    r = TestClient(community_app.app).post("/analyze", content=body, headers=headers)
    assert r.status_code == 413, (r.status_code, r.text[:200])
