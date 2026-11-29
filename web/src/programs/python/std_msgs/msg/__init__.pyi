"""std_msgs: what a chip publishes to a motor or PID controller (Float64), and a few more for its own
topics. (The editor's view of `__init__.py`: the fields, their types and defaults.)"""

from _msg import Message
from builtin_interfaces.msg import Time

class Float64(Message):
    """A number: a motor's torque command (N·m) or a PID controller's target (its quantity's SI unit)."""
    data: float
    """The value (SI units)."""
    def __init__(self, *, data: float = 0.0) -> None: ...

class Float32(Message):
    """A number (as Float64: Python has one float)."""
    data: float
    def __init__(self, *, data: float = 0.0) -> None: ...

class Int32(Message):
    """A whole number."""
    data: int
    def __init__(self, *, data: int = 0) -> None: ...

class Int64(Message):
    """A whole number."""
    data: int
    def __init__(self, *, data: int = 0) -> None: ...

class Bool(Message):
    """True or false."""
    data: bool
    def __init__(self, *, data: bool = False) -> None: ...

class String(Message):
    """Text."""
    data: str
    def __init__(self, *, data: str = "") -> None: ...

class Empty(Message):
    """No fields: the message itself is the news."""
    def __init__(self) -> None: ...

class Header(Message):
    """When a message was made (simulated time) and the frame it is in."""
    stamp: Time
    """Simulated time when it was made."""
    frame_id: str
    def __init__(self, *, stamp: Time = Time(), frame_id: str = "") -> None: ...
