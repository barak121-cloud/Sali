// CI only: a test build of the app. OTA updates are off, so the emulator runs exactly the code
// of this commit and never downloads the published update.
const fs = require("fs");
const path = require("path");
const file = path.join(__dirname, "..", "app.json");
const app = JSON.parse(fs.readFileSync(file, "utf8"));
app.expo.updates = { ...(app.expo.updates ?? {}), enabled: false };
fs.writeFileSync(file, JSON.stringify(app, null, 2) + "\n");
console.log("updates disabled for the e2e build");
