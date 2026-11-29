"""builtin_interfaces: times in messages. (The editor's view of `__init__.py`.)"""

from _msg import Message

class Time(Message):
    """A time: whole seconds and nanoseconds (simulated time)."""
    sec: int
    nanosec: int
    def __init__(self, *, sec: int = 0, nanosec: int = 0) -> None: ...

class Duration(Message):
    """A span of time: whole seconds and nanoseconds."""
    sec: int
    nanosec: int
    def __init__(self, *, sec: int = 0, nanosec: int = 0) -> None: ...
