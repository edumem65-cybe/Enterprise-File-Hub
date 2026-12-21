#!/usr/bin/env bash
set -euo pipefail
export POSTGRES_PASSWORD=ci-only-postgres-password
export KEYCLOAK_ADMIN_PASSWORD=ci-only-keycloak-password
COMPOSE_FILE=infra/compose/docker-compose.dev.yml
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo 'Office renderer failed; collecting container diagnostics before cleanup.'
    docker compose -f "$COMPOSE_FILE" ps -a || true
    docker compose -f "$COMPOSE_FILE" logs --no-color --tail=200 office-renderer || true
    docker inspect "$(docker compose -f "$COMPOSE_FILE" ps -q office-renderer 2>/dev/null)" --format '{{json .State}}' 2>/dev/null || true
  fi
  docker compose -f "$COMPOSE_FILE" down --remove-orphans >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

docker compose -f "$COMPOSE_FILE" up -d office-renderer
if ! curl --fail --silent --show-error --retry 60 --retry-connrefused --retry-all-errors --retry-delay 2 --retry-max-time 180 http://127.0.0.1:3001/health >/dev/null; then
  docker compose -f "$COMPOSE_FILE" ps
  docker compose -f "$COMPOSE_FILE" logs --no-color office-renderer
  exit 1
fi

python3 - <<'PY'
from zipfile import ZipFile, ZIP_DEFLATED
path = '/tmp/office-preview-smoke.docx'
with ZipFile(path, 'w', ZIP_DEFLATED) as doc:
    doc.writestr('[Content_Types].xml', '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>''')
    doc.writestr('_rels/.rels', '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>''')
    doc.writestr('word/document.xml', '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Office preview smoke test</w:t></w:r></w:p><w:sectPr/></w:body></w:document>''')
PY

curl --fail --silent --show-error \
  --form files=@/tmp/office-preview-smoke.docx \
  http://127.0.0.1:3001/forms/libreoffice/convert \
  --output /tmp/office-preview-smoke.pdf
head -c 5 /tmp/office-preview-smoke.pdf | grep --quiet '%PDF-'
echo 'Office renderer DOCX to PDF integration check passed.'
