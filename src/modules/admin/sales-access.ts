export const salesPath = "/admin/commercial/sales-intelligence";
export function salesAccess(
  isPlatformAdmin: boolean,
  permissions: readonly string[],
) {
  return (
    isPlatformAdmin &&
    [
      "admin.analytics.view",
      "admin.orders.view",
      "admin.companies.view",
      "admin.finance.view",
    ].every((code) => permissions.includes(code))
  );
}
