#!/usr/bin/env bash
# Throwaway (#608): the example board on gunnar's board, in English or German ($1), as for Play (e1298ef), with BSD date and stat.
# Clears his board first. Today is the emulator's.
set -euo pipefail

lang="$1"
here="$(dirname "$0")"
api=http://localhost:3000/api
token=$(curl -sS --fail http://localhost:8082/realms/taskfest/protocol/openid-connect/token \
  -d grant_type=password -d scope=openid -d client_id=taskfest-backend -d client_secret=taskfest-secret \
  -d username=gunnar -d password=gunnar | jq -r .id_token)
call() {
  curl -sS --fail-with-body -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@"
}

tasks=$(call "$api/tasks")
# Each task's files removed first: a deleted task keeps them a while for its undo, and they would
# count towards the account's five.
for id in $(jq -r '.[].id' <<<"$tasks"); do
  for file in $(jq -r --argjson id "$id" '.[] | select(.id == $id) | (.attachments // [])[].id' <<<"$tasks"); do
    call -X DELETE "$api/tasks/$id/attachments/$file" > /dev/null
  done
  call -X DELETE "$api/tasks/$id" > /dev/null
done

# description, days from today, importance, due time, zone; prints the new task's id.
task() {
  local body
  body=$(jq -n --arg description "$1" --arg dueDate "$(date -v+"$2"d +%F)" --arg importance "$3" \
    --arg dueTime "${4:-}" --arg timeZone "${5:-}" \
    '{$description, $dueDate, $importance, state: "TODO"}
      + (if $dueTime == "" then {} else {$dueTime} end)
      + (if $timeZone == "" then {} else {$timeZone} end)')
  call "$api/tasks" -d "$body" | jq -r .id
}

# task id, file, name, content type: announce, put, confirm.
upload() {
  local size announced url
  size=$(stat -f %z "$2")
  announced=$(call "$api/tasks/$1/attachments" \
    -d "$(jq -n --arg fileName "$3" --arg contentType "$4" --argjson sizeBytes "$size" '{$fileName, $contentType, $sizeBytes}')")
  url=$(jq -r .url <<<"$announced")
  headers=()
  while IFS= read -r header; do headers+=(-H "$header"); done < <(jq -r '.headers | to_entries[] | "\(.key): \(.value)"' <<<"$announced")
  curl -sS --fail -X PUT "${headers[@]}" --data-binary "@$2" "$url" > /dev/null
  call -X POST "$api/tasks/$1/attachments/$(jq -r .attachment.id <<<"$announced")/confirm" > /dev/null
}

link() {
  call "$api/tasks/$1/attachments/links" -d "$(jq -n --arg url "$2" --arg title "$3" '{$url, $title}')" > /dev/null
}

pdf=$(mktemp -t guest).pdf
printf '%s\n' '%PDF-1.4' '1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj' \
  '2 0 obj <</Type/Pages/Kids[3 0 R]/Count 1>> endobj' \
  '3 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>> endobj' \
  'trailer <</Root 1 0 R>>' '%%EOF' > "$pdf"

if [[ $lang == de ]]; then
  cake=$(task "Torte bestellen" 0 HIGH)
  upload "$cake" "$here/cake.png" "Tortenidee.png" image/png
  upload "$cake" "$pdf" "Gästeliste.pdf" application/pdf
  task "Fahrrad abholen" 0 MEDIUM 14:30 > /dev/null
  task "Blumen gießen" 0 LOW > /dev/null
  task "Reisepass verlängern" 1 HIGH > /dev/null
  task "Videoanruf mit Tokio" 1 MEDIUM 19:00 Asia/Tokyo > /dev/null
  train=$(task "Zug nach Wien buchen" 3 MEDIUM)
  link "$train" https://example.com/nachtzuege-nach-wien "Nachtzüge nach Wien"
else
  cake=$(task "Order the birthday cake" 0 HIGH)
  upload "$cake" "$here/cake.png" "Cake idea.png" image/png
  upload "$cake" "$pdf" "Guest list.pdf" application/pdf
  task "Pick up the bike" 0 MEDIUM 14:30 > /dev/null
  task "Water the plants" 0 LOW > /dev/null
  task "Renew the passport" 1 HIGH > /dev/null
  task "Video call with Tokyo" 1 MEDIUM 19:00 Asia/Tokyo > /dev/null
  train=$(task "Book the train to Vienna" 3 MEDIUM)
  link "$train" https://example.com/night-trains-to-vienna "Night trains to Vienna"
fi
rm -f "$pdf"
