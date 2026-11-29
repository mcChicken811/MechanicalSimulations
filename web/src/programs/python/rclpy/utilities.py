def remove_ros_args(args=None):
    return list(args or [])


def ok(*, context=None):
    from . import ok as _ok

    return _ok()
