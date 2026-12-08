"""Быстрая проверка собранного аудиодвижка без звуковой карты.

    python scripts/smoke_engine.py build/pyinstaller/msc-engine.exe

Запускает движок с --silent, ждёт событие ready, спрашивает capabilities
и завершает процесс. Так проверяется, что PyInstaller собрал рабочий exe:
на Windows это можно делать прямо на CI-раннере, где нет динамиков.
"""

from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import threading
import time


def main() -> int:
    if len(sys.argv) < 2:
        print("укажите путь к движку", file=sys.stderr)
        return 2
    exe = sys.argv[1]

    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    proc = subprocess.Popen(
        [exe, "--silent"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        env=env,
    )
    lines: "queue.Queue[str]" = queue.Queue()

    def reader() -> None:
        assert proc.stdout is not None
        for line in proc.stdout:
            lines.put(line)

    threading.Thread(target=reader, daemon=True).start()

    def read_until(predicate, timeout: float = 30.0) -> dict:
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                line = lines.get(timeout=0.2)
            except queue.Empty:
                continue
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if predicate(msg):
                return msg
        raise RuntimeError("движок не ответил вовремя")

    try:
        ready = read_until(lambda m: m.get("ev") == "ready")
        assert proc.stdin is not None
        proc.stdin.write(json.dumps({"id": 1, "cmd": "capabilities"}) + "\n")
        proc.stdin.flush()
        caps = read_until(lambda m: m.get("id") == 1)
        result = caps.get("result") or {}
        proc.stdin.write(json.dumps({"cmd": "quit"}) + "\n")
        proc.stdin.flush()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
        print(
            "OK: движок запустился, "
            f"ffmpeg={result.get('ffmpeg')} "
            f"rubberband={result.get('rubberband')} "
            f"rate={result.get('rate')} "
            f"silent={ready.get('silent')}"
        )
        return 0
    finally:
        if proc.poll() is None:
            proc.kill()
        err = (proc.stderr.read() if proc.stderr else "") or ""
        if err.strip() and proc.returncode not in (0, None):
            print(err[-2000:], file=sys.stderr)


if __name__ == "__main__":
    raise SystemExit(main())
