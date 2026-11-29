"""Message classes as the chips' stand-in for ROS 2's: plain fields with defaults, set by keyword,
compared by value. A field not in the message is an error, as in ROS."""

import math


class Message:
    """A message: its `_type` (`std_msgs/Float64`) and its fields with their defaults."""

    __slots__ = ()
    _type = ""
    _defaults: dict = {}

    def __init__(self, **kw):
        for k, d in self._defaults.items():
            object.__setattr__(self, k, kw.pop(k) if k in kw else (d() if callable(d) else d))
        if kw:
            raise TypeError(f"{type(self).__name__} has no field {', '.join(kw)} (it has: {', '.join(self._defaults) or 'none'})")

    @classmethod
    def get_fields_and_field_types(cls):
        return {k: type(d() if callable(d) else d).__name__ for k, d in cls._defaults.items()}

    def __eq__(self, other):
        return type(other) is type(self) and all(getattr(self, k) == getattr(other, k) for k in self._defaults)

    def __repr__(self):
        return f"{self._type.replace('/', '.msg.')}({', '.join(f'{k}={getattr(self, k)!r}' for k in self._defaults)})"


def message(name: str, type_: str, defaults: dict) -> type:
    """A message class: `defaults` maps each field to its default (a callable for a fresh list or message)."""
    return type(name, (Message,), {"__slots__": tuple(defaults), "_type": type_, "_defaults": dict(defaults), "__module__": type_.split("/")[0] + ".msg"})


NAN = math.nan
