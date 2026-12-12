#!/bin/sh
# CTranslate2 (used by faster-whisper) needs the CUDA libraries from the pip packages.
SITE=$(/venv/bin/python -c "import site; print(site.getsitepackages()[0])")
export LD_LIBRARY_PATH="$SITE/nvidia/cublas/lib:$SITE/nvidia/cudnn/lib:${LD_LIBRARY_PATH:-}"
ollama serve &
exec /venv/bin/uvicorn main:app --host 0.0.0.0 --port "${PORT:-8080}"
