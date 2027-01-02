// The shop and the back office live at two addresses. vercel.json holds the same back office address.
export const SHOP = process.env.SHOP_URL || 'https://www.geniusaviationlabs.com';
export const ADMIN_HOST = process.env.ADMIN_HOST || 'geniusaviationlabs.spmanagement.top';
export const isAdminHost = (host) => host === ADMIN_HOST;
export const isLocal = (host) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host); // both on one address while testing
