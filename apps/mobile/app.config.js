const fs = require('node:fs');
const path = require('node:path');
const baseConfig = require('./app.json');

/**
 * Dynamic Expo config extending `app.json` with environment-aware Firebase native
 * service files (`google-services.json` / `GoogleService-Info.plist`) and Google
 * OAuth Web Client ID without hardcoding secrets in tracked JSON.
 */
module.exports = ({ config } = {}) => {
  const expo = config && Object.keys(config).length > 0 ? config : baseConfig.expo || {};
  const localAndroidServices = path.join(__dirname, 'google-services.json');
  const localIosServices = path.join(__dirname, 'GoogleService-Info.plist');

  const androidGoogleServicesFile =
    process.env.GOOGLE_SERVICES_JSON ||
    (fs.existsSync(localAndroidServices) ? './google-services.json' : undefined);
  const iosGoogleServicesFile =
    process.env.GOOGLE_SERVICE_INFO_PLIST ||
    (fs.existsSync(localIosServices) ? './GoogleService-Info.plist' : undefined);

  return {
    ...expo,
    android: {
      ...(expo.android || {}),
      ...(androidGoogleServicesFile ? { googleServicesFile: androidGoogleServicesFile } : {}),
    },
    ios: {
      ...(expo.ios || {}),
      ...(iosGoogleServicesFile ? { googleServicesFile: iosGoogleServicesFile } : {}),
    },
    extra: {
      ...(expo.extra || {}),
      googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '',
    },
  };
};
