#!/usr/bin/env bash
# Bundle the licensed-Bible provider module (loaded by steward.html). Re-run after editing src/bible-providers.src.js.
set -euo pipefail
cd "$(dirname "$0")/.."
npx esbuild src/bible-providers.src.js --bundle --format=iife --target=es2020 --legal-comments=none --outfile=vendor/bible-providers.js
echo "built vendor/bible-providers.js ($(du -h vendor/bible-providers.js | cut -f1))"
