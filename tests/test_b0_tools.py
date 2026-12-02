"""B0 toolchain helpers: Godot launcher isolation, synthetic model input, pin files. No ROM data, no GPU."""
import importlib.util
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import run_godot  # noqa: E402


def load_smoke_models():
    spec = importlib.util.spec_from_file_location("smoke_models", ROOT / "tools/ai/smoke_models.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # torch/diffusers are imported only inside the commands
    return mod


class RunGodotTest(unittest.TestCase):
    def test_isolated_env_redirects_appdata_into_home(self):
        with tempfile.TemporaryDirectory() as d:
            home = Path(d) / "home"
            env = run_godot.isolated_env(home)
            self.assertEqual(env["APPDATA"], str(home / "Roaming"))
            self.assertEqual(env["LOCALAPPDATA"], str(home / "Local"))
            self.assertTrue((home / "Roaming").is_dir() and (home / "Local").is_dir())

    def test_missing_binary_refuses(self):
        with tempfile.TemporaryDirectory() as d, \
                mock.patch.object(run_godot, "GODOT_DIR", Path(d)), \
                mock.patch.object(run_godot.subprocess, "call") as call, \
                mock.patch("sys.stderr"):
            self.assertEqual(run_godot.main(["--", "--version"]), 2)
            call.assert_not_called()

    def test_hash_mismatch_refuses(self):
        with tempfile.TemporaryDirectory() as d, \
                mock.patch.object(run_godot, "GODOT_DIR", Path(d)), \
                mock.patch.object(run_godot.subprocess, "call") as call, \
                mock.patch("sys.stderr"):
            for name, _ in run_godot.BINARIES.values():
                (Path(d) / name).write_bytes(b"not godot")
            self.assertEqual(run_godot.main(["--editor"]), 2)
            call.assert_not_called()

    def test_matching_hashes_launch_with_isolated_env(self):
        with tempfile.TemporaryDirectory() as d:
            fake = {}
            for kind, (name, _) in run_godot.BINARIES.items():
                (Path(d) / name).write_bytes(kind.encode())
                fake[kind] = (name, run_godot.sha256(Path(d) / name))
            with mock.patch.object(run_godot, "GODOT_DIR", Path(d)), \
                    mock.patch.object(run_godot, "BINARIES", fake), \
                    mock.patch.object(run_godot, "HOME", Path(d) / "home"), \
                    mock.patch.object(run_godot.subprocess, "call", return_value=0) as call:
                self.assertEqual(run_godot.main(["--", "--version"]), 0)
            cmd, kw = call.call_args[0][0], call.call_args[1]
            self.assertEqual(cmd[1:], ["--version"])
            self.assertTrue(cmd[0].endswith(fake["console"][0]))
            self.assertEqual(kw["env"]["APPDATA"], str(Path(d) / "home" / "Roaming"))


class SyntheticFigureTest(unittest.TestCase):
    def test_rgba_with_transparent_background_and_deterministic(self):
        sm = load_smoke_models()
        a, b = sm.synthetic_figure(128), sm.synthetic_figure(128)
        self.assertEqual(a.mode, "RGBA")
        self.assertEqual(a.size, (128, 128))
        self.assertEqual(a.tobytes(), b.tobytes())
        px = np.asarray(a)
        self.assertEqual(px[0, 0, 3], 0)                    # corner is background
        self.assertEqual(px[64, 64, 3], 255)                # torso is opaque
        self.assertTrue(0.15 < (px[..., 3] > 0).mean() < 0.5)

    def test_klein_defaults_to_the_variant_that_passed(self):
        src = (ROOT / "tools/ai/smoke_models.py").read_text(encoding="utf-8")
        self.assertIn('choices=["none", "int8", "nf4"], default="nf4"', src)


class PinFilesTest(unittest.TestCase):
    def test_weights_manifest_is_well_formed(self):
        lines = [l for l in (ROOT / "tools/ai/weights.sha256").read_text(encoding="utf-8").splitlines()
                 if l and not l.startswith("#")]
        self.assertGreater(len(lines), 5)
        for line in lines:
            m = re.fullmatch(r"([0-9a-f]{64})  (\S+)", line)
            self.assertIsNotNone(m, line)
            self.assertNotIn("..", m.group(2))
            self.assertFalse(m.group(2).startswith(("/", "\\")))
        paths = [l.split("  ", 1)[1] for l in lines]
        self.assertFalse(any(p.startswith("TripoSG/") for p in paths), "TripoSG failed the audit")
        self.assertIn("TripoSR/model.ckpt", paths)

    def test_requirements_lock_pins_every_package_with_hashes(self):
        text = (ROOT / "tools/ai/requirements.lock").read_text(encoding="utf-8")
        reqs = re.findall(r"^([A-Za-z0-9_.\-\[\]]+)==(\S+)", text, re.M)
        self.assertGreater(len(reqs), 20)
        blocks = re.split(r"^(?=[A-Za-z0-9_.\-]+==)", text, flags=re.M)[1:]
        for block in blocks:
            self.assertIn("--hash=sha256:", block, block.splitlines()[0])
        self.assertIn(("torch", "2.14.1+cu130"), reqs)


if __name__ == "__main__":
    unittest.main()
