#!/bin/sh
# Prints the text of one version from the changelog, without its heading: the release notes.
# Usage: scripts/changelog-section.sh <version> [file]
# A version starts at a line `## <version>` (or `## [<version>]`) and ends at the next `## `.
awk -v version="$1" '
  /^## / {
    if (inside) exit
    found = $2
    sub(/^\[/, "", found)
    sub(/\].*/, "", found)
    inside = (found == version)
    next
  }
  inside && !started && $0 == "" { next }
  inside { started = 1; print }
' "${2:-CHANGELOG.md}"
