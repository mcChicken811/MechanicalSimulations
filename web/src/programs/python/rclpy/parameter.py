"""Parameters: declared by a node, set in the chip's inspector."""

from enum import IntEnum


class ParameterNotDeclaredException(Exception):
    def __init__(self, name):
        super().__init__(f"parameter {name} is not declared (declare it first: node.declare_parameter('{name}', default))")


class ParameterValue:
    def __init__(self, type_, value):
        self.type = int(type_)
        self.bool_value = value if type_ == Parameter.Type.BOOL else False
        self.integer_value = value if type_ == Parameter.Type.INTEGER else 0
        self.double_value = float(value) if type_ in (Parameter.Type.DOUBLE, Parameter.Type.INTEGER) else 0.0
        self.string_value = value if type_ == Parameter.Type.STRING else ""
        lists = (Parameter.Type.BYTE_ARRAY, Parameter.Type.BOOL_ARRAY, Parameter.Type.INTEGER_ARRAY, Parameter.Type.DOUBLE_ARRAY, Parameter.Type.STRING_ARRAY)
        for t, attr in zip(lists, ("byte_array_value", "bool_array_value", "integer_array_value", "double_array_value", "string_array_value")):
            setattr(self, attr, list(value) if type_ == t else [])


class Parameter:
    """A node's parameter: its `name`, `value` and `type_`."""

    class Type(IntEnum):
        NOT_SET = 0
        BOOL = 1
        INTEGER = 2
        DOUBLE = 3
        STRING = 4
        BYTE_ARRAY = 5
        BOOL_ARRAY = 6
        INTEGER_ARRAY = 7
        DOUBLE_ARRAY = 8
        STRING_ARRAY = 9

        @staticmethod
        def from_parameter_value(v):
            if v is None:
                return Parameter.Type.NOT_SET
            if isinstance(v, bool):
                return Parameter.Type.BOOL
            if isinstance(v, int):
                return Parameter.Type.INTEGER
            if isinstance(v, float):
                return Parameter.Type.DOUBLE
            if isinstance(v, str):
                return Parameter.Type.STRING
            if isinstance(v, (list, tuple)):
                first = v[0] if v else 0.0
                return {bool: Parameter.Type.BOOL_ARRAY, int: Parameter.Type.INTEGER_ARRAY, str: Parameter.Type.STRING_ARRAY}.get(type(first), Parameter.Type.DOUBLE_ARRAY)
            raise TypeError(f"a parameter cannot hold a {type(v).__name__}")

    def __init__(self, name, type_=None, value=None):
        self.name = name
        self.value = value
        self.type_ = Parameter.Type.from_parameter_value(value) if type_ is None else type_

    def get_parameter_value(self):
        """Its value as ROS gives it: a `ParameterValue` (`.double_value`, `.string_value`, …)."""
        return ParameterValue(self.type_, self.value)

    def __repr__(self):
        return f"Parameter({self.name!r}, value={self.value!r})"


class SetParametersResult:
    def __init__(self, successful=True, reason=""):
        self.successful, self.reason = successful, reason
