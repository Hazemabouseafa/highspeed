import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOOKING_STATUSES,
  BOOKING_TYPES,
  DRIVER_STATUSES,
  GPS_SOURCES,
  LOCATION_FRESHNESS_VALUES,
  NOTIFICATION_TYPES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  TRIP_KINDS,
  TRIP_REQUEST_STATUSES,
  TRIP_STATUSES,
  USER_ROLES,
  VEHICLE_STATUSES,
} from '@smart-fleet/shared/enums';

const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '../..');
const SCHEMA_PATH = path.join(API_ROOT, 'prisma', 'schema.prisma');
const MIGRATION_LOCK_PATH = path.join(API_ROOT, 'prisma', 'migrations', 'migration_lock.toml');
const MIGRATION_SQL_PATH = path.join(
  API_ROOT,
  'prisma',
  'migrations',
  '0001_init_postgis',
  'migration.sql',
);
const MIGRATION_0002_SQL_PATH = path.join(
  API_ROOT,
  'prisma',
  'migrations',
  '0002_manual_fleet_ops',
  'migration.sql',
);
const DATABASE_DOCS_PATH = path.join(REPO_ROOT, 'docs', 'DATABASE_SCHEMA.md');

interface ParsedPrismaEnum {
  name: string;
  mappedName: string;
  values: string[];
}

interface ParsedPrismaModel {
  name: string;
  tableName: string;
  body: string;
  fields: Array<{ name: string; typeToken: string; line: string }>;
}

function readRequiredFile(filePath: string): string {
  expect(fs.existsSync(filePath), `Expected file to exist: ${filePath}`).toBe(true);
  return fs.readFileSync(filePath, 'utf8');
}

function parsePrismaEnums(schema: string): Map<string, ParsedPrismaEnum> {
  const enums = new Map<string, ParsedPrismaEnum>();
  const enumRegex = /enum\s+(\w+)\s*\{([\s\S]*?)\}/g;
  for (const match of schema.matchAll(enumRegex)) {
    const name = match[1];
    const body = match[2];
    if (!name || body === undefined) continue;
    const mapMatch = /@@map\("([^"]+)"\)/.exec(body);
    const mappedName = mapMatch?.[1] ?? name;
    const values = body
      .split(/\r?\n/)
      .map((line) => line.replace(/\/\/.*$/, '').trim())
      .filter((line) => line.length > 0 && !line.startsWith('@@'))
      .map((line) => line.split(/\s+/)[0] ?? '')
      .filter(Boolean);
    enums.set(name, { name, mappedName, values });
  }
  return enums;
}

function parsePrismaModels(schema: string): Map<string, ParsedPrismaModel> {
  const models = new Map<string, ParsedPrismaModel>();
  const modelRegex = /model\s+(\w+)\s*\{([\s\S]*?)\}/g;
  for (const match of schema.matchAll(modelRegex)) {
    const name = match[1];
    const body = match[2];
    if (!name || body === undefined) continue;
    const mapMatch = /@@map\("([^"]+)"\)/.exec(body);
    const tableName = mapMatch?.[1] ?? '';
    const fields: Array<{ name: string; typeToken: string; line: string }> = [];
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line || line.startsWith('@@')) continue;
      const parts = line.split(/\s+/);
      const fieldName = parts[0];
      const typeToken = parts[1];
      if (fieldName && typeToken) {
        fields.push({ name: fieldName, typeToken, line });
      }
    }
    models.set(name, { name, tableName, body, fields });
  }
  return models;
}

function parseSqlEnums(sqlStatements: string | string[]): Map<string, string[]> {
  const enums = new Map<string, string[]>();
  const sources = Array.isArray(sqlStatements) ? sqlStatements : [sqlStatements];

  for (const sql of sources) {
    const typeRegex = /CREATE\s+TYPE\s+"?([A-Za-z0-9_]+)"?\s+AS\s+ENUM\s*\(([\s\S]*?)\)\s*;/gi;
    for (const match of sql.matchAll(typeRegex)) {
      const name = match[1];
      const rawValues = match[2];
      if (!name || rawValues === undefined) continue;
      const values = [...rawValues.matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '').filter(Boolean);
      enums.set(name, values);
    }

    const alterRegex =
      /ALTER\s+TYPE\s+"?([A-Za-z0-9_]+)"?\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'([^']+)'/gi;
    for (const match of sql.matchAll(alterRegex)) {
      const name = match[1];
      const value = match[2];
      if (!name || !value) continue;
      const existing = enums.get(name) ?? [];
      if (!existing.includes(value)) {
        existing.push(value);
        enums.set(name, existing);
      }
    }
  }
  return enums;
}

const EXPECTED_MODELS: ReadonlyArray<readonly [model: string, table: string]> = [
  ['User', 'users'],
  ['UserSession', 'user_sessions'],
  ['Role', 'roles'],
  ['Permission', 'permissions'],
  ['RolePermission', 'role_permissions'],
  ['UserRoleAssignment', 'user_roles'],
  ['Driver', 'drivers'],
  ['Vehicle', 'vehicles'],
  ['VehicleAssignment', 'vehicle_assignments'],
  ['GPSDevice', 'gps_devices'],
  ['GPSPosition', 'gps_positions'],
  ['GpsProviderOutage', 'gps_provider_outages'],
  ['Route', 'routes'],
  ['RouteStop', 'route_stops'],
  ['Trip', 'trips'],
  ['TripRequest', 'trip_requests'],
  ['Booking', 'bookings'],
  ['BookingStatusHistory', 'booking_status_history'],
  ['BookingSeat', 'booking_seats'],
  ['BookingVehicle', 'booking_vehicles'],
  ['Payment', 'payments'],
  ['PaymentTransaction', 'payment_transactions'],
  ['Refund', 'refunds'],
  ['PricingRule', 'pricing_rules'],
  ['Notification', 'notifications'],
  ['AuditLog', 'audit_logs'],
  ['SystemSetting', 'system_settings'],
  ['IdempotencyRecord', 'idempotency_records'],
];

const EXPECTED_SHARED_ENUMS: ReadonlyArray<readonly [name: string, values: readonly string[]]> = [
  ['UserRole', USER_ROLES],
  ['DriverStatus', DRIVER_STATUSES],
  ['VehicleStatus', VEHICLE_STATUSES],
  ['BookingType', BOOKING_TYPES],
  ['TripKind', TRIP_KINDS],
  ['BookingStatus', BOOKING_STATUSES],
  ['PaymentMethod', PAYMENT_METHODS],
  ['PaymentStatus', PAYMENT_STATUSES],
  ['TripStatus', TRIP_STATUSES],
  ['TripRequestStatus', TRIP_REQUEST_STATUSES],
  ['LocationFreshness', LOCATION_FRESHNESS_VALUES],
  ['GpsSource', GPS_SOURCES],
  ['NotificationType', NOTIFICATION_TYPES],
];

const EXPECTED_PRISMA_ONLY_ENUMS: ReadonlyArray<
  readonly [name: string, values: readonly string[]]
> = [
  ['UserAccountStatus', ['ACTIVE', 'SUSPENDED', 'ARCHIVED']],
  ['NotificationChannel', ['IN_APP', 'EMAIL', 'WHATSAPP', 'PUSH']],
  ['NotificationDeliveryStatus', ['PENDING', 'SENT', 'FAILED']],
  ['RefundStatus', ['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED']],
];

describe('Database Prisma schema & PostGIS SQL migration invariants', () => {
  it('contains schema.prisma, migration_lock.toml, 0001_init_postgis/migration.sql, and DATABASE_SCHEMA.md', () => {
    const schema = readRequiredFile(SCHEMA_PATH);
    const lock = readRequiredFile(MIGRATION_LOCK_PATH);
    const sql = readRequiredFile(MIGRATION_SQL_PATH);
    const docs = readRequiredFile(DATABASE_DOCS_PATH);

    expect(schema).toMatch(/provider\s*=\s*"postgresql"/);
    expect(schema).toContain('postgresqlExtensions');
    expect(schema).toContain('postgis');
    expect(schema).toContain('pgcrypto');
    expect(schema).toContain('uuid-ossp');
    expect(schema).toContain('btree_gist');

    expect(lock).toContain('provider = "postgresql"');
    expect(sql.length).toBeGreaterThan(1000);
    expect(docs.length).toBeGreaterThan(1000);
  });

  it('maintains exact 1:1 enum parity across @smart-fleet/shared, schema.prisma, and migration.sql', () => {
    const schema = readRequiredFile(SCHEMA_PATH);
    const sql0001 = readRequiredFile(MIGRATION_SQL_PATH);
    const sql0002 = readRequiredFile(MIGRATION_0002_SQL_PATH);
    const prismaEnums = parsePrismaEnums(schema);
    const sqlEnums = parseSqlEnums([sql0001, sql0002]);

    const allExpected = [...EXPECTED_SHARED_ENUMS, ...EXPECTED_PRISMA_ONLY_ENUMS];
    expect(prismaEnums.size).toBe(allExpected.length);

    for (const [enumName, expectedValues] of allExpected) {
      const prismaEnum = prismaEnums.get(enumName);
      expect(prismaEnum, `Missing Prisma enum ${enumName}`).toBeDefined();
      expect(prismaEnum?.values).toEqual([...expectedValues]);

      const sqlEnumValues = sqlEnums.get(prismaEnum?.mappedName ?? '');
      expect(
        sqlEnumValues,
        `Missing SQL enum TYPE "${prismaEnum?.mappedName}" for ${enumName}`,
      ).toBeDefined();
      expect(sqlEnumValues).toEqual([...expectedValues]);
    }
  });

  it('defines all 28 models with snake_case tables, snake_case mapped columns, and UUID primary keys', () => {
    const schema = readRequiredFile(SCHEMA_PATH);
    const sql = readRequiredFile(MIGRATION_SQL_PATH);
    const models = parsePrismaModels(schema);

    expect(models.size).toBe(28);

    for (const [modelName, tableName] of EXPECTED_MODELS) {
      const model = models.get(modelName);
      expect(model, `Missing Prisma model ${modelName}`).toBeDefined();
      expect(model?.tableName).toBe(tableName);

      const idField = model?.fields.find((f) => f.name === 'id');
      expect(idField, `Model ${modelName} must define id UUID primary key`).toBeDefined();
      expect(idField?.line).toContain('@id');
      expect(idField?.line).toContain('gen_random_uuid()');
      expect(idField?.line).toContain('@db.Uuid');

      const createTablePattern = new RegExp(
        `CREATE\\s+TABLE\\s+"?${tableName}"?\\s*\\(`,
        'i',
      );
      expect(sql, `Missing CREATE TABLE "${tableName}" in migration.sql`).toMatch(
        createTablePattern,
      );

      for (const field of model?.fields ?? []) {
        const baseType = field.typeToken.replace(/[?[\]]/g, '');
        const isRelationField = models.has(baseType);
        if (!isRelationField && /[A-Z]/.test(field.name)) {
          expect(
            field.line,
            `CamelCase scalar field ${modelName}.${field.name} must have @map("snake_case")`,
          ).toMatch(/@map\("[a-z0-9_]+"\)/);
        }
      }
    }
  });

  it('enforces Decimal(12, 2) for all money fields, zero Float money, and Timestamptz(6) for all timestamps', () => {
    const schema = readRequiredFile(SCHEMA_PATH);
    const sql = readRequiredFile(MIGRATION_SQL_PATH);
    const models = parsePrismaModels(schema);

    const moneyFieldNames = new Set([
      'seatPrice',
      'fullVehiclePrice',
      'unitPrice',
      'totalAmount',
      'amount',
      'refundedAmount',
      'quotedPrice',
      'baseFare',
      'perKmRate',
      'minimumFare',
    ]);
    const multiplierFieldNames = new Set(['fullVehicleMultiplier', 'peakMultiplier']);

    const allowedFloatFieldsByModel: Readonly<Record<string, ReadonlySet<string>>> = {
      Vehicle: new Set(['lastLatitude', 'lastLongitude', 'lastSpeedKmh', 'lastHeadingDeg']),
      GPSPosition: new Set(['latitude', 'longitude', 'speedKmh', 'headingDeg']),
      Route: new Set(['originLat', 'originLng', 'destinationLat', 'destinationLng']),
      RouteStop: new Set(['latitude', 'longitude']),
      Trip: new Set(['originLat', 'originLng', 'destinationLat', 'destinationLng']),
      TripRequest: new Set(['pickupLat', 'pickupLng', 'destinationLat', 'destinationLng']),
    };

    let verifiedMoneyCount = 0;
    let verifiedTimestampCount = 0;

    for (const [modelName, model] of models) {
      for (const field of model.fields) {
        const baseType = field.typeToken.replace(/[?[\]]/g, '');
        if (baseType === 'Float') {
          const allowedForModel = allowedFloatFieldsByModel[modelName];
          expect(
            Boolean(allowedForModel?.has(field.name)),
            `Unexpected Float field ${modelName}.${field.name}; Float is strictly restricted to model-specific GPS/spatial telemetry fields`,
          ).toBe(true);
        }

        if (moneyFieldNames.has(field.name)) {
          verifiedMoneyCount += 1;
          expect(
            field.typeToken.startsWith('Decimal'),
            `${modelName}.${field.name} must be Decimal, never Float`,
          ).toBe(true);
          expect(field.line).toContain('@db.Decimal(12, 2)');
          expect(field.typeToken).not.toContain('Float');
        }

        if (multiplierFieldNames.has(field.name)) {
          expect(field.typeToken.startsWith('Decimal')).toBe(true);
          expect(field.line).toMatch(/@db\.Decimal\((?:6,\s*4|5,\s*2)\)/);
        }

        if (field.typeToken.startsWith('DateTime')) {
          verifiedTimestampCount += 1;
          expect(
            field.line,
            `${modelName}.${field.name} must use @db.Timestamptz(6)`,
          ).toContain('@db.Timestamptz(6)');
        }
      }
    }

    expect(verifiedMoneyCount).toBeGreaterThanOrEqual(11);
    expect(verifiedTimestampCount).toBeGreaterThanOrEqual(30);

    // Ensure migration.sql stores money as DECIMAL(12,2) and timestamps as TIMESTAMPTZ
    expect(sql).toMatch(/DECIMAL\(12,\s*2\)/i);
    expect(sql).not.toMatch(/\bTIMESTAMP\b(?!TZ|\s+WITH\s+TIME\s+ZONE)/i);
  });

  it('enforces entity separation and prohibits onDelete: Cascade / destructive SQL', () => {
    const schema = readRequiredFile(SCHEMA_PATH);
    const sql = readRequiredFile(MIGRATION_SQL_PATH);
    const models = parsePrismaModels(schema);

    expect(schema).not.toMatch(/onDelete:\s*(Cascade|SetNull|NoAction|SetDefault)/i);
    expect(sql).not.toMatch(/ON\s+DELETE\s+(CASCADE|SET\s+NULL)/i);
    expect(sql).not.toMatch(/\bDROP\s+DATABASE\b/i);
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);

    const driver = models.get('Driver');
    const vehicle = models.get('Vehicle');
    expect(driver?.fields.find((f) => f.name === 'userId')?.line).toContain('@unique');
    expect(driver?.fields.some((f) => f.name === 'currentVehicleId')).toBe(false);
    expect(vehicle?.fields.some((f) => f.name === 'currentDriverId')).toBe(false);

    // Confirm EVERY FK-owning relation field in schema.prisma explicitly declares onDelete: Restrict
    let fkRelationCount = 0;
    for (const [modelName, model] of models) {
      for (const field of model.fields) {
        if (field.line.includes('@relation') && /\bfields:\s*\[/.test(field.line)) {
          fkRelationCount += 1;
          expect(
            field.line,
            `Relation ${modelName}.${field.name} must explicitly declare onDelete: Restrict`,
          ).toContain('onDelete: Restrict');
        }
      }
    }
    expect(fkRelationCount).toBe(46);

    const sqlFkMatches = sql.match(/ADD\s+CONSTRAINT\s+"[^"]+"\s+FOREIGN\s+KEY/gi) ?? [];
    expect(sqlFkMatches).toHaveLength(46);
    expect(sql).toMatch(/ON\s+DELETE\s+RESTRICT/i);
  });

  it('defines all PostGIS geography columns, extensions, GIST indexes, partial uniques, exclusion, and CHECK constraints', () => {
    const schema = readRequiredFile(SCHEMA_PATH);
    const sql = readRequiredFile(MIGRATION_SQL_PATH);
    const models = parsePrismaModels(schema);

    const expectedGeographyColumns: ReadonlyArray<
      readonly [model: string, field: string, geoType: 'Point' | 'LineString']
    > = [
      ['Vehicle', 'lastPoint', 'Point'],
      ['GPSPosition', 'point', 'Point'],
      ['Route', 'originPoint', 'Point'],
      ['Route', 'destinationPoint', 'Point'],
      ['Route', 'routeGeometry', 'LineString'],
      ['RouteStop', 'point', 'Point'],
      ['Trip', 'originPoint', 'Point'],
      ['Trip', 'destinationPoint', 'Point'],
      ['TripRequest', 'pickupPoint', 'Point'],
      ['TripRequest', 'destinationPoint', 'Point'],
    ];

    for (const [modelName, fieldName, geoType] of expectedGeographyColumns) {
      const field = models.get(modelName)?.fields.find((f) => f.name === fieldName);
      expect(field, `Missing spatial field ${modelName}.${fieldName}`).toBeDefined();
      expect(field?.line).toContain(`Unsupported("geography(${geoType}, 4326)")`);
    }

    // Extensions
    expect(sql).toMatch(/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+postgis\s*;/i);
    expect(sql).toMatch(/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+pgcrypto\s*;/i);
    expect(sql).toMatch(/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+"uuid-ossp"\s*;/i);
    expect(sql).toMatch(/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+btree_gist\s*;/i);

    // All 10 GIST spatial indexes
    const expectedGistIndexes = [
      'vehicles_last_point_gist',
      'gps_positions_point_gist',
      'routes_origin_point_gist',
      'routes_destination_point_gist',
      'routes_geometry_gist',
      'route_stops_point_gist',
      'trips_origin_point_gist',
      'trips_destination_point_gist',
      'trip_requests_pickup_point_gist',
      'trip_requests_destination_point_gist',
    ];
    for (const indexName of expectedGistIndexes) {
      expect(sql, `Missing GIST spatial index ${indexName}`).toMatch(
        new RegExp(`CREATE\\s+INDEX\\s+"?${indexName}"?[\\s\\S]*?USING\\s+GIST`, 'i'),
      );
    }

    // Partial unique indexes
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+"?vehicle_assignments_active_vehicle_uniq"?\s+ON\s+"?vehicle_assignments"?\s*\(\s*"?vehicle_id"?\s*\)\s+WHERE\s+"?is_current"?\s*=\s*true/i,
    );
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+"?vehicle_assignments_active_driver_uniq"?\s+ON\s+"?vehicle_assignments"?\s*\(\s*"?driver_id"?\s*\)\s+WHERE\s+"?is_current"?\s*=\s*true/i,
    );
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+"?booking_seats_active_trip_seat_uniq"?\s+ON\s+"?booking_seats"?\s*\(\s*"?trip_id"?\s*,\s*"?seat_number"?\s*\)\s+WHERE\s+"?is_active"?\s*=\s*true/i,
    );
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+"?booking_vehicles_active_trip_uniq"?\s+ON\s+"?booking_vehicles"?\s*\(\s*"?trip_id"?\s*\)\s+WHERE\s+"?is_active"?\s*=\s*true/i,
    );
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+"?trip_requests_accepted_trip_uniq"?\s+ON\s+"?trip_requests"?\s*\(\s*"?trip_id"?\s*\)\s+WHERE\s+"?trip_id"?\s+IS\s+NOT\s+NULL/i,
    );
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+"?payment_transactions_provider_tx_uniq"?\s+ON\s+"?payment_transactions"?\s*\(\s*"?provider_key"?\s*,\s*"?provider_transaction_id"?\s*\)\s+WHERE\s+"?provider_transaction_id"?\s+IS\s+NOT\s+NULL/i,
    );
    expect(sql).toMatch(
      /CREATE\s+UNIQUE\s+INDEX\s+"?payment_transactions_provider_delivery_uniq"?\s+ON\s+"?payment_transactions"?\s*\(\s*"?provider_key"?\s*,\s*"?delivery_id"?\s*\)\s+WHERE\s+"?delivery_id"?\s+IS\s+NOT\s+NULL/i,
    );

    // Full-vehicle overlapping reservation exclusion constraint
    expect(sql).toMatch(
      /CONSTRAINT\s+"?booking_vehicles_active_vehicle_range_excl"?\s+EXCLUDE\s+USING\s+gist\s*\(\s*"?vehicle_id"?\s+WITH\s+=\s*,\s*tstzrange\(\s*"?reserved_from"?\s*,\s*"?reserved_to"?\s*,\s*'\[\)'\s*\)\s+WITH\s+&&\s*\)\s+WHERE\s*\(\s*"?is_active"?\s*=\s*true\s*\)/i,
    );

    // CHECK constraints
    expect(sql).toMatch(/CHECK\s*\(\s*"?seat_capacity"?\s*>\s*0\s*\)/i);
    expect(sql).toMatch(/CHECK\s*\(\s*"?total_seat_capacity"?\s*>\s*0\s*\)/i);
    expect(sql).toMatch(/CHECK\s*\(\s*"?seat_number"?\s*>\s*0\s*\)/i);
    expect(sql).toMatch(/CHECK\s*\(\s*"?seat_count"?\s*>\s*0\s*\)/i);
    expect(sql).toMatch(/CHECK\s*\(\s*"?total_amount"?\s*>=\s*0\s*\)/i);
    expect(sql).toMatch(/CHECK\s*\(\s*"?amount"?\s*>=\s*0\s*\)/i);
    expect(sql).toMatch(/CHECK\s*\(\s*"?reserved_to"?\s*>\s*"?reserved_from"?\s*\)/i);
  });

  it('documents all 28 tables, spatial indexes, concurrency guards, GPS retention, and immutability in docs/DATABASE_SCHEMA.md', () => {
    const docs = readRequiredFile(DATABASE_DOCS_PATH);

    for (const [, tableName] of EXPECTED_MODELS) {
      expect(docs, `docs/DATABASE_SCHEMA.md must document table ${tableName}`).toContain(
        `\`${tableName}\``,
      );
    }

    expect(docs).toContain('booking_vehicles_active_vehicle_range_excl');
    expect(docs).toContain('booking_seats_active_trip_seat_uniq');
    expect(docs).toContain('SELECT ... FOR UPDATE');
    expect(docs).toContain('GPS_HISTORY_RETENTION_DAYS');
    expect(docs).toContain('ON DELETE RESTRICT');
    expect(docs).toContain('46 foreign keys');
    expect(docs).toContain('prisma migrate dev --create-only');
  });

  it('defines additive zero-data-loss migration 0002_manual_fleet_ops matching manual fleet ops schema updates', () => {
    const schema = readRequiredFile(SCHEMA_PATH);
    const sql0002 = readRequiredFile(MIGRATION_0002_SQL_PATH);
    const models = parsePrismaModels(schema);

    const vehicle = models.get('Vehicle');
    expect(vehicle?.fields.find((f) => f.name === 'positionSource')?.typeToken).toBe('GpsSource?');
    expect(vehicle?.fields.find((f) => f.name === 'manualZoneNameAr')?.typeToken).toBe('String?');
    expect(vehicle?.fields.find((f) => f.name === 'isManualDispatchEnabled')?.typeToken).toBe(
      'Boolean',
    );

    const gpsPosition = models.get('GPSPosition');
    expect(gpsPosition?.fields.find((f) => f.name === 'deviceId')?.typeToken).toBe('String?');
    expect(gpsPosition?.fields.find((f) => f.name === 'device')?.typeToken).toBe('GPSDevice?');

    // Additive enum extension using PostgreSQL snake_case enum name
    expect(sql0002).toMatch(
      /ALTER\s+TYPE\s+"gps_source"\s+ADD\s+VALUE\s+IF\s+NOT\s+EXISTS\s+'MANUAL_ADMIN'\s*;/i,
    );
    expect(sql0002).toMatch(
      /ALTER\s+TYPE\s+"gps_source"\s+ADD\s+VALUE\s+IF\s+NOT\s+EXISTS\s+'MANUAL_DRIVER'\s*;/i,
    );

    // Non-destructive column additions on vehicles
    expect(sql0002).toMatch(/ALTER\s+TABLE\s+"vehicles"/i);
    expect(sql0002).toMatch(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"position_source"\s+"gps_source"/i);
    expect(sql0002).toMatch(
      /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"manual_zone_name_ar"\s+VARCHAR\(120\)/i,
    );
    expect(sql0002).toMatch(
      /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"is_manual_dispatch_enabled"\s+BOOLEAN\s+NOT\s+NULL\s+DEFAULT\s+true/i,
    );

    // Nullable device_id on gps_positions
    expect(sql0002).toMatch(
      /ALTER\s+TABLE\s+"gps_positions"\s+ALTER\s+COLUMN\s+"device_id"\s+DROP\s+NOT\s+NULL\s*;/i,
    );

    // Partial index for manual dispatch lookup
    expect(sql0002).toMatch(
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+"vehicles_status_manual_dispatch_idx"\s+ON\s+"vehicles"\s*\(\s*"status"\s*,\s*"is_manual_dispatch_enabled"\s*\)\s+WHERE\s+"archived_at"\s+IS\s+NULL\s*;/i,
    );

    // Idempotent RBAC permission backfill for existing DB upgrades
    expect(sql0002).toContain("'driver:self:vehicle:update'");
    expect(sql0002).toMatch(/INSERT\s+INTO\s+"permissions"[\s\S]*?ON\s+CONFLICT\s*\(\s*"code"\s*\)\s+DO\s+NOTHING/i);
    expect(sql0002).toMatch(
      /INSERT\s+INTO\s+"role_permissions"[\s\S]*?'DRIVER'[\s\S]*?'ADMIN'[\s\S]*?ON\s+CONFLICT\s*\(\s*"role_id"\s*,\s*"permission_id"\s*\)\s+DO\s+NOTHING/i,
    );

    // Safety: zero destructive SQL & zero DML referencing newly added enum literals
    expect(sql0002).not.toMatch(/ON\s+DELETE\s+(CASCADE|SET\s+NULL)/i);
    expect(sql0002).not.toMatch(/\bDROP\s+(DATABASE|TABLE|COLUMN|TYPE)\b/i);
    expect(sql0002).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql0002).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql0002).not.toMatch(
      /\b(INSERT|UPDATE|SELECT)\b[\s\S]*?(?:'MANUAL_ADMIN'|'MANUAL_DRIVER')/i,
    );
  });
});
