# Implementation Plan

## Stage 0 — Discovery (completed)
Repository checked; greenfield confirmed; requirements and missing external inputs recorded.

## Stage 1 — Monorepo and domain foundation
Create the workspace, shared contracts, Prisma/PostGIS schema, health/readiness endpoints, auth/RBAC foundation, Docker development environment, and environment variable docs.

## Stage 2 — Booking integrity
Implement routes/stops/trip scheduling, seat inventory, full-vehicle conflicts, flexible request approval, atomic acceptance, cancellation policy hooks, and audit history. Add concurrency-focused automated tests before calling booking logic production-ready.

## Stage 3 — Customer flows
Mobile-first search, route/trip selection, flexible request, booking details, payment choice, booking status/history, and accessible Arabic RTL UI.

## Stage 4 — Driver and operations portals
Driver trip/request workflows; admin vehicle/driver assignment history, routes, trips, bookings, users, settings, and operating views.

## Stage 5 — Providers and realtime
Add iTrack adapter only against official vendor docs; maps against configured Google credentials; online payment against a selected provider. Scope Socket.IO updates by role and ownership. Add worker jobs and measured rate limits.

## Stage 6 — Production readiness
Docker/Coolify setup, persistent volumes, health/readiness, logs/monitoring, backup and tested restore, safe migrations, rollback procedure, responsive/device QA, security review, and staging redeploy without data loss.

## Release gates
No live GPS claim without successful authorized iTrack integration. No online-payment claim before provider configuration and end-to-end verification. No production-ready claim until booking concurrency, permissions, responsive flows, backup/restore, staging deployment, and data-safe redeploy are verified.

## Open inputs needed before provider-specific implementation
Official iTrack API docs and account credentials; payment provider/country; Google Maps credentials and billing; business currency/pricing; cancellation/refund policy; privacy and GPS retention policy; domain and staging/VPS access.
