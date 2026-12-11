CREATE EXTENSION IF NOT EXISTS postgis;
CREATE TYPE "Role" AS ENUM ('CUSTOMER','DRIVER','ADMIN');
CREATE TYPE "VehicleStatus" AS ENUM ('ACTIVE','INACTIVE','MAINTENANCE');
CREATE TYPE "TripKind" AS ENUM ('FIXED','FLEXIBLE');
CREATE TYPE "TripStatus" AS ENUM ('SCHEDULED','BOARDING','IN_PROGRESS','COMPLETED','CANCELLED');
CREATE TYPE "BookingType" AS ENUM ('SEAT','FULL_VEHICLE');
CREATE TYPE "BookingStatus" AS ENUM ('PENDING','CONFIRMED','REJECTED','CANCELLED','COMPLETED');
CREATE TYPE "PaymentMethod" AS ENUM ('CASH','ONLINE');
CREATE TYPE "PaymentStatus" AS ENUM ('UNPAID','PENDING','PAID','FAILED','REFUNDED');
CREATE TYPE "GpsFreshness" AS ENUM ('LIVE','STALE','OFFLINE','UNKNOWN');

CREATE TABLE "User" (
  "id" TEXT PRIMARY KEY, "email" TEXT UNIQUE, "phone" TEXT NOT NULL UNIQUE,
  "passwordHash" TEXT NOT NULL, "name" TEXT NOT NULL, "role" "Role" NOT NULL DEFAULT 'CUSTOMER',
  "active" BOOLEAN NOT NULL DEFAULT TRUE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "Driver" (
  "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL UNIQUE, "licenseRef" TEXT,
  "available" BOOLEAN NOT NULL DEFAULT FALSE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Driver_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "Vehicle" (
  "id" TEXT PRIMARY KEY, "label" TEXT NOT NULL, "plateNumber" TEXT NOT NULL UNIQUE,
  "capacity" INTEGER NOT NULL, "status" "VehicleStatus" NOT NULL DEFAULT 'ACTIVE',
  "gpsDeviceId" TEXT UNIQUE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "VehicleAssignment" (
  "id" TEXT PRIMARY KEY, "vehicleId" TEXT NOT NULL, "driverId" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "endsAt" TIMESTAMP(3),
  CONSTRAINT "VehicleAssignment_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VehicleAssignment_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "Route" (
  "id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "originLabel" TEXT NOT NULL,
  "destinationLabel" TEXT NOT NULL, "active" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "RouteStop" (
  "id" TEXT PRIMARY KEY, "routeId" TEXT NOT NULL, "name" TEXT NOT NULL,
  "latitude" DECIMAL(9,6) NOT NULL, "longitude" DECIMAL(9,6) NOT NULL, "sequence" INTEGER NOT NULL,
  CONSTRAINT "RouteStop_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "Trip" (
  "id" TEXT PRIMARY KEY, "kind" "TripKind" NOT NULL, "status" "TripStatus" NOT NULL DEFAULT 'SCHEDULED',
  "routeId" TEXT, "vehicleId" TEXT NOT NULL, "driverId" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3), "seatPrice" DECIMAL(10,2) NOT NULL,
  "vehiclePrice" DECIMAL(10,2), "capacity" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Trip_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Trip_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Trip_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "Booking" (
  "id" TEXT PRIMARY KEY, "customerId" TEXT NOT NULL, "tripId" TEXT NOT NULL,
  "type" "BookingType" NOT NULL, "status" "BookingStatus" NOT NULL DEFAULT 'PENDING',
  "seats" INTEGER NOT NULL DEFAULT 1, "amount" DECIMAL(10,2) NOT NULL,
  "paymentMethod" "PaymentMethod" NOT NULL, "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'UNPAID',
  "cashCollectedAt" TIMESTAMP(3), "cashCollectedByDriverId" TEXT,
  "pickupLabel" TEXT NOT NULL, "destinationLabel" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Booking_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Booking_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Booking_cashCollectedByDriverId_fkey" FOREIGN KEY ("cashCollectedByDriverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "GpsPosition" (
  "id" TEXT PRIMARY KEY, "vehicleId" TEXT NOT NULL,
  "latitude" DECIMAL(9,6) NOT NULL, "longitude" DECIMAL(9,6) NOT NULL,
  "speed" DECIMAL(8,2), "heading" DECIMAL(6,2), "recordedAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "source" TEXT NOT NULL,
  "freshness" "GpsFreshness" NOT NULL DEFAULT 'UNKNOWN',
  CONSTRAINT "GpsPosition_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RouteStop_routeId_sequence_key" ON "RouteStop"("routeId","sequence");
CREATE INDEX "VehicleAssignment_vehicleId_startsAt_endsAt_idx" ON "VehicleAssignment"("vehicleId","startsAt","endsAt");
CREATE INDEX "VehicleAssignment_driverId_startsAt_endsAt_idx" ON "VehicleAssignment"("driverId","startsAt","endsAt");
CREATE INDEX "Trip_kind_status_startsAt_idx" ON "Trip"("kind","status","startsAt");
CREATE INDEX "Trip_vehicleId_startsAt_endsAt_idx" ON "Trip"("vehicleId","startsAt","endsAt");
CREATE INDEX "Trip_driverId_startsAt_endsAt_idx" ON "Trip"("driverId","startsAt","endsAt");
CREATE INDEX "Booking_customerId_requestedAt_idx" ON "Booking"("customerId","requestedAt");
CREATE INDEX "Booking_tripId_status_idx" ON "Booking"("tripId","status");
CREATE INDEX "GpsPosition_vehicleId_recordedAt_idx" ON "GpsPosition"("vehicleId","recordedAt");
