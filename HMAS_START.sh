#!/bin/bash

# ============================================================
# PROJECT  : HMAS
# FILE     : HMAS_START.sh
# VERSION  : 3.0
# PURPOSE  : HMAS Multi-Tab Startup Manager
# ============================================================

BASE_DIR="/home/ravish/Projects/HMAS"

TERMINAL_ARGS=()
FIRST_TAB=true

# ------------------------------------------------------------
# PREPARE SERVICE TAB
# ------------------------------------------------------------

add_service() {

    local NAME="$1"
    local DIR="$2"
    local FILE="$3"

    echo "Checking: $NAME"

    if [ ! -f "$DIR/$FILE" ]; then
        echo "ERROR: Entry file not found: $DIR/$FILE"
        return 1
    fi

    # Check existing Node.js process
    if pgrep -f "node[[:space:]]+$FILE([[:space:]]|$)" >/dev/null; then
        echo "$NAME is already running. Skipping."
        return 0
    fi

    # Select window or tab
    if [ "$FIRST_TAB" = true ]; then
        TERMINAL_ARGS+=(--window)
        FIRST_TAB=false
    else
        TERMINAL_ARGS+=(--tab)
    fi

    # Prepare command for this terminal
    local CMD="bash -c 'node $FILE; rc=\$?; echo; echo \"$NAME stopped (exit code: \$rc)\"; read -r -p \"Press Enter to close this tab...\"'"

    TERMINAL_ARGS+=(
        --title="$NAME"
        --working-directory="$DIR"
        --command="$CMD"
    )

    echo "Prepared: $NAME"
}

# ------------------------------------------------------------
# SYSTEM CHECKS
# ------------------------------------------------------------

echo
echo "======================================"
echo "        HMAS STARTUP MANAGER"
echo "======================================"

command -v gnome-terminal >/dev/null 2>&1 || {
    echo "ERROR: GNOME Terminal not found."
    exit 1
}

command -v node >/dev/null 2>&1 || {
    echo "ERROR: Node.js not found."
    exit 1
}

[ -d "$BASE_DIR" ] || {
    echo "ERROR: HMAS project directory not found."
    exit 1
}

# ------------------------------------------------------------
# PREPARE HMAS SERVICES
# ------------------------------------------------------------

add_service \
    "HMAS Gateway" \
    "$BASE_DIR/gateway" \
    "gateway.js" || exit 1

add_service \
    "School Server" \
    "$BASE_DIR/servers/School" \
    "school_server_3002.js" || exit 1

add_service \
    "DAV HZBG Server" \
    "$BASE_DIR/servers/school_dav_hzbg" \
    "dav_hzb_server_3004.js" || exit 1

# ------------------------------------------------------------
# LAUNCH ALL TABS IN ONE WINDOW
# ------------------------------------------------------------

if [ "${#TERMINAL_ARGS[@]}" -gt 0 ]; then

    echo
    echo "Opening HMAS terminal window..."

    gnome-terminal "${TERMINAL_ARGS[@]}"

    if [ $? -ne 0 ]; then
        echo "ERROR: Unable to launch HMAS terminals."
        exit 1
    fi

else
    echo
    echo "All HMAS services are already running."
fi

# ------------------------------------------------------------
# CLOUDFLARE STATUS
# ------------------------------------------------------------

echo

if systemctl is-active --quiet cloudflared; then
    echo "Cloudflare Tunnel: ACTIVE"
else
    echo "Cloudflare Tunnel: NOT ACTIVE"
    echo "No duplicate tunnel process started."
fi

echo
echo "======================================"
echo "HMAS STARTUP REQUEST COMPLETED"
echo "======================================"

