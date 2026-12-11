# Interface Guide

## Three role portals
- Manager: overview, booking approvals, route planning, fleet and driver operations.
- Driver: assigned trip, route stops, flexible requests, start/end actions, and cash collection.
- Rider: fixed-route search, flexible request, seat/full-vehicle selection, payment choice, booking status and history.

## What is available in the current browser preview
Open `http://localhost:8988`. The role selector in the header and the mobile bottom bar switch between the three portals. Search filters the sample manager trip list. Booking and driver controls update the preview state and explicitly label themselves as preview actions; they do not write to the database.

## Application routes in the Next.js source
- `/` manager overview
- `/admin` fleet, driver, route and trip setup
- `/admin/bookings` manager booking review
- `/driver` driver trip workspace
- `/book` rider booking
- `/my-bookings` rider booking history
- `/login` and `/register` account forms

Those routes call the NestJS API where implemented. The current environment could not install Node packages, so only the standalone HTML preview is running locally. The API and database are not attached to port 8988.

## Visual constraints currently shown in the UI
- Arabic RTL layouts and narrow-screen navigation.
- The map is a schematic placeholder and sample operational figures are labeled as preview data.
- Cash bookings are supported in the API; online payment stays unavailable until a provider is configured.
- iTrack/GPS status is not simulated as live tracking.
