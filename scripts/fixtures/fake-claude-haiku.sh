#!/bin/sh
# Stand-in for `claude -p` in the gate (CR_HAIKU_BIN), so "Create ticket"
# and "Suggest a name" run their real paths without calling Claude. Echoes the
# session title it was sent, to show the prompt carried it. A ticket draft
# (asked with --json-schema) offers one label the board doesn't have, which
# the app must drop.
prompt=""
schema=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-p" ]; then prompt="$2"; fi
  if [ "$1" = "--json-schema" ]; then schema="$2"; fi
  shift
done
if [ -z "$schema" ]; then
  # The chief's free question: counts the sessions it was shown, and when the
  # question says "tell", suggests telling the Waiting session something.
  case "$prompt" in
    # Chief proposals: one draft per "ID:" line, worded so a check can tell the
    # model's text from the template. Reply drafts keep a template answer that is
    # one of the offered choices, as the real prompt asks.
    *'Draft proposals:'*)
      sleep 1
      printf '%s\n' "$prompt" | awk '
        /^ID: / { id=$2 }
        /^Action: / { act=$2; choices=0 }
        /^Choices: / { choices=1 }
        /^Template: / { tpl=substr($0, 11); n++; ids[n]=id; acts[n]=act; tpls[n]=tpl; keep[n]=choices }
        END {
          out="["
          for (i=1;i<=n;i++) {
            text=(acts[i]=="ship" || keep[i]) ? tpls[i] : "Fixture draft: " tpls[i]
            gsub(/"/, "\\\\\"", text)
            out=out (i>1?",":"") "{\\\"id\\\":\\\"" ids[i] "\\\",\\\"payload\\\":\\\"" text "\\\",\\\"reason\\\":\\\"From your notes and the fixture\\\"}"
          }
          out=out "]"
          printf "{\"type\":\"result\",\"is_error\":false,\"result\":\"%s\"}\n", out
        }'
      exit 0
      ;;
    *'Chief question:'*)
      count=$(printf '%s\n' "$prompt" | grep -c '^- ')
      question=$(printf '%s\n' "$prompt" | sed -n 's/^Chief question: //p' | head -n 1)
      sleep 1
      extra=""
      case "$question" in *tell*) extra='\nSEND: Waiting session | Use the second table' ;; esac
      printf '{"type":"result","is_error":false,"result":"Fixture chief: **%s sessions**. You asked: %s\\n- Waiting session needs an answer\\n- Run `npm test` next%s"}\n' "$count" "$question" "$extra"
      exit 0
      ;;
  esac
  current=$(printf '%s\n' "$prompt" | sed -n 's/^Current title: //p' | head -n 1)
  sleep 1
  printf '{"type":"result","is_error":false,"result":"\\"Suggested: %s\\""}\n' "$current"
  exit 0
fi
# "Suggest rules" (schema has a "rules" list): canned suggestions. The last
# repeats a rule the fixture's CLAUDE.md already has, which the app must drop.
case "$schema" in
  *'"rules"'*)
    sleep 1
    printf '%s\n' '{"type":"result","is_error":false,"structured_output":{"rules":[{"text":"Always run the gate before calling a task done","reason":"You asked for it in three sessions.","sessions":3},{"text":"Never use em dashes in UI copy","reason":"Corrected twice in review.","sessions":2},{"text":"Keep tests in the pages run, not a private harness","reason":"Came up when checks were added.","sessions":2},{"text":"Fixture rule that already exists","reason":"Already written down.","sessions":2}]}}'
    exit 0
    ;;
  # "Describe a theme" (schema has a "scene"): a dark theme with a moving
  # scene, plus one layer of a kind that doesn't exist, which the app drops.
  *'"scene"'*)
    sleep 1
    printf '%s\n' '{"type":"result","is_error":false,"structured_output":{"name":"Fixture Aurora","isDark":true,"bg":"#101828","surface":"#1a2438","text":"#e6ecf5","accent":"#5ee0b0","scene":{"layers":[{"kind":"blobs","colours":["#2b7a78","#5ee0b0","#3a4fa0"],"seconds":30,"amount":3,"opacity":0.8},{"kind":"stars","colours":["#ffffff"],"seconds":5,"amount":4,"opacity":0.6},{"kind":"fireworks","colours":["#ff0000"],"seconds":5,"opacity":1}]}}}'
    exit 0
    ;;
  # A background alone (schema is just "layers"): snow, plus a made-up kind
  # the app drops.
  *'"layers"'*)
    sleep 1
    printf '%s\n' '{"type":"result","is_error":false,"structured_output":{"layers":[{"kind":"snow","colours":["#e6ecf5"],"seconds":20,"amount":5,"opacity":0.7},{"kind":"lasers","colours":["#ff0000"],"seconds":2,"opacity":1}],"note":"No dragons yet, so I used snow."}}'
    exit 0
    ;;
esac
# Slow enough that the form's waiting state can be checked.
sleep 2
title=$(printf '%s\n' "$prompt" | sed -n 's/^Session title: //p' | head -n 1)
printf '{"type":"result","is_error":false,"structured_output":{"summary":"Drafted: %s","description":"h4. Context\\n* Drafted by the fixture","priority":"High","epicKey":"TEAM-60","labels":["data-ask","not-on-the-board"],"estimate":"2d"}}\n' "$title"
