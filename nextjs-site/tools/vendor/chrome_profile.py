"""Allocate a private temporary profile that leaves room for Chrome's socket."""

import os
import tempfile

# Allow 48 bytes below the profile for Chrome's generated directory and SingletonSocket.
# 103 bytes fits sun_path with a terminating NUL on Linux and macOS.
CHROME_SOCKET_PATH_BUDGET = 103
CHROME_SOCKET_SUFFIX_RESERVE = 48


def chrome_profile(prefix: str) -> tempfile.TemporaryDirectory:
    """Use the returned context for both --user-data-dir and Chrome's TMPDIR."""
    parent = os.path.abspath(tempfile.gettempdir())
    # tempfile appends eight random characters.
    sample_profile = os.path.join(parent, prefix + "xxxxxxxx")
    if len(os.fsencode(sample_profile)) + CHROME_SOCKET_SUFFIX_RESERVE <= CHROME_SOCKET_PATH_BUDGET:
        return tempfile.TemporaryDirectory(prefix=prefix, dir=parent, ignore_cleanup_errors=True)
    try:
        return tempfile.TemporaryDirectory(prefix=prefix, dir="/tmp", ignore_cleanup_errors=True)
    except OSError as exc:
        raise OSError(f"temporary directory {parent!r} is too long for Chrome's Unix socket "
                      f"and a short profile cannot be created under /tmp: {exc}") from exc
