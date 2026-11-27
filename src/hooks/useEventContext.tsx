import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { fetchAccessibleEvents } from '../services/eventService';
import { EventRecord, SubmissionRound } from '../types/domain';
import { useAuth } from './useAuth';

interface EventContextValue {
  events: EventRecord[];
  selectedEventId: string;
  selectedEvent: EventRecord | null;
  selectedRound: SubmissionRound;
  loadingEvents: boolean;
  setSelectedEventId: (id: string) => void;
  setSelectedRound: (round: SubmissionRound) => void;
  refreshEvents: () => Promise<void>;
}

const EventContext = createContext<EventContextValue | null>(null);

export function EventProvider({ children }: { children: React.ReactNode }) {
  const { authorised } = useAuth();
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [selectedEventId, setSelectedEventIdState] = useState<string>(
    () => localStorage.getItem('selected_event_id') ?? '',
  );
  const [selectedRound, setSelectedRound] = useState<SubmissionRound>('prelims');
  const [loadingEvents, setLoadingEvents] = useState(false);

  const refreshEvents = useCallback(async () => {
    if (!authorised) {
      setEvents([]);
      return;
    }
    setLoadingEvents(true);
    try {
      const list = await fetchAccessibleEvents();
      setEvents(list);
      setSelectedEventIdState((prev) => {
        if (prev && list.some((e) => e.id === prev)) return prev;
        return list[0]?.id ?? '';
      });
    } finally {
      setLoadingEvents(false);
    }
  }, [authorised]);

  useEffect(() => {
    refreshEvents();
  }, [refreshEvents]);

  const setSelectedEventId = useCallback((id: string) => {
    setSelectedEventIdState(id);
    localStorage.setItem('selected_event_id', id);
    setSelectedRound('prelims');
  }, []);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? null,
    [events, selectedEventId],
  );

  useEffect(() => {
    if (selectedEvent && selectedEvent.round_mode === 'single_round' && selectedRound !== 'prelims') {
      setSelectedRound('prelims');
    }
  }, [selectedEvent, selectedRound]);

  return (
    <EventContext.Provider
      value={{
        events,
        selectedEventId,
        selectedEvent,
        selectedRound,
        loadingEvents,
        setSelectedEventId,
        setSelectedRound,
        refreshEvents,
      }}
    >
      {children}
    </EventContext.Provider>
  );
}

export function useEventContext(): EventContextValue {
  const ctx = useContext(EventContext);
  if (!ctx) throw new Error('useEventContext must be used inside EventProvider');
  return ctx;
}

