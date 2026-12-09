// Map location picker for the settings form (007 R4.9, R4.10). Progressive enhancement:
// without Leaflet (or without tiles) the latitude/longitude inputs keep working alone.

type LatLng = { lat: number; lng: number; wrap(): LatLng };
type Layer = { addTo(map: LMap): Layer };
type Marker = Layer & { setLatLng(p: [number, number]): Marker; getLatLng(): LatLng; on(ev: "dragend", fn: () => void): void };
type Circle = Layer & { setLatLng(p: [number, number]): Circle; setRadius(m: number): Circle };
type LMap = {
  setView(center: [number, number], zoom: number): LMap;
  panTo(center: [number, number]): LMap;
  on(ev: "click", fn: (e: { latlng: LatLng }) => void): void;
};
type Leaflet = {
  map(el: HTMLElement): LMap;
  tileLayer(url: string, opts: Record<string, unknown>): Layer;
  marker(p: [number, number], opts: Record<string, unknown>): Marker;
  circle(p: [number, number], opts: Record<string, unknown>): Circle;
  divIcon(opts: Record<string, unknown>): unknown;
};

declare global {
  interface Window {
    L?: Leaflet;
  }
}

const RADIUS_FIELD = "screens.flights.settings.radius_km"; // flights screen type (002 design)

function field(name: string): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(`input[name="${CSS.escape(name)}"]`);
}

function setup(el: HTMLElement, L: Leaflet): void {
  const path = el.dataset.mapFor;
  const lat = field(`${path}.lat`);
  const lon = field(`${path}.lon`);
  if (!lat || !lon) return;
  const radius = field(RADIUS_FIELD);

  const current = (): [number, number] => [Number(lat.value) || 0, Number(lon.value) || 0];
  el.hidden = false;
  el.parentElement?.querySelector<HTMLElement>(".map-hint")?.removeAttribute("hidden");

  const map = L.map(el).setView(current(), radius ? 10 : 11);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  const marker = L.marker(current(), {
    draggable: true,
    keyboard: true,
    title: "Device location",
    icon: L.divIcon({ className: "map-pin", iconSize: [18, 18] }),
  }).addTo(map) as Marker;
  // Shows the flight watch area when the flights screen type exists (007 R4.9).
  const circle = radius
    ? (L.circle(current(), { radius: Number(radius.value) * 1000, weight: 1, fillOpacity: 0.08 }).addTo(map) as Circle)
    : undefined;

  const place = (p: [number, number], fromMap: boolean) => {
    marker.setLatLng(p);
    circle?.setLatLng(p);
    if (fromMap) {
      lat.value = p[0].toFixed(5);
      lon.value = p[1].toFixed(5);
    } else {
      map.panTo(p);
    }
  };

  marker.on("dragend", () => {
    const p = marker.getLatLng().wrap();
    place([p.lat, p.lng], true);
  });
  map.on("click", (e) => {
    const p = e.latlng.wrap();
    place([p.lat, p.lng], true);
  });
  for (const input of [lat, lon]) {
    input.addEventListener("change", () => {
      const [a, b] = current();
      if (Math.abs(a) <= 90 && Math.abs(b) <= 180) place([a, b], false);
    });
  }
  radius?.addEventListener("change", () => circle?.setRadius(Number(radius.value) * 1000));
}

const L = window.L;
if (L) {
  for (const el of document.querySelectorAll<HTMLElement>("[data-map-for]")) setup(el, L);
}

export {};
