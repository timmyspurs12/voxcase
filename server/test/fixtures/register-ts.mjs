/**
 * Test-only loader for child processes: lets Node 26 run the TypeScript
 * sources directly (built-in type stripping) by resolving the ".js" import
 * specifiers used in src/ to their ".ts" files. Not used by the server.
 */
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.endsWith(".ts")) {
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      }
      throw error;
    }
  },
});
