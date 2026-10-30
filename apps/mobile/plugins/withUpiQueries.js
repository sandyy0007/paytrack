/**
 * Android 11+ package visibility: declare that PayTrack resolves `upi://` intents,
 * so the system can find installed UPI apps (Google Pay, PhonePe, Paytm, BHIM…).
 */
const { withAndroidManifest } = require('expo/config-plugins');

const WELL_KNOWN_PACKAGES = [
  'com.phonepe.app',
  'com.google.android.apps.nbu.paisa.user',
  'net.one97.paytm',
  'in.org.npci.upiapp',
  'com.dreamplug.androidapp',
  'in.amazon.mShop.android.shopping',
];

module.exports = function withUpiQueries(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.queries = manifest.queries || [];
    const json = JSON.stringify(manifest.queries);
    const hasScheme = json.includes('"android:scheme":"upi"');
    if (!hasScheme) {
      manifest.queries.push({
        intent: [
          {
            action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
            data: [{ $: { 'android:scheme': 'upi', 'android:host': 'pay' } }],
          },
        ],
      });
    }
    for (const pkg of WELL_KNOWN_PACKAGES) {
      if (!json.includes(pkg)) {
        manifest.queries.push({
          package: [{ $: { 'android:name': pkg } }],
        });
      }
    }
    return cfg;
  });
};
