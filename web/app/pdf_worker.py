"""Render a PDF in a throwaway process with hard limits.

A PDF can lie about the size of what is inside it, so declared sizes are only a
first filter. The operating system limits below are the real protection.
Reads the PDF on stdin and writes a JSON list of base64 JPEG pages on stdout.
"""
from __future__ import annotations

import base64
import json
import sys

MEMORY_BYTES = 768 * 1024 * 1024
CPU_SECONDS = 20


def limit_self() -> None:
    try:
        import resource  # Linux (the Docker image); not available on Windows
    except ImportError:
        return
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    resource.setrlimit(resource.RLIMIT_CPU, (CPU_SECONDS, CPU_SECONDS))


def main() -> None:
    limit_self()
    from .ingest import render_pdf

    pages = render_pdf(sys.stdin.buffer.read())
    sys.stdout.write(json.dumps([base64.b64encode(p).decode() for p in pages]))


if __name__ == "__main__":
    main()
