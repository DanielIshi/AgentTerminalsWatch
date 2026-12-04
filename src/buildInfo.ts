/**
 * Build-Stand, zur Bauzeit von vite.config.ts eingesetzt. Web-Footer, Info-Kachel und
 * OTA-Vergleich lesen genau diese eine Stelle; die APK traegt denselben Hash als
 * versionName (scripts/release.sh baut beide aus demselben Commit).
 */
declare const __APP_COMMIT__: string;
declare const __APP_BUILT__: string;

export const APP_COMMIT: string = typeof __APP_COMMIT__ !== "undefined" ? __APP_COMMIT__ : "dev";
export const APP_BUILT: string = typeof __APP_BUILT__ !== "undefined" ? __APP_BUILT__ : "";

/**
 * Laufzeitzustand, den useOta setzt und der Sprach-Client als ?ota=<zustand> an jede Anfrage haengt
 * (Server-Log zeigt dann, warum eine APK auf altem Stand bleibt). Leer = noch unbekannt.
 */
export const laufzeit: { ota: string } = { ota: "" };
