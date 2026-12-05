// Mapa interactivo de la sala: Leaflet + teselas de OpenStreetMap (sin clave de API).
// Se carga con lazy() desde el detalle del evento, así Leaflet no pesa en el resto de la app.
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { VenueLocation } from '../types';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// Chincheta propia (HTML + CSS): el icono por defecto de Leaflet usa imágenes que el empaquetador no encuentra.
const pin = L.divIcon({
  className: 'venue-pin',
  html: '<span class="venue-pin-dot"></span>',
  iconSize: [34, 34],
  iconAnchor: [17, 34],
  popupAnchor: [0, -30],
});

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export default function VenueMap({ location }: { location: VenueLocation }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const exact = location.precision === 'venue';
    const point: L.LatLngExpression = [location.latitude, location.longitude];
    const map = L.map(ref.current, {
      center: point,
      zoom: exact ? 16 : 13,
      scrollWheelZoom: false, // que la rueda siga desplazando la página; se activa al hacer clic en el mapa
    });
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
    map.on('click focus', () => map.scrollWheelZoom.enable());
    map.on('mouseout blur', () => map.scrollWheelZoom.disable());

    if (exact) {
      const lines = [`<strong>${escapeHtml(location.venue)}</strong>`];
      if (location.address) lines.push(escapeHtml(location.address));
      L.marker(point, { icon: pin, title: location.venue, keyboard: true }).addTo(map).bindPopup(lines.join('<br>'));
    } else {
      // Sin la sala exacta: se marca la zona de la ciudad, no un punto que podría ser falso.
      L.circle(point, { radius: 900, color: '#8f6446', weight: 2, fillColor: '#b28565', fillOpacity: 0.18 }).addTo(map);
    }

    return () => {
      map.remove();
    };
  }, [location]);

  return <div ref={ref} className="venue-map" role="region" aria-label={`Map: ${location.venue}, ${location.city}`} />;
}
