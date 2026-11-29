"""Train neural-network controllers for Linkage Lab mechanisms.

The browser app exports a mechanism package (``.llpkg``); this package trains a policy for one of
its chips on an engine that runs the app's own physics, records the run to a folder the app can
open, and exports the trained policy for the chip. See docs/training-plan.md.
"""

from .package import MechanismPackage, read_package
from .spec import TrainingSpec

__all__ = ["MechanismPackage", "read_package", "TrainingSpec"]
__version__ = "0.1.0"
