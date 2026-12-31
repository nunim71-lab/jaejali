#!/data/data/com.termux/files/usr/bin/bash
# 재잘이 안드로이드 설치 (Termux 앱에서 실행)
#   curl -fsSL https://raw.githubusercontent.com/nunim71-lab/jaejali/HEAD/install-android.sh | bash
set -e
# curl ... | bash 로 실행해도 안전하게: 전부 읽은 다음에 시작함
main() {
REPO="${JAEJALI_REPO:-https://github.com/nunim71-lab/jaejali.git}"
DIR="$HOME/jaejali"

echo "🐦‍⬛ 재잘이를 설치할게요. 몇 분 걸려요. 중간에 [Y/n] 이 나오면 Enter 를 누르세요."
if [ -z "$PREFIX" ] || [ "${PREFIX#*com.termux}" = "$PREFIX" ]; then
  echo "이 설치는 안드로이드의 Termux 앱에서만 할 수 있어요."
  return 1
fi

# 1) 필요한 프로그램 (Node.js, git)
# (설정 파일을 바꿀지 묻는 질문에는 저절로 "그대로 두기")
export DEBIAN_FRONTEND=noninteractive
APT_OPTS='-o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold'
pkg update -y $APT_OPTS < /dev/null
pkg upgrade -y $APT_OPTS < /dev/null
pkg install -y $APT_OPTS nodejs git < /dev/null

# 2) 재잘이 받기 (이미 있으면 최신으로)
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull --ff-only < /dev/null
else
  git clone --depth 1 "$REPO" "$DIR" < /dev/null
fi
chmod +x "$DIR/start-android.sh"

# 3) 'jaejali' 라고 치면 켜지게
cat > "$PREFIX/bin/jaejali" <<EOS
#!$PREFIX/bin/bash
exec bash "$DIR/start-android.sh" "\$@"
EOS
chmod +x "$PREFIX/bin/jaejali"

# 4) Termux 앱을 열면 재잘이가 저절로 켜지게 (한 번만 적음)
MARK="# 재잘이 자동 시작"
touch "$HOME/.bashrc"
if ! grep -q "$MARK" "$HOME/.bashrc"; then
  printf '\n%s (지우면 자동으로 안 켜져요)\n[ -z "$JAEJALI_NO_AUTO" ] && jaejali\n' "$MARK" >> "$HOME/.bashrc"
fi

echo ""
echo "✅ 설치 끝! 이제 재잘이를 켤게요."
echo "   다음부터는 Termux 앱만 열면 재잘이가 켜져요."
if [ -t 1 ] && [ -e /dev/tty ]; then
  exec bash "$DIR/start-android.sh" < /dev/tty
fi
exec bash "$DIR/start-android.sh"
}
main "$@"
