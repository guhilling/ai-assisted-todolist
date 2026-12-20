#!/usr/bin/env bash
# Throwaway (#608): a reminder on the lock screen, at the clock's own time. $1 udid, $2 out file, $3 description.
set -uo pipefail
dev="$1"; out="$2"; what="$3"
xcrun simctl status_bar "$dev" clear
# Due two minutes after the next full minute, so the app has time to schedule it.
due_epoch=$(( ( $(date +%s) / 60 + 3 ) * 60 ))
t=$(date -r $due_epoch +%H:%M)
tok=$(curl -sS --fail http://localhost:8082/realms/taskfest/protocol/openid-connect/token -d grant_type=password -d scope=openid -d client_id=taskfest-backend -d client_secret=taskfest-secret -d username=gunnar -d password=gunnar | jq -r .id_token)
id=$(curl -s -H "Authorization: Bearer $tok" -H 'Content-Type: application/json' localhost:3000/api/tasks -d "$(jq -n --arg d "$(date +%F)" --arg t "$t" --arg w "$what" '{description:$w, dueDate:$d, dueTime:$t, importance:"MEDIUM", state:"TODO"}')" | jq -r .id)
xcrun simctl terminate "$dev" de.hilling.taskfest.dev 2>/dev/null
xcrun simctl launch "$dev" de.hilling.taskfest.dev > /dev/null
sleep 15
printf 'appId: de.hilling.taskfest.dev\n---\n- pressKey: Lock\n' > /tmp/lock-$$.yaml
MAESTRO_CLI_NO_ANALYTICS=1 ~/.maestro/bin/maestro --device "$dev" test /tmp/lock-$$.yaml > /dev/null 2>&1
while (( $(date +%s) < due_epoch + 8 )); do sleep 2; done
[[ ${4:-} == wake ]] && { printf 'appId: de.hilling.taskfest.dev\n---\n- pressKey: Home\n' > /tmp/home-$$.yaml; MAESTRO_CLI_NO_ANALYTICS=1 ~/.maestro/bin/maestro --device "$dev" test /tmp/home-$$.yaml > /dev/null 2>&1; sleep 2; }
xcrun simctl io "$dev" screenshot "$out" > /dev/null 2>&1
echo "took $out, due $t"
curl -s -X DELETE -H "Authorization: Bearer $tok" "localhost:3000/api/tasks/$id" > /dev/null
