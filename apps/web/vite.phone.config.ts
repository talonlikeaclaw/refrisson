import { mergeConfig } from "vite";
import base from "./vite.config";

export default mergeConfig(base, {
  server: {
    host: "127.0.0.1",
    allowedHosts: ["endeavouros.tail56f1e1.ts.net"],
    hmr: { protocol: "wss", clientPort: 8443 },
  },
});
