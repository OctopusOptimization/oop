#!/bin/sh
set -eu

if [ "$(id -u)" -eq 0 ]; then
  printf 'Run OOP as your desktop user.\n' >&2
  exit 1
fi

payload=/usr/lib/oop/OOP
app_dir="$HOME/.local/opt/OOP-deb"
umask 077
mkdir -p -- "$app_dir"

(
  flock 9
  if [ ! -x "$app_dir/OOP" ] || ! cmp -s -- "$payload" "$app_dir/OOP"; then
    staged=$(mktemp "$app_dir/.OOP.XXXXXX")
    trap 'rm -f -- "$staged"' EXIT
    install -m 700 -- "$payload" "$staged"
    mv -fT -- "$staged" "$app_dir/OOP"
  fi
) 9> "$app_dir/.install.lock"

exec "$app_dir/OOP" "$@"
