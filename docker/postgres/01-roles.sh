#!/bin/sh
# Runs once, when the PostgreSQL volume is first initialised.
# Creates a schema-owner role (used only for migrations) and a least-privilege
# application role (DML only; grants are applied by the migration runner).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$PP_OWNER_PASSWORD" -v app_pw="$PP_APP_PASSWORD" <<'SQL'
CREATE ROLE popcornpulse_owner WITH LOGIN PASSWORD :'owner_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE popcornpulse_app   WITH LOGIN PASSWORD :'app_pw'   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE DATABASE popcornpulse OWNER popcornpulse_owner;
REVOKE ALL ON DATABASE popcornpulse FROM PUBLIC;
GRANT CONNECT ON DATABASE popcornpulse TO popcornpulse_app;
SQL
