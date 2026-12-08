#!/usr/bin/env bash

# Shared helper functions for operational shell scripts.

# Strips Prisma-specific query parameters (e.g. `?schema=public`) from a
# PostgreSQL connection URI so libpq tools (`pg_isready`, `pg_dump`, `psql`,
# `pg_restore`) accept it without error while preserving valid libpq params
# such as `sslmode=require`.
strip_prisma_query_params() {
  local raw_url="$1"
  local base_url query_string filtered_params param key

  case "${raw_url}" in
    *\?*)
      base_url="${raw_url%%\?*}"
      query_string="${raw_url#*\?}"
      ;;
    *)
      printf '%s\n' "${raw_url}"
      return 0
      ;;
  esac

  filtered_params=""
  IFS='&' read -r -a _params <<< "${query_string}"
  for param in "${_params[@]}"; do
    [ -z "${param}" ] && continue
    key="${param%%=*}"
    if [ "${key}" = "schema" ]; then
      continue
    fi
    if [ -z "${filtered_params}" ]; then
      filtered_params="${param}"
    else
      filtered_params="${filtered_params}&${param}"
    fi
  done

  if [ -n "${filtered_params}" ]; then
    printf '%s?%s\n' "${base_url}" "${filtered_params}"
  else
    printf '%s\n' "${base_url}"
  fi
}
