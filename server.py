"""Local HTTP server for the robot panel demo (standard library only).

    python server.py            # http://127.0.0.1:8770/
    python server.py --port 9000 --host 0.0.0.0

Routes
    GET  /                    visitor panel        (web/index.html)
    GET  /presenter           presenter console    (web/presenter.html)
    GET  /api/state           full world snapshot
    POST /api/presenter/*     scenario switches and sensor simulator
    POST /api/visitor/*       destination, guided section, umbrella actions
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Dict

import demo_world

WEB_DIR = Path(__file__).resolve().parent / "web"
WORLD = demo_world.DemoWorld()
WORLD_LOCK = threading.Lock()


def _reset_world() -> demo_world.DemoWorld:
    global WORLD
    with WORLD_LOCK:
        WORLD = demo_world.DemoWorld()
    return WORLD


class Handler(BaseHTTPRequestHandler):
    server_version = "RobotPanelDemo/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:  # quieter console
        print(f"[panel] {self.address_string()} {fmt % args}")

    # ── plumbing ────────────────────────────────────────────────────────────
    def _send_json(self, payload: Dict[str, Any], status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(int(status))
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, path: Path) -> None:
        if not path.is_file():
            self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
            return
        data = path.read_bytes()
        ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _read_json(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError as exc:
            raise ValueError(f"invalid JSON body: {exc}") from exc
        if not isinstance(payload, dict):
            raise ValueError("JSON body must be an object")
        return payload

    def _handle(self, action: Callable[[Dict[str, Any]], Dict[str, Any]]) -> None:
        try:
            payload = self._read_json()
            self._send_json(action(payload))
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_REQUEST)
        except BrokenPipeError:  # browser navigated away
            pass
        except Exception as exc:  # keep the demo alive, report the error
            self._send_json(
                {"ok": False, "error": f"{type(exc).__name__}: {exc}"},
                HTTPStatus.INTERNAL_SERVER_ERROR,
            )

    # ── routes ──────────────────────────────────────────────────────────────
    def do_GET(self) -> None:  # noqa: N802
        route = self.path.split("?", 1)[0]
        if route in ("/", "/index.html"):
            self._send_file(WEB_DIR / "index.html")
        elif route in ("/presenter", "/presenter.html"):
            self._send_file(WEB_DIR / "presenter.html")
        elif route == "/api/state":
            self._send_json(WORLD.snapshot())
        elif route == "/healthz":
            self._send_json({"ok": True})
        else:
            candidate = (WEB_DIR / route.lstrip("/")).resolve()
            if WEB_DIR.resolve() in candidate.parents:
                self._send_file(candidate)
            else:
                self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:  # noqa: N802
        route = self.path.split("?", 1)[0]
        routes: Dict[str, Callable[[Dict[str, Any]], Dict[str, Any]]] = {
            "/api/presenter/scenario": lambda p: WORLD.set_scenario(p),
            "/api/presenter/queue/refresh": lambda p: WORLD.refresh_queue(),
            "/api/presenter/reset": lambda p: _reset_world().snapshot(),
            "/api/presenter/umbrella/sensor": lambda p: WORLD.umbrella_sensor(
                str(p.get("op_id", "")), str(p.get("signal", ""))
            ),
            "/api/visitor/destination": lambda p: WORLD.select_destination(int(p["location_id"])),
            "/api/visitor/stay": lambda p: WORLD.stay_at_station(),
            "/api/visitor/guide": lambda p: WORLD.guide_action(str(p.get("action", ""))),
            "/api/visitor/umbrella": lambda p: WORLD.umbrella_action(str(p.get("action", ""))),
            "/api/visitor/umbrella/confirm": lambda p: WORLD.umbrella_confirm(str(p.get("op_id", ""))),
            "/api/visitor/umbrella/finish": lambda p: WORLD.umbrella_finish(),
        }
        handler = routes.get(route)
        if handler is None:
            self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
            return
        self._handle(handler)


def main() -> None:
    parser = argparse.ArgumentParser(description="Scenic guidance robot panel demo")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8770)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"Visitor panel   : http://{args.host}:{args.port}/")
    print(f"Presenter view  : http://{args.host}:{args.port}/presenter")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping demo server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
