#!/usr/bin/env bash
# Chama uma ferramenta do MCP do plano e imprime o JSON da resposta.
#
#   routines/plano.sh --list
#   routines/plano.sh get_month '{"month":"2026-11"}'
#   routines/plano.sh submit_review @/tmp/review.json
#
# É curl de propósito: o proxy da nuvem anexa o token às requisições do curl, e
# assim ele nunca passa pelo agente. PLANO_AGENT_TOKEN é só a alternativa.
set -euo pipefail

API="${PLANO_API_URL:-https://plano-financeiro-khaki.vercel.app}"
TOOL="${1:?uso: plano.sh <ferramenta> [json | @arquivo]}"
ARGS="${2:-}"
[ -n "$ARGS" ] || ARGS='{}'
[ "${ARGS:0:1}" != "@" ] || ARGS="$(cat "${ARGS:1}")"

BODY="$(python3 - "$TOOL" "$ARGS" <<'PY'
import json, sys
tool, args = sys.argv[1:]
call = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
if tool != "--list":
    call.update(method="tools/call", params={"name": tool, "arguments": json.loads(args)})
print(json.dumps(call))
PY
)"

AUTH=()
[ -z "${PLANO_AGENT_TOKEN:-}" ] || AUTH=(-H "Authorization: Bearer $PLANO_AGENT_TOKEN")

RESPONSE="$(curl -sS --max-time 60 -w $'\n%{http_code}' "${AUTH[@]}" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  --data-binary @- "$API/api/mcp" <<<"$BODY")"

python3 -c '
import json, sys
body, _, status = sys.stdin.read().rstrip("\n").rpartition("\n")
if status != "200":
    sys.exit(f"HTTP {status}: {body[:500]}")
# A resposta vem como JSON puro ou como um evento SSE.
events = [line[5:] for line in body.splitlines() if line.startswith("data:") and line[5:].strip()]
message = json.loads(events[-1] if events else body)
if "error" in message:
    sys.exit("ERRO: " + message["error"]["message"])
result = message["result"]
if "tools" in result:
    for tool in result["tools"]:
        print(tool["name"], "-", tool["description"])
        print("   ", json.dumps(tool["inputSchema"].get("properties", {}), ensure_ascii=False))
    sys.exit()
text = result["content"][0]["text"]
if result.get("isError"):
    sys.exit("ERRO: " + text)
print(text)
' <<<"$RESPONSE"
