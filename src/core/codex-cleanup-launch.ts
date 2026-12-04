import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';

/** Freeze the install identity plus its named launch entry. Cleanup prefers
 * the entry while it still points to this install, falling back to the frozen
 * target when a temporary alias disappears. Never search PATH again. */
export function freezeCodexCleanupLaunch(
  cliId: string, bin: string, args: readonly string[], codexHome: string,
): { codexBin: string; codexHome: string; codexLaunchEntry: string } | undefined {
  const index = args.indexOf('--codex-bin');
  const native = cliId === 'codex' ? bin : cliId === 'codex-app' && index >= 0 ? args[index + 1] : undefined;
  if (!native) return undefined;
  if (!isAbsolute(native) || !isAbsolute(codexHome)) throw new Error('Codex cleanup launch paths must be absolute');
  return { codexBin: realpathSync(native), codexHome, codexLaunchEntry: native };
}
