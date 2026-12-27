"""Build each wheel in its own temporary directory.

A reused setuptools build/lib can contain deleted modules from an earlier build.
Keeping each build isolated prevents those modules from leaking into wheels.
"""
import atexit
import shutil
import tempfile

from setuptools import setup
from setuptools.command.build import build


class IsolatedBuild(build):
    def finalize_options(self):
        build_base = tempfile.mkdtemp(prefix='wa-sandbox-build-')
        atexit.register(shutil.rmtree, build_base, ignore_errors=True)
        self.build_base = build_base
        super().finalize_options()


setup(cmdclass={'build': IsolatedBuild})
