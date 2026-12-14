// Android 12+ copies app data to a new phone (device-to-device transfer) even when
// allowBackup is false. Sali's SQLite file holds the basket, the address and the chat, which
// stay on this phone only (CLAUDE.md rule 2), so cloud backup and device transfer exclude
// everything. Local config plugin; no dependency beyond Expo's own config-plugins.
const { withAndroidManifest, withDangerousMod, AndroidConfig } = require("expo/config-plugins");
const fs = require("fs");
const path = require("path");

const RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="root" />
    <exclude domain="file" />
    <exclude domain="database" />
    <exclude domain="sharedpref" />
    <exclude domain="external" />
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" />
    <exclude domain="file" />
    <exclude domain="database" />
    <exclude domain="sharedpref" />
    <exclude domain="external" />
  </device-transfer>
</data-extraction-rules>
`;

const BACKUP = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
  <exclude domain="root" path="." />
  <exclude domain="file" path="." />
  <exclude domain="database" path="." />
  <exclude domain="sharedpref" path="." />
  <exclude domain="external" path="." />
</full-backup-content>
`;

module.exports = function withNoDataExtraction(config) {
  config = withAndroidManifest(config, (c) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    app.$["android:allowBackup"] = "false";
    app.$["android:dataExtractionRules"] = "@xml/sali_data_extraction_rules";
    app.$["android:fullBackupContent"] = "@xml/sali_backup_rules";
    return c;
  });
  return withDangerousMod(config, [
    "android",
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "sali_data_extraction_rules.xml"), RULES);
      fs.writeFileSync(path.join(dir, "sali_backup_rules.xml"), BACKUP);
      return c;
    },
  ]);
};
