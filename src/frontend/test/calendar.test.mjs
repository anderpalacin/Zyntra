// Pruebas del .ics. Ejecutar con: npm test (Node 23.6+ importa calendar.ts directamente, quitando los tipos).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs } from '../src/calendar.ts';

const NOW = new Date('2026-12-07T10:00:00Z');
const concert = (overrides = {}) => ({
  id: 1325,
  name: 'Jay Wheeler',
  artist: 'Jay Wheeler',
  venue: 'Bizkaia Arena BEC',
  city: 'Bilbao',
  date: '2026-12-10T21:00:00+01:00',
  price: 45,
  image_url: null,
  url: 'https://www.ticketmaster.es/event/123',
  ...overrides,
});
const unfold = (ics) => ics.replace(/\r\n /g, '');

test('un concierto con hora: inicio en UTC y 3 horas de duración', () => {
  const ics = buildIcs([concert()], NOW);
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'todas las líneas terminan en CRLF');
  assert.match(ics, /\r\nDTSTART:20261210T200000Z\r\n/);
  assert.match(ics, /\r\nDTEND:20261210T230000Z\r\n/);
  assert.match(ics, /\r\nUID:zyntra-event-1325@zyntra\r\n/);
  assert.match(ics, /\r\nDTSTAMP:20261207T100000Z\r\n/);
  assert.match(ics, /\r\nLOCATION:Bizkaia Arena BEC\\, Bilbao\r\n/);
  assert.match(ics, /\r\nURL:https:\/\/www\.ticketmaster\.es\/event\/123\r\n/);
});

test('a las 00:00 de Madrid (hora desconocida) es un evento de día completo', () => {
  const ics = buildIcs([concert({ date: '2026-12-31T00:00:00+01:00' })], NOW);
  assert.match(ics, /\r\nDTSTART;VALUE=DATE:20261231\r\n/);
  assert.match(ics, /\r\nDTEND;VALUE=DATE:20270101\r\n/); // cambia de año bien
  assert.match(unfold(ics), /Time to be confirmed/);
});

test('en verano usa la hora de Madrid (UTC+2)', () => {
  const ics = buildIcs([concert({ date: '2027-07-10T22:30:00+02:00' })], NOW);
  assert.match(ics, /\r\nDTSTART:20270710T203000Z\r\n/);
});

test('escapa comas, punto y coma, barras y saltos de línea', () => {
  const ics = unfold(buildIcs([concert({ name: 'Rock; Pop, y más\\ "en vivo"\nBilbao' })], NOW));
  assert.match(ics, /\r\nSUMMARY:Rock\\; Pop\\, y más\\\\ "en vivo"\\nBilbao\r\n/);
});

test('parte las líneas largas en 75 bytes sin romper caracteres', () => {
  const name = 'Concierto de la Orquesta Sinfónica de Euskadi: Ñañaña en el Palacio Euskalduna — ¡último día! 🎶'.repeat(2);
  const ics = buildIcs([concert({ name })], NOW);
  for (const line of ics.split('\r\n')) {
    assert.ok(new TextEncoder().encode(line).length <= 75, `línea demasiado larga: ${line}`);
  }
  assert.ok(!ics.includes('\uFFFD'));
  assert.match(unfold(ics), new RegExp(`SUMMARY:${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\r\n`));
});

test('varios conciertos en un solo calendario y sin URL opcional', () => {
  const ics = buildIcs([concert(), concert({ id: 2, url: null })], NOW);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.equal(ics.match(/\r\nURL:/g).length, 1);
});
