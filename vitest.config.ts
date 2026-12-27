import { configDefaults, defineConfig } from "vitest/config";

// El gateway de WhatsApp por QR (gateway/) es un proyecto Node aparte, con
// sus propias dependencias y pruebas.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "gateway/**"] },
});
