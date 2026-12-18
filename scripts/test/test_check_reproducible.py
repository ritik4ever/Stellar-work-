"""Run with: python3 -m unittest discover -s scripts/test -p 'test_*.py'"""

import os
import stat
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent

# Fake cargo: logs its target dir, then writes a WASM whose bytes are either
# fixed or depend on the target dir (a nondeterministic build).
FAKE_CARGO = textwrap.dedent(
    """\
    #!/usr/bin/env python3
    import os, sys
    from pathlib import Path
    if sys.argv[1:2] == ["--version"]:
        print("cargo 0.0.0-fake"); sys.exit(0)
    target = Path(os.environ["CARGO_TARGET_DIR"])
    assert not target.exists(), "target dir was reused"
    with open(os.environ["FAKE_CARGO_LOG"], "a") as log:
        log.write(f"{target} {' '.join(sys.argv[1:])}\\n")
    wasm = target / "wasm32-unknown-unknown" / "release" / "escrow.wasm"
    wasm.parent.mkdir(parents=True)
    content = "same" if os.environ.get("FAKE_MODE") == "same" else str(target)
    wasm.write_text(content)
    """
)


class CheckReproducibleTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        bin_dir = self.tmp / "bin"
        bin_dir.mkdir()
        cargo = bin_dir / "cargo"
        cargo.write_text(FAKE_CARGO)
        cargo.chmod(cargo.stat().st_mode | stat.S_IEXEC)
        self.contract = self.tmp / "escrow"
        self.contract.mkdir()
        (self.contract / "Cargo.lock").write_text("lock")
        self.log = self.tmp / "cargo.log"
        self.env = {**os.environ, "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
                    "FAKE_CARGO_LOG": str(self.log)}

    def run_script(self, script, mode):
        return subprocess.run(
            [sys.executable, str(SCRIPTS / script), "--contract-dir", str(self.contract)],
            env={**self.env, "FAKE_MODE": mode}, capture_output=True, text=True,
        )

    def builds(self):
        return self.log.read_text().splitlines()

    def test_compiles_twice_in_separate_target_dirs(self):
        result = self.run_script("check_reproducible.py", "same")
        self.assertEqual(result.returncode, 0, result.stderr)
        builds = self.builds()
        self.assertEqual(len(builds), 2)
        self.assertNotEqual(builds[0].split()[0], builds[1].split()[0])
        self.assertTrue(all("--locked" in line for line in builds))
        self.assertIn("Cargo.lock SHA-256:", result.stdout)

    def test_detects_a_nondeterministic_build(self):
        result = self.run_script("check_reproducible.py", "differs")
        self.assertEqual(result.returncode, 1)
        self.assertIn("NOT reproducible", result.stderr)

    def test_alias_runs_the_same_check(self):
        result = self.run_script("check-repro.py", "differs")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(len(self.builds()), 2)


if __name__ == "__main__":
    unittest.main()
