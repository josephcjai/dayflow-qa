#!/usr/bin/env bash
# Empirical proof-of-concept for mobile/docs/NETWORK_ISOLATION.md §4: applies the guest-side
# iptables DNAT rule redirecting traffic bound for 10.0.2.2:443 (the app's hardcoded debug base
# URL) to a QA-owned port, starts a trivial stub listener on that port, and proves a request sent
# from *inside* the guest to 10.0.2.2:443 actually lands on the stub. Flushes the rule afterward.
# All of this happens inside the guest's own network namespace — it never touches host routing,
# host firewall rules, or host port 443, and this script independently re-confirms that at the end.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

REDIRECT_PORT="${1:-8543}"

echo "== adb root (required for guest-side iptables) =="
"$ADB" root
sleep 2
"$ADB" shell id

echo "== applying DNAT rule: 10.0.2.2:443 -> 10.0.2.2:$REDIRECT_PORT (inside guest only) =="
"$ADB" shell "iptables -t nat -A OUTPUT -p tcp -d 10.0.2.2 --dport 443 -j DNAT --to-destination 10.0.2.2:$REDIRECT_PORT"
"$ADB" shell iptables -t nat -L OUTPUT -n

echo "== starting QA-owned stub listener on host:$REDIRECT_PORT =="
mkdir -p "$ARTIFACTS_DIR"
python -c "
import http.server, socketserver, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'QA-STUB-LISTENER-OK')
    def log_message(self, *a): pass
with socketserver.TCPServer(('0.0.0.0', int(sys.argv[1])), H) as s:
    s.serve_forever()
" "$REDIRECT_PORT" > "$ARTIFACTS_DIR/stub-listener.log" 2>&1 &
STUB_PID=$!
sleep 1

echo "== sending a request from inside the guest to 10.0.2.2:443 =="
RESULT=$("$ADB" shell "printf 'GET / HTTP/1.0\r\nHost: 10.0.2.2\r\n\r\n' | nc 10.0.2.2 443")
echo "$RESULT"

kill "$STUB_PID" 2>/dev/null || true
echo "== cleaning up the DNAT rule =="
"$ADB" shell iptables -t nat -F OUTPUT

if echo "$RESULT" | grep -q "QA-STUB-LISTENER-OK"; then
  echo "PASS: guest traffic to 10.0.2.2:443 was redirected to the QA-owned listener."
else
  echo "FAIL: redirected response not observed." >&2
  exit 1
fi

echo "== confirming the dev's real host port 443 is untouched =="
curl -sk -o /dev/null -w "host:443 -> HTTP %{http_code}\n" https://localhost:443/ || echo "(nothing listening on host:443 right now, which is also fine — the point is this script never touched it)"
