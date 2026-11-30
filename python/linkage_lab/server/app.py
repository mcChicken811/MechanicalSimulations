"""The local training server: the app's own page, and an API to start runs, control them, read
their files and follow them live (docs/training-plan.md, "The local server").

Only this computer may talk to it, and only with the token it was started with: every API request
carries the token (an ``Authorization: Bearer`` header, or ``?token=`` where a header cannot be
set, as for the live WebSocket), and its ``Host`` (and ``Origin``, if any) must name the server
itself, which stops other web pages reaching it through DNS rebinding. Requests carry descriptions
(a spec, a package), never code.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import hmac
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse

from .. import __version__
from ..recorder import versions
from ..spec import SpecError
from .runs import RunManager

SERVER_FORMATS = {"package": 1, "spec": 1, "run": 1, "policy": 1}


def engines() -> list[str]:
    """What can simulate: the Node engine, and the C++ engine if it is built."""
    try:
        import linkage_engine  # noqa: F401

        return ["node", "cpp"]
    except ImportError:
        return ["node"]


def devices() -> list[str]:
    """Where networks can train: the CPU, and CUDA or Apple's GPU if PyTorch has them."""
    out = ["cpu"]
    try:
        import torch

        if torch.cuda.is_available():
            out.append("cuda")
        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            out.append("mps")
    except ImportError:
        pass
    return out


def create_app(runs: RunManager, token: str, hosts: set[str], page: Path | None) -> FastAPI:
    """The server: `hosts` are the Host values it answers to ("127.0.0.1:8765", "localhost:8765"); `page` the app's index.html."""
    app = FastAPI(title="Linkage Lab training server", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)
    origins = {f"http://{h}" for h in hosts}

    def allowed(host: str | None, origin: str | None, given: str | None) -> str | None:
        """Why a request is refused, or None."""
        if host not in hosts:
            return "this server answers only to its own address"
        if origin is not None and origin not in origins:
            return "requests from other pages are refused"
        if not given or not hmac.compare_digest(given, token):
            return "a valid token is needed (open the address the server printed)"
        return None

    @app.middleware("http")
    async def guard(request: Request, call_next: Any) -> Any:
        if request.url.path.startswith("/api/"):
            auth = request.headers.get("authorization", "")
            given = auth[7:] if auth.lower().startswith("bearer ") else request.query_params.get("token")
            why = allowed(request.headers.get("host"), request.headers.get("origin"), given)
            if why:
                return JSONResponse({"error": why}, status_code=403)
        elif request.headers.get("host") not in hosts:
            return JSONResponse({"error": "this server answers only to its own address"}, status_code=403)
        return await call_next(request)

    @app.get("/")
    async def index() -> Any:
        if not page or not page.exists():
            return HTMLResponse("<p>The app is not built: run <code>npm run build</code> in web/.</p>", status_code=500)
        return FileResponse(page, media_type="text/html")

    @app.get("/vendor/{path:path}")
    async def vendor(path: str) -> Any:
        """The libraries chips load beside the page (web/dist/vendor/: Pyodide, Blockly), if the app was built with them."""
        root = (page.parent / "vendor").resolve() if page else None
        f = (root / path).resolve() if root else None
        if not f or not f.is_file() or root not in f.parents:
            raise HTTPException(404, f"no {path}")
        return FileResponse(f, media_type="application/wasm" if f.suffix == ".wasm" else None)

    @app.get("/api/info")
    async def info() -> dict[str, Any]:
        return {"server": "linkage-lab", "version": __version__, "versions": versions(), "formats": SERVER_FORMATS, "algorithms": ["ppo", "sac"], "engines": engines(), "devices": devices(), "runs": str(runs.root)}

    @app.get("/api/runs")
    async def list_runs(project: str | None = None) -> list[dict[str, Any]]:
        return runs.runs(project)

    @app.post("/api/runs")
    async def start(body: dict[str, Any]) -> dict[str, Any]:
        try:
            package = base64.b64decode(body["package"], validate=True)
            run_id = runs.start(body["spec"], package, body.get("name"), body.get("project"))
        except KeyError as e:
            raise HTTPException(400, f"the request needs {e}") from e
        except (binascii.Error, ValueError, SpecError) as e:
            raise HTTPException(400, str(e)) from e
        return {"id": run_id}

    def known(run_id: str) -> dict[str, Any]:
        try:
            s = runs.summary(run_id)
        except KeyError:
            s = None
        if not s:
            raise HTTPException(404, f"no run {run_id}")
        return s

    @app.get("/api/runs/{run_id}")
    async def run(run_id: str) -> dict[str, Any]:
        return known(run_id)

    @app.get("/api/runs/{run_id}/files")
    async def files(run_id: str) -> list[str]:
        known(run_id)
        try:
            return runs.files(run_id)
        except KeyError:
            return []

    @app.get("/api/runs/{run_id}/files/{path:path}")
    async def file(run_id: str, path: str) -> Any:
        known(run_id)
        try:
            return FileResponse(runs.file(run_id, path), headers={"Cache-Control": "no-store"})
        except KeyError as e:
            raise HTTPException(404, f"run {run_id} has no {path}") from e

    @app.post("/api/runs/{run_id}/{action}")
    async def control(run_id: str, action: str) -> dict[str, Any]:
        known(run_id)
        try:
            if action == "stop":
                runs.stop(run_id)
            elif action in ("pause", "resume"):
                runs.pause(run_id, action == "pause")
            else:
                raise HTTPException(404, f"no action {action}")
        except KeyError as e:
            raise HTTPException(409, f"run {run_id} is not training here") from e
        return known(run_id)

    @app.websocket("/api/runs/{run_id}/live")
    async def live(ws: WebSocket, run_id: str) -> None:
        why = allowed(ws.headers.get("host"), ws.headers.get("origin"), ws.query_params.get("token"))
        if why:
            await ws.close(code=4403, reason=why)
            return
        await ws.accept()
        loop = asyncio.get_running_loop()
        out: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        stop_listening = runs.listen(run_id, lambda kind, data: loop.call_soon_threadsafe(out.put_nowait, {"kind": kind, "data": data}))
        try:
            s = runs.summary(run_id)
            await ws.send_json({"kind": "status", "data": {"status": s["status"] if s else "unknown"}})
            while True:
                await ws.send_json(await out.get())
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            stop_listening()

    return app
