// Page chunks, loaded lazily. Kept in their own module so the nav can preload a page on hover and the
// app can load every page in the background once idle (switching tabs is then instant).
export const PAGES = {
  home: () => import("../pages/Home").then((m) => ({ default: m.HomePage })),
  // Home's charts (the chart library is most of Home's weight) load beside the numbers, not before them.
  homeCharts: () => import("../pages/HomeCharts"),
  inbox: () => import("../pages/Inbox"),
  contacts: () => import("../pages/Contacts"),
  automations: () => import("../pages/Automations"),
  builder: () => import("../pages/Builder"),
  broadcasts: () => import("../pages/Broadcasts"),
  ai: () => import("../pages/AIStudio"),
  settings: () => import("../pages/Settings"),
  integrations: () => import("../pages/Integrations"),
};
export type PageKey = keyof typeof PAGES;

// Home's main data call. Shared so the app can start it at boot, before Home's code has loaded.
export type HomeRange = "7d" | "30d" | "90d";
export const homeRange = (): HomeRange => {
  const r = localStorage.getItem("ac_home_range");
  return r === "7d" || r === "90d" ? r : "30d";
};
export const overviewPath = (range: HomeRange = homeRange()) => `/dashboard/overview?range=${range}&tz=${-new Date().getTimezoneOffset()}`;
