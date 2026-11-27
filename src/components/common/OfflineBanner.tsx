import { WifiOff } from 'lucide-react';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';

export function OfflineBanner() {
  const online = useNetworkStatus();
  if (online) return null;

  return (
    <div
      role="status"
      style={{
        background: '#721c24',
        color: '#ffffff',
        padding: '10px 16px',
        fontSize: '13px',
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px',
      }}
    >
      <WifiOff size={16} />
      <span>
        You are currently offline. An active internet connection is required to submit abstracts,
        preview documents, or save evaluations.
      </span>
    </div>
  );
}

