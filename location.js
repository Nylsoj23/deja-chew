// One location reading at a time. Never follows her around, never runs in the background.

/** Resolves to { lat, lon, accuracy }. Rejects with Error 'denied' or 'unavailable'. */
export function readLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('unavailable'));
    // Our own timer too: iOS has been known never to answer at all.
    const timer = setTimeout(() => reject(new Error('unavailable')), 25000);
    navigator.geolocation.getCurrentPosition(
      p => {
        clearTimeout(timer);
        resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      e => {
        clearTimeout(timer);
        reject(new Error(e.code === 1 ? 'denied' : 'unavailable'));
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  });
}
