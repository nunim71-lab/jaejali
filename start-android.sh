#!/data/data/com.termux/files/usr/bin/bash
# 재잘이 켜기 (안드로이드 Termux)
cd "$(dirname "$0")"

if ! command -v node > /dev/null; then
  echo "Node.js가 없어요. 아래를 입력하고 Enter 를 누르세요:  pkg install -y nodejs"
  exit 1
fi

# 이미 켜져 있으면 화면만 열어줌 (Termux 창을 하나 더 열었을 때)
if curl -s -o /dev/null --max-time 2 http://127.0.0.1:3000/; then
  echo "재잘이가 이미 켜져 있어요. 화면을 열게요."
  termux-open-url http://127.0.0.1:3000
  exit 0
fi

# 인터넷이 되면 새 버전으로 바꿈 (안 되면 그냥 지금 버전으로 켬)
if [ -d .git ]; then
  echo "새 버전이 있는지 확인하는 중..."
  timeout 20 git pull --ff-only -q 2> /dev/null && echo "최신 버전이에요." || echo "확인 못 했어요. 지금 버전으로 켤게요."
fi

# 폰 화면이 꺼져도 재잘이가 꺼지지 않게 (알림창에 Termux 알림이 보여요)
command -v termux-wake-lock > /dev/null && termux-wake-lock

echo ""
echo "끄려면: 이 화면에서 [CTRL] 을 누르고 C. 알림창의 Termux 알림에서 [Exit] 를 눌러도 꺼져요."
echo ""
OPEN_BROWSER=1 node src/server.js
code=$?

command -v termux-wake-unlock > /dev/null && termux-wake-unlock
echo ""
echo "재잘이가 꺼졌어요. 다시 켜려면  jaejali  를 입력하고 Enter."
exit $code
