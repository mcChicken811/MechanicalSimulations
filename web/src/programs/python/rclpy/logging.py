"""The node's logger: lines in the chip's console."""

import _linkage_host as _host

LEVELS = {"debug": 10, "info": 20, "warn": 30, "error": 40, "fatal": 50}


class LoggingSeverity:
    UNSET, DEBUG, INFO, WARN, ERROR, FATAL = 0, 10, 20, 30, 40, 50


class RcutilsLogger:
    """A node's logger: its lines go in the chip's console."""

    def __init__(self, name=""):
        self.name = name
        self.level = LEVELS["info"]

    def _log(self, level, msg, once=False, throttle_duration_sec=None, skip_first=False, **_kw):
        if LEVELS[level] < self.level:
            return False
        c = _host.current
        text = f"[{level.upper()}] [{self.name}]: {msg}"
        if c is None:
            print(text)
        else:
            c.log("info" if level in ("debug", "info") else "warn" if level == "warn" else "error", text)
        return True

    def debug(self, msg, **kw):
        """Log a line at debug level (not shown at the default level, info)."""
        return self._log("debug", msg, **kw)

    def info(self, msg, **kw):
        """Write a line in the chip's console: `[INFO] [node]: msg`."""
        return self._log("info", msg, **kw)

    def warn(self, msg, **kw):
        """Write a warning in the chip's console."""
        return self._log("warn", msg, **kw)

    warning = warn

    def error(self, msg, **kw):
        """Write an error in the chip's console."""
        return self._log("error", msg, **kw)

    def fatal(self, msg, **kw):
        """Write a fatal error in the chip's console."""
        return self._log("fatal", msg, **kw)

    def set_level(self, level):
        """Show only lines at this level or above (`LoggingSeverity.DEBUG`, …)."""
        self.level = int(level)
        return True

    def get_effective_level(self):
        return self.level

    def get_child(self, name):
        """A logger named `<this name>.<name>`."""
        return RcutilsLogger(f"{self.name}.{name}")


def get_logger(name):
    """A logger by name, writing in the chip's console."""
    return RcutilsLogger(name)
