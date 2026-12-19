#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const CATALOG_PATH = path.resolve('catalog/dji-drones.json');
const REPORT_PATH = path.resolve('catalog/report.md');

async function fetchText(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'UAVDroneCatalogBot/1.0 (+https://github.com/Itachisann/uav-drone)',
      Accept: 'text/html,application/xhtml+xml',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

function parseWindMs(html) {
  const m = html.match(/Max Wind Speed Resistance[\s\S]{0,300}?(\d+(?:\.\d+)?)\s*m\/s/i);
  return m ? Number(m[1]) : null;
}

function parseWeightG(html) {
  const m = html.match(/Takeoff Weight[\s\S]{0,300}?(?:&lt;|<)?\s*(\d+(?:\.\d+)?)\s*g/i);
  return m ? Math.round(Number(m[1])) : null;
}

function parseTempRange(html) {
  const m = html.match(/Operating Temperature[\s\S]{0,300}?(-?\d+)\s*°?\s*(?:to|–|-)\s*(\d+)\s*°?\s*C/i);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

async function main() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const today = new Date().toISOString().slice(0, 10);
  const lines = ['# Report sync catalogo DJI', '', `Data: ${today}`, ''];

  let changed = 0;

  for (const drone of catalog.drones) {
    try {
      const html = await fetchText(drone.sourceUrl);
      const wind = parseWindMs(html);
      const weight = parseWeightG(html);
      const temp = parseTempRange(html);

      const updates = [];
      if (wind != null && wind !== drone.maxWindResistanceMs) {
        updates.push(`wind: ${drone.maxWindResistanceMs} -> ${wind} m/s`);
        drone.maxWindResistanceMs = wind;
      }
      if (weight != null && weight !== drone.takeoffWeightG) {
        updates.push(`weight: ${drone.takeoffWeightG} -> ${weight} g`);
        drone.takeoffWeightG = weight;
      }
      if (
        temp != null &&
        (temp[0] !== drone.operatingTempC[0] || temp[1] !== drone.operatingTempC[1])
      ) {
        updates.push(`temp: ${drone.operatingTempC.join('..')} -> ${temp.join('..')} °C`);
        drone.operatingTempC = temp;
      }

      if (updates.length > 0) {
        changed += 1;
        drone.verifiedAt = today;
        lines.push(`- **${drone.name}**: ${updates.join(', ')}`);
      } else {
        lines.push(`- ${drone.name}: invariato`);
      }
    } catch (err) {
      lines.push(`- ${drone.name}: mantenuti valori precedenti (${err.message})`);
    }
    await new Promise((r) => setTimeout(r, 1200));
  }

  if (changed > 0) {
    catalog.updatedAt = today;
    fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n');
  }
  fs.writeFileSync(REPORT_PATH, lines.join('\n') + '\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
