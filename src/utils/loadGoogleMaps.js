// Loads the Google Maps JS SDK only when a browser key is configured.
// Without VITE_GOOGLE_MAPS_API_KEY this is a no-op and callers use their
// fallback geocoder — the deployed HTML must never carry a literal
// %VITE_GOOGLE_MAPS_API_KEY% placeholder. Restrict the key to the app's
// domains in Google Cloud Console before configuring it.
let loadPromise = null;

export function ensureGoogleMaps() {
  if (window.google && window.google.maps && window.google.maps.Geocoder) {
    return Promise.resolve(true);
  }
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return Promise.resolve(false);
  if (!loadPromise) {
    loadPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places`;
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
  }
  return loadPromise;
}
