# Общо за prepare-*.sh (source, не се пуска самостоятелно): сваляне от GitHub Release на проекта
# с резервен първоизточник и проверка на SHA-256. Работи в текущата папка; $TMP се чисти накрая.
GH=${ASSETS_URL:-https://github.com/dizag/ChromeAddonTalkBG/releases/download/assets-v1}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
sha() { if command -v sha256sum >/dev/null; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi; }
check() { # check <file> <sha256>
  local got; got=$(sha <"$1")
  [ "$got" = "$2" ] || { echo "SHA256 MISMATCH $1: $got != $2"; rm -f "$1"; exit 1; }
}
dl() { curl -fsSL --proto '=https' --tlsv1.2 --retry 2 -o "$1" "$2"; }
# get <out> <sha256> <asset> [url]: от GitHub Release, иначе от първоизточника (ако има); винаги с проверка
get() {
  local out="$1" want="$2"
  if dl "$out" "$GH/$3" && [ "$(sha <"$out")" = "$want" ]; then return 0; fi
  [ -n "${4:-}" ] || { echo "  GitHub ($3) не стана, а друг източник няма"; exit 1; }
  echo "  GitHub ($3) не стана, тегля от $4"
  dl "$out" "$4"
  check "$out" "$want"
}
fetch() { # fetch <dest> <asset> <url или ""> <sha256>  (HTTPS only, hash-pinned)
  local dest="$1" asset="$2" url="$3" want="$4"
  # вече е тук и е верният файл (а не LFS-пойнтър или стара версия)
  [ -f "$dest" ] && [ "$(sha <"$dest")" = "$want" ] && return 0
  mkdir -p "$(dirname "$dest")"
  echo "downloading $dest"
  get "$TMP/dl" "$want" "$asset" "$url"
  mv "$TMP/dl" "$dest"
}
