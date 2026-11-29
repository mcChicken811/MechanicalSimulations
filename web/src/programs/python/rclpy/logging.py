"""The node's logger: lines in the chip's console."""

import _linkage_host as _host

LEVELS = {"debug": 10, "info": 20, "warn": 30, "error": 40, "fatal": 50}


class LoggingSeverity:
    UNSET, DEBUG, INFO, WARN, ERROR, FATAL = 0, 10, 20, 30, 40, 50


class RcutilsLogger:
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
        return self._log("debug", msg, **kw)

    def info(self, msg, **kw):
        return self._log("info", msg, **kw)

    def warn(self, msg, **kw):
        return self._log("warn", msg, **kw)

    warning = warn

    def error(self, msg, **kw):
        return self._log("error", msg, **kw)

    def fatal(self, msg, **kw):
        return self._log("fatal", msg, **kw)

    def set_level(self, level):
        self.level = int(level)
        return True

    def get_effective_level(self):
        return self.level

    def get_child(self, name):
        return RcutilsLogger(f"{self.name}.{name}")


def get_logger(name):
    return RcutilsLogger(name)
