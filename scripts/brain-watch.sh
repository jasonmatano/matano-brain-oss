#!/bin/sh
# Runs the watcher and keeps it current. Pulls the latest code, starts
# scripts/brain-watch.mjs with the same arguments, and starts it again whenever
# it exits: it exits by itself after pulling new code (see auto update there).
# The board and the token file are named in watch.json.
#
#   sh scripts/brain-watch.sh watch.json
#
# Stop it with Ctrl+C, or by stopping its service (scripts/brain-watch.service): both stop the watcher and this loop.
# The clone this script lives in; watch.json stays relative to where you run it from.
DIR=$(cd "$(dirname "$0")/.." && pwd) || exit 1
pid=
trap '[ -n "$pid" ] && kill "$pid" 2>/dev/null; exit 0' INT TERM HUP
while true; do
  # It pulls the branch the folder is on, so a folder left on an old branch runs old code. Say so every start.
  branch=$(git -C "$DIR" rev-parse --abbrev-ref HEAD 2>/dev/null)
  [ -n "$branch" ] && [ "$branch" != "main" ] && echo "brain-watch: this folder is on $branch, not main, so it runs that branch's code. Switch it: git -C $DIR switch main"
  git -C "$DIR" pull --ff-only --quiet || echo "brain-watch: git pull failed, running the code already here"
  node "$DIR/scripts/brain-watch.mjs" "$@" &
  pid=$!
  wait "$pid"
  code=$?
  pid=
  [ "$code" = 2 ] && exit 2
  echo "brain-watch: watcher exited with $code, starting again in 5 seconds"
  sleep 5
done
