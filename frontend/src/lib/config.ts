export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1").replace(/\/$/, "");
/** Server-side (SSR/metadata) API URL – may be an internal network address. */
export const API_INTERNAL_URL = (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1").replace(/\/$/, "");
export const API_ORIGIN = (() => {
  try {
    return new URL(API_URL).origin;
  } catch {
    return "http://localhost:8000";
  }
})();
export const WS_URL = `${API_URL.replace(/^http/, "ws")}/ws`;
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
export const APP_NAME = "Chaska";
export const TAGLINE = "Your Craving. Your Budget. Your Choice.";
export const DISCLAIMER = "Always verify ingredients with the restaurant.";
export const TOKEN_KEY = "chaska.token";
export const LOCATION_KEY = "chaska.location";
