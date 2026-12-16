#!/bin/sh
# fetch-maven.sh <path under maven2/> <output file>
# Maven Central answers 429 to GitHub's shared runners from time to time, and
# curl's retries come too fast to wait it out. Fall back to Google's mirror of
# Maven Central, which serves the same files.
set -e
path="$1"; out="$2"
for base in https://repo1.maven.org/maven2 https://maven-central.storage-download.googleapis.com/maven2; do
    if curl -fsSL --retry 3 --retry-all-errors --retry-delay 5 -o "$out" "$base/$path"; then
        exit 0
    fi
    echo "fetch-maven: $base failed for $path, trying the next mirror" >&2
done
exit 1
