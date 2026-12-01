/**
 * Single source of truth for permissions.
 * Shared shape with the frontend (frontend/src/lib/permissions.js) — keep both
 * files in sync if you add a new key.
 *
 * IMPORTANT: every `*.approve` right (and `users.manage`) is ADMIN ONLY. They
 * can never be granted to a normal user — not from the permissions panel, not
 * through the API. Users raise requests, the admin decides.
 */

export const PERMISSIONS = [
  // Purchase orders
  { key: "po.create", group: "Purchase orders", label: "Create / generate PO" },
  { key: "po.approve", group: "Purchase orders", label: "Approve PO", adminOnly: true },
  // Proforma invoices
  { key: "pi.create", group: "Proforma invoices", label: "Create / generate PI" },
  { key: "pi.approve", group: "Proforma invoices", label: "Approve PI", adminOnly: true },
  // Delivery challans
  { key: "challan.create", group: "Delivery challans", label: "Create / generate delivery challan" },
  // Tax invoices
  { key: "taxinvoice.create", group: "Tax invoices", label: "Create / generate tax invoice" },
  { key: "taxinvoice.approve", group: "Tax invoices", label: "Approve tax invoice", adminOnly: true },
  // Parts
  { key: "part.request", group: "Parts", label: "Raise new / alternate part request" },
  { key: "part.approve", group: "Parts", label: "Approve part numbers", adminOnly: true },
  // Billing (tax invoices from stock entry -> unpaid / paid with UTR)
  { key: "payment.pay", group: "Billing", label: "Billing — view stock-entry invoices, mark them paid & enter UTR" },
  // Parties
  { key: "vendor.create", group: "Vendors & buyers", label: "Register / edit vendor" },
  {
    key: "vendor.approve",
    group: "Vendors & buyers",
    label: "Approve vendor registration",
    adminOnly: true,
  },
  { key: "buyer.create", group: "Vendors & buyers", label: "Register / edit buyer" },
  {
    key: "buyer.approve",
    group: "Vendors & buyers",
    label: "Approve buyer registration",
    adminOnly: true,
  },
  // Operations
  { key: "receive.manage", group: "Operations", label: "Receive material / book stock" },
  { key: "documents.view", group: "Operations", label: "View PO / PI / invoice documents" },
  // Kits
  { key: "kit.manage", group: "Kits", label: "Create / edit kit templates", adminOnly: true },
  { key: "kit.issue", group: "Kits", label: "Issue kits to a vendor" },
  { key: "kit.save", group: "Kits", label: "Save & view kits only (cannot issue)" },
  // Samples
  { key: "sample.issue", group: "Samples", label: "Issue samples to a buyer & receive them back" },
  // Quality
  {
    key: "iqc.manage",
    group: "Quality",
    label: "Create / edit IQC templates",
    adminOnly: true,
  },
  // Administration
  { key: "users.manage", group: "Administration", label: "Manage users & permissions", adminOnly: true },
  { key: "logs.view", group: "Administration", label: "View the activity log", adminOnly: true },
];

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

/** Rights reserved for the central admin — never assignable to a user. */
export const ADMIN_ONLY_PERMISSIONS = PERMISSIONS.filter((p) => p.adminOnly).map((p) => p.key);

/** Rights an admin may tick / untick for a normal user. */
export const ASSIGNABLE_PERMISSIONS = PERMISSION_KEYS.filter(
  (k) => !ADMIN_ONLY_PERMISSIONS.includes(k)
);

/** Every approval permission — handy for "is this person an approver" checks. */
export const APPROVAL_PERMISSIONS = PERMISSION_KEYS.filter((k) => k.endsWith(".approve"));

/** What a brand-new account of each role gets by default. */
export const DEFAULT_PERMISSIONS = {
  super_admin: [...PERMISSION_KEYS],
  admin: [...PERMISSION_KEYS],
  user: [
    "po.create",
    "pi.create",
    "challan.create",
    "taxinvoice.create",
    "part.request",
    "vendor.create",
    "buyer.create",
    "receive.manage",
    "documents.view",
    "kit.issue",
    "sample.issue",
  ],
};

/**
 * Three levels:
 *  - super_admin : top level. Holds every right, and is the only level that can
 *                  create / edit / deactivate admins and control their rights.
 *  - admin       : holds every right unless a super admin revoked some. Manages
 *                  normal users only.
 *  - user        : only the rights an admin ticked for them.
 */
export const ROLES = ["super_admin", "admin", "user"];
export const ADMIN_ROLES = ["super_admin", "admin"];
export const ROLE_LEVEL = { super_admin: 3, admin: 2, user: 1 };
export const ROLE_LABEL = { super_admin: "Super admin", admin: "Admin", user: "User" };

export const isAdminRole = (role) => ADMIN_ROLES.includes(role);
export const isSuperAdmin = (user) => user?.role === "super_admin";
export const roleLevel = (role) => ROLE_LEVEL[role] || 0;

/**
 * Can `actor` edit `target` (profile, rights, active flag, password)?
 * Super admins manage everyone; admins manage normal users only.
 */
export function canManageUser(actor, target) {
  if (!actor || !target) return false;
  if (actor.role === "super_admin") return true;
  if (actor.role === "admin") return target.role === "user";
  return false;
}

/**
 * Effective permissions for a user document.
 * Super admins always hold every permission; admins hold all but the revoked ones. Non-admins can never hold an
 * admin-only right, even if one was stored on their record earlier.
 */
export function effectivePermissions(user) {
  if (!user) return [];
  if (user.role === "super_admin") return [...PERMISSION_KEYS];
  // Admins hold everything except what a super admin revoked. Storing the
  // revoked list (not the granted list) means rights added to the system later
  // reach existing admins automatically.
  if (user.role === "admin") {
    const revoked = new Set(user.revokedPermissions || []);
    return PERMISSION_KEYS.filter((p) => !revoked.has(p));
  }
  return (user.permissions || []).filter(
    (p) => PERMISSION_KEYS.includes(p) && !ADMIN_ONLY_PERMISSIONS.includes(p)
  );
}

export function hasPermission(user, permission) {
  return effectivePermissions(user).includes(permission);
}

/** True when only an admin may ever hold this right. */
export function isAdminOnly(permission) {
  return ADMIN_ONLY_PERMISSIONS.includes(permission);
}