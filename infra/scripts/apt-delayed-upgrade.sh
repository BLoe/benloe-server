#!/bin/bash
# apt-delayed-upgrade: install pending apt upgrades, but only package versions
# that have been published for at least MIN_AGE_DAYS (default 7).
#
# How it works:
#   1. apt-get update, then list everything a dist-upgrade would download
#      (--print-uris) without installing anything.
#   2. For each .deb, HEAD-request its pool URL and read Last-Modified —
#      that is the archive publish time. Works for archive.ubuntu.com,
#      security.ubuntu.com, Caddy (cloudsmith), and Chrome (dl.google.com).
#   3. Versions younger than the cutoff (or whose age can't be determined)
#      get pinned to priority -1 in a throwaway preferences dir, then a
#      normal dist-upgrade runs. apt keeps the installed version of anything
#      pinned away and resolves dependencies consistently; deferred packages
#      simply age in and install on a later run.
#
#   4. Third-party repos (Chrome, Caddy) keep only their newest .deb, and
#      Chrome ships a new one more often than every MIN_AGE_DAYS — so a
#      version there never reaches the cutoff while it is still downloadable
#      (Chrome sat on 146 from March to December 2026, deferred 164 runs in a
#      row). For those repos a deferred .deb is fetched into HOLD_DIR the
#      first day it is seen (apt-get download checks it against the signed
#      index), and its age is counted from that day. Once a held .deb is old
#      enough it is installed from HOLD_DIR, even if the repo has moved on.
#      Ubuntu's own archive keeps superseded versions consistent with each
#      other and ages in normally, so nothing from it is held.
#
#      Consequence, and it is the intended one: a version installed this way
#      is 7 days old but has usually been replaced upstream already. "At
#      least 7 days old" is the rule; "not yet replaced" was never achievable
#      for a repo that replaces its only .deb more often than that.
#
# DRY_RUN=1 installs, upgrades and removes nothing. It still refreshes the apt
# indexes, empties the download cache, and fetches and prunes held .debs.
#
# Runs daily via apt-delayed-upgrade.timer (see infra/systemd/).
# Note: this replaces unattended-upgrades' install step, so security updates
# are ALSO delayed 7 days — deliberate supply-chain caution over patch speed.

set -uo pipefail

MIN_AGE_DAYS=${MIN_AGE_DAYS:-7}
CUTOFF=$(( $(date +%s) - MIN_AGE_DAYS * 86400 ))

HOLD_DIR=${HOLD_DIR:-/var/cache/apt-delayed-upgrade}
mkdir -p "$HOLD_DIR" && chmod 700 "$HOLD_DIR"

PINDIR=$(mktemp -d)
trap 'rm -rf "$PINDIR"' EXIT
# Preserve any real pins so overriding PreferencesParts doesn't drop them.
cp /etc/apt/preferences.d/* "$PINDIR"/ 2>/dev/null || true

echo "=== apt-delayed-upgrade run: $(date -u '+%F %T') UTC (min age: ${MIN_AGE_DAYS}d) ==="

apt-get update -qq
# --print-uris omits .debs already in the download cache, which would let
# pre-fetched packages bypass the age check — start from an empty cache.
apt-get clean

allowed=0 deferred=0
while read -r uri file _; do
    uri=${uri//\'/}
    [[ "$file" == *.deb ]] || continue
    name=${file%%_*}
    ver=${file#*_}; ver=${ver%_*}; ver=${ver//%3a/:}

    lm=$(curl -fsI --max-time 30 "$uri" | tr -d '\r' \
         | awk -F': ' 'tolower($1)=="last-modified"{print $2}')
    ts=$(date -d "$lm" +%s 2>/dev/null || echo "")

    # Third-party repo: hold the .deb from the first day it is seen.
    host=${uri#*://}; host=${host%%/*}
    if [[ "$host" != *.ubuntu.com && "$name" =~ ^[a-z0-9][a-z0-9.+-]*$ ]]; then
        stamp="$HOLD_DIR/${name}_${ver//:/%3a}.first-seen"
        if [[ ! -f "$stamp" ]]; then
            if (cd "$HOLD_DIR" && apt-get download -qq "$name=$ver"); then
                date +%s > "$stamp"
                echo "  hold   $name $ver (first seen today)"
            else
                echo "  WARN   could not fetch $name $ver into $HOLD_DIR"
            fi
        fi
    fi

    if [[ -n "$ts" && "$ts" -le "$CUTOFF" ]]; then
        echo "  ok     $name $ver (published $lm)"
        allowed=$((allowed + 1))
    else
        echo "  defer  $name $ver (published ${lm:-unknown})"
        printf 'Package: %s\nPin: version %s\nPin-Priority: -1\n\n' \
            "$name" "$ver" >> "$PINDIR/delayed"
        deferred=$((deferred + 1))
    fi
done < <(apt-get dist-upgrade --print-uris -qq)

echo "--- $allowed eligible, $deferred deferred ---"

if (( allowed > 0 )) && [[ "${DRY_RUN:-0}" == 1 ]]; then
    echo "DRY_RUN: not upgrading"
elif (( allowed > 0 )); then
    DEBIAN_FRONTEND=noninteractive apt-get \
        -o Dir::Etc::PreferencesParts="$PINDIR" \
        -o Dpkg::Options::=--force-confdef \
        -o Dpkg::Options::=--force-confold \
        -y dist-upgrade
    apt-get -qq -y --purge autoremove
fi

# Held third-party .debs: install the newest one per package that has been
# held for MIN_AGE_DAYS and is newer than what is installed; drop what is no
# longer newer than the installed version.
shopt -s nullglob
declare -A best_ver best_file
for stamp in "$HOLD_DIR"/*.first-seen; do
    base=$(basename "$stamp" .first-seen)
    name=${base%%_*}; ver=${base#*_}; ver=${ver//%3a/:}
    seen=$(cat "$stamp" 2>/dev/null || echo "")
    debs=("$HOLD_DIR/${name}_${base#*_}"_*.deb)
    # Only a fully installed package counts. dpkg-query also reports a version
    # for one that was removed with its config left behind ("rc"), and a held
    # .deb must not put back something that was deliberately removed.
    inst=$(dpkg-query -W -f='${db:Status-Abbrev} ${Version}' "$name" 2>/dev/null \
           | awk '$1=="ii"{print $2}')
    if [[ -z "$inst" || ${#debs[@]} -ne 1 || ! "$seen" =~ ^[0-9]+$ ]] \
       || dpkg --compare-versions "$ver" le "$inst"; then
        rm -f "$stamp" "${debs[@]}"
        continue
    fi
    (( seen <= CUTOFF )) || continue
    if [[ -z "${best_ver[$name]:-}" ]] || dpkg --compare-versions "$ver" gt "${best_ver[$name]}"; then
        best_ver[$name]=$ver; best_file[$name]=${debs[0]}
    fi
done
for name in "${!best_file[@]}"; do
    echo "  held   $name ${best_ver[$name]} (held ${MIN_AGE_DAYS}d or more) — installing from $HOLD_DIR"
    if [[ "${DRY_RUN:-0}" == 1 ]]; then continue; fi
    DEBIAN_FRONTEND=noninteractive apt-get \
        -o Dir::Etc::PreferencesParts="$PINDIR" \
        -o Dpkg::Options::=--force-confdef \
        -o Dpkg::Options::=--force-confold \
        -y install "${best_file[$name]}" \
        || echo "  WARN   install of held $name ${best_ver[$name]} failed"
done

if [[ -f /var/run/reboot-required ]]; then
    echo "NOTE: reboot required ($(cat /var/run/reboot-required.pkgs 2>/dev/null | sort -u | tr '\n' ' '))"
fi
echo "=== done ==="
