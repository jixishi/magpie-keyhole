// magpie-keyhole: a Magpie page plugin for the Keyhole inference engine.
// It starts a small read-only local HTTP service (default 127.0.0.1:3491) that
// serves the dashboard and collects Keyhole/engine/GPU metrics.
import { startServer } from "./lib/server.mjs";

let started = null;
function start(options) {
  if (!started) {
    started = startServer(options || {}).then((info) => {
      if (info && info.listening) console.log("[magpie-keyhole] listening on " + info.url);
      return info;
    }).catch((err) => {
      console.error("[magpie-keyhole] could not start:", err && err.message ? err.message : err);
      return null;
    });
  }
  return started;
}

export default {
  id: "magpie-keyhole",
  server: async (input, options) => {
    await start(options);
    return {};
  },
};
