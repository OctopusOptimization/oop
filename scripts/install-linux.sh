#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --help && $# -eq 1 ]]; then
  printf '用法：bash %s [--desktop]\n' "${0##*/}"
  printf '安装 OOP 并添加到应用菜单。--desktop 同时创建桌面快捷方式。\n'
  exit 0
fi
if (( $# > 1 )) || [[ $# -eq 1 && $1 != --desktop ]]; then
  printf '可用选项为 --desktop 和 --help。\n' >&2
  exit 2
fi
if (( EUID == 0 )) || [[ $(uname -m) != x86_64 ]]; then
  printf '请在 x64 Linux 上使用普通用户运行安装程序。\n' >&2
  exit 1
fi

install_dir="$HOME/.local/opt/OOP"
data_home=${XDG_DATA_HOME:-}
[[ "$data_home" == /* ]] || data_home="$HOME/.local/share"
applications_dir="$data_home/applications"
desktop_dir=
if [[ ${1:-} == --desktop ]]; then
  config_home=${XDG_CONFIG_HOME:-}
  [[ "$config_home" == /* ]] || config_home="$HOME/.config"
  if [[ -f "$config_home/user-dirs.dirs" ]]; then
    desktop_dir=$(sed -n 's/^XDG_DESKTOP_DIR="\(.*\)"$/\1/p' "$config_home/user-dirs.dirs" | sed 's/\\\([\\"$`]\)/\1/g')
  fi
  case "$desktop_dir" in
    '$HOME/'*) desktop_dir="$HOME/${desktop_dir#\$HOME/}" ;;
    '$HOME') desktop_dir="$HOME" ;;
    /*) ;;
    *) desktop_dir="$HOME/Desktop" ;;
  esac
  if [[ ! -d "$desktop_dir" || "$desktop_dir" == "$HOME" ]]; then
    printf '未找到桌面目录。安装后可从应用菜单打开 OOP。\n' >&2
    desktop_dir=
  fi
fi

case "$install_dir" in
  *$'\n'*|*$'\r'*|*$'\t'*|*=*)
    printf '安装路径含有应用菜单不支持的字符。\n' >&2
    exit 1
    ;;
esac

umask 077
mkdir -p -- "$install_dir" "$applications_dir"
exec 9> "$install_dir/.install.lock"
flock 9
work=$(mktemp -d "$install_dir/.install.XXXXXX")
entry=
trap 'rm -rf -- "$work"; if [[ -n "$entry" ]]; then rm -f -- "$entry"; fi' EXIT

payload_line=$(awk '/^__OOP_ARCHIVE__$/ { print NR + 1; exit }' "$0")
if [[ -z "$payload_line" ]]; then
  printf '安装包内缺少 OOP 程序文件。\n' >&2
  exit 1
fi
mkdir -- "$work/files"
tail -n "+$payload_line" "$0" | tar --no-same-owner --no-same-permissions --strip-components=1 -xzf - -C "$work/files"
if [[ ! -x "$work/files/OOP" || -e "$work/files/data" || -L "$work/files/data" ]]; then
  printf '安装包中的 OOP 程序文件有误。\n' >&2
  exit 1
fi
mv -- "$work/files/OOP" "$work/OOP"
base64 -d > "$work/files/oop.png" <<'ICON'
@OOP_ICON_BASE64@
ICON

entry=$(mktemp "$applications_dir/.oop.XXXXXX")
# Desktop entries unescape string values before interpreting Exec quoting.
exec_path=$(printf '%s' "$install_dir/OOP" | sed 's/["`$\\]/\\&/g; s/%/%%/g; s/\\/\\\\/g')
icon_path=$(printf '%s' "$install_dir/oop.png" | sed 's/\\/\\\\/g')
cat > "$entry" <<EOF
[Desktop Entry]
Type=Application
Name=OOP
Name[zh_CN]=OOP 科研工具集
Comment=Research tools for citations, LaTeX and tasks
Comment[zh_CN]=文献检索、LaTeX 编辑和待办管理
Exec="$exec_path"
Icon=$icon_path
Terminal=false
Categories=Office;
StartupWMClass=OOP
EOF

cp -a -- "$work/files/." "$install_dir/"
mv -fT -- "$work/OOP" "$install_dir/OOP"
launcher="$applications_dir/com.researchtools.tauriprototype.desktop"
mv -fT -- "$entry" "$launcher"
entry=

if [[ -n "$desktop_dir" ]]; then
  shortcut="$desktop_dir/OOP.desktop"
  install -m 700 -- "$launcher" "$shortcut"
  if command -v gio >/dev/null; then
    gio set -t string "$shortcut" metadata::trusted true 2>/dev/null || true
  fi
  printf '桌面快捷方式已创建：%s\n' "$shortcut"
fi
printf 'OOP 已安装到 %s。可从应用菜单搜索 OOP 并启动。\n' "$install_dir"
exit 0
