#!/bin/bash
set -euo pipefail
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy NO_PROXY no_proxy
repo=$1
label=$2
name=$3
cd /opt/gha-task
export HOME=/opt/gha-task/home
export ACTIONS_RUNNER_HOOK_JOB_STARTED=/opt/gha-task/pre-job.sh
mkdir -p home runner
tar -xzf /opt/gha-task/runner.tar.gz -C runner
cd runner
IFS= read -r ACTIONS_RUNNER_INPUT_TOKEN
export ACTIONS_RUNNER_INPUT_TOKEN
./config.sh --unattended --ephemeral --disableupdate --no-default-labels \
  --url "https://github.com/$repo" --name "$name" --labels "$label" --work _work
unset ACTIONS_RUNNER_INPUT_TOKEN
exec ./run.sh
