#!/usr/bin/env bash
# Puts the board of the design #731 matches the app against on gunnar's board: the nine tasks of
# its phone list view, due as many days from today as there. Clears his board first. Today is the
# emulator's, whose clock is the runner's and whose zone is UTC (seed-stack.sh).
set -euo pipefail

api=http://localhost:3000/api
token=$(curl -sS --fail http://localhost:8082/realms/taskfest/protocol/openid-connect/token \
  -d grant_type=password -d scope=openid -d client_id=taskfest-backend -d client_secret=taskfest-secret \
  -d username=gunnar -d password=gunnar | jq -r .id_token)
call() {
  curl -sS --fail -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@"
}

# Read first, so that a board that cannot be read stops the seeding rather than seeding on top.
tasks=$(call "$api/tasks")
for id in $(jq -r '.[].id' <<<"$tasks"); do
  call -X DELETE "$api/tasks/$id" > /dev/null
done

today=$(date -u +%F)
# One task: description, days from today, importance, state, and a due time if it has one. A task
# cannot be added due in the past (#425), only changed to it; so such a task, and a done one, is
# added due today and then changed, as a user would.
task() {
  local due body id
  due=$(date -u -d "$2 days" +%F)
  body=$(jq -n --arg description "$1" --arg dueDate "$due" --arg importance "$3" --arg state "$4" \
    --arg dueTime "${5:-}" \
    '{$description, $dueDate, $importance, $state}
      + (if $dueTime == "" then {} else {$dueTime} end)')
  if [[ $due < $today || $4 != TODO ]]; then
    id=$(call "$api/tasks" \
      -d "$(jq --arg today "$today" '.dueDate = $today | .state = "TODO"' <<<"$body")" | jq -r .id)
    call -X PUT "$api/tasks/$id" -d "$body" > /dev/null
  else
    call "$api/tasks" -d "$body" > /dev/null
  fi
}

task "Reply to the landlord about the heating" -3 MEDIUM TODO
task "Pay the electricity bill" 0 HIGH TODO
task "Call the bank about the card" 0 MEDIUM TODO 14:30
task "Water the plants" 0 LOW TODO
task "Review the print pipeline pull request" 1 MEDIUM TODO
task "Book the winter tyre change" 1 LOW TODO
task "Order toner for the office printer" 0 MEDIUM DONE
task "Back up the laptop" -1 LOW DONE
# The one board.yaml deletes, so that the board shows the undo offer, as the design does.
task "Buy the concert tickets" 1 LOW TODO
