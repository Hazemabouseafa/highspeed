# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated from the supplied brief: Next.js, TypeScript, Tailwind CSS, and shadcn/ui for the web app; NestJS REST modular monolith; PostgreSQL/PostGIS with Prisma; Socket.IO; worker; Docker/Coolify on a VPS.

## Users

- Customers find and book transport by seat or whole vehicle.
- Drivers use a mobile-first portal to manage assigned trips and eligible flexible requests.
- Admins operate routes, trips, vehicles, drivers, bookings, users, and company settings.

## Product Purpose

Operate High Speed Transportation through a shared system for customer booking, driver workflows, fleet visibility, and administration.

## Capabilities and Constraints

Fixed-route and flexible trips; seat and whole-vehicle bookings; cash and online payment abstraction; iTrack GPS adapter. Fixed-route confirmation is automatic when policy and availability permit. Flexible trips require authorized approval, and only one driver may accept a request. Backend authorization and ownership checks are required. No iTrack docs, payment provider, Google Maps credentials, pricing rules, currency, cancellation policy, or legal jurisdiction were supplied; these remain undecided.

## Brand Commitments

Company name: High Speed Transportation. Arabic RTL is required. No logo, brand palette, or approved marketing claims supplied.

## Evidence on Hand

The user-provided master execution prompt is the only product source. No verified customer data, testimonials, operating statistics, map credentials, or provider documentation are available. Do not fabricate these.

## Product Principles

- Protect booking integrity under concurrent requests.
- Make core customer and driver tasks work well on mobile.
- Keep provider integrations behind replaceable adapters.
- Use clear operational states and current timestamps for GPS data.
- Enforce permissions in the backend.
