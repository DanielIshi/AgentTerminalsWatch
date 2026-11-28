import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.spocky.agentterminals",
  appName: "AgentTerminalsWatch",
  webDir: "dist",
  plugins: {
    // Selbst gehostetes OTA (src/ota): Der Code laedt und aktiviert selbst, damit ein laufendes
    // Gespraech nicht abbricht. Das Plugin sorgt fuer Pruefsumme und automatischen Rollback,
    // wenn das neue Bundle nicht innerhalb von appReadyTimeout "bereit" meldet.
    CapacitorUpdater: {
      autoUpdate: false,
      appReadyTimeout: 15000,
      resetWhenUpdate: true,
    },
  },
  // Fassade im Tailscale-Netz laeuft ueber http (GH#4949): die https-WebView braucht dafuer Mixed Content
  // und Cleartext. Nativ, wirkt erst mit der naechsten APK, nicht per OTA.
  android: { allowMixedContent: true },
  server: {
    cleartext: true,
    // For development: point to the local API server.
    // Remove or override for production APK.
    androidScheme: "https",
  },
};

export default config;
