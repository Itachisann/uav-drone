import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { formatCoords, type GeoPoint } from '@/domain';

export const D_FLIGHT_MAP_URL = 'https://www.d-flight.it/web-app/';

/**
 * Copies flight coordinates to the clipboard and opens the official ENAC D-Flight portal
 * in an in-app SFSafariViewController.
 */
export async function openDFlightForPoint(point: GeoPoint): Promise<string> {
  const coords = formatCoords(point, 5);
  await Clipboard.setStringAsync(coords);
  await WebBrowser.openBrowserAsync(D_FLIGHT_MAP_URL, {
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
  });
  return coords;
}

export async function openOfficialSpecsUrl(url: string): Promise<void> {
  await WebBrowser.openBrowserAsync(url, {
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
  });
}
