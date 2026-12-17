import { z } from "zod";

// The production CSP blocks eval. Disable Zod JIT before any schema module loads.
z.config({ jitless: true });
