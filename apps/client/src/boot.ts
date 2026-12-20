// App start: pick the profile (profiles.ts), open its database, then start the
// background work that belongs to it (sync, account check, warm-up).

import { refreshAccount, refreshImpulses } from "./account";
import { closeProfiles, loadProfiles, rememberProfile, startProfile } from "./profiles";
import { refreshOtherProfilesReminders } from "./reminders";
import { getState, initStore, showProfiles } from "./store";
import { startSync } from "./sync";
import { startWarmup } from "./warmup";

export async function bootstrap(): Promise<void> {
  const list = await loadProfiles();
  const id = startProfile(list);
  showProfiles(list, id === null);
  if (id) await openProfile(id);
}

let started = false;

/** Opens a profile for this run (once; switching later reloads the app). */
export async function openProfile(id: string): Promise<void> {
  if (started) return;
  started = true;
  rememberProfile(id);
  await initStore(id);
  if (getState().error) return;
  void closeProfiles();
  startSync();
  startWarmup();
  void refreshAccount();
  void refreshImpulses();
  refreshOtherProfilesReminders();
}
