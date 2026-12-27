"""Build from a contaminated checkout to guard against stale wheel contents."""
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
import zipfile


@unittest.skipUnless(importlib.util.find_spec('setuptools') and importlib.util.find_spec('pip'),
                     'package build dependencies are unavailable')
class PackagingTests(unittest.TestCase):
    def test_repeated_wheel_and_sdist_builds_ignore_stale_build_files(self):
        root = Path(__file__).resolve().parents[1] / 'python'
        with tempfile.TemporaryDirectory(prefix='wa-build-test-') as temp:
            temp = Path(temp)
            source = temp / 'source'
            shutil.copytree(root, source, ignore=shutil.ignore_patterns('build', 'dist', '*.egg-info', '__pycache__'))
            stale_paths = [source / 'build' / 'lib' / 'wa_sandbox' / 'removed.py',
                           source / 'build' / 'wa-sandbox' / 'lib' / 'wa_sandbox' / 'removed.py']
            for stale in stale_paths:
                stale.parent.mkdir(parents=True)
                stale.write_text('stale source must never ship\n')
            output = temp / 'wheels'
            output.mkdir()
            scratch = temp / 'scratch'
            scratch.mkdir()
            env = {**os.environ, 'PIP_DISABLE_PIP_VERSION_CHECK': '1', 'TMPDIR': str(scratch)}

            def wheel(path):
                subprocess.run([sys.executable, '-m', 'pip', 'wheel', '--no-deps', '--no-index',
                                '--no-build-isolation', '--wheel-dir', str(output), str(path)],
                               cwd=temp, env=env, check=True, capture_output=True, text=True, timeout=90)
                wheels = list(output.glob('wa_sandbox-*.whl'))
                self.assertEqual(len(wheels), 1)
                with zipfile.ZipFile(wheels[0]) as archive:
                    names = archive.namelist()
                    self.assertIn('wa_sandbox/__init__.py', names)
                    self.assertNotIn('wa_sandbox/removed.py', names)
                    self.assertFalse(any(name.startswith(('build/', 'tests/')) for name in names))
                wheels[0].unlink()
                self.assertEqual(list(scratch.glob('wa-sandbox-build-*')), [])

            wheel(source)
            wheel(source)
            subprocess.run([sys.executable, 'setup.py', 'sdist', '--dist-dir', str(temp / 'sdist')],
                           cwd=source, env=env, check=True, capture_output=True, text=True, timeout=90)
            archives = list((temp / 'sdist').glob('*.tar.gz'))
            self.assertEqual(len(archives), 1)
            with tarfile.open(archives[0]) as archive:
                self.assertTrue(any(name.endswith('/setup.py') for name in archive.getnames()))
            wheel(archives[0])
            self.assertTrue(all(stale.exists() for stale in stale_paths),
                            'the build must not delete pre-existing files')


if __name__ == "__main__":
    unittest.main()
