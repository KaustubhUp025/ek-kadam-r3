# GPU image for Cloud Run. Models are baked in so a cold start does not download them.
# Pinned, so a new Ollama release cannot change the base system under the build.
FROM ollama/ollama:0.40.19

# The public Ubuntu mirrors sometimes time out from build machines. UBUNTU_MIRROR picks another,
# and Error-Mode=any makes a half-fetched index fail here so the retry runs.
ARG UBUNTU_MIRROR=http://us-central1.gce.archive.ubuntu.com/ubuntu
RUN for list in /etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list; do \
         [ -f "$list" ] && sed -i -E "s#http://(archive|security)\.ubuntu\.com/ubuntu#${UBUNTU_MIRROR}#g" "$list"; \
       done; true \
    && for attempt in 1 2 3; do \
         apt-get -o Acquire::Retries=5 -o APT::Update::Error-Mode=any update && break; sleep 20; \
       done \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends python3 python3-venv curl \
    && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /venv && /venv/bin/pip install --no-cache-dir \
    fastapi==0.115.6 "uvicorn[standard]==0.34.0" httpx==0.28.1 faster-whisper==1.1.1 av==19.0.2 \
    "requests==2.*" "nvidia-cublas-cu12==12.*" "nvidia-cudnn-cu12==9.*"

ENV OLLAMA_MODELS=/models/ollama OLLAMA_KEEP_ALIVE=-1 OLLAMA_HOST=127.0.0.1:11434 \
    WHISPER_DIR=/models/whisper PYTHONUNBUFFERED=1

RUN /venv/bin/python -c "from faster_whisper import download_model; \
    download_model('large-v3-turbo', output_dir='/models/whisper')"
# Wait until the server answers instead of a fixed sleep; a slow build machine needs longer.
RUN (ollama serve > /tmp/ollama.log 2>&1 &) \
    && for i in $(seq 60); do ollama list >/dev/null 2>&1 && break; sleep 1; done \
    && ollama pull qwen2.5vl:7b

WORKDIR /srv
COPY main.py audio.py prompts.py start.sh ./
ENTRYPOINT []
CMD ["sh", "/srv/start.sh"]
