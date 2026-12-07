#!/bin/bash

if [ "$#" -ne 2 ]; then
    echo "usage: $0 <codex-pid> <thread-id-file>" >&2
    exit 2
fi
codex_pid=$1
thread_file=$2
interval=${TEAMS_CODEX_RECORD_INTERVAL:-2}

latest_user_thread() {
    local descriptor target name modified newest=-1 thread=
    for descriptor in "/proc/$codex_pid/fd/"*; do
        target=$(readlink "$descriptor") || continue
        case "$target" in
            */rollout-*.jsonl) ;;
            *) continue ;;
        esac
        head -n 1 "$target" 2>/dev/null | grep -qF '"thread_source":"user"' || continue
        modified=$(stat -c %Y "$target" 2>/dev/null) || continue
        [ "$modified" -ge "$newest" ] || continue
        newest=$modified
        name=${target##*/}
        name=${name%.jsonl}
        thread=${name: -36}
    done
    printf '%s' "$thread"
}

while [ -d "/proc/$codex_pid" ]; do
    thread=$(latest_user_thread)
    if [[ $thread =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] && [ "$thread" != "$(cat "$thread_file" 2>/dev/null)" ]; then
        mkdir -p "$(dirname "$thread_file")"
        printf '%s\n' "$thread" > "$thread_file.part" && mv -f "$thread_file.part" "$thread_file"
    fi
    sleep "$interval"
done
