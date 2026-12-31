#!/bin/bash
# Runs once, when the data volume of PostgreSQL is empty. Creates the roles and the empty database.
# Tables, grants and Row-Level Security come from the Prisma migrations.
# If it fails, the database stays "unhealthy". The runbook says how to run it again.
#
#   shop_erp_owner   owns the schema: MIGRATION_DATABASE_URL
#   shop_erp_app     group that the migrations give their grants to
#   shop_erp_api     what the application signs in as: DATABASE_URL
#   shop_erp_platform      group for managing the platform, without rights on business records
#   shop_erp_platform_api  its login: PLATFORM_DATABASE_URL. It has no password until "./staging.sh enable-platform"
#   shop_erp_backup  reads every tenant for pg_dump. It has no password, so it only works
#                    through the socket inside the database container
set -eo pipefail

: "${OWNER_DB_PASSWORD:?is required}"
: "${API_DB_PASSWORD:?is required}"

# psql reads the passwords from the environment, so that no process list shows them.
psql -X -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d postgres <<'SQL'
\getenv owner_password OWNER_DB_PASSWORD
\getenv api_password API_DB_PASSWORD

-- PostgreSQL logs statements that fail, and these contain the passwords.
SET log_min_error_statement = panic;

-- All roles or none, so that this file can run again after a failure.
BEGIN;

CREATE ROLE shop_erp_owner LOGIN PASSWORD :'owner_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- The first migration creates this role if it is missing. Here, so that the owner needs no CREATEROLE.
CREATE ROLE shop_erp_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE ROLE shop_erp_api LOGIN PASSWORD :'api_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE shop_erp_app;

CREATE ROLE shop_erp_platform NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE ROLE shop_erp_platform_api LOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE shop_erp_platform;

CREATE ROLE shop_erp_backup LOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS IN ROLE pg_read_all_data;

COMMIT;

CREATE DATABASE shop_erp OWNER shop_erp_owner;
REVOKE ALL ON DATABASE shop_erp FROM PUBLIC;
GRANT CONNECT ON DATABASE shop_erp TO shop_erp_app, shop_erp_platform, shop_erp_backup;
SQL
