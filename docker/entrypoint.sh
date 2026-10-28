#!/bin/sh
# Entrypoint of every Bulbula container: fills in the environment (see env.sh),
# then runs the container's command in its place.
set -eu
. "$(dirname "$0")/env.sh"
exec "$@"
