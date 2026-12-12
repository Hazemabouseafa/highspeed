import { UserRole } from '@smart-fleet/shared/enums';

export const PERMISSIONS = {
  PROFILE_READ: 'profile:read',
  PROFILE_UPDATE: 'profile:update',
  USERS_READ: 'users:read',
  USERS_MANAGE: 'users:manage',
  ROLES_MANAGE: 'roles:manage',
  DRIVERS_READ: 'drivers:read',
  DRIVERS_MANAGE: 'drivers:manage',
  DRIVER_SELF_READ: 'driver:self:read',
  DRIVER_SELF_VEHICLE_READ: 'driver:self:vehicle:read',
  DRIVER_SELF_VEHICLE_UPDATE: 'driver:self:vehicle:update',
  VEHICLES_READ: 'vehicles:read',
  VEHICLES_MANAGE: 'vehicles:manage',
  GPS_READ: 'gps:read',
  GPS_MANAGE: 'gps:manage',
  ROUTES_READ: 'routes:read',
  ROUTES_MANAGE: 'routes:manage',
  TRIPS_READ: 'trips:read',
  TRIPS_MANAGE: 'trips:manage',
  TRIPS_EXECUTE: 'trips:execute',
  TRIP_REQUESTS_CREATE: 'trip_requests:create',
  TRIP_REQUESTS_READ_OWN: 'trip_requests:read_own',
  TRIP_REQUESTS_READ_OPEN: 'trip_requests:read_open',
  TRIP_REQUESTS_ACCEPT: 'trip_requests:accept',
  TRIP_REQUESTS_MANAGE: 'trip_requests:manage',
  BOOKINGS_CREATE: 'bookings:create',
  BOOKINGS_READ_OWN: 'bookings:read_own',
  BOOKINGS_READ_ASSIGNED: 'bookings:read_assigned',
  BOOKINGS_MANAGE: 'bookings:manage',
  PAYMENTS_INITIATE: 'payments:initiate',
  PAYMENTS_READ_OWN: 'payments:read_own',
  PAYMENTS_COLLECT_CASH: 'payments:collect_cash',
  PAYMENTS_MANAGE: 'payments:manage',
  PRICING_READ: 'pricing:read',
  PRICING_MANAGE: 'pricing:manage',
  NOTIFICATIONS_READ_OWN: 'notifications:read_own',
  NOTIFICATIONS_MANAGE: 'notifications:manage',
  SETTINGS_READ: 'settings:read',
  SETTINGS_MANAGE: 'settings:manage',
  AUDIT_READ: 'audit:read',
  REPORTS_READ: 'reports:read',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export interface PermissionCatalogEntry {
  code: PermissionCode;
  resource: string;
  action: string;
  description: string;
}

const PERMISSION_DESCRIPTIONS: Record<PermissionCode, string> = {
  [PERMISSIONS.PROFILE_READ]: 'Read own authenticated account profile',
  [PERMISSIONS.PROFILE_UPDATE]: 'Update own profile locale and account preferences',
  [PERMISSIONS.USERS_READ]: 'View platform user directory without credential fields',
  [PERMISSIONS.USERS_MANAGE]: 'Suspend, reactivate, archive users and revoke sessions',
  [PERMISSIONS.ROLES_MANAGE]: 'View roles/permissions and update role permission assignments',
  [PERMISSIONS.DRIVERS_READ]: 'View driver operational profiles and license status',
  [PERMISSIONS.DRIVERS_MANAGE]: 'Create, edit, suspend, and archive driver records',
  [PERMISSIONS.DRIVER_SELF_READ]: 'Read own authenticated driver operational profile',
  [PERMISSIONS.DRIVER_SELF_VEHICLE_READ]: 'Read own currently assigned vehicle details',
  [PERMISSIONS.DRIVER_SELF_VEHICLE_UPDATE]: 'Update own currently assigned vehicle location manually',
  [PERMISSIONS.VEHICLES_READ]: 'View fleet vehicles and active driver assignments',
  [PERMISSIONS.VEHICLES_MANAGE]: 'Manage fleet vehicles and driver-vehicle assignments',
  [PERMISSIONS.GPS_READ]: 'View live/historical vehicle positions and GPS device status',
  [PERMISSIONS.GPS_MANAGE]: 'Manage GPS devices, provider settings, and outage states',
  [PERMISSIONS.ROUTES_READ]: 'View fixed routes and ordered route stops',
  [PERMISSIONS.ROUTES_MANAGE]: 'Create, update, and deactivate fixed route templates',
  [PERMISSIONS.TRIPS_READ]: 'View scheduled and active trips',
  [PERMISSIONS.TRIPS_MANAGE]: 'Schedule, reassign, and cancel trips operationally',
  [PERMISSIONS.TRIPS_EXECUTE]: 'Execute status transitions on driver-assigned trips',
  [PERMISSIONS.TRIP_REQUESTS_CREATE]: 'Create and cancel own flexible trip requests',
  [PERMISSIONS.TRIP_REQUESTS_READ_OWN]: 'View status of own flexible trip requests',
  [PERMISSIONS.TRIP_REQUESTS_READ_OPEN]: 'View open flexible trip requests available for dispatch',
  [PERMISSIONS.TRIP_REQUESTS_ACCEPT]: 'Atomically accept an open flexible trip request',
  [PERMISSIONS.TRIP_REQUESTS_MANAGE]: 'Assign, reject, and manage any flexible trip request',
  [PERMISSIONS.BOOKINGS_CREATE]: 'Create seat or full-vehicle bookings',
  [PERMISSIONS.BOOKINGS_READ_OWN]: 'View and cancel own bookings',
  [PERMISSIONS.BOOKINGS_READ_ASSIGNED]: 'View passenger manifest for driver-assigned trips',
  [PERMISSIONS.BOOKINGS_MANAGE]: 'Manage, confirm, reject, or cancel any booking',
  [PERMISSIONS.PAYMENTS_INITIATE]: 'Initiate online payment intents for own bookings',
  [PERMISSIONS.PAYMENTS_READ_OWN]: 'View payment receipts and status for own bookings',
  [PERMISSIONS.PAYMENTS_COLLECT_CASH]: 'Record cash payment collection on assigned/managed trips',
  [PERMISSIONS.PAYMENTS_MANAGE]: 'Reconcile payments, view all transactions, and issue refunds',
  [PERMISSIONS.PRICING_READ]: 'View applicable fare quotes and pricing rules',
  [PERMISSIONS.PRICING_MANAGE]: 'Create, edit, and deactivate pricing rules',
  [PERMISSIONS.NOTIFICATIONS_READ_OWN]: 'Read and mark own notifications as read',
  [PERMISSIONS.NOTIFICATIONS_MANAGE]: 'View and dispatch operational/system notifications',
  [PERMISSIONS.SETTINGS_READ]: 'Read full system configuration settings',
  [PERMISSIONS.SETTINGS_MANAGE]: 'Update brand, timezone, currency, hold TTL, and system settings',
  [PERMISSIONS.AUDIT_READ]: 'Read immutable operational and security audit logs',
  [PERMISSIONS.REPORTS_READ]: 'View operational and financial analytics reports',
};

export const ALL_PERMISSION_CODES: readonly PermissionCode[] = Object.values(PERMISSIONS);
export const PERMISSION_CODES_SET: ReadonlySet<string> = new Set(ALL_PERMISSION_CODES);

export const PERMISSION_CATALOG: readonly PermissionCatalogEntry[] = ALL_PERMISSION_CODES.map(
  (code) => {
    const [resource = '', ...rest] = code.split(':');
    const action = rest.join(':');
    return {
      code,
      resource,
      action,
      description: PERMISSION_DESCRIPTIONS[code],
    };
  },
);

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, readonly PermissionCode[]> = {
  [UserRole.CUSTOMER]: [
    PERMISSIONS.PROFILE_READ,
    PERMISSIONS.PROFILE_UPDATE,
    PERMISSIONS.ROUTES_READ,
    PERMISSIONS.TRIPS_READ,
    PERMISSIONS.PRICING_READ,
    PERMISSIONS.BOOKINGS_CREATE,
    PERMISSIONS.BOOKINGS_READ_OWN,
    PERMISSIONS.TRIP_REQUESTS_CREATE,
    PERMISSIONS.TRIP_REQUESTS_READ_OWN,
    PERMISSIONS.PAYMENTS_INITIATE,
    PERMISSIONS.PAYMENTS_READ_OWN,
    PERMISSIONS.NOTIFICATIONS_READ_OWN,
  ],
  [UserRole.DRIVER]: [
    PERMISSIONS.PROFILE_READ,
    PERMISSIONS.PROFILE_UPDATE,
    PERMISSIONS.DRIVER_SELF_READ,
    PERMISSIONS.DRIVER_SELF_VEHICLE_READ,
    PERMISSIONS.DRIVER_SELF_VEHICLE_UPDATE,
    PERMISSIONS.ROUTES_READ,
    PERMISSIONS.TRIPS_READ,
    PERMISSIONS.TRIPS_EXECUTE,
    PERMISSIONS.VEHICLES_READ,
    PERMISSIONS.BOOKINGS_READ_ASSIGNED,
    PERMISSIONS.TRIP_REQUESTS_READ_OPEN,
    PERMISSIONS.TRIP_REQUESTS_ACCEPT,
    PERMISSIONS.PAYMENTS_COLLECT_CASH,
    PERMISSIONS.NOTIFICATIONS_READ_OWN,
  ],
  [UserRole.ADMIN]: [...ALL_PERMISSION_CODES],
};

export interface SystemRoleDefinition {
  key: UserRole;
  baseRole: UserRole;
  nameAr: string;
  nameEn: string;
  description: string;
}

export const SYSTEM_ROLE_DEFINITIONS: readonly SystemRoleDefinition[] = [
  {
    key: UserRole.CUSTOMER,
    baseRole: UserRole.CUSTOMER,
    nameAr: 'عميل',
    nameEn: 'Customer',
    description: 'Standard customer account for searching, booking, paying, and tracking trips',
  },
  {
    key: UserRole.DRIVER,
    baseRole: UserRole.DRIVER,
    nameAr: 'سائق',
    nameEn: 'Driver',
    description: 'Fleet driver executing assigned trips, accepting open requests, and collecting cash',
  },
  {
    key: UserRole.ADMIN,
    baseRole: UserRole.ADMIN,
    nameAr: 'مدير النظام',
    nameEn: 'System Administrator',
    description: 'Full operational and security control across fleet, bookings, payments, and settings',
  },
];
