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
  server: {
    // For development: point to the local API server.
    // Remove or override for production APK.
    androidScheme: "https",
  },
};

export default config;
