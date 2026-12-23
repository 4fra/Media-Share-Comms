import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.danrejk.mediasharecomms",
  appName: "Media Share Comms",
  webDir: "../client/dist",
  server: {
    androidScheme: "https",
  },
  android: {
    backgroundColor: "#15181b",
    allowMixedContent: true,
  },
};

export default config;
