// Exportar conciertos a calendario (.ics, RFC 5545): Google Calendar, Apple Calendar, Outlook...
// Se genera en el navegador con los datos que ya tenemos; no hace falta backend.
import type { ConcertEvent } from './types';

const TZ = 'Europe/Madrid';
const DURATION_HOURS = 3; // no sabemos cuándo acaba: una duración razonable para un concierto

// Hora de Madrid del concierto. Las 00:00 es "sin hora": Kulturklik sin horario o Ticketmaster sin localTime.
function madridParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return { y: get('year'), m: get('month'), d: get('day'), hour: get('hour'), minute: get('minute') };
}

const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); // 20271210T200000Z

const nextDay = (y: string, m: string, d: string) => {
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d) + 1));
  return date.toISOString().slice(0, 10).replace(/-/g, '');
};

// Texto de una propiedad: se escapan \ ; , y los saltos de línea.
const escape = (text: string) =>
  text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// Líneas de como mucho 75 bytes en UTF-8; las siguientes empiezan con un espacio. No parte caracteres (ñ, á, emojis).
function fold(line: string): string {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    const limit = out.length === 0 ? 75 : 74; // las de continuación ya llevan el espacio inicial
    if (bytes + size > limit) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

function vevent(event: ConcertEvent, now: Date): string[] {
  const start = new Date(event.date);
  const { y, m, d, hour, minute } = madridParts(start);
  const allDay = hour === '00' && minute === '00';
  const when = allDay
    ? [`DTSTART;VALUE=DATE:${y}${m}${d}`, `DTEND;VALUE=DATE:${nextDay(y, m, d)}`]
    : [`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(new Date(start.getTime() + DURATION_HOURS * 3_600_000))}`];
  const artist = event.artist && event.artist !== event.name ? `${event.artist}\n` : '';
  const description = `${artist}${event.url ? `Tickets: ${event.url}\n` : ''}${allDay ? 'Time to be confirmed.\n' : ''}Saved with Zyntra`;
  return [
    'BEGIN:VEVENT',
    `UID:zyntra-event-${event.id}@zyntra`, // mismo UID: al importarlo otra vez se actualiza en lugar de duplicarse
    `DTSTAMP:${utcStamp(now)}`,
    ...when,
    `SUMMARY:${escape(event.name)}`,
    `LOCATION:${escape(`${event.venue}, ${event.city}`)}`,
    `DESCRIPTION:${escape(description)}`,
    ...(event.url ? [`URL:${event.url}`] : []),
    'END:VEVENT',
  ];
}

export function buildIcs(events: ConcertEvent[], now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Zyntra//Concerts//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events.flatMap((e) => vevent(e, now)),
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

const slug = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) ||
  'concert';

/** Descarga un .ics con uno o varios conciertos; el sistema lo abre con su app de calendario. */
export function downloadIcs(events: ConcertEvent[], filename = events.length === 1 ? slug(events[0].name) : 'zyntra-agenda') {
  const blob = new Blob([buildIcs(events)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
