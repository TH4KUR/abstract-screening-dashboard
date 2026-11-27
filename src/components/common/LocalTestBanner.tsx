import { FlaskConical, RotateCcw } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useEventContext } from '../../hooks/useEventContext';
import {
  getLocalTestPersona,
  isLocalSandboxActive,
  LocalPersonaKey,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../testing/localSandbox';

export function LocalTestBanner() {
  const { revalidate } = useAuth();
  const { refreshEvents } = useEventContext();

  if (!isLocalSandboxActive()) return null;

  const currentPersona = getLocalTestPersona();

  const handleSwitchPersona = async (next: LocalPersonaKey) => {
    setLocalTestPersona(next);
    await revalidate();
    await refreshEvents();
  };

  const handleReset = async () => {
    resetLocalSandbox();
    await revalidate();
    await refreshEvents();
  };

  return (
    <div className="local-test-banner">
      <div className="local-test-banner-inner">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minWidth: 0 }}>
          <FlaskConical size={14} color="#32b8c6" style={{ flexShrink: 0 }} />
          <strong>LOCAL TEST SANDBOX</strong>
          <span className="local-test-banner-subtitle" style={{ opacity: 0.85 }}>
            (DEV ONLY) — Auth & backend simulated locally for UI navigation testing.
          </span>
        </div>

        <div className="local-test-banner-controls">
          <label htmlFor="local-persona-select" style={{ fontWeight: 600 }}>
            Role:
          </label>
          <select
            id="local-persona-select"
            aria-label="Local Sandbox Persona"
            className="local-test-banner-select"
            value={currentPersona}
            onChange={(e) => handleSwitchPersona(e.target.value as LocalPersonaKey)}
          >
            <option value="admin">Administrator (Full Access)</option>
            <option value="chronicles_team">Kakatiya Chronicles Team (Editorial Only)</option>
            <option value="judge">Judge (Blinded View)</option>
            <option value="team_head">Team Head (Oversight + Sidebar)</option>
            <option value="participant">Participant / Delegate (Prelims + Finals)</option>
            <option value="unauthorised">Unauthorised Account (Access Denied)</option>
          </select>
          <button
            type="button"
            className="local-test-banner-reset"
            onClick={handleReset}
          >
            <RotateCcw size={12} aria-hidden="true" /> Reset Data
          </button>
        </div>
      </div>
    </div>
  );
}

