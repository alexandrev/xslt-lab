#!/bin/sh
# Rebuilds the .p7m fixtures: the sample invoice signed as CAdES with a
# throwaway self-signed certificate (key and certificate are not kept).
#   sample.xml.p7m         DER, definite lengths, eContent as one OCTET STRING
#   sample-stream.xml.p7m  BER from -stream: indefinite lengths and eContent
#                          as a constructed OCTET STRING in chunks
#   sample.xml.p7m.b64     the DER file as base64 text, as some mailers save it
#   sample.xml.p7m.pem     the same with PEM armour
#   detached.p7m           a signature without the document (no -nodetach)
#   sample.xml             the signed document, for the e2e upload test
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
node --no-warnings --input-type=module -e "import { SAMPLE_XML } from '../sample.js'; process.stdout.write(SAMPLE_XML)" > "$tmp/sample.xml"
openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=Firma di prova XSLT Playground" \
  -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null
openssl cms -sign -nodetach -binary -in "$tmp/sample.xml" -signer "$tmp/cert.pem" -inkey "$tmp/key.pem" -outform DER -out sample.xml.p7m
openssl cms -sign -nodetach -binary -stream -in "$tmp/sample.xml" -signer "$tmp/cert.pem" -inkey "$tmp/key.pem" -outform DER -out sample-stream.xml.p7m
openssl base64 -in sample.xml.p7m -out sample.xml.p7m.b64
openssl cms -sign -nodetach -binary -in "$tmp/sample.xml" -signer "$tmp/cert.pem" -inkey "$tmp/key.pem" -outform PEM -out sample.xml.p7m.pem
openssl cms -sign -binary -in "$tmp/sample.xml" -signer "$tmp/cert.pem" -inkey "$tmp/key.pem" -outform DER -out detached.p7m
cp "$tmp/sample.xml" sample.xml
