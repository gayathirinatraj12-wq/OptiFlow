import 'leaflet/dist/leaflet.css';
import { useState } from 'react';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip } from 'react-leaflet';

export interface MapRoute {
  id: string;
  label: string;
  path: [number, number][];
  stops: { label: string; position: [number, number] }[];
}

const colours = ['#2563eb', '#16a34a', '#dc2626', '#9333ea', '#ea580c', '#0891b2', '#ca8a04', '#db2777'];

/**
 * Route map with a table alternative (PRD §11). The table shows the same information for
 * keyboard and screen-reader users, or when map tiles are unavailable.
 */
export function RouteMap({
  routes,
  markers = [],
  height = 360,
}: {
  routes: MapRoute[];
  markers?: { label: string; position: [number, number]; colour?: string }[];
  height?: number;
}) {
  const [view, setView] = useState<'map' | 'table'>('map');
  const all = [...routes.flatMap((r) => r.path), ...markers.map((m) => m.position)];
  const center: [number, number] = all.length
    ? [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length]
    : [0, 0];

  return (
    <section className="map-panel" aria-label="Routes">
      <div className="toggle" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'map'} onClick={() => setView('map')}>
          Map
        </button>
        <button type="button" role="tab" aria-selected={view === 'table'} onClick={() => setView('table')}>
          Table
        </button>
      </div>
      {view === 'map' ? (
        all.length === 0 ? (
          <div className="state state-empty">No routes to show.</div>
        ) : (
          <MapContainer center={center} zoom={13} style={{ height }} scrollWheelZoom={false}>
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {routes.map((r, i) => (
              <Polyline key={r.id} positions={r.path} pathOptions={{ color: colours[i % colours.length], weight: 4 }}>
                <Tooltip>{r.label}</Tooltip>
              </Polyline>
            ))}
            {routes.flatMap((r, i) =>
              r.stops.map((s, k) => (
                <CircleMarker key={`${r.id}-${k}`} center={s.position} radius={6} pathOptions={{ color: colours[i % colours.length] }}>
                  <Tooltip>{s.label}</Tooltip>
                </CircleMarker>
              )),
            )}
            {markers.map((m, k) => (
              <CircleMarker key={`m-${k}`} center={m.position} radius={8} pathOptions={{ color: m.colour ?? '#111827', fillOpacity: 0.8 }}>
                <Tooltip>{m.label}</Tooltip>
              </CircleMarker>
            ))}
          </MapContainer>
        )
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Route</th>
              <th>Stop</th>
              <th>Latitude</th>
              <th>Longitude</th>
            </tr>
          </thead>
          <tbody>
            {routes.flatMap((r) =>
              r.stops.map((s, k) => (
                <tr key={`${r.id}-${k}`}>
                  <td>{r.label}</td>
                  <td>{s.label}</td>
                  <td>{s.position[0].toFixed(5)}</td>
                  <td>{s.position[1].toFixed(5)}</td>
                </tr>
              )),
            )}
            {markers.map((m, k) => (
              <tr key={`m-${k}`}>
                <td>—</td>
                <td>{m.label}</td>
                <td>{m.position[0].toFixed(5)}</td>
                <td>{m.position[1].toFixed(5)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
