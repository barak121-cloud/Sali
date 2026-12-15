// CI only: after `eas init`, point expo-updates at this project's EAS Update URL.
// JS changes then reach the installed APK without a new build (same runtime version).
const fs = require("fs");
const path = require("path");
const file = path.join(__dirname, "..", "app.json");
const app = JSON.parse(fs.readFileSync(file, "utf8"));
const projectId = app.expo?.extra?.eas?.projectId;
if (!projectId) {
  console.error("No extra.eas.projectId in app.json. Run `eas init` first.");
  process.exit(1);
}
app.expo.runtimeVersion = { policy: "appVersion" };
// Merge: keep checkAutomatically from app.json (WIFI_ONLY: on mobile data the app asks first).
app.expo.updates = { checkAutomatically: "WIFI_ONLY", ...app.expo.updates, url: `https://u.expo.dev/${projectId}`, fallbackToCacheTimeout: 0 };
fs.writeFileSync(file, JSON.stringify(app, null, 2) + "\n");
console.log(`expo-updates -> ${app.expo.updates.url}`);
