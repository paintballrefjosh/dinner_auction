#!/bin/sh
# Saves the database to /backups as giving-<date>_<time>.sql.gz.
# - every BACKUP_MINUTES (default 5), but only when something changed since the last copy
# - right away when the app asks (Admin's "Back up now" writes a token to .now; the token goes to .done when finished)
# - restores a copy when Admin asks (.restore holds "token filename"; .restored gets "token ok" or "token failed").
#   The current data is saved first, and the restore is one transaction: if it fails, nothing changes.
# The files restore with psql (see README). Runs in the `backup` service in docker-compose.yml.
set -u
DIR=/backups
EVERY=$(( ${BACKUP_MINUTES:-5} * 60 ))
KEEP=${BACKUP_KEEP:-200}
last=0

dump() {
  tmp="$DIR/.partial.sql"
  if ! pg_dump --clean --if-exists --no-owner -f "$tmp"; then
    echo "$(date '+%F %T') backup FAILED"; rm -f "$tmp"; return 1
  fi
  # pg_dump puts a random key on its \restrict / \unrestrict lines, so leave those out of the comparison
  sum=$(grep -v '^\\\(un\)\{0,1\}restrict ' "$tmp" | md5sum | cut -d' ' -f1)
  if [ -f "$DIR/.last-md5" ] && [ "$sum" = "$(cat "$DIR/.last-md5")" ]; then
    rm -f "$tmp"; return 0   # nothing changed since the last copy
  fi
  name="giving-$(date +%Y-%m-%d_%H-%M-%S).sql.gz"
  gzip -c "$tmp" > "$DIR/.partial.gz" && mv "$DIR/.partial.gz" "$DIR/$name"
  rm -f "$tmp"
  echo "$sum" > "$DIR/.last-md5"
  echo "$(date '+%F %T') saved $name"
  # keep the newest KEEP copies
  ls -1t "$DIR"/giving-*.sql.gz 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
}

restore() {
  src="$DIR/.restore.sql.gz"
  cp "$DIR/$1" "$src" || return 1   # a copy, in case the clean-up of old backups removes the original
  dump || return 1                  # save what is there now
  gunzip -c "$src" > "$DIR/.restore.sql" && grep -q '^CREATE TABLE public.donations ' "$DIR/.restore.sql" && psql -q -v ON_ERROR_STOP=1 --single-transaction -f "$DIR/.restore.sql" > /dev/null
  ok=$?
  rm -f "$src" "$DIR/.restore.sql"
  [ $ok -eq 0 ] && echo "$(date '+%F %T') restored $1" || echo "$(date '+%F %T') restore of $1 FAILED"
  return $ok
}

echo "backups every ${BACKUP_MINUTES:-5} min (when changed), keeping $KEEP"
while true; do
  touch "$DIR/.alive"
  now=$(date +%s)
  if [ -f "$DIR/.restore" ]; then
    read -r token file < "$DIR/.restore"; rm -f "$DIR/.restore"
    if restore "$file"; then echo "$token ok" > "$DIR/.restored"; else echo "$token failed" > "$DIR/.restored"; fi
  elif [ -f "$DIR/.now" ]; then
    token=$(cat "$DIR/.now"); rm -f "$DIR/.now"
    dump; last=$now
    echo "$token" > "$DIR/.done"
  elif [ $((now - last)) -ge "$EVERY" ]; then
    dump; last=$now
  fi
  sleep 2
done
