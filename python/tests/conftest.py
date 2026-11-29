import copy
import json
import subprocess
from pathlib import Path

import pytest

from linkage_lab.engines.node import headless_path, node_binary

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


@pytest.fixture(scope="session")
def swing_pkg(tmp_path_factory) -> Path:
    """The app's swing-up example, packaged by the headless app as Export package would."""
    out = tmp_path_factory.mktemp("pkg") / "swing.llpkg"
    subprocess.run([node_binary(), str(headless_path()), "export", "--example", "Pendulum to swing up", str(out)], check=True, capture_output=True)
    return out


@pytest.fixture()
def swing_spec() -> dict:
    """The example spec, as a dict to change in a test."""
    return copy.deepcopy(json.loads((EXAMPLES / "swing_up.json").read_text()))
