"""What a chip offers beyond rclpy: its program's attached files."""

import os

import _linkage_host as _host


def attachment_path(name: str) -> str:
    """Where an attached file is (also readable by its name: the program runs in its chip's folder)."""
    c = _host.chip()
    p = os.path.join(c.folder, os.path.basename(name))
    if not os.path.exists(p):
        have = sorted(os.listdir(c.folder)) if os.path.isdir(c.folder) else []
        raise FileNotFoundError(f"the program has no attached file {name} (it has: {', '.join(have) or 'none'})")
    return p


def attachment(name: str) -> bytes:
    """An attached file's bytes."""
    with open(attachment_path(name), "rb") as f:
        return f.read()


def time() -> float:
    """Simulated time (s)."""
    return _host.now()
