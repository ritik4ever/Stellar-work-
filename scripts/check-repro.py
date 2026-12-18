#!/usr/bin/env python3
"""Alias for check_reproducible.py, kept so existing commands keep working."""

import runpy
from pathlib import Path

runpy.run_path(str(Path(__file__).with_name("check_reproducible.py")), run_name="__main__")
