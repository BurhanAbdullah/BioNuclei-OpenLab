"""MCP client for the BioImagingMCP server, which runs as a separate process.

One supervisor task owns the server process and its MCP session. Tool calls from
other tasks use that session one at a time. Cancelling a call, or a call running
past its time limit, restarts the server process, so the computation really stops
rather than running on unseen. The server may read and write only the folders in
`allowed_roots` (the runtime passes its scratch folder and the model cache).
"""
from __future__ import annotations

import logging

import json
import os
import sys
from pathlib import Path
from typing import Any

import anyio
from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client


class ToolCallError(RuntimeError):
    pass


class CallCancelled(RuntimeError):
    pass


class _ServerLost(RuntimeError):
    pass


class BioImagingMCPClient:
    def __init__(self, allowed_roots: list[Path], cwd: Path, command: list[str] | None = None, errlog=None):
        self.allowed_roots = [Path(p).resolve() for p in allowed_roots]
        self.cwd = Path(cwd)
        self.command = command or [sys.executable, "-m", "bionuclei.mcp_server"]
        self.errlog = errlog or open(os.devnull, "w")  # noqa: SIM115 - lives as long as the client
        self.session: ClientSession | None = None
        self.server_info: dict = {}
        self.tools: list[dict] = []
        self.restarts = 0
        self._ready = anyio.Event()
        self._restart = anyio.Event()
        self._stopping = False
        self._lock = anyio.Lock()
        self.last_error: str | None = None

    def _params(self) -> StdioServerParameters:
        dropped = ("BIOMCP_MCP_TOKEN", "BIOIMAGINGMCP_MCP_TOKEN", "BIOMCP_ALLOWED_ROOTS", "BIOIMAGINGMCP_ALLOWED_ROOTS",
                   "AWS_", "GITHUB_", "SUPABASE")
        env = {k: v for k, v in os.environ.items() if not k.startswith(dropped)}
        # Only the runtime's own folders, whatever the user's shell sets.
        env["BIOIMAGINGMCP_ALLOWED_ROOTS"] = os.pathsep.join(str(p) for p in self.allowed_roots)
        src = Path(__file__).resolve().parents[2]
        env["PYTHONPATH"] = os.pathsep.join(filter(None, [str(src), env.get("PYTHONPATH", "")]))
        return StdioServerParameters(command=self.command[0], args=self.command[1:], env=env, cwd=str(self.cwd))

    async def supervise(self, *, task_status=anyio.TASK_STATUS_IGNORED) -> None:
        """Keep one server process alive until stop(). Restart on request or crash."""
        started = False
        while not self._stopping:
            try:
                async with stdio_client(self._params(), errlog=self.errlog) as (r, w), ClientSession(r, w) as session:
                    init = await session.initialize()
                    self.server_info = {"name": init.server_info.name, "version": init.server_info.version}
                    listed = await session.list_tools()
                    self.tools = [{"name": t.name, "description": t.description or "", "input_schema": t.input_schema} for t in listed.tools]
                    self.session, self.last_error = session, None
                    self._ready.set()
                    if not started:
                        started = True
                        task_status.started()
                    await self._restart.wait()
            except Exception as exc:  # the server failed to start or crashed
                logging.getLogger("bionuclei.runtime").warning("BioImagingMCP server failed", exc_info=True)
                self.last_error = f"it failed to start or stopped ({type(exc).__name__}); see the runtime's log"
                if not started:
                    started = True
                    task_status.started()
                await anyio.sleep(1.0)
            finally:
                self.session = None
                self._ready = anyio.Event()
            if not self._stopping:
                self.restarts += 1
            self._restart = anyio.Event()

    async def wait_ready(self, timeout: float = 60) -> bool:
        with anyio.move_on_after(timeout):
            while self.session is None:
                await anyio.sleep(0.05)
            return True
        return False

    def restart(self) -> None:
        self.session = None  # no new call may use the old process
        self._restart.set()

    def stop(self) -> None:
        self._stopping = True
        self._restart.set()

    @property
    def connected(self) -> bool:
        return self.session is not None

    async def call(self, name: str, arguments: dict[str, Any], *, timeout: float, cancel: anyio.Event | None = None,
                   retries: int = 0) -> dict:
        """Call one tool. Returns its structured result. Raises ToolCallError or CallCancelled.
        `retries` is for read-only tools: if the server process stopped under the call, try again."""
        for attempt in range(retries + 1):
            try:
                return await self._call_once(name, arguments, timeout=timeout, cancel=cancel)
            except _ServerLost:
                if attempt == retries:
                    raise ToolCallError("the BioImagingMCP server stopped during the step. Try again.") from None
        raise AssertionError("unreachable")

    async def _call_once(self, name, arguments, *, timeout, cancel):
        if not await self.wait_ready(30):
            raise ToolCallError(f"BioImagingMCP server is not running ({self.last_error or 'starting'})")
        async with self._lock:
            session = self.session
            if session is None:
                raise ToolCallError("BioImagingMCP server is not running")
            outcome: dict = {}

            async def run(scope: anyio.CancelScope) -> None:
                try:
                    outcome["result"] = await session.call_tool(name, arguments)
                except Exception as exc:  # the process went away, or the session broke
                    outcome["lost"] = exc
                finally:
                    scope.cancel()

            async def watch(scope: anyio.CancelScope) -> None:
                if cancel is not None:
                    await cancel.wait()
                    outcome["cancelled"] = True
                    scope.cancel()
                else:
                    await anyio.sleep_forever()

            with anyio.move_on_after(timeout) as deadline:
                async with anyio.create_task_group() as tg:
                    tg.start_soon(run, tg.cancel_scope)
                    tg.start_soon(watch, tg.cancel_scope)
            if outcome.get("cancelled") or deadline.cancelled_caught:
                self.restart()  # stop the computation inside the server process
                if outcome.get("cancelled"):
                    raise CallCancelled("cancelled; the BioImagingMCP server was restarted so the step stopped")
                raise ToolCallError(f"timed out after {timeout:.0f} s; the BioImagingMCP server was restarted")
            if "lost" in outcome:
                raise _ServerLost(str(outcome["lost"]))
            res = outcome.get("result")
            if res is None:
                raise ToolCallError("no result")
            if res.is_error:
                text = " ".join(getattr(c, "text", "") for c in res.content).strip()
                raise ToolCallError(text or "the tool reported an error")
            if res.structured_content is not None:
                sc = res.structured_content
                return sc.get("result", sc) if isinstance(sc, dict) and set(sc) == {"result"} else sc
            text = " ".join(getattr(c, "text", "") for c in res.content).strip()
            try:  # servers without structured output send the same result as JSON text
                parsed = json.loads(text)
                return parsed if isinstance(parsed, dict) else {"result": parsed}
            except ValueError:
                return {"text": text}
