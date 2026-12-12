#!/usr/bin/env bash
# Round 4 private deploy: the React frontend (r4/react-desk) as a TAGGED, NO-TRAFFIC revision of
# the live ek-kadam-r3 service. r3/ui keeps serving the main URL; r4 gets its own tag URL (react---...).
# deploy_r3.sh is not touched (the peer keeps UI unset there).
#   PROJECT=my-project ./deploy/deploy_r4.sh build     # Cloud Build, default (free-tier) machine, image web-r4
#   PROJECT=my-project ./deploy/deploy_r4.sh tag       # new revision, 0% traffic, tag "react", UI=react
#   PROJECT=my-project ./deploy/deploy_r4.sh url       # print the react tag URL
# The new revision inherits every env var of the current r3 revision (ACCESS_CODE, BRAIN_URL,
# ACCOUNTS=firestore, ...) and only adds UI=react, so no secret passes through this script.
# Note: --no-traffic pins the service's traffic to the revision that was latest before this deploy.
# After a later deploy_r3.sh run, send traffic to that new r3 revision by hand:
#   gcloud run services update-traffic ek-kadam-r3 --to-revisions <new-r3-revision>=100
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=${PROJECT:?set PROJECT to your Google Cloud project id}
WEB_REGION=${WEB_REGION:-asia-south1}
BUILD_REGION=${BUILD_REGION:-us-central1}
REPO="$BUILD_REGION-docker.pkg.dev/$PROJECT/ek-kadam"
SERVICE=ek-kadam-r3
TAG=${TAG:-react}   # Cloud Run tags need 3+ characters

build() {
  gcloud builds submit . --project "$PROJECT" --region "$BUILD_REGION" --tag "$REPO/web-r4"
}

tag() {
  gcloud run deploy "$SERVICE" --project "$PROJECT" --region "$WEB_REGION" \
    --image "$REPO/web-r4" --no-traffic --tag "$TAG" --update-env-vars UI=react
}

url() {
  gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$WEB_REGION" \
    --format "value(status.traffic[].url)" | tr ';' '\n' | grep -- "$TAG---" || true
}

"${1:?usage: deploy_r4.sh build|tag|url}"
