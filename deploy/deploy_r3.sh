#!/usr/bin/env bash
# Round 3 private deploy: Whisper-only GPU brain + web service that reads photos with Gemini.
# Separate services from Round 2 (ek-kadam-web, ek-kadam-brain), which stay as they are.
#   PROJECT=my-project ./deploy/deploy_r3.sh build-brain    # Cloud Build, default (free-tier) machine
#   PROJECT=my-project ./deploy/deploy_r3.sh brain
#   PROJECT=my-project ACCESS_CODE=... ./deploy/deploy_r3.sh web
#   PROJECT=my-project ./deploy/deploy_r3.sh warm|cool   # finale judging slot only
# Env for web: AUDIO_PATH=split|hybrid (hybrid is for the bake-off only).
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=${PROJECT:?set PROJECT to your Google Cloud project id}
BRAIN_REGION=${BRAIN_REGION:-europe-west4}   # L4 is invitation-only in asia-south1
WEB_REGION=${WEB_REGION:-asia-south1}
BUILD_REGION=${BUILD_REGION:-us-central1}
REPO="$BUILD_REGION-docker.pkg.dev/$PROJECT/ek-kadam"
WEB_SA="ek-kadam-r3-web@$PROJECT.iam.gserviceaccount.com"
BRAIN_SA="ek-kadam-r3-brain@$PROJECT.iam.gserviceaccount.com"

account() {   # name
  gcloud iam service-accounts describe "$1@$PROJECT.iam.gserviceaccount.com" --project "$PROJECT" \
    >/dev/null 2>&1 || gcloud iam service-accounts create "$1" --project "$PROJECT"
}

build-brain() {
  local config
  config=$(mktemp)
  cat > "$config" <<YAML
steps:
- name: gcr.io/cloud-builders/docker
  args: [build, -f, Dockerfile.whisper, -t, $REPO/brain-whisper, .]
images: [$REPO/brain-whisper]
timeout: 3600s
YAML
  gcloud builds submit brain --project "$PROJECT" --region "$BUILD_REGION" --config "$config"
  rm -f "$config"
}

brain() {
  account ek-kadam-r3-brain   # no roles: it processes untrusted audio
  # One instance at most and scale to zero keep testing inside the budget.
  gcloud run deploy ek-kadam-r3-brain --project "$PROJECT" --region "$BRAIN_REGION" \
    --service-account "$BRAIN_SA" --image "$REPO/brain-whisper" \
    --gpu 1 --gpu-type nvidia-l4 --no-gpu-zonal-redundancy \
    --cpu 4 --memory 16Gi --no-cpu-throttling --min-instances "${BRAIN_MIN:-0}" --max-instances 1 \
    --concurrency 4 --timeout 120 --no-allow-unauthenticated
}

web() {
  : "${ACCESS_CODE:?set ACCESS_CODE to a long random string}"
  account ek-kadam-r3-web
  BRAIN_URL=$(gcloud run services describe ek-kadam-r3-brain --project "$PROJECT" \
    --region "$BRAIN_REGION" --format 'value(status.url)')
  local attempt
  for attempt in 1 2 3 4 5 6; do
    gcloud run services add-iam-policy-binding ek-kadam-r3-brain --project "$PROJECT" \
      --region "$BRAIN_REGION" --member "serviceAccount:$WEB_SA" --role roles/run.invoker \
      >/dev/null && break
    [ "$attempt" = 6 ] && { echo "Could not let $WEB_SA call the brain." >&2; exit 1; }
    sleep $((attempt * 5))
  done
  gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$WEB_SA" \
    --role roles/aiplatform.user --condition=None >/dev/null
  # Family accounts: Firestore (Native, asia-south1, created once by hand). Old sessions and
  # links delete themselves through TTL policies on expireAt.
  gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$WEB_SA" \
    --role roles/datastore.user --condition=None >/dev/null
  for group in sessions tokens; do
    gcloud firestore fields ttls update expireAt --collection-group="$group" --enable-ttl \
      --project "$PROJECT" --async >/dev/null 2>&1 || true
  done
  gcloud builds submit . --project "$PROJECT" --region "$BUILD_REGION" --tag "$REPO/web-r3"
  ENV_FILE=$(mktemp)
  trap 'rm -f "${ENV_FILE:-}"' EXIT
  yaml_quote() { local q="'"; printf "'%s'" "${1//$q/$q$q}"; }
  {
    echo "BRAIN_URL: $(yaml_quote "$BRAIN_URL")"
    echo "ACCESS_CODE: $(yaml_quote "$ACCESS_CODE")"
    echo "REVIEW_CODES: $(yaml_quote "${REVIEW_CODES:-}")"   # outside reviewers; remove to withdraw
    echo "GCP_PROJECT: $(yaml_quote "$PROJECT")"
    echo "VISION_BACKEND: 'gemini'"
    echo "GEMINI_VISION_LOCATION: $(yaml_quote "${GEMINI_VISION_LOCATION:-global}")"
    echo "AUDIO_PATH: $(yaml_quote "${AUDIO_PATH:-split}")"
    echo "JUDGE: 'rules'"
    echo "DAILY_AI_CALLS: '200'"
    echo "BRAIN_TURN_TIMEOUT: '8'"
    echo "TRUST_PROXY: '1'"
    echo "ACCOUNTS: '${ACCOUNTS:-firestore}'"
  } > "$ENV_FILE"
  # Public URL, but every AI route needs the access code; pages alone cost nothing.
  gcloud run deploy ek-kadam-r3 --project "$PROJECT" --region "$WEB_REGION" \
    --image "$REPO/web-r3" --service-account "$WEB_SA" --cpu 1 --memory 1Gi \
    --min-instances 0 --max-instances 2 --env-vars-file "$ENV_FILE" --allow-unauthenticated
}

# Finale only: keep one GPU awake during the judging slot (about Rs 90 an hour), then let it sleep.
warm() {
  gcloud run services update ek-kadam-r3-brain --project "$PROJECT" --region "$BRAIN_REGION" --min-instances 1
}
cool() {
  gcloud run services update ek-kadam-r3-brain --project "$PROJECT" --region "$BRAIN_REGION" --min-instances 0
}

"${1:?usage: deploy_r3.sh build-brain|brain|web|warm|cool}"
