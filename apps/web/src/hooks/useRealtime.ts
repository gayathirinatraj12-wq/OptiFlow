import { SocketEvent, type EventEnvelope } from '@optiflow/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL } from '../api/client';
import { useAuth } from '../auth/AuthContext';

/**
 * Subscribes to server events and invalidates the matching queries. Events are hints only:
 * after any (re)connect every query is refetched from the authoritative API (PRD §10).
 */
export function useRealtime() {
  const { client, user } = useAuth();
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const token = client.current?.accessToken;
    if (!user || !token) return;
    // The server closes sockets when the access token expires; reconnect with the current one.
    const socket = io(API_URL, {
      auth: (cb) => cb({ token: client.current?.accessToken ?? token }),
      transports: ['websocket'],
    });
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect')
        void client.refresh().then((ok) => {
          if (ok && client.current) socket.connect();
        });
    });
    socket.on('connect', () => {
      setConnected(true);
      void qc.invalidateQueries();
    });
    socket.on('disconnect', () => setConnected(false));
    const on = (event: string, keys: string[][]) =>
      socket.on(event, (e: EventEnvelope) => {
        for (const key of keys) void qc.invalidateQueries({ queryKey: key });
        void qc.invalidateQueries({ queryKey: [key0(event), e.entityId] });
      });
    on(SocketEvent.PLAN_PROGRESS, [['plans']]);
    on(SocketEvent.PLAN_READY, [['plans'], ['analytics']]);
    on(SocketEvent.PLAN_FAILED, [['plans']]);
    on(SocketEvent.TRIP_UPDATED, [['trips'], ['orders'], ['analytics']]);
    on(SocketEvent.INVENTORY_CHANGED, [['inventory'], ['analytics']]);
    return () => {
      socket.close();
    };
  }, [client, user, qc]);

  return connected;
}

const key0 = (event: string) =>
  event.startsWith('plan') ? 'plan' : event.startsWith('trip') ? 'trip' : 'inventory';
