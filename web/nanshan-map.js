import { t } from './i18n.js';

// Simplified WGS84 geometry from OpenStreetMap ways 249650768 (garden) and 412587731 (road).
const garden = [
  [29.5590804, 106.6246655], [29.5591728, 106.6213539], [29.5589729, 106.6211647],
  [29.5586546, 106.6208458], [29.5584121, 106.6204415], [29.5589737, 106.6198963],
  [29.5592101, 106.6199674], [29.5600362, 106.6187346], [29.5600384, 106.6180841],
  [29.5595738, 106.6169728], [29.5592427, 106.6166808], [29.5587841, 106.6168649],
  [29.5583788, 106.6182521], [29.5575649, 106.6187459], [29.5575228, 106.6193379],
  [29.5569851, 106.6210424], [29.5564659, 106.6224694], [29.5563546, 106.6235855],
  [29.5561687, 106.6246171], [29.5562548, 106.6253893], [29.5564843, 106.6259236],
  [29.5570741, 106.6268440], [29.5571614, 106.6275558], [29.5566885, 106.6286101],
  [29.5565713, 106.6300757], [29.5573090, 106.6307728], [29.5579020, 106.6302128],
  [29.5583285, 106.6295320], [29.5588136, 106.6290148], [29.5596139, 106.6298746],
  [29.5598121, 106.6297671], [29.5597029, 106.6294007], [29.5601447, 106.6290355],
  [29.5608163, 106.6291161], [29.5612649, 106.6286630], [29.5602245, 106.6272405],
  [29.5602448, 106.6270179], [29.5598646, 106.6262120], [29.5595922, 106.6260515],
  [29.5594153, 106.6259434], [29.5592798, 106.6256255], [29.5592295, 106.6254443],
];
const parkRoad = [
  [29.5613282, 106.6154788], [29.5611322, 106.6153447], [29.5607963, 106.6153555],
  [29.5602636, 106.6154673], [29.5599841, 106.6155760], [29.5597872, 106.6157195],
  [29.5592832, 106.6162104], [29.5584081, 106.6165443], [29.5575304, 106.6175092],
  [29.5574402, 106.6177134], [29.5574089, 106.6192818], [29.5572220, 106.6196674],
  [29.5569575, 106.6206351], [29.5565641, 106.6219764], [29.5563220, 106.6230008],
  [29.5564508, 106.6233779], [29.5565768, 106.6235724], [29.5569488, 106.6238126],
  [29.5571540, 106.6240028], [29.5574599, 106.6244258], [29.5576093, 106.6245259],
  [29.5577229, 106.6245287], [29.5582525, 106.6243014], [29.5584568, 106.6243202],
  [29.5589965, 106.6244785], [29.5591058, 106.6245712], [29.5592087, 106.6249174],
  [29.5593302, 106.6255762], [29.5594927, 106.6258321], [29.5597827, 106.6260049],
  [29.5599663, 106.6262215], [29.5601716, 106.6266680], [29.5603134, 106.6269280],
  [29.5603361, 106.6270687], [29.5603132, 106.6272428], [29.5600858, 106.6276319],
];

const center = { latitude: 29.5587, longitude: 106.6232 };
const longitudeFactor = Math.cos(center.latitude * Math.PI / 180);
const scale = 24500;
const project = ([lat, lon]) => [
  200 + (lon - center.longitude) * longitudeFactor * scale,
  104 - (lat - center.latitude) * scale,
];
const position = ({ latitude, longitude }) => project([latitude, longitude]);
const xy = (point) => point.map((n) => n.toFixed(2)).join(',');
const points = (geometry) => geometry.map((point) => xy(project(point))).join(' ');
const svgBase = `
  <rect width="400" height="208" fill="#f2efe8"/>
  <polygon points="${points(garden)}" fill="#cfe6cc" stroke="#83a681" stroke-width="1"/>
  <polyline points="${points(parkRoad)}" fill="none" stroke="#cbb99a" stroke-width="6" stroke-linejoin="round"/>
  <polyline points="${points(parkRoad)}" fill="none" stroke="#fff3d4" stroke-width="4" stroke-linejoin="round"/>`;

export function mapSvg(map, { mode = 'map', progress = 0, destinationId, esc }) {
  const { source_id: sourceId, junction, locations } = map;
  const start = position(locations.find((loc) => loc.id === sourceId));
  const end = position(junction);
  const handover = mode === 'arrived' || mode === 'onfoot';
  const targets = locations.filter((loc) => loc.id !== sourceId);
  const paths = mode === 'confirm' ? [] : targets.filter((loc) =>
    destinationId == null ? loc.open : loc.id === destinationId);
  const positionAt = (t) => start.map((value, i) => value + (end[i] - value) * t);
  const markers = targets.map((loc) => {
    const [x, y] = position(loc);
    const selected = loc.id === destinationId;
    return `<g class="gate-marker${selected ? ' selected' : ''}" transform="translate(${xy([x, y])})">
        <title>${esc(t(loc.title))}${loc.open ? '' : t(' (closed in demo)')}</title>
        ${selected ? '<circle r="9" fill="none" stroke="#0f6b52" stroke-width="2"/>' : ''}
        <circle r="5" fill="${loc.open ? '#0f6b52' : '#74838a'}" stroke="#fff" stroke-width="1.5"/>
        <text class="map-gate-label" y="-13" text-anchor="middle">${esc(t(loc.title))}${loc.open ? '' : t(' (closed)')}</text>
      </g>`;
  }).join('');

  const gates = targets.map((loc) => t(loc.title)).join(t(' and '));
  return `<svg viewBox="0 0 400 208" role="img" aria-label="${esc(t('Nanshan Botanical Garden: {gates}', { gates }))}">
      ${svgBase}
      <text class="map-caption" x="16" y="22">${t('Nanshan Botanical Garden')}</text>
      <text class="map-caption" x="22" y="192">${t('Nanshan Park Road')}</text>
      <text class="map-caption" x="378" y="22" text-anchor="middle">${t('↑ N')}</text>
      ${paths.map((loc) => `<path class="map-foot-route" d="M${xy(end)} L${xy(position(loc))}"/>`).join('')}
      <path d="M${xy(start)} L${xy(end)}" stroke="#0f766e" stroke-width="4" stroke-linecap="round"/>
      <rect x="${start[0] - 4}" y="${start[1] - 4}" width="8" height="8" rx="2" fill="#0d5560" stroke="#fff"/>
      <circle cx="${end[0]}" cy="${end[1]}" r="4" fill="${handover ? '#0f766e' : '#fff'}" stroke="${handover ? '#fff' : '#0f766e'}" stroke-width="1.5"/>
      ${markers}
      ${mode === 'moving' ? `<g transform="translate(${xy(positionAt(Math.max(0, Math.min(1, progress))))})"><circle r="6" fill="#fff" stroke="#0f766e" stroke-width="1.5"/><circle r="2.5" fill="#0f766e"/></g>` : ''}
    </svg>
    <div class="map-credit"><span>${t('Simulated routes · not for navigation')}</span><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">${t('© OpenStreetMap contributors')}</a></div>`;
}
