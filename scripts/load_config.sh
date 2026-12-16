#!/usr/bin/env bash
# 設定の読み込み: GitHub の Secret「CONFIG」(1行1つの 名前=値)と、個別の Secret の両方に対応。
# 個別の Secret があればそちらを優先。値はログに出ないよう伏せ字にして、後のステップへ渡す。
set -euo pipefail
KEYS="TOUKARE_EMAIL GMAIL_ADDRESS GMAIL_APP_PASSWORD ANTHROPIC_API_KEY CLOUDFLARE_API_TOKEN GOOGLE_CALENDAR_ICS LINE_CHANNEL_SECRET LINE_CHANNEL_TOKEN GH_TOKEN LICENSE_KEY"
declare -A CFG=()
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^[[:space:]]*# ]] && continue
  [[ "$line" == *=* ]] || continue
  k="$(echo "${line%%=*}" | tr -d '[:space:]' | tr '[:lower:]' '[:upper:]')"
  v="${line#*=}"
  v="$(echo "$v" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/')"
  CFG[$k]="$v"
done <<< "${CONFIG:-}"
for k in $KEYS; do
  s="S_$k"
  v="${!s:-}"
  [ -z "$v" ] && v="${CFG[$k]:-}"
  # アプリパスワードは「abcd efgh ...」のように空白入りで貼られがちなので詰める
  [ "$k" = GMAIL_APP_PASSWORD ] && v="$(echo "$v" | tr -d '[:space:]')"
  [ -z "$v" ] && continue
  echo "::add-mask::$v"
  echo "$k=$v" >> "$GITHUB_ENV"
done
missing=""
for k in TOUKARE_EMAIL GMAIL_APP_PASSWORD ANTHROPIC_API_KEY; do
  s="S_$k"; [ -n "${!s:-}${CFG[$k]:-}" ] || missing="$missing $k"
done
if [ -n "$missing" ]; then
  echo "::error::設定が足りません:${missing}（Settings → Secrets の CONFIG に書いてください）"
  exit 1
fi
