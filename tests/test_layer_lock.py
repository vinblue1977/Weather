"""The Lambda layer lockfile must be the layer's own: everything in layer/requirements-layer.in, nothing from the CDK app."""

import re
from pathlib import Path

LAYER = Path(__file__).resolve().parent.parent / "layer"


def _norm(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()  # PEP 503


def test_lockfile_is_the_layers_own() -> None:
    wanted = {
        _norm(m.group(1))
        for line in (LAYER / "requirements-layer.in").read_text().splitlines()
        if (m := re.match(r"([A-Za-z0-9][A-Za-z0-9._-]*)", line.strip()))
    }
    locked = {_norm(n) for n in re.findall(r"^([A-Za-z0-9._-]+)==", (LAYER / "requirements-layer.txt").read_text(), re.M)}
    assert wanted
    assert wanted <= locked, f"missing from layer/requirements-layer.txt: {wanted - locked}"
    assert {"cffi", "pycparser"} <= locked, "cryptography's dependencies are missing"
    assert not locked & {"aws-cdk-lib", "jsii", "constructs"}, "the CDK app's packages are in the layer lockfile"


def _locked_version(path: Path, package: str) -> str:
    match = re.search(rf"^{package}==([^\s\\]+)", path.read_text(), re.M)
    assert match, f"{package} is not locked in {path.name}"
    return match.group(1)


def test_dev_lock_has_the_same_cryptography_as_the_layer() -> None:
    """Dependabot's root run ignores cryptography (the /layer run owns it), and moto pulls it into the dev lock too: after a layer
    PR is merged the dev lock must follow, or pip-audit and the tests would check a different version than what ships."""
    layer = _locked_version(LAYER / "requirements-layer.txt", "cryptography")
    dev = _locked_version(LAYER.parent / "requirements-dev.txt", "cryptography")
    assert dev == layer, f"requirements-dev.txt has cryptography {dev} but the layer has {layer}: run `make lock` and commit it"
